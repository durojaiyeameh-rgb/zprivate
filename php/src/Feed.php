<?php
declare(strict_types=1);
namespace Zg;

/**
 * Community feed: the daily content engine, the ranking that builds each member's timeline, and the interactions on posts.
 * Every post is editorial / platform-generated and carries an explicit label. There are no invented members, comments or counts.
 */
final class Feed
{
    public const CATEGORIES = ['relationships', 'lifestyle', 'nigeria', 'career-money', 'stories', 'debate', 'daily', 'humour', 'circle'];
    public const FORMATS = ['TEXT', 'POLL', 'QUESTION', 'CHALLENGE', 'NEWSLETTER'];
    public const REACTIONS = ['LIKE', 'FIRE', 'THINK', 'LAUGH'];
    private const SESSION_MS = 1_800_000;        // a "visit" is a 30 minute window
    private const MISSED_AFTER_MS = 129_600_000; // a scheduled post more than 36 h overdue is flagged, not published late
    private const TICK_EVERY_MS = 120_000;

    // ── settings (policy_settings, so they survive restarts and are visible to every request) ──
    /** @return mixed */
    public static function setting(string $key, mixed $default = null): mixed
    {
        $v = Db::get()->val('SELECT `value` FROM policy_settings WHERE `key` = ?', [$key]);
        return $v === null ? $default : json_decode((string) $v, true);
    }

    public static function setSetting(string $key, mixed $value, ?string $by = null): void
    {
        $db = Db::get();
        $json = json_encode($value);
        if ($db->val('SELECT 1 FROM policy_settings WHERE `key` = ?', [$key]) !== null)
            $db->exec('UPDATE policy_settings SET `value` = ?, updatedById = ?, updatedAt = ? WHERE `key` = ?', [$json, $by, Db::now(), $key]);
        else
            $db->insert('policy_settings', ['key' => $key, 'value' => $json, 'description' => 'community feed automation', 'updatedById' => $by, 'updatedAt' => Db::now()]);
    }

    public static function paused(): bool { return (bool) self::setting('feed.automation_paused', false); }

    // ── scheduler ──
    /**
     * Publishes due posts and announces due Circle issues. Safe to call from cron and (rate-limited) from requests:
     * every state change is a conditional UPDATE, so two overlapping runs can never publish a post twice.
     * @return array<string,mixed>
     */
    public static function tick(bool $force = false): array
    {
        if (self::paused()) return ['paused' => true, 'published' => 0, 'missed' => 0, 'announced' => 0];
        $nowMs = (int) floor(microtime(true) * 1000);
        if (!$force && $nowMs - (int) self::setting('feed.last_tick', 0) < self::TICK_EVERY_MS) return ['skipped' => true];
        self::setSetting('feed.last_tick', $nowMs);

        $db = Db::get();
        $published = 0; $missed = 0;
        foreach ($db->all("SELECT id, scheduledFor FROM feed_posts WHERE status = 'SCHEDULED' AND scheduledFor <= ? ORDER BY scheduledFor ASC LIMIT 20", [Db::now($nowMs)]) as $p) {
            $due = Db::ts($p['scheduledFor']) ?? $nowMs;
            if ($nowMs - $due > self::MISSED_AFTER_MS) {
                $missed += $db->exec("UPDATE feed_posts SET status = 'MISSED', updatedAt = ? WHERE id = ? AND status = 'SCHEDULED'", [Db::now(), $p['id']]);
                continue;
            }
            if ($db->exec("UPDATE feed_posts SET status = 'PUBLISHED', publishedAt = ?, updatedAt = ? WHERE id = ? AND status = 'SCHEDULED'", [Db::now(), Db::now(), $p['id']]) === 1) {
                $published++;
                self::notifyDailyPrompt((string) $p['id']);
            }
        }
        $announced = Circle::announceDue();
        return ['published' => $published, 'missed' => $missed, 'announced' => $announced];
    }

    /** Opt-in only, one in-app notification per member per day, and only for questions and polls. */
    private static function notifyDailyPrompt(string $postId): void
    {
        $db = Db::get();
        $p = $db->one('SELECT id, title, format FROM feed_posts WHERE id = ?', [$postId]);
        if (!$p || !in_array($p['format'], ['QUESTION', 'POLL'], true)) return;
        $since = Db::now((int) (microtime(true) * 1000) - 86_400_000);
        foreach ($db->all("SELECT userId FROM feed_prefs WHERE dailyPrompt = 1 AND userId NOT IN (SELECT userId FROM notifications WHERE kind = 'feed' AND createdAt >= ?) LIMIT 500", [$since]) as $u)
            Notify::to((string) $u['userId'], 'feed', 'Today’s conversation', (string) $p['title'], '/feed/');
    }

    // ── shaping ──
    /** @param array<int,array<string,mixed>> $rows @return array<int,array<string,mixed>> */
    private static function shape(array $rows, ?string $userId): array
    {
        if (!$rows) return [];
        $db = Db::get();
        $ids = array_column($rows, 'id');
        $in = implode(',', array_fill(0, count($ids), '?'));
        $mine = []; $votes = []; $opts = [];
        if ($userId) {
            foreach ($db->all("SELECT postId, kind FROM feed_reactions WHERE userId = ? AND postId IN ($in)", [$userId, ...$ids]) as $r) $mine[$r['postId']] = $r['kind'];
            foreach ($db->all("SELECT postId, optionId FROM feed_poll_votes WHERE userId = ? AND postId IN ($in)", [$userId, ...$ids]) as $r) $votes[$r['postId']] = $r['optionId'];
        }
        foreach ($db->all("SELECT id, postId, label, votes FROM feed_poll_options WHERE postId IN ($in) ORDER BY position", $ids) as $o) $opts[$o['postId']][] = $o;
        $series = []; foreach ($db->all('SELECT slug, name, accent FROM feed_series') as $s) $series[$s['slug']] = $s;
        $circle = []; foreach ($db->all('SELECT slug, name, accent, adultsOnly, topic, kind FROM circle_series') as $s) $circle[$s['slug']] = $s;
        $issues = [];
        $iids = array_values(array_filter(array_column($rows, 'circleIssueId')));
        if ($iids) foreach ($db->all('SELECT id, title, publishedOn FROM circle_issues WHERE id IN (' . implode(',', array_fill(0, count($iids), '?')) . ')', $iids) as $i) $issues[$i['id']] = $i;

        $out = [];
        foreach ($rows as $p) {
            $item = [
                'id' => $p['id'], 'kind' => $p['kind'], 'format' => $p['format'], 'category' => $p['category'], 'title' => $p['title'], 'body' => $p['body'],
                'prompt' => $p['prompt'], 'tags' => json_decode((string) $p['tags'], true) ?: [], 'authorLabel' => $p['authorLabel'],
                'label' => $p['kind'] === 'CIRCLE_ISSUE' ? 'From Zeitgeist Circle' : 'Zeitgeist editorial',
                'cta' => $p['ctaUrl'] ? ['label' => $p['ctaLabel'] ?: 'Read more', 'url' => $p['ctaUrl']] : null, 'coverUrl' => $p['coverUrl'],
                'publishedAt' => $p['publishedAt'], 'pinned' => (bool) $p['pinned'],
                'counts' => ['reactions' => (int) $p['reactionCount'], 'comments' => (int) $p['commentCount'], 'shares' => (int) $p['shareCount']],
                'myReaction' => $mine[$p['id']] ?? null,
                'series' => $p['seriesSlug'] && isset($series[$p['seriesSlug']]) ? ['slug' => $series[$p['seriesSlug']]['slug'], 'name' => $series[$p['seriesSlug']]['name'], 'accent' => $series[$p['seriesSlug']]['accent']] : null,
            ];
            if ($p['kind'] === 'CIRCLE_ISSUE' && $p['seriesSlug'] && isset($circle[$p['seriesSlug']])) {
                $c = $circle[$p['seriesSlug']]; $i = $issues[$p['circleIssueId']] ?? null;
                $item['circle'] = ['seriesSlug' => $c['slug'], 'seriesName' => $c['name'], 'accent' => $c['accent'], 'adultsOnly' => (bool) $c['adultsOnly'], 'kind' => $c['kind'],
                    'issueId' => $p['circleIssueId'], 'issueTitle' => $i['title'] ?? $p['title'], 'issueDate' => $i['publishedOn'] ?? null];
                $item['series'] = ['slug' => $c['slug'], 'name' => $c['name'], 'accent' => $c['accent']];
            }
            if ($p['format'] === 'POLL') {
                $o = $opts[$p['id']] ?? [];
                $total = array_sum(array_map(fn ($x) => (int) $x['votes'], $o));
                $item['poll'] = ['total' => $total, 'myVote' => $votes[$p['id']] ?? null, 'options' => array_map(fn ($x) => ['id' => $x['id'], 'label' => $x['label'], 'votes' => (int) $x['votes']], $o)];
            }
            $out[] = $item;
        }
        return $out;
    }

    // ── timeline ──
    /**
     * Builds a member's timeline. Everything here is deterministic given the data: recency, the member's own engagement by category,
     * followed Circle series, a guaranteed discoverability boost for new Circle issues (so non-subscribers see them), a penalty for
     * posts already shown in earlier visits, and a diversity pass so categories rotate and Circle announcements never bunch up.
     * @return array<string,mixed>
     */
    public static function timeline(string $userId, int $page = 1, int $limit = 12): array
    {
        self::tick();
        $db = Db::get();
        $page = max(1, $page); $limit = max(4, min(30, $limit));
        $nowMs = (int) floor(microtime(true) * 1000);
        $now = Db::now($nowMs);

        $cand = $db->all("SELECT * FROM feed_posts WHERE status = 'PUBLISHED' AND (publishedAt >= ? OR evergreen = 1 OR pinned = 1) ORDER BY publishedAt DESC LIMIT 200", [Db::now($nowMs - 21 * 86_400_000)]);

        $since = Db::now($nowMs - 45 * 86_400_000);
        $aff = [];
        foreach ([
            ['SELECT p.category c, COUNT(*) n FROM feed_reactions r JOIN feed_posts p ON p.id = r.postId WHERE r.userId = ? AND r.createdAt >= ? GROUP BY p.category', 1],
            ['SELECT p.category c, COUNT(*) n FROM feed_comments r JOIN feed_posts p ON p.id = r.postId WHERE r.userId = ? AND r.createdAt >= ? GROUP BY p.category', 2],
            ['SELECT p.category c, COUNT(*) n FROM feed_events r JOIN feed_posts p ON p.id = r.postId WHERE r.userId = ? AND r.kind = \'CLICK\' AND r.createdAt >= ? GROUP BY p.category', 2],
            ['SELECT p.category c, COUNT(*) n FROM feed_poll_votes r JOIN feed_posts p ON p.id = r.postId WHERE r.userId = ? AND r.createdAt >= ? GROUP BY p.category', 1],
        ] as [$sql, $w]) foreach ($db->all($sql, [$userId, $since]) as $r) $aff[$r['c']] = ($aff[$r['c']] ?? 0) + $w * (int) $r['n'];
        $maxAff = max(1, ...array_values($aff ?: [1]));

        $follows = array_column($db->all('SELECT seriesSlug FROM circle_follows WHERE userId = ?', [$userId]), 'seriesSlug');
        $seen = [];
        foreach ($db->all('SELECT postId, seenCount, lastSeenAt FROM feed_seen WHERE userId = ? AND lastSeenAt >= ?', [$userId, Db::now($nowMs - 30 * 86_400_000)]) as $s) {
            $recent = ($nowMs - (Db::ts($s['lastSeenAt']) ?? 0)) < self::SESSION_MS;
            $seen[$s['postId']] = max(0, (int) $s['seenCount'] - ($recent ? 1 : 0)); // shown in EARLIER visits only, so paging within a visit stays stable
        }
        $accountAgeDays = ($nowMs - (Db::ts((string) $db->val('SELECT createdAt FROM users WHERE id = ?', [$userId])) ?? $nowMs)) / 86_400_000;

        $scored = [];
        foreach ($cand as $p) {
            $hours = max(0.0, ($nowMs - (Db::ts($p['publishedAt']) ?? $nowMs)) / 3_600_000);
            $s = 3.0 * exp(-$hours / 72.0);
            if ((int) $p['evergreen'] === 1) $s = max($s, 0.7);
            $s += 2.0 * (($aff[$p['category']] ?? 0) / $maxAff);
            $s += 0.4 * log(1 + (int) $p['reactionCount'] + 2 * (int) $p['commentCount'] + (int) $p['clickCount']);
            if ($p['kind'] === 'CIRCLE_ISSUE') {
                if ($hours < 72) $s += 1.5;                                   // every issue is discoverable platform-wide
                if ($p['seriesSlug'] && in_array($p['seriesSlug'], $follows, true)) $s += 1.5;
            }
            if ((int) $p['pinned'] === 1 && $accountAgeDays < 7) $s += 5.0;   // "start here" for newcomers
            $s -= 2.5 * ($seen[$p['id']] ?? 0);
            $scored[] = ['p' => $p, 's' => $s, 'seen' => $seen[$p['id']] ?? 0];
        }
        usort($scored, fn ($a, $b) => $b['s'] <=> $a['s']);

        // Posts shown three or more times in earlier visits are held back unless the timeline would otherwise feel empty.
        $fresh = array_values(array_filter($scored, fn ($x) => $x['seen'] < 3));
        $stale = array_values(array_filter($scored, fn ($x) => $x['seen'] >= 3));
        $pool = count($fresh) >= 8 ? $fresh : array_merge($fresh, $stale);

        // Diversity pass: no category more than twice in a row, and at most two Circle announcements in any ten positions.
        $ordered = []; $deferred = [];
        $circleRecent = [];
        foreach ($pool as $x) {
            $cat = $x['p']['category']; $n = count($ordered);
            $sameRun = $n >= 2 && $ordered[$n - 1]['p']['category'] === $cat && $ordered[$n - 2]['p']['category'] === $cat;
            $isCircle = $x['p']['kind'] === 'CIRCLE_ISSUE';
            $circleInWindow = count(array_filter(array_slice($ordered, max(0, $n - 9)), fn ($y) => $y['p']['kind'] === 'CIRCLE_ISSUE'));
            if ($sameRun || ($isCircle && $circleInWindow >= 2)) { $deferred[] = $x; continue; }
            $ordered[] = $x;
            // re-admit deferred items as soon as they no longer violate a rule
            foreach ($deferred as $k => $d) {
                $m = count($ordered);
                $run = $m >= 2 && $ordered[$m - 1]['p']['category'] === $d['p']['category'] && $ordered[$m - 2]['p']['category'] === $d['p']['category'];
                $win = count(array_filter(array_slice($ordered, max(0, $m - 9)), fn ($y) => $y['p']['kind'] === 'CIRCLE_ISSUE'));
                if (!$run && !($d['p']['kind'] === 'CIRCLE_ISSUE' && $win >= 2)) { $ordered[] = $d; unset($deferred[$k]); break; }
            }
        }
        foreach ($deferred as $d) $ordered[] = $d;

        $slice = array_slice($ordered, ($page - 1) * $limit, $limit);
        $rows = array_map(fn ($x) => $x['p'], $slice);
        self::markSeen($userId, array_column($rows, 'id'), $nowMs);
        if ($page === 1) self::event('FEED_OPEN', $userId, null, null, null, true);

        return ['items' => self::shape($rows, $userId), 'page' => $page, 'hasMore' => count($ordered) > $page * $limit,
            'discoveryNote' => 'Zeitgeist Private posts are editorial. Replies and reactions come only from real members.'];
    }

    /** @param array<int,string> $ids */
    private static function markSeen(string $userId, array $ids, int $nowMs): void
    {
        $db = Db::get(); $now = Db::now($nowMs);
        foreach ($ids as $id) {
            try {
                $row = $db->one('SELECT seenCount, lastSeenAt FROM feed_seen WHERE userId = ? AND postId = ?', [$userId, $id]);
                if (!$row) { $db->insert('feed_seen', ['userId' => $userId, 'postId' => $id, 'seenCount' => 1, 'firstSeenAt' => $now, 'lastSeenAt' => $now]); $db->exec('UPDATE feed_posts SET viewCount = viewCount + 1 WHERE id = ?', [$id]); }
                elseif ($nowMs - (Db::ts($row['lastSeenAt']) ?? 0) >= self::SESSION_MS) { $db->exec('UPDATE feed_seen SET seenCount = seenCount + 1, lastSeenAt = ? WHERE userId = ? AND postId = ?', [$now, $userId, $id]); $db->exec('UPDATE feed_posts SET viewCount = viewCount + 1 WHERE id = ?', [$id]); }
                else $db->exec('UPDATE feed_seen SET lastSeenAt = ? WHERE userId = ? AND postId = ?', [$now, $userId, $id]);
            } catch (\Throwable $e) { error_log('feed seen failed: ' . $e->getMessage()); }
        }
    }

    /** Logged-out preview: the latest general-audience editorial posts only. Adults-only Circle series are never shown here. @return array<string,mixed> */
    public static function publicPreview(int $n = 6): array
    {
        self::tick();
        $db = Db::get();
        $rows = $db->all("SELECT * FROM feed_posts WHERE status = 'PUBLISHED' AND kind = 'EDITORIAL' ORDER BY publishedAt DESC LIMIT " . max(1, min(12, $n)));
        return ['items' => array_map(fn ($i) => array_diff_key($i, ['myReaction' => 1]), self::shape($rows, null))];
    }

    // ── single post, reactions, votes, comments ──
    /** @return array<string,mixed> */
    public static function post(string $id, ?string $userId, bool $staff = false): array
    {
        $p = Db::get()->one('SELECT * FROM feed_posts WHERE id = ?', [$id]);
        if (!$p || (!$staff && $p['status'] !== 'PUBLISHED')) throw new ApiError(404, 'NOT_FOUND', 'Post not found.');
        $s = self::shape([$p], $userId)[0];
        if ($staff) $s += ['status' => $p['status'], 'scheduledFor' => $p['scheduledFor'], 'sourceKey' => $p['sourceKey'], 'views' => (int) $p['viewCount'], 'clicks' => (int) $p['clickCount']];
        if (!$staff && !$userId && ($s['circle']['adultsOnly'] ?? false)) throw new ApiError(404, 'NOT_FOUND', 'Post not found.');
        return $s;
    }

    /** @return array<string,mixed> */
    private static function publishedOrFail(string $id): array
    {
        $p = Db::get()->one("SELECT * FROM feed_posts WHERE id = ? AND status = 'PUBLISHED'", [$id]);
        if (!$p) throw new ApiError(404, 'NOT_FOUND', 'Post not found.');
        return $p;
    }

    /** Toggle: the same reaction again removes it; a different one replaces it. @return array<string,mixed> */
    public static function react(string $userId, string $postId, string $kind): array
    {
        if (!in_array($kind, self::REACTIONS, true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown reaction.');
        self::publishedOrFail($postId);
        $db = Db::get();
        $mine = null;
        $db->tx(function () use ($db, $userId, $postId, $kind, &$mine): void {
            $ex = $db->one('SELECT kind FROM feed_reactions WHERE postId = ? AND userId = ?', [$postId, $userId]);
            if ($ex && $ex['kind'] === $kind) { $db->exec('DELETE FROM feed_reactions WHERE postId = ? AND userId = ?', [$postId, $userId]); $db->exec('UPDATE feed_posts SET reactionCount = reactionCount - 1 WHERE id = ? AND reactionCount > 0', [$postId]); }
            elseif ($ex) { $db->exec('UPDATE feed_reactions SET kind = ?, createdAt = ? WHERE postId = ? AND userId = ?', [$kind, Db::now(), $postId, $userId]); $mine = $kind; }
            else { $db->insert('feed_reactions', ['postId' => $postId, 'userId' => $userId, 'kind' => $kind, 'createdAt' => Db::now()]); $db->exec('UPDATE feed_posts SET reactionCount = reactionCount + 1 WHERE id = ?', [$postId]); $mine = $kind; }
        });
        return ['myReaction' => $mine, 'reactions' => (int) $db->val('SELECT reactionCount FROM feed_posts WHERE id = ?', [$postId])];
    }

    /** @return array<string,mixed> */
    public static function vote(string $userId, string $postId, string $optionId): array
    {
        $p = self::publishedOrFail($postId);
        if ($p['format'] !== 'POLL') throw new ApiError(400, 'NOT_A_POLL', 'This post is not a poll.');
        $db = Db::get();
        if (!$db->one('SELECT id FROM feed_poll_options WHERE id = ? AND postId = ?', [$optionId, $postId])) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown option.');
        try {
            $db->tx(function () use ($db, $userId, $postId, $optionId): void {
                $db->insert('feed_poll_votes', ['postId' => $postId, 'userId' => $userId, 'optionId' => $optionId, 'createdAt' => Db::now()]);
                $db->exec('UPDATE feed_poll_options SET votes = votes + 1 WHERE id = ?', [$optionId]);
            });
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) throw new ApiError(409, 'ALREADY_VOTED', 'You have already voted in this poll.');
            throw $e;
        }
        return self::post($postId, $userId)['poll'];
    }

    /** @return array<string,mixed> */
    public static function comments(string $postId, int $page = 1): array
    {
        self::publishedOrFail($postId);
        $page = max(1, $page);
        $rows = Db::get()->all("SELECT c.id, c.body, c.createdAt, c.userId, COALESCE(s.displayName, 'Member') AS name FROM feed_comments c LEFT JOIN subscriber_profiles s ON s.userId = c.userId
            WHERE c.postId = ? AND c.status = 'VISIBLE' ORDER BY c.createdAt ASC LIMIT 31 OFFSET " . (($page - 1) * 30), [$postId]);
        return ['items' => array_map(fn ($r) => ['id' => $r['id'], 'body' => $r['body'], 'createdAt' => $r['createdAt'], 'author' => $r['name'], 'userId' => $r['userId']], array_slice($rows, 0, 30)), 'hasMore' => count($rows) > 30];
    }

    /** @return array<string,mixed> */
    public static function comment(string $userId, string $postId, string $body): array
    {
        self::publishedOrFail($postId);
        $body = trim(preg_replace('/\s+/u', ' ', $body) ?? $body);
        if (mb_strlen($body) < 1 || mb_strlen($body) > 1000) throw new ApiError(400, 'VALIDATION_FAILED', 'A comment must be between 1 and 1000 characters.');
        if (preg_match('~(https?://|www\.|\b[a-z0-9-]+\.(com|ng|net|org|io|co)\b)~i', $body)) throw new ApiError(400, 'LINKS_NOT_ALLOWED', 'Links are not allowed in comments.');
        $db = Db::get();
        $u = $db->one('SELECT status FROM users WHERE id = ?', [$userId]);
        if (!$u || $u['status'] !== 'ACTIVE') throw new ApiError(403, 'NOT_ALLOWED', 'Your account cannot comment right now.');
        $id = Db::uuid();
        $db->tx(function () use ($db, $id, $postId, $userId, $body): void {
            $db->insert('feed_comments', ['id' => $id, 'postId' => $postId, 'userId' => $userId, 'body' => $body, 'status' => 'VISIBLE', 'createdAt' => Db::now()]);
            $db->exec('UPDATE feed_posts SET commentCount = commentCount + 1 WHERE id = ?', [$postId]);
        });
        return ['id' => $id, 'body' => $body, 'commentCount' => (int) $db->val('SELECT commentCount FROM feed_posts WHERE id = ?', [$postId])];
    }

    public static function deleteComment(Auth $a, string $commentId, bool $asStaff): array
    {
        $db = Db::get();
        $c = $db->one("SELECT id, postId, userId FROM feed_comments WHERE id = ? AND status = 'VISIBLE'", [$commentId]);
        if (!$c || (!$asStaff && $c['userId'] !== $a->userId)) throw new ApiError(404, 'NOT_FOUND', 'Comment not found.');
        $db->tx(function () use ($db, $c): void {
            $db->exec("UPDATE feed_comments SET status = 'REMOVED' WHERE id = ?", [$c['id']]);
            $db->exec('UPDATE feed_posts SET commentCount = commentCount - 1 WHERE id = ? AND commentCount > 0', [$c['postId']]);
        });
        if ($asStaff) Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'feed.comment_removed', 'resourceType' => 'feed_comment', 'resourceId' => $commentId]);
        return ['status' => 'REMOVED'];
    }

    /** Share counts are real client-reported events (native share or copy link). @return array<string,string> */
    public static function share(?string $userId, string $postId): array
    {
        self::publishedOrFail($postId);
        Db::get()->exec('UPDATE feed_posts SET shareCount = shareCount + 1 WHERE id = ?', [$postId]);
        self::event('SHARE', $userId, $postId);
        return ['status' => 'ok'];
    }

    public static function event(string $kind, ?string $userId, ?string $postId = null, ?string $issueId = null, ?string $series = null, bool $oncePerVisit = false): void
    {
        try {
            $db = Db::get();
            if ($oncePerVisit && $userId && $db->val('SELECT 1 FROM feed_events WHERE kind = ? AND userId = ? AND createdAt >= ? LIMIT 1', [$kind, $userId, Db::now((int) (microtime(true) * 1000) - self::SESSION_MS)]) !== null) return;
            $db->insert('feed_events', ['id' => Db::uuid(), 'kind' => $kind, 'postId' => $postId, 'issueId' => $issueId, 'seriesSlug' => $series, 'userId' => $userId, 'createdAt' => Db::now()]);
        } catch (\Throwable $e) { error_log('feed event failed: ' . $e->getMessage()); }
    }

    // ── preferences ──
    /** @return array<string,bool> */
    public static function prefs(string $userId): array
    {
        $r = Db::get()->one('SELECT circleAlerts, dailyPrompt FROM feed_prefs WHERE userId = ?', [$userId]);
        return ['circleAlerts' => $r ? (bool) $r['circleAlerts'] : true, 'dailyPrompt' => $r ? (bool) $r['dailyPrompt'] : false];
    }

    /** @return array<string,bool> */
    public static function setPrefs(string $userId, Request $q): array
    {
        $cur = self::prefs($userId);
        $alerts = $q->bool('circleAlerts', false) ?? $cur['circleAlerts'];
        $daily = $q->bool('dailyPrompt', false) ?? $cur['dailyPrompt'];
        $db = Db::get();
        if ($db->one('SELECT userId FROM feed_prefs WHERE userId = ?', [$userId])) $db->update('feed_prefs', ['circleAlerts' => (int) $alerts, 'dailyPrompt' => (int) $daily, 'updatedAt' => Db::now()], ['userId' => $userId]);
        else $db->insert('feed_prefs', ['userId' => $userId, 'circleAlerts' => (int) $alerts, 'dailyPrompt' => (int) $daily, 'updatedAt' => Db::now()]);
        return self::prefs($userId);
    }

    // ── admin: content calendar ──
    /** @param array<string,mixed> $in */
    private static function validateCta(?string $url): ?string
    {
        if ($url === null || $url === '') return null;
        if (!preg_match('~^(/[A-Za-z0-9/_\-?=&.%#]*|https://zeitgeist\.ng(/[^\s]*)?)$~', $url)) throw new ApiError(400, 'VALIDATION_FAILED', 'The link must be a page on this site or on zeitgeist.ng.');
        return $url;
    }

    /** ISO-8601 with offset (e.g. 2026-12-10T08:00:00+01:00 for WAT) → UTC DB timestamp. */
    public static function parseWhen(string $s): string
    {
        try { $d = new \DateTimeImmutable($s, new \DateTimeZone('Africa/Lagos')); } catch (\Throwable) { throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid date/time.'); }
        return Db::now($d->getTimestamp() * 1000);
    }

    /** @param array<string,mixed> $in @return array<string,mixed> */
    public static function createPost(?Auth $a, array $in, string $sourceKey): array
    {
        $db = Db::get();
        $title = trim((string) ($in['title'] ?? '')); $body = trim((string) ($in['body'] ?? ''));
        if ($title === '' || mb_strlen($title) > 200) throw new ApiError(400, 'VALIDATION_FAILED', 'A title of up to 200 characters is required.');
        if ($body === '' || mb_strlen($body) > 5000) throw new ApiError(400, 'VALIDATION_FAILED', 'Post copy of up to 5000 characters is required.');
        $cat = (string) ($in['category'] ?? ''); $fmt = (string) ($in['format'] ?? 'TEXT');
        if (!in_array($cat, self::CATEGORIES, true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown category.');
        if (!in_array($fmt, self::FORMATS, true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown format.');
        $tags = array_slice(array_values(array_unique(array_filter(array_map(fn ($t) => mb_substr(mb_strtolower(trim((string) $t)), 0, 24), (array) ($in['tags'] ?? []))))), 0, 8);
        $opts = array_values(array_filter(array_map(fn ($o) => mb_substr(trim((string) $o), 0, 120), (array) ($in['options'] ?? []))));
        if ($fmt === 'POLL' && (count($opts) < 2 || count($opts) > 6)) throw new ApiError(400, 'VALIDATION_FAILED', 'A poll needs 2 to 6 options.');
        $status = (string) ($in['status'] ?? 'DRAFT');
        $when = isset($in['scheduledFor']) && $in['scheduledFor'] !== '' ? self::parseWhen((string) $in['scheduledFor']) : null;
        if ($status === 'SCHEDULED' && !$when) throw new ApiError(400, 'VALIDATION_FAILED', 'Scheduled posts need a date and time.');
        if (!in_array($status, ['DRAFT', 'SCHEDULED', 'PUBLISHED'], true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown status.');
        $series = isset($in['series']) && $in['series'] !== '' ? $db->one('SELECT id, slug FROM feed_series WHERE slug = ?', [(string) $in['series']]) : null;
        if (isset($in['series']) && $in['series'] !== '' && !$series) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown series.');
        $id = Db::uuid(); $now = Db::now();
        $row = ['id' => $id, 'kind' => 'EDITORIAL', 'format' => $fmt, 'seriesId' => $series['id'] ?? null, 'seriesSlug' => $series['slug'] ?? null, 'category' => $cat, 'title' => $title, 'body' => $body,
            'prompt' => ($in['prompt'] ?? '') !== '' ? mb_substr((string) $in['prompt'], 0, 300) : null, 'tags' => json_encode($tags, JSON_UNESCAPED_UNICODE),
            'ctaLabel' => ($in['ctaLabel'] ?? '') !== '' ? mb_substr((string) $in['ctaLabel'], 0, 60) : null, 'ctaUrl' => self::validateCta($in['ctaUrl'] ?? null), 'coverUrl' => null,
            'authorLabel' => 'Zeitgeist Private', 'sourceKey' => $sourceKey, 'status' => $status, 'scheduledFor' => $when, 'publishedAt' => $status === 'PUBLISHED' ? $now : null,
            'evergreen' => (int) !empty($in['evergreen']), 'pinned' => (int) !empty($in['pinned']), 'createdById' => $a?->userId, 'createdAt' => $now, 'updatedAt' => $now];
        try {
            $db->tx(function () use ($db, $row, $opts): void {
                $db->insert('feed_posts', $row);
                foreach ($opts as $i => $label) $db->insert('feed_poll_options', ['id' => Db::uuid(), 'postId' => $row['id'], 'label' => $label, 'position' => $i, 'votes' => 0]);
            });
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) throw new ApiError(409, 'DUPLICATE', 'A post with this key already exists.');
            throw $e;
        }
        if ($a) Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'feed.post_created', 'resourceType' => 'feed_post', 'resourceId' => $id, 'metadata' => ['status' => $status]]);
        return self::post($id, null, true);
    }

    /** @param array<string,mixed> $in @return array<string,mixed> */
    public static function updatePost(Auth $a, string $id, array $in): array
    {
        $db = Db::get();
        $p = $db->one('SELECT * FROM feed_posts WHERE id = ?', [$id]);
        if (!$p) throw new ApiError(404, 'NOT_FOUND', 'Post not found.');
        $set = ['updatedAt' => Db::now()];
        foreach (['title' => 200, 'body' => 5000, 'prompt' => 300, 'ctaLabel' => 60] as $k => $max) if (array_key_exists($k, $in)) {
            $v = trim((string) $in[$k]);
            if (($k === 'title' || $k === 'body') && $v === '') throw new ApiError(400, 'VALIDATION_FAILED', "$k cannot be empty.");
            if (mb_strlen($v) > $max) throw new ApiError(400, 'VALIDATION_FAILED', "$k is too long.");
            $set[$k] = $v === '' ? null : $v;
        }
        if (array_key_exists('ctaUrl', $in)) $set['ctaUrl'] = self::validateCta($in['ctaUrl'] === null ? null : (string) $in['ctaUrl']);
        if (isset($in['category'])) { if (!in_array($in['category'], self::CATEGORIES, true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown category.'); $set['category'] = $in['category']; }
        if (isset($in['tags'])) $set['tags'] = json_encode(array_slice(array_values(array_unique(array_filter(array_map(fn ($t) => mb_substr(mb_strtolower(trim((string) $t)), 0, 24), (array) $in['tags'])))), 0, 8), JSON_UNESCAPED_UNICODE);
        if (array_key_exists('pinned', $in)) $set['pinned'] = (int) !empty($in['pinned']);
        if (array_key_exists('evergreen', $in)) $set['evergreen'] = (int) !empty($in['evergreen']);
        if (isset($in['scheduledFor']) && $in['scheduledFor'] !== '') {
            if (!in_array($p['status'], ['DRAFT', 'SCHEDULED', 'MISSED', 'PAUSED'], true)) throw new ApiError(409, 'NOT_EDITABLE', 'Published posts cannot be rescheduled. Pause it first.');
            $set['scheduledFor'] = self::parseWhen((string) $in['scheduledFor']);
            if (in_array($p['status'], ['DRAFT', 'MISSED'], true) && ($in['status'] ?? '') === 'SCHEDULED') $set['status'] = 'SCHEDULED';
            if ($p['status'] === 'MISSED') $set['status'] = 'SCHEDULED';
        }
        $db->update('feed_posts', $set, ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'feed.post_updated', 'resourceType' => 'feed_post', 'resourceId' => $id, 'metadata' => ['fields' => array_keys($set)]]);
        return self::post($id, null, true);
    }

    /** @return array<string,mixed> */
    public static function transition(Auth $a, string $id, string $action): array
    {
        $db = Db::get();
        $p = $db->one('SELECT status, scheduledFor FROM feed_posts WHERE id = ?', [$id]);
        if (!$p) throw new ApiError(404, 'NOT_FOUND', 'Post not found.');
        $map = [
            'publish' => [['DRAFT', 'SCHEDULED', 'MISSED', 'PAUSED'], 'PUBLISHED'],
            'schedule' => [['DRAFT', 'MISSED'], 'SCHEDULED'],
            'pause' => [['PUBLISHED', 'SCHEDULED'], 'PAUSED'],
            'resume' => [['PAUSED'], 'PUBLISHED'],
            'remove' => [['DRAFT', 'SCHEDULED', 'MISSED', 'PAUSED', 'PUBLISHED'], 'REMOVED'],
        ];
        if (!isset($map[$action])) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown action.');
        [$from, $to] = $map[$action];
        if (!in_array($p['status'], $from, true)) throw new ApiError(409, 'INVALID_TRANSITION', "A {$p['status']} post cannot be {$action}d.");
        if ($action === 'schedule' && !$p['scheduledFor']) throw new ApiError(400, 'VALIDATION_FAILED', 'Set a date and time first.');
        $set = ['status' => $to, 'updatedAt' => Db::now()];
        if ($to === 'PUBLISHED') $set['publishedAt'] = $db->val('SELECT publishedAt FROM feed_posts WHERE id = ?', [$id]) ?: Db::now();
        $db->update('feed_posts', $set, ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'feed.post_' . $action, 'resourceType' => 'feed_post', 'resourceId' => $id]);
        return self::post($id, null, true);
    }

    /** @return array<string,mixed> */
    public static function adminPosts(string $status, int $page = 1): array
    {
        $db = Db::get();
        $page = max(1, $page);
        $where = $status !== '' ? 'WHERE status = ?' : "WHERE status <> 'REMOVED'";
        $args = $status !== '' ? [$status] : [];
        $rows = $db->all("SELECT * FROM feed_posts $where ORDER BY COALESCE(scheduledFor, publishedAt, createdAt) DESC LIMIT 51 OFFSET " . (($page - 1) * 50), $args);
        $counts = []; foreach ($db->all('SELECT status, COUNT(*) n FROM feed_posts GROUP BY status') as $r) $counts[$r['status']] = (int) $r['n'];
        $page50 = array_slice($rows, 0, 50);
        $meta = []; foreach ($page50 as $r) $meta[$r['id']] = ['status' => $r['status'], 'scheduledFor' => $r['scheduledFor'], 'views' => (int) $r['viewCount'], 'clicks' => (int) $r['clickCount']];
        return ['items' => array_map(fn ($i) => $i + $meta[$i['id']], self::shape($page50, null)), 'hasMore' => count($rows) > 50, 'counts' => $counts, 'automationPaused' => self::paused()];
    }

    /**
     * Idempotent calendar import: a post whose key already exists is left alone, so edits made in the admin are never overwritten.
     * @param array<string,mixed> $cal @return array<string,int>
     */
    public static function importCalendar(?Auth $a, array $cal): array
    {
        $db = Db::get();
        $series = 0; $created = 0; $skipped = 0;
        foreach ((array) ($cal['series'] ?? []) as $s) {
            if ($db->one('SELECT id FROM feed_series WHERE slug = ?', [$s['slug']])) continue;
            $db->insert('feed_series', ['id' => Db::uuid(), 'slug' => $s['slug'], 'name' => $s['name'], 'tagline' => $s['tagline'], 'category' => $s['category'], 'cadence' => $s['cadence'], 'accent' => $s['accent'] ?? '#C9A96A', 'active' => 1, 'createdAt' => Db::now()]);
            $series++;
        }
        foreach ((array) ($cal['posts'] ?? []) as $p) {
            $key = 'cal:' . (string) $p['key'];
            if ($db->one('SELECT id FROM feed_posts WHERE sourceKey = ?', [$key])) { $skipped++; continue; }
            $in = $p + ['status' => 'SCHEDULED'];
            if (!empty($p['publishNow'])) $in['status'] = 'PUBLISHED';
            else $in['scheduledFor'] = $p['date'] . 'T' . $p['time'] . ':00+01:00'; // West Africa Time has no daylight saving: always UTC+1
            self::createPost($a, $in, $key);
            $created++;
        }
        return ['seriesCreated' => $series, 'postsCreated' => $created, 'postsSkipped' => $skipped];
    }

    // ── admin: performance ──
    /** @return array<string,mixed> */
    public static function overview(): array
    {
        $db = Db::get();
        $nowMs = (int) floor(microtime(true) * 1000);
        $d1 = Db::now($nowMs - 86_400_000); $d7 = Db::now($nowMs - 7 * 86_400_000); $d30 = Db::now($nowMs - 30 * 86_400_000);
        $n = fn (string $sql, array $p = []) => (int) $db->val($sql, $p);

        $dau = $n("SELECT COUNT(DISTINCT userId) FROM feed_events WHERE kind = 'FEED_OPEN' AND createdAt >= ?", [$d1]);
        $wau = $n("SELECT COUNT(DISTINCT userId) FROM feed_events WHERE kind = 'FEED_OPEN' AND createdAt >= ?", [$d7]);
        $returning = count(array_unique(array_column($db->all("SELECT DISTINCT userId FROM feed_events WHERE kind = 'FEED_OPEN' AND createdAt >= ? AND userId IN (SELECT userId FROM feed_events WHERE kind = 'FEED_OPEN' AND createdAt < ?)", [$d1, $d1]), 'userId')));

        $cats = [];
        foreach ($db->all("SELECT category, COUNT(*) posts, COALESCE(SUM(reactionCount),0) reactions, COALESCE(SUM(commentCount),0) comments, COALESCE(SUM(clickCount),0) clicks, COALESCE(SUM(viewCount),0) views
            FROM feed_posts WHERE status = 'PUBLISHED' AND publishedAt >= ? GROUP BY category", [$d30]) as $r) {
            $eng = (int) $r['reactions'] + 2 * (int) $r['comments'] + (int) $r['clicks'];
            $cats[] = ['category' => $r['category'], 'posts' => (int) $r['posts'], 'views' => (int) $r['views'], 'reactions' => (int) $r['reactions'], 'comments' => (int) $r['comments'], 'clicks' => (int) $r['clicks'],
                'engagementPerPost' => round($eng / max(1, (int) $r['posts']), 2)];
        }
        usort($cats, fn ($a, $b) => $b['engagementPerPost'] <=> $a['engagementPerPost']);

        $circle = Circle::stats($d30);
        return [
            'generatedAt' => Db::now(), 'automationPaused' => self::paused(), 'lastTick' => self::setting('feed.last_tick', 0),
            'members' => ['total' => $n("SELECT COUNT(*) FROM users WHERE status = 'ACTIVE'"), 'dailyActive' => $dau, 'weeklyActive' => $wau, 'returningToday' => $returning],
            'posts' => ['published7d' => $n("SELECT COUNT(*) FROM feed_posts WHERE status = 'PUBLISHED' AND publishedAt >= ?", [$d7]), 'published30d' => $n("SELECT COUNT(*) FROM feed_posts WHERE status = 'PUBLISHED' AND publishedAt >= ?", [$d30]),
                'scheduled' => $n("SELECT COUNT(*) FROM feed_posts WHERE status = 'SCHEDULED'"), 'drafts' => $n("SELECT COUNT(*) FROM feed_posts WHERE status = 'DRAFT'"), 'missed' => $n("SELECT COUNT(*) FROM feed_posts WHERE status = 'MISSED'"),
                'nextScheduledFor' => $db->val("SELECT MIN(scheduledFor) FROM feed_posts WHERE status = 'SCHEDULED'")],
            'engagement7d' => ['reactions' => $n('SELECT COUNT(*) FROM feed_reactions WHERE createdAt >= ?', [$d7]), 'comments' => $n("SELECT COUNT(*) FROM feed_comments WHERE status = 'VISIBLE' AND createdAt >= ?", [$d7]),
                'pollVotes' => $n('SELECT COUNT(*) FROM feed_poll_votes WHERE createdAt >= ?', [$d7]), 'shares' => $n("SELECT COUNT(*) FROM feed_events WHERE kind = 'SHARE' AND createdAt >= ?", [$d7])],
            'categories' => $cats, 'circle' => $circle,
        ];
    }
}
