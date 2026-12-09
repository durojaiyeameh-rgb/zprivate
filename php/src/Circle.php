<?php
declare(strict_types=1);
namespace Zg;

/**
 * Zeitgeist Circle ↔ Zeitgeist Private.
 *
 * The Circle site stays the single editorial source of truth. This class only READS its public pages (sitemap, series archives, issue pages),
 * records one row per issue (circle_issues, unique per series + slug) and creates one announcement post per issue. Nothing is copied back,
 * nothing is duplicated, and a second sync can never announce the same issue twice.
 */
final class Circle
{
    public const BACKFILL_DAYS = 14;        // on the first run, only issues this recent are announced; older ones go to the library
    public const SPACING_MS = 18_000_000;   // 5 h between announcements when several issues arrive together
    public const MAX_ATTEMPTS = 5;
    private const MAX_NEW_PER_RUN = 20;

    /** @var null|callable(string):array{status:int,body:string} Test seam; production uses cURL. */
    public static $fetcher = null;

    public static function base(): string { return rtrim(Config::get()->str('CIRCLE_BASE_URL') ?: 'https://zeitgeist.ng', '/'); }

    /** @return array<int,array<string,mixed>> */
    private static function defaults(): array
    {
        $b = self::base();
        return [
            ['slug' => 'bedroom-politics', 'kind' => 'NEWSLETTER', 'name' => 'Bedroom Politics', 'tagline' => 'Desire. Intimacy. Sex. Power. The conversations behind closed doors.', 'topic' => 'relationships', 'schedule' => 'Weekly · Thursdays', 'author' => 'Anjola A', 'adultsOnly' => 1, 'accent' => '#C2556B', 'position' => 1],
            ['slug' => 'the-money-culture', 'kind' => 'NEWSLETTER', 'name' => 'The Money Culture', 'tagline' => 'Money. Status. Work. Ambition. The economics of everyday life.', 'topic' => 'career-money', 'schedule' => 'Weekly · Tuesdays', 'author' => 'May A.U.', 'adultsOnly' => 0, 'accent' => '#C9A96A', 'position' => 2],
            ['slug' => 'the-next-human', 'kind' => 'NEWSLETTER', 'name' => 'The Next Human', 'tagline' => 'Work, technology and what comes next for people.', 'topic' => 'lifestyle', 'schedule' => 'Weekly', 'author' => 'Zeitgeist Circle editorial team', 'adultsOnly' => 0, 'accent' => '#5B8DB8', 'position' => 3],
            ['slug' => 'magazine', 'kind' => 'MAGAZINE', 'name' => 'Zeitgeist Circle Magazine', 'tagline' => 'The fortnightly downloadable magazine.', 'topic' => 'lifestyle', 'schedule' => 'Every two weeks', 'author' => 'Ameh Ujah, Editor', 'adultsOnly' => 0, 'accent' => '#8A7FB8', 'position' => 4],
        ];
    }

    public static function ensureSeries(): void
    {
        $db = Db::get();
        foreach (self::defaults() as $s) {
            if ($db->one('SELECT slug FROM circle_series WHERE slug = ?', [$s['slug']])) continue;
            $path = $s['kind'] === 'MAGAZINE' ? '/circle/magazine' : '/circle/newsletters/' . $s['slug'];
            $sub = $s['kind'] === 'MAGAZINE' ? '/circle/subscribe' : '/circle/subscribe/' . $s['slug'];
            $db->insert('circle_series', $s + ['seriesUrl' => self::base() . $path, 'subscribeUrl' => self::base() . $sub, 'active' => 1, 'createdAt' => Db::now()]);
        }
    }

    // ── fetching (read-only, allow-listed host, size-capped) ──
    /** @return array{status:int,body:string} */
    private static function fetch(string $url): array
    {
        if (!str_starts_with($url, self::base() . '/')) throw new \RuntimeException('refused: not a Circle URL');
        if (self::$fetcher) return (self::$fetcher)($url);
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 3, CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2, CURLOPT_MAXFILESIZE => 2_000_000,
            CURLOPT_USERAGENT => 'ZeitgeistPrivate-CircleSync/1.0 (+https://private.zeitgeist.ng)', CURLOPT_HTTPHEADER => ['Accept: text/html,application/xml']]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($body === false) throw new \RuntimeException("fetch failed: $err");
        return ['status' => $status, 'body' => (string) $body];
    }

    private static function meta(string $html, string $prop): ?string
    {
        if (preg_match('~<meta[^>]+(?:property|name)=["\']' . preg_quote($prop, '~') . '["\'][^>]*content=["\']([^"\']*)["\']~i', $html, $m)
            || preg_match('~<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' . preg_quote($prop, '~') . '["\']~i', $html, $m))
            return trim(html_entity_decode($m[1], ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?: null;
        return null;
    }

    private static function humanise(string $slug): string { return mb_convert_case(str_replace('-', ' ', $slug), MB_CASE_TITLE, 'UTF-8'); }

    /**
     * @return array<string,array{series:string,slug:string,url:string,date:?string}> keyed "series/slug"
     */
    private static function discover(array $log): array
    {
        $db = Db::get();
        $found = [];
        $series = $db->all('SELECT slug, kind, seriesUrl FROM circle_series WHERE active = 1');
        $bySlug = array_column($series, null, 'slug');
        $ok = false;
        try { // 1. sitemap (has dates)
            $r = self::fetch(self::base() . '/sitemap.xml');
            if ($r['status'] === 200 && preg_match_all('~<url>\s*<loc>([^<]+)</loc>(?:\s*<lastmod>([^<]+)</lastmod>)?~s', $r['body'], $mm, PREG_SET_ORDER)) {
                $ok = true;
                foreach ($mm as $m) {
                    $loc = trim($m[1]); $date = isset($m[2]) ? substr(trim($m[2]), 0, 10) : null;
                    if (preg_match('~/circle/newsletters/([a-z0-9-]+)/([a-z0-9][a-z0-9-]*)/?$~', $loc, $x) && isset($bySlug[$x[1]]) && $x[1] !== 'magazine')
                        $found["{$x[1]}/{$x[2]}"] = ['series' => $x[1], 'slug' => $x[2], 'url' => self::base() . "/circle/newsletters/{$x[1]}/{$x[2]}", 'date' => $date];
                    elseif (preg_match('~/circle/magazine/(issue-[a-z0-9-]+)/?$~', $loc, $x) && isset($bySlug['magazine']))
                        $found["magazine/{$x[1]}"] = ['series' => 'magazine', 'slug' => $x[1], 'url' => self::base() . "/circle/magazine/{$x[1]}", 'date' => $date];
                }
            }
        } catch (\Throwable $e) { error_log('circle sitemap: ' . $e->getMessage()); }
        foreach ($series as $s) { // 2. each series archive (catches issues the sitemap omits, e.g. age-gated series)
            try {
                $r = self::fetch((string) $s['seriesUrl']);
                if ($r['status'] !== 200) continue;
                $ok = true;
                $pattern = $s['kind'] === 'MAGAZINE' ? '~href=["\']/circle/magazine/(issue-[a-z0-9-]+)/?["\']~i' : '~href=["\']/circle/newsletters/' . preg_quote((string) $s['slug'], '~') . '/([a-z0-9][a-z0-9-]*)/?["\']~i';
                if (preg_match_all($pattern, $r['body'], $mm))
                    foreach (array_unique($mm[1]) as $slug) {
                        $k = "{$s['slug']}/$slug";
                        $found[$k] ??= ['series' => $s['slug'], 'slug' => $slug, 'date' => null,
                            'url' => self::base() . ($s['kind'] === 'MAGAZINE' ? "/circle/magazine/$slug" : "/circle/newsletters/{$s['slug']}/$slug")];
                    }
            } catch (\Throwable $e) { error_log("circle archive {$s['slug']}: " . $e->getMessage()); }
        }
        if (!$ok) throw new \RuntimeException('The Circle site could not be reached (sitemap and every archive failed).');
        return $found;
    }

    /** @return array{title:string,summary:?string,cover:?string,gated:bool} */
    private static function readIssue(string $url, string $seriesName, string $slug): array
    {
        $r = self::fetch($url);
        if ($r['status'] !== 200) throw new \RuntimeException("issue page returned {$r['status']}");
        $html = $r['body'];
        $title = self::meta($html, 'og:title') ?? (preg_match('~<title>([^<]+)</title>~i', $html, $m) ? trim(html_entity_decode($m[1], ENT_QUOTES | ENT_HTML5)) : '');
        $gated = (bool) preg_match('~adults only~i', $title) || (bool) preg_match('~I am 18 or older~i', $html);
        $title = trim(preg_replace('~\s+[—–-]\s+(' . preg_quote($seriesName, '~') . '|Zeitgeist Circle|Zeitgeist).*$~u', '', $title) ?? $title);
        $summary = self::meta($html, 'og:description') ?? self::meta($html, 'description');
        $cover = self::meta($html, 'og:image');
        if ($cover && (str_ends_with($cover, '/assets/og.png') || !str_starts_with($cover, 'https://'))) $cover = null; // the generic site card is not an issue cover
        return ['title' => $gated || $title === '' ? self::humanise($slug) : $title, 'summary' => $gated ? null : $summary, 'cover' => $cover, 'gated' => $gated];
    }

    // ── sync ──
    /** @return array<string,mixed> */
    public static function sync(string $trigger = 'cron', ?Auth $by = null): array
    {
        self::ensureSeries();
        $db = Db::get();
        $logId = Db::uuid();
        $db->insert('circle_sync_log', ['id' => $logId, 'startedAt' => Db::now(), 'triggeredBy' => $trigger, 'status' => 'RUNNING']);
        $res = ['found' => 0, 'created' => 0, 'announced' => 0, 'failed' => 0, 'errors' => []];
        $locked = false;
        try {
            // One sync at a time (cron and an admin pressing "Sync now" can overlap). Network I/O is deliberately NOT inside a DB transaction.
            if ($db->driver === 'mysql') {
                if ((int) $db->val("SELECT GET_LOCK('zg_circle_sync', 0)") !== 1) throw new \RuntimeException('Another sync is already running.');
                $locked = true;
            }
            self::runSync($db, $res);
            $res['announced'] = self::announceDue();
        } catch (\Throwable $e) {
            $res['errors'][] = mb_substr($e->getMessage(), 0, 300);
            $res['failed']++;
        } finally {
            if ($locked) $db->val("SELECT RELEASE_LOCK('zg_circle_sync')");
        }
        $status = $res['errors'] ? ($res['created'] > 0 ? 'PARTIAL' : 'FAILED') : 'OK';
        $db->update('circle_sync_log', ['finishedAt' => Db::now(), 'status' => $status, 'found' => $res['found'], 'created' => $res['created'], 'announced' => $res['announced'], 'failed' => $res['failed'], 'detail' => $res['errors'] ? mb_substr(implode(' | ', $res['errors']), 0, 1000) : null], ['id' => $logId]);
        Feed::setSetting('circle.last_sync', Db::now());
        $res['status'] = $status;
        return $res;
    }

    /** @param array<string,mixed> $res */
    private static function runSync(Db $db, array &$res): void
    {
        $found = self::discover([]);
        $res['found'] = count($found);
        $have = [];
        foreach ($db->all('SELECT seriesSlug, slug FROM circle_issues') as $e) $have[$e['seriesSlug'] . '/' . $e['slug']] = true;
        $baseline = count($have) === 0;
        $names = array_column($db->all('SELECT slug, name FROM circle_series'), 'name', 'slug');
        $new = array_filter($found, fn ($k) => !isset($have[$k]), ARRAY_FILTER_USE_KEY);
        uasort($new, fn ($a, $b) => strcmp((string) ($a['date'] ?? '9999'), (string) ($b['date'] ?? '9999'))); // oldest first, so the newest issue is announced last and sits on top
        $approval = (bool) Feed::setting('circle.require_approval', false);
        $nowMs = (int) floor(microtime(true) * 1000);
        $count = 0;
        foreach ($new as $c) {
            if ($count++ >= self::MAX_NEW_PER_RUN) break;
            $row = ['id' => Db::uuid(), 'seriesSlug' => $c['series'], 'slug' => $c['slug'], 'issueUrl' => $c['url'], 'publishedOn' => $c['date'], 'discoveredAt' => Db::now(), 'updatedAt' => Db::now(), 'attempts' => 0];
            try {
                $i = self::readIssue($c['url'], (string) ($names[$c['series']] ?? ''), $c['slug']);
                $row += ['title' => mb_substr($i['title'], 0, 240), 'summary' => $i['summary'] ? mb_substr($i['summary'], 0, 600) : null, 'coverUrl' => $i['cover'] ? mb_substr($i['cover'], 0, 400) : null];
                $hold = $i['gated'] ? 'Age-gated page: add an introduction before announcing.' : (!$i['summary'] ? 'No summary found on the issue page: add an introduction.' : null);
            } catch (\Throwable $e) {
                $row += ['title' => self::humanise($c['slug']), 'summary' => null, 'coverUrl' => null, 'lastError' => mb_substr($e->getMessage(), 0, 400)];
                $hold = 'Issue page could not be read: ' . mb_substr($e->getMessage(), 0, 120);
                $res['errors'][] = "{$c['series']}/{$c['slug']}: " . mb_substr($e->getMessage(), 0, 120);
            }
            $age = $c['date'] ? ($nowMs - (strtotime($c['date'] . ' 12:00:00 UTC') * 1000)) / 86_400_000 : null;
            if ($baseline && ($age === null || $age > self::BACKFILL_DAYS)) { $row += ['status' => 'ARCHIVED', 'holdReason' => 'Published before automation started: in the library, not announced.']; }
            elseif ($hold) $row += ['status' => 'HELD', 'holdReason' => $hold];
            elseif ($approval) $row += ['status' => 'HELD', 'holdReason' => 'Awaiting approval (approval mode is on).'];
            else $row += ['status' => 'SCHEDULED', 'announceAfter' => self::nextSlot($db)];
            try { $db->insert('circle_issues', $row); $res['created']++; }
            catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; } // lost a race with another run: the unique key protects us
        }
    }

    /** Next announcement slot: now, or 5 h after the latest scheduled one; never between 22:00 and 07:00 WAT. */
    public static function nextSlot(Db $db): string
    {
        $nowMs = (int) floor(microtime(true) * 1000);
        $last = $db->val("SELECT MAX(announceAfter) FROM circle_issues WHERE status IN ('SCHEDULED','ANNOUNCED') AND announceAfter IS NOT NULL");
        $t = max($nowMs, $last ? (Db::ts((string) $last) ?? 0) + self::SPACING_MS : 0);
        $wat = (new \DateTimeImmutable('@' . intdiv($t, 1000)))->setTimezone(new \DateTimeZone('Africa/Lagos'));
        $h = (int) $wat->format('G');
        if ($h >= 22) $wat = $wat->modify('tomorrow 07:00');
        elseif ($h < 7) $wat = $wat->setTime(7, 0);
        return Db::now($wat->getTimestamp() * 1000);
    }

    // ── announcements ──
    /** Creates (at most once) the timeline post for every due issue. Honours the pause switch and the auto-announce setting. */
    public static function announceDue(): int
    {
        if (Feed::paused() || !Feed::setting('circle.auto_announce', true)) return 0;
        $db = Db::get();
        $n = 0;
        foreach ($db->all("SELECT * FROM circle_issues WHERE status = 'SCHEDULED' AND announceAfter <= ? ORDER BY announceAfter ASC LIMIT 5", [Db::now()]) as $i) {
            try { self::announce($i); $n++; }
            catch (\Throwable $e) {
                $attempts = (int) $i['attempts'] + 1;
                $set = ['attempts' => $attempts, 'lastError' => mb_substr($e->getMessage(), 0, 400), 'updatedAt' => Db::now()];
                if ($attempts >= self::MAX_ATTEMPTS) $set['status'] = 'FAILED';
                else $set['announceAfter'] = Db::now((int) (microtime(true) * 1000) + $attempts * 900_000); // back off 15 min per attempt
                $db->update('circle_issues', $set, ['id' => $i['id']]);
                error_log('circle announce failed: ' . $e->getMessage());
            }
        }
        return $n;
    }

    /** @param array<string,mixed> $i @return array<string,mixed> the post fields (also used for the admin preview) */
    public static function postFor(array $i): array
    {
        $s = Db::get()->one('SELECT * FROM circle_series WHERE slug = ?', [$i['seriesSlug']]) ?? ['name' => 'Zeitgeist Circle', 'topic' => 'circle', 'slug' => $i['seriesSlug']];
        $intro = trim((string) ($i['summary'] ?? ''));
        return ['title' => (string) $i['title'], 'body' => $intro !== '' ? $intro : 'A new issue is out in ' . $s['name'] . '.', 'seriesName' => $s['name'], 'ctaLabel' => 'Read the Full Issue', 'ctaUrl' => (string) $i['issueUrl'],
            'coverUrl' => $i['coverUrl'] ?: null, 'tags' => array_values(array_unique(['zeitgeist-circle', (string) $s['slug'], (string) $s['topic']])), 'publishedOn' => $i['publishedOn']];
    }

    /** @param array<string,mixed> $i */
    private static function announce(array $i): void
    {
        $db = Db::get();
        $p = self::postFor($i);
        $key = 'circle:' . $i['seriesSlug'] . '/' . $i['slug'];
        $db->tx(function () use ($db, $i, $p, $key): void {
            $fresh = $db->one('SELECT status FROM circle_issues WHERE id = ?', [$i['id']]);
            if (!$fresh || $fresh['status'] !== 'SCHEDULED') return; // already handled by another run or stopped by an admin
            $post = $db->one('SELECT id FROM feed_posts WHERE sourceKey = ?', [$key]);
            $now = Db::now();
            if (!$post) {
                $id = Db::uuid();
                $db->insert('feed_posts', ['id' => $id, 'kind' => 'CIRCLE_ISSUE', 'format' => 'NEWSLETTER', 'seriesId' => null, 'seriesSlug' => $i['seriesSlug'], 'circleIssueId' => $i['id'], 'category' => 'circle',
                    'title' => mb_substr($p['title'], 0, 200), 'body' => $p['body'], 'prompt' => 'Read it, then tell us what you think.', 'tags' => json_encode($p['tags']), 'ctaLabel' => $p['ctaLabel'], 'ctaUrl' => $p['ctaUrl'], 'coverUrl' => $p['coverUrl'],
                    'authorLabel' => $p['seriesName'], 'sourceKey' => $key, 'status' => 'PUBLISHED', 'publishedAt' => $now, 'scheduledFor' => null, 'evergreen' => 0, 'pinned' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
                $post = ['id' => $id];
            }
            $db->update('circle_issues', ['status' => 'ANNOUNCED', 'postId' => $post['id'], 'lastError' => null, 'holdReason' => null, 'updatedAt' => $now], ['id' => $i['id']]);
        });
        self::notifyFollowers($i, $p);
    }

    /** Only members who follow the series (and have not turned Circle alerts off) get a notification; everyone else discovers it in the feed. */
    private static function notifyFollowers(array $i, array $p): void
    {
        $db = Db::get();
        if ($db->val('SELECT notifiedAt FROM circle_issues WHERE id = ?', [$i['id']]) !== null) return;
        $db->exec('UPDATE circle_issues SET notifiedAt = ? WHERE id = ?', [Db::now(), $i['id']]);
        foreach ($db->all('SELECT f.userId FROM circle_follows f LEFT JOIN feed_prefs p ON p.userId = f.userId WHERE f.seriesSlug = ? AND COALESCE(p.circleAlerts, 1) = 1 LIMIT 1000', [$i['seriesSlug']]) as $f)
            Notify::to((string) $f['userId'], 'circle', 'New in ' . $p['seriesName'], $p['title'], '/circle/');
    }

    // ── public API ──
    /** @return array<string,mixed> */
    public static function seriesList(?string $userId): array
    {
        self::ensureSeries();
        $db = Db::get();
        $follows = $userId ? array_column($db->all('SELECT seriesSlug FROM circle_follows WHERE userId = ?', [$userId]), 'seriesSlug') : [];
        $out = [];
        foreach ($db->all('SELECT * FROM circle_series WHERE active = 1 ORDER BY position') as $s) {
            $visible = !(int) $s['adultsOnly'] || $userId !== null;
            $latest = $visible ? $db->one("SELECT id, title, publishedOn, issueUrl FROM circle_issues WHERE seriesSlug = ? AND status IN ('ANNOUNCED','ARCHIVED') ORDER BY COALESCE(publishedOn, discoveredAt) DESC LIMIT 1", [$s['slug']]) : null;
            $out[] = ['slug' => $s['slug'], 'kind' => $s['kind'], 'name' => $s['name'], 'tagline' => $s['tagline'], 'schedule' => $s['schedule'], 'author' => $s['author'], 'adultsOnly' => (bool) $s['adultsOnly'], 'accent' => $s['accent'],
                'seriesUrl' => $s['seriesUrl'], 'subscribeUrl' => $s['subscribeUrl'], 'issueCount' => $visible ? (int) $db->val("SELECT COUNT(*) FROM circle_issues WHERE seriesSlug = ? AND status IN ('ANNOUNCED','ARCHIVED')", [$s['slug']]) : null,
                'followers' => (int) $db->val('SELECT COUNT(*) FROM circle_follows WHERE seriesSlug = ?', [$s['slug']]), 'following' => in_array($s['slug'], $follows, true), 'locked' => !$visible, 'latest' => $latest ? ['id' => $latest['id'], 'title' => $latest['title'], 'publishedOn' => $latest['publishedOn']] : null];
        }
        return ['series' => $out, 'note' => 'Following a series here only adds it to your Zeitgeist Private alerts. It does not subscribe you to the email newsletter. Subscribing happens on zeitgeist.ng and is a separate choice.'];
    }

    /** @return array<string,mixed> */
    public static function issues(?string $userId, ?string $series, int $page = 1): array
    {
        $db = Db::get();
        $page = max(1, $page);
        $where = "WHERE i.status IN ('ANNOUNCED','ARCHIVED')"; $args = [];
        if ($series) { $where .= ' AND i.seriesSlug = ?'; $args[] = $series; }
        if (!$userId) $where .= ' AND s.adultsOnly = 0';
        $rows = $db->all("SELECT i.id, i.seriesSlug, i.slug, i.title, i.summary, i.coverUrl, i.issueUrl, i.publishedOn, i.status, i.postId, s.name AS seriesName, s.accent, s.adultsOnly
            FROM circle_issues i JOIN circle_series s ON s.slug = i.seriesSlug $where ORDER BY COALESCE(i.publishedOn, substr(i.discoveredAt, 1, 10)) DESC, i.discoveredAt DESC LIMIT 31 OFFSET " . (($page - 1) * 30), $args);
        return ['items' => array_map(fn ($r) => ['id' => $r['id'], 'series' => ['slug' => $r['seriesSlug'], 'name' => $r['seriesName'], 'accent' => $r['accent'], 'adultsOnly' => (bool) $r['adultsOnly']], 'title' => $r['title'], 'summary' => $r['summary'],
            'coverUrl' => $r['coverUrl'], 'url' => $r['issueUrl'], 'publishedOn' => $r['publishedOn'], 'postId' => $r['postId']], array_slice($rows, 0, 30)), 'hasMore' => count($rows) > 30];
    }

    /** @return array<string,mixed> */
    public static function follow(string $userId, string $slug, bool $on): array
    {
        self::ensureSeries();
        $db = Db::get();
        if (!$db->one('SELECT slug FROM circle_series WHERE slug = ? AND active = 1', [$slug])) throw new ApiError(404, 'NOT_FOUND', 'Series not found.');
        if ($on) {
            try { $db->insert('circle_follows', ['userId' => $userId, 'seriesSlug' => $slug, 'createdAt' => Db::now()]); Feed::event('FOLLOW', $userId, null, null, $slug); }
            catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; }
        } else $db->exec('DELETE FROM circle_follows WHERE userId = ? AND seriesSlug = ?', [$userId, $slug]);
        return ['following' => $on, 'followers' => (int) $db->val('SELECT COUNT(*) FROM circle_follows WHERE seriesSlug = ?', [$slug])];
    }

    /**
     * Records a click on "Read the Full Issue" / "Subscribe" and returns the destination (with campaign tags so zeitgeist.ng's own analytics can attribute it).
     * @return array<string,string>
     */
    public static function click(?string $userId, ?string $issueId, ?string $seriesSlug, string $kind): array
    {
        $db = Db::get();
        $utm = fn (string $u, string $c) => $u . (str_contains($u, '?') ? '&' : '?') . 'utm_source=zeitgeist_private&utm_medium=timeline&utm_campaign=' . rawurlencode($c);
        if ($kind === 'READ') {
            $i = $issueId ? $db->one("SELECT id, seriesSlug, issueUrl, postId FROM circle_issues WHERE id = ? AND status IN ('ANNOUNCED','ARCHIVED')", [$issueId]) : null;
            if (!$i) throw new ApiError(404, 'NOT_FOUND', 'Issue not found.');
            if ($i['postId']) $db->exec('UPDATE feed_posts SET clickCount = clickCount + 1 WHERE id = ?', [$i['postId']]);
            Feed::event('CLICK', $userId, $i['postId'], $i['id'], $i['seriesSlug']);
            return ['url' => $utm((string) $i['issueUrl'], (string) $i['seriesSlug'])];
        }
        $s = $seriesSlug ? $db->one('SELECT slug, subscribeUrl FROM circle_series WHERE slug = ? AND active = 1', [$seriesSlug]) : null;
        if (!$s) throw new ApiError(404, 'NOT_FOUND', 'Series not found.');
        Feed::event('SUBSCRIBE_CLICK', $userId, null, $issueId, $s['slug']);
        return ['url' => $utm((string) $s['subscribeUrl'], (string) $s['slug'])];
    }

    // ── admin ──
    /** @return array<string,mixed> */
    public static function adminOverview(): array
    {
        self::ensureSeries();
        $db = Db::get();
        $issues = $db->all("SELECT i.id, i.seriesSlug, i.slug, i.title, i.summary, i.publishedOn, i.status, i.holdReason, i.announceAfter, i.postId, i.attempts, i.lastError, i.issueUrl, i.coverUrl, i.discoveredAt, s.name AS seriesName,
            (SELECT COUNT(*) FROM feed_events e WHERE e.issueId = i.id AND e.kind = 'CLICK') AS clicks FROM circle_issues i JOIN circle_series s ON s.slug = i.seriesSlug ORDER BY COALESCE(i.publishedOn, substr(i.discoveredAt, 1, 10)) DESC, i.discoveredAt DESC LIMIT 100");
        $counts = []; foreach ($db->all('SELECT status, COUNT(*) n FROM circle_issues GROUP BY status') as $r) $counts[$r['status']] = (int) $r['n'];
        return ['series' => self::seriesList('admin')['series'], 'issues' => $issues, 'counts' => $counts, 'logs' => $db->all('SELECT * FROM circle_sync_log ORDER BY startedAt DESC LIMIT 15'),
            'settings' => ['automationPaused' => Feed::paused(), 'autoAnnounce' => (bool) Feed::setting('circle.auto_announce', true), 'requireApproval' => (bool) Feed::setting('circle.require_approval', false), 'lastSync' => Feed::setting('circle.last_sync')]];
    }

    /** @return array<string,mixed> */
    public static function preview(string $issueId): array
    {
        $i = Db::get()->one('SELECT * FROM circle_issues WHERE id = ?', [$issueId]);
        if (!$i) throw new ApiError(404, 'NOT_FOUND', 'Issue not found.');
        $p = self::postFor($i);
        return ['label' => 'From Zeitgeist Circle', 'seriesName' => $p['seriesName'], 'title' => $p['title'], 'body' => $p['body'], 'coverUrl' => $p['coverUrl'], 'publishedOn' => $p['publishedOn'], 'cta' => ['label' => $p['ctaLabel'], 'url' => $p['ctaUrl']], 'tags' => $p['tags'], 'status' => $i['status']];
    }

    /** @param array<string,mixed> $in @return array<string,mixed> */
    public static function adminAct(Auth $a, string $id, string $action, array $in = []): array
    {
        $db = Db::get();
        $i = $db->one('SELECT * FROM circle_issues WHERE id = ?', [$id]);
        if (!$i) throw new ApiError(404, 'NOT_FOUND', 'Issue not found.');
        $now = Db::now(); $set = ['updatedAt' => $now];
        switch ($action) {
            case 'edit':
                if (!in_array($i['status'], ['HELD', 'SCHEDULED', 'ARCHIVED', 'FAILED'], true)) throw new ApiError(409, 'INVALID_TRANSITION', 'An announced issue is edited on its post.');
                if (isset($in['title'])) { $t = trim((string) $in['title']); if ($t === '' || mb_strlen($t) > 240) throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid title.'); $set['title'] = $t; }
                if (isset($in['summary'])) { $t = trim((string) $in['summary']); if (mb_strlen($t) > 600) throw new ApiError(400, 'VALIDATION_FAILED', 'The introduction can be at most 600 characters.'); $set['summary'] = $t === '' ? null : $t; }
                break;
            case 'approve': // HELD / ARCHIVED / FAILED → scheduled (or "now")
                if (!in_array($i['status'], ['HELD', 'ARCHIVED', 'FAILED', 'SKIPPED'], true)) throw new ApiError(409, 'INVALID_TRANSITION', 'This issue cannot be approved from its current state.');
                if (trim((string) ($i['summary'] ?? '')) === '') throw new ApiError(409, 'NEEDS_INTRO', 'Add an introduction before announcing this issue.');
                $set += ['status' => 'SCHEDULED', 'holdReason' => null, 'attempts' => 0, 'lastError' => null, 'announceAfter' => !empty($in['now']) ? $now : self::nextSlot($db)];
                break;
            case 'reschedule':
                if ($i['status'] !== 'SCHEDULED') throw new ApiError(409, 'INVALID_TRANSITION', 'Only a scheduled announcement can be rescheduled.');
                $set['announceAfter'] = Feed::parseWhen((string) ($in['announceAfter'] ?? ''));
                break;
            case 'hold': case 'stop':
                if ($i['status'] === 'ANNOUNCED') { if ($i['postId']) $db->exec("UPDATE feed_posts SET status = 'PAUSED', updatedAt = ? WHERE id = ? AND status = 'PUBLISHED'", [$now, $i['postId']]); $set += ['status' => 'HELD', 'holdReason' => 'Announcement stopped by an admin.']; }
                elseif (in_array($i['status'], ['SCHEDULED', 'DISCOVERED'], true)) $set += ['status' => 'HELD', 'holdReason' => 'Held by an admin.'];
                else throw new ApiError(409, 'INVALID_TRANSITION', 'This issue is not queued.');
                break;
            case 'skip':
                if ($i['status'] === 'ANNOUNCED') throw new ApiError(409, 'INVALID_TRANSITION', 'Stop the announcement first.');
                $set += ['status' => 'SKIPPED', 'holdReason' => 'Skipped by an admin.'];
                break;
            case 'retry':
                if (!in_array($i['status'], ['FAILED', 'SCHEDULED'], true)) throw new ApiError(409, 'INVALID_TRANSITION', 'Only failed or queued announcements can be retried.');
                $set += ['status' => 'SCHEDULED', 'attempts' => 0, 'lastError' => null, 'announceAfter' => $now];
                break;
            case 'resume': // an announcement that was stopped after publication
                if ($i['status'] !== 'HELD' || !$i['postId']) throw new ApiError(409, 'INVALID_TRANSITION', 'Nothing to resume.');
                $db->exec("UPDATE feed_posts SET status = 'PUBLISHED', updatedAt = ? WHERE id = ? AND status = 'PAUSED'", [$now, $i['postId']]);
                $set += ['status' => 'ANNOUNCED', 'holdReason' => null];
                break;
            default: throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown action.');
        }
        $db->update('circle_issues', $set, ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'circle.issue_' . $action, 'resourceType' => 'circle_issue', 'resourceId' => $id]);
        if ($action === 'retry') self::announceDue();
        return self::preview($id);
    }

    /** @return array<string,mixed> analytics for the admin dashboard */
    public static function stats(string $since): array
    {
        $db = Db::get();
        $n = fn (string $sql, array $p = []) => (int) $db->val($sql, $p);
        $announced = $n("SELECT COUNT(*) FROM circle_issues WHERE status = 'ANNOUNCED'");
        $reach = $n("SELECT COUNT(DISTINCT s.userId) FROM feed_seen s JOIN feed_posts p ON p.id = s.postId WHERE p.kind = 'CIRCLE_ISSUE'");
        $impressions = $n("SELECT COALESCE(SUM(viewCount),0) FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'");
        $clicks = $n("SELECT COUNT(*) FROM feed_events WHERE kind = 'CLICK' AND issueId IS NOT NULL AND createdAt >= ?", [$since]);
        $subs = $n("SELECT COUNT(*) FROM feed_events WHERE kind = 'SUBSCRIBE_CLICK' AND createdAt >= ?", [$since]);
        $perSeries = [];
        foreach ($db->all("SELECT s.slug, s.name,
              (SELECT COUNT(*) FROM circle_issues i WHERE i.seriesSlug = s.slug AND i.status = 'ANNOUNCED') AS announced,
              (SELECT COALESCE(SUM(p.viewCount),0) FROM feed_posts p WHERE p.seriesSlug = s.slug AND p.kind = 'CIRCLE_ISSUE') AS impressions,
              (SELECT COALESCE(SUM(p.reactionCount),0) FROM feed_posts p WHERE p.seriesSlug = s.slug AND p.kind = 'CIRCLE_ISSUE') AS reactions,
              (SELECT COALESCE(SUM(p.commentCount),0) FROM feed_posts p WHERE p.seriesSlug = s.slug AND p.kind = 'CIRCLE_ISSUE') AS comments,
              (SELECT COUNT(*) FROM feed_events e WHERE e.seriesSlug = s.slug AND e.kind = 'CLICK') AS clicks,
              (SELECT COUNT(*) FROM feed_events e WHERE e.seriesSlug = s.slug AND e.kind = 'SUBSCRIBE_CLICK') AS subscribeClicks,
              (SELECT COUNT(*) FROM circle_follows f WHERE f.seriesSlug = s.slug) AS followers
            FROM circle_series s ORDER BY s.position") as $r)
            $perSeries[] = ['slug' => $r['slug'], 'name' => $r['name'], 'announced' => (int) $r['announced'], 'impressions' => (int) $r['impressions'], 'reactions' => (int) $r['reactions'], 'comments' => (int) $r['comments'],
                'clicks' => (int) $r['clicks'], 'subscribeClicks' => (int) $r['subscribeClicks'], 'followers' => (int) $r['followers']];
        return ['announcedIssues' => $announced, 'reach' => $reach, 'impressions' => $impressions, 'clicks30d' => $clicks, 'subscribeClicks30d' => $subs,
            'clickThroughPercent' => $impressions > 0 ? round(100 * $clicks / $impressions, 1) : null, 'perSeries' => $perSeries,
            'queue' => ['scheduled' => $n("SELECT COUNT(*) FROM circle_issues WHERE status = 'SCHEDULED'"), 'held' => $n("SELECT COUNT(*) FROM circle_issues WHERE status = 'HELD'"), 'failed' => $n("SELECT COUNT(*) FROM circle_issues WHERE status = 'FAILED'")],
            'conversionNote' => 'Subscriptions are confirmed on zeitgeist.ng, which this platform cannot see. "Subscribe clicks" is the closest measure available until Circle reports confirmed sign-ups back.'];
    }
}
