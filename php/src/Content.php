<?php
declare(strict_types=1);
namespace Zg;

final class Content
{
    private const EDITABLE = ['DRAFT', 'CHANGES_REQUESTED'];
    private const TYPES = ['PHOTO', 'GALLERY', 'VIDEO', 'AUDIO', 'TEXT'];
    private const CLASSES = ['GENERAL', 'SUGGESTIVE', 'SENSUAL', 'EXPLICIT'];
    private const MEDIA_FOR = ['PHOTO' => ['IMAGE'], 'GALLERY' => ['IMAGE'], 'VIDEO' => ['VIDEO'], 'AUDIO' => ['AUDIO'], 'TEXT' => []];

    /** @param array<string,mixed> $c @return array<string,mixed> */
    private static function shape(array $c): array
    {
        return ['id' => $c['id'], 'type' => $c['type'], 'title' => $c['title'], 'body' => $c['body'], 'classification' => $c['classification'], 'status' => $c['status'], 'tags' => json_decode((string) $c['tags'], true),
            'priceKobo' => $c['priceKobo'] === null ? null : (int) $c['priceKobo'], 'rightsComplete' => (bool) $c['rightsComplete'], 'publishedAt' => $c['publishedAt'], 'takedownReason' => $c['status'] === 'TAKEN_DOWN' ? $c['takedownReason'] : null];
    }
    /** @return array<int,string> */
    private static function tags(Request $q): array
    {
        $t = [];
        foreach ((array) ($q->body['tags'] ?? []) as $x) {
            if (!is_string($x)) throw new ApiError(400, 'VALIDATION_FAILED', 'tags must be text.');
            $x = mb_strtolower(trim($x));
            if ($x !== '') { if (mb_strlen($x) > 24) throw new ApiError(400, 'VALIDATION_FAILED', 'A tag can be at most 24 characters.'); $t[$x] = true; }
        }
        return array_slice(array_keys($t), 0, 8);
    }
    /** @return array{0:array<string,mixed>,1:array<string,mixed>} */
    private static function own(string $userId, string $id): array
    {
        $acct = Tiers::approvedCreator($userId, 'Only approved creators can publish.');
        $c = Db::get()->one('SELECT * FROM content WHERE id = ?', [$id]);
        if (!$c || $c['creatorAccountId'] !== $acct['id']) throw new ApiError(404, 'NOT_FOUND', 'Content not found.');
        return [$acct, $c];
    }
    private static function editable(array $c, string $msg = 'This content can no longer be edited.'): void
    {
        if (!in_array($c['status'], self::EDITABLE, true)) throw new ApiError(409, 'NOT_EDITABLE', $msg);
    }

    /** @return array<string,mixed> */
    public static function create(Auth $a, Request $q): array
    {
        $acct = Tiers::approvedCreator($a->userId, 'Only approved creators can publish.');
        $type = (string) $q->enum('type', self::TYPES); $cls = (string) $q->enum('classification', self::CLASSES);
        Gates::assertClassification($cls); // fail-closed gate
        $id = Db::uuid(); $now = Db::now();
        $row = ['id' => $id, 'creatorAccountId' => $acct['id'], 'authoredByUserId' => $a->userId, 'type' => $type, 'title' => trim((string) $q->str('title', 1, 120)), 'body' => $q->str('body', 0, 5000, false),
            'classification' => $cls, 'status' => 'DRAFT', 'tags' => json_encode(self::tags($q)), 'currency' => 'NGN', 'rightsComplete' => 0, 'viewCount' => 0, 'createdAt' => $now, 'updatedAt' => $now];
        Db::get()->insert('content', $row);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'content.created', 'resourceType' => 'content', 'resourceId' => $id, 'metadata' => ['classification' => $cls]]);
        return self::shape($row + ['priceKobo' => null, 'publishedAt' => null, 'takedownReason' => null]);
    }

    /** @return array<string,mixed> */
    public static function update(Auth $a, string $id, Request $q): array
    {
        [, $c] = self::own($a->userId, $id); self::editable($c);
        $set = [];
        if (($v = $q->str('title', 1, 120, false)) !== null) $set['title'] = trim($v);
        if (array_key_exists('body', $q->body)) $set['body'] = $q->str('body', 0, 5000, false);
        if (array_key_exists('tags', $q->body)) $set['tags'] = json_encode(self::tags($q));
        if (($cls = $q->enum('classification', self::CLASSES, false)) !== null && $cls !== $c['classification']) {
            Gates::assertClassification($cls);
            $set['classification'] = $cls;
            $set['rightsComplete'] = 0; // changing the classification invalidates the rights declaration made for the old one
            if ($cls !== 'GENERAL') Db::get()->exec("DELETE FROM content_access_rules WHERE contentId = ? AND kind = 'PUBLIC_PREVIEW'", [$id]);
        }
        if ($set) Db::get()->update('content', $set + ['updatedAt' => Db::now()], ['id' => $id]);
        return self::shape(Db::get()->one('SELECT * FROM content WHERE id = ?', [$id]));
    }

    /** @return array<string,int> */
    public static function setAccess(Auth $a, string $id, Request $q): array
    {
        [$acct, $c] = self::own($a->userId, $id); self::editable($c);
        $rules = (array) ($q->body['rules'] ?? []);
        if (!$rules || count($rules) > 6) throw new ApiError(400, 'RULES_REQUIRED', 'Choose who can view this.');
        $price = $q->int('priceKobo', 10_000, 1_000_000_000, false); // minimum ₦100
        $kinds = [];
        foreach ($rules as $r) {
            if (!is_array($r) || !in_array($r['kind'] ?? null, ['PUBLIC_PREVIEW', 'FOLLOWERS', 'TIER', 'PURCHASE'], true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown access rule.');
            $kinds[] = $r['kind'];
        }
        $hasPurchase = in_array('PURCHASE', $kinds, true);
        if ($hasPurchase && !$price) throw new ApiError(400, 'PRICE_REQUIRED', 'Set a price for one-off purchase.');
        if (!$hasPurchase && $price) throw new ApiError(400, 'PRICE_NOT_ALLOWED', 'A price only applies to one-off purchase.');
        if ($c['classification'] !== 'GENERAL' && in_array('PUBLIC_PREVIEW', $kinds, true)) throw new ApiError(400, 'NO_PUBLIC_PREVIEW', 'Restricted content cannot have a public preview.');
        $db = Db::get();
        foreach ($rules as $r) {
            if ($r['kind'] !== 'TIER') continue;
            $t = isset($r['tierId']) && is_string($r['tierId']) ? $db->one('SELECT creatorAccountId FROM membership_tiers WHERE id = ?', [$r['tierId']]) : null;
            if (!$t || $t['creatorAccountId'] !== $acct['id']) throw new ApiError(400, 'INVALID_TIER', 'Choose one of your own tiers.');
        }
        $db->tx(function () use ($db, $id, $rules, $hasPurchase, $price): void {
            $db->exec('DELETE FROM content_access_rules WHERE contentId = ?', [$id]);
            foreach ($rules as $r) $db->insert('content_access_rules', ['id' => Db::uuid(), 'contentId' => $id, 'kind' => $r['kind'], 'tierId' => $r['kind'] === 'TIER' ? $r['tierId'] : null, 'createdAt' => Db::now()]);
            $db->update('content', ['priceKobo' => $hasPurchase ? $price : null, 'updatedAt' => Db::now()], ['id' => $id]);
        });
        return ['rules' => count($rules)];
    }

    /** @return array<string,bool> */
    public static function declareRights(Auth $a, string $id, Request $q): array
    {
        [, $c] = self::own($a->userId, $id); self::editable($c);
        if (!$q->bool('ownsRights') || !$q->bool('allParticipantsAdultAndConsented'))
            throw new ApiError(400, 'DECLARATION_REQUIRED', 'You must confirm you own the rights and that everyone shown is an adult who consented.');
        $db = Db::get();
        $n = (int) $db->val("SELECT COUNT(*) FROM consent_records WHERE subjectUserId = ? AND kind = 'CONTENT_RIGHTS_DECLARATION' AND contentId = ?", [$a->userId, $id]);
        $db->tx(function () use ($db, $a, $id, $n, $q): void {
            $db->insert('consent_records', ['id' => Db::uuid(), 'subjectUserId' => $a->userId, 'kind' => 'CONTENT_RIGHTS_DECLARATION', 'documentVersion' => Config::get()->str('TERMS_VERSION'), 'version' => $n + 1, 'contentId' => $id, 'grantedAt' => Db::now(), 'ipHash' => $q->ipHash()]);
            $db->update('content', ['rightsComplete' => 1, 'updatedAt' => Db::now()], ['id' => $id]);
        });
        Audit::record(['actorUserId' => $a->userId, 'action' => 'content.rights_declared', 'resourceType' => 'content', 'resourceId' => $id]);
        return ['rightsComplete' => true];
    }

    /** @return array<string,bool> */
    public static function attachMedia(Auth $a, string $id, string $assetId): array
    {
        [$acct, $c] = self::own($a->userId, $id); self::editable($c);
        $db = Db::get();
        $m = $db->one('SELECT * FROM media_assets WHERE id = ?', [$assetId]);
        if (!$m || $m['creatorAccountId'] !== $acct['id']) throw new ApiError(404, 'NOT_FOUND', 'Media not found.');
        if (!in_array($m['kind'], self::MEDIA_FOR[$c['type']], true)) throw new ApiError(400, 'WRONG_MEDIA', 'A ' . strtolower($c['type']) . ' post cannot use that file.');
        $n = (int) $db->val('SELECT COUNT(*) FROM media_assets WHERE contentId = ?', [$id]);
        if ($c['type'] !== 'GALLERY' && $n >= 1 && $m['contentId'] !== $id) throw new ApiError(409, 'MEDIA_LIMIT', 'This post already has its media.');
        $db->update('media_assets', ['contentId' => $id, 'sortOrder' => $n, 'updatedAt' => Db::now()], ['id' => $assetId]);
        return ['attached' => true];
    }

    /** @return array<string,string> */
    public static function submit(Auth $a, string $id): array
    {
        [, $c] = self::own($a->userId, $id); self::editable($c, 'This content has already been submitted.');
        Gates::assertClassification($c['classification']);
        if (!$c['rightsComplete']) throw new ApiError(400, 'RIGHTS_REQUIRED', 'Complete the rights and consent declaration first.');
        $db = Db::get();
        if (!(int) $db->val('SELECT COUNT(*) FROM content_access_rules WHERE contentId = ?', [$id])) throw new ApiError(400, 'RULES_REQUIRED', 'Choose who can view this.');
        $media = $db->all('SELECT processingStatus FROM media_assets WHERE contentId = ?', [$id]);
        if ($c['type'] === 'TEXT' ? !$c['body'] : !$media) throw new ApiError(400, 'CONTENT_EMPTY', $c['type'] === 'TEXT' ? 'Add some text.' : 'Attach your media.');
        foreach ($media as $m) if ($m['processingStatus'] !== 'READY') throw new ApiError(409, 'MEDIA_NOT_READY', 'Your media is still being checked. Try again shortly.');
        $db->update('content', ['status' => 'PENDING_MODERATION', 'updatedAt' => Db::now()], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'content.submitted', 'resourceType' => 'content', 'resourceId' => $id]);
        return ['status' => 'PENDING_MODERATION'];
    }

    /** @return array<string,string> */
    public static function archive(Auth $a, string $id): array
    {
        [, $c] = self::own($a->userId, $id);
        if ($c['status'] === 'TAKEN_DOWN') throw new ApiError(409, 'TAKEN_DOWN', 'This content was removed by moderation.');
        Db::get()->update('content', ['status' => 'ARCHIVED', 'archivedAt' => Db::now(), 'updatedAt' => Db::now()], ['id' => $id]);
        return ['status' => 'ARCHIVED'];
    }

    /** @return array<int,array<string,mixed>> */
    public static function mine(Auth $a): array
    {
        $acct = Tiers::approvedCreator($a->userId, 'Only approved creators can publish.');
        return array_map([self::class, 'shape'], Db::get()->all('SELECT * FROM content WHERE creatorAccountId = ? ORDER BY createdAt DESC LIMIT 100', [$acct['id']]));
    }

    // ── moderation ──
    /** @return array<int,array<string,mixed>> */
    public static function moderationQueue(): array
    {
        return array_map(fn ($r) => self::shape($r) + ['creatorAccountId' => $r['creatorAccountId']], Db::get()->all("SELECT * FROM content WHERE status = 'PENDING_MODERATION' ORDER BY updatedAt ASC LIMIT 100"));
    }

    /** @return array<string,string> */
    public static function decide(Auth $a, string $id, Request $q): array
    {
        $decision = (string) $q->enum('decision', ['APPROVE', 'REJECT', 'REQUEST_CHANGES']);
        $reason = $q->str('reason', 0, 500, false);
        $db = Db::get();
        $c = $db->one('SELECT * FROM content WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Content not found.');
        if ($c['status'] !== 'PENDING_MODERATION') throw new ApiError(409, 'INVALID_STATE', 'This content is not awaiting review.');
        $owner = $db->one('SELECT userId FROM creator_accounts WHERE id = ?', [$c['creatorAccountId']]);
        if ($owner && $owner['userId'] === $a->userId) throw new ApiError(403, 'SELF_REVIEW', 'You cannot review your own content.');
        if ($decision !== 'APPROVE' && trim((string) $reason) === '') throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required.');
        $set = [];
        if ($decision === 'APPROVE') {
            Gates::assertClassification($c['classification']); // re-check at publish time: gates may have closed since submission
            if (!$c['rightsComplete']) throw new ApiError(409, 'RIGHTS_REQUIRED', 'Rights declaration missing.');
            $scheduled = $c['scheduledAt'] !== null && Db::ts($c['scheduledAt']) > (int) (microtime(true) * 1000);
            $status = $scheduled ? 'SCHEDULED' : 'PUBLISHED';
            if (!$scheduled) $set['publishedAt'] = Db::now();
        } else $status = $decision === 'REJECT' ? 'REJECTED' : 'CHANGES_REQUESTED';
        $db->update('content', $set + ['status' => $status, 'updatedAt' => Db::now()], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'content.' . strtolower($decision), 'resourceType' => 'content', 'resourceId' => $id, 'metadata' => ['reason' => $reason !== null ? trim($reason) : null]]);
        if ($o = $db->one('SELECT ca.userId FROM creator_accounts ca WHERE ca.id = ?', [$c['creatorAccountId']])) Notify::to($o['userId'], 'content', $decision === 'APPROVE' ? 'Your content was approved' : 'Your content needs attention', $decision === 'APPROVE' ? '' : trim((string) $reason), '/studio/content');
        return ['status' => $status];
    }

    /** @return array<string,string> */
    public static function takedown(Auth $a, string $id, Request $q): array
    {
        $reason = trim((string) $q->str('reason', 10, 500));
        $db = Db::get();
        if (!$db->one('SELECT id FROM content WHERE id = ?', [$id])) throw new ApiError(404, 'NOT_FOUND', 'Content not found.');
        $db->update('content', ['status' => 'TAKEN_DOWN', 'takenDownAt' => Db::now(), 'takedownReason' => $reason, 'updatedAt' => Db::now()], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'content.taken_down', 'resourceType' => 'content', 'resourceId' => $id, 'metadata' => ['reason' => $reason]]);
        if ($o = $db->one('SELECT ca.userId FROM content c JOIN creator_accounts ca ON ca.id = c.creatorAccountId WHERE c.id = ?', [$id])) Notify::to($o['userId'], 'content', 'An item of yours was removed', $reason . ' You can appeal from your studio.', '/studio/content');
        return ['status' => 'TAKEN_DOWN'];
    }

    // ── access decision: the single point every delivery path calls ──
    /** @param array<string,mixed> $c @param array<int,array<string,mixed>> $rules @return string OWNER|GRANTED|LOCKED|AGE_REQUIRED|UNAVAILABLE */
    public static function decide_access(?string $userId, array $c, array $rules): string
    {
        $db = Db::get();
        if ($userId) { $o = $db->one('SELECT userId FROM creator_accounts WHERE id = ?', [$c['creatorAccountId']]); if ($o && $o['userId'] === $userId) return 'OWNER'; }
        if ($c['status'] !== 'PUBLISHED') return 'UNAVAILABLE';
        $kinds = array_column($rules, 'kind');
        if ($c['classification'] !== 'GENERAL') {
            if (!Gates::classificationAllowed(Gates::state(), $c['classification'])) return 'UNAVAILABLE';
            if (!$userId) return 'AGE_REQUIRED';
            $p = $db->one('SELECT ageAssuredAt FROM subscriber_profiles WHERE userId = ?', [$userId]);
            if (!$p || $p['ageAssuredAt'] === null) return 'AGE_REQUIRED';
        }
        $public = in_array('PUBLIC_PREVIEW', $kinds, true) && $c['classification'] === 'GENERAL';
        if (!$userId) return $public ? 'GRANTED' : 'LOCKED';
        if ($public) return 'GRANTED';
        $now = (int) (microtime(true) * 1000);
        $live = fn (array $e) => $e['revokedAt'] === null && Db::ts($e['validFrom']) <= $now && ($e['validUntil'] === null || Db::ts($e['validUntil']) > $now);
        foreach ($rules as $r) {
            if ($r['kind'] === 'FOLLOWERS' && $db->one('SELECT id FROM follows WHERE followerId = ? AND creatorAccountId = ?', [$userId, $c['creatorAccountId']])) return 'GRANTED';
            if ($r['kind'] === 'TIER' && $r['tierId']) {
                $need = $db->one('SELECT creatorAccountId, tierRank FROM membership_tiers WHERE id = ?', [$r['tierId']]);
                foreach ($db->all("SELECT * FROM entitlements WHERE userId = ? AND resourceType = 'CREATOR_TIER'", [$userId]) as $e) {
                    if (!$live($e)) continue;
                    if ($e['tierId'] === $r['tierId']) return 'GRANTED';
                    $held = $e['tierId'] ? $db->one('SELECT creatorAccountId, tierRank FROM membership_tiers WHERE id = ?', [$e['tierId']]) : null;
                    // A higher-ranked tier of the same creator includes everything in lower-ranked tiers.
                    if ($held && $need && $held['creatorAccountId'] === $need['creatorAccountId'] && (int) $held['tierRank'] >= (int) $need['tierRank']) return 'GRANTED';
                }
            }
            if ($r['kind'] === 'PURCHASE') {
                foreach ($db->all("SELECT * FROM entitlements WHERE userId = ? AND resourceType = 'CONTENT' AND contentId = ?", [$userId, $c['id']]) as $e) if ($live($e)) return 'GRANTED';
            }
        }
        return 'LOCKED';
    }

    // ── consumption ──
    /** Unauthenticated feed: published GENERAL items the creator chose to preview publicly. Metadata only, no media. @return array<int,array<string,mixed>> */
    public static function publicFeed(): array
    {
        $rows = Db::get()->all("SELECT c.id, c.type, c.title, c.publishedAt, p.username, p.displayName FROM content c
            JOIN creator_accounts a ON a.id = c.creatorAccountId AND a.status = 'APPROVED'
            JOIN creator_profiles p ON p.creatorAccountId = a.id
            WHERE c.status = 'PUBLISHED' AND c.classification = 'GENERAL'
              AND EXISTS (SELECT 1 FROM content_access_rules r WHERE r.contentId = c.id AND r.kind = 'PUBLIC_PREVIEW')
            ORDER BY c.publishedAt DESC LIMIT 50");
        return array_map(fn ($r) => ['id' => $r['id'], 'type' => $r['type'], 'title' => $r['title'], 'publishedAt' => $r['publishedAt'], 'creator' => ['username' => $r['username'], 'displayName' => $r['displayName']]], $rows);
    }

    /** @return array<string,mixed> */
    public static function view(?string $userId, string $id): array
    {
        $db = Db::get();
        $c = $db->one('SELECT * FROM content WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Content not found.');
        $rules = $db->all('SELECT kind, tierId FROM content_access_rules WHERE contentId = ?', [$id]);
        $d = self::decide_access($userId, $c, $rules);
        if ($d === 'UNAVAILABLE') throw new ApiError(404, 'NOT_FOUND', 'Content not found.'); // no existence leak
        $p = $db->one('SELECT p.username, p.displayName FROM creator_profiles p WHERE p.creatorAccountId = ?', [$c['creatorAccountId']]);
        $base = ['id' => $c['id'], 'type' => $c['type'], 'title' => $c['title'], 'classification' => $c['classification'], 'publishedAt' => $c['publishedAt'],
            'creator' => $p ? ['username' => $p['username'], 'displayName' => $p['displayName']] : null, 'access' => $d,
            'unlock' => $d === 'LOCKED' ? ['kinds' => array_column($rules, 'kind'), 'priceKobo' => $c['priceKobo'] === null ? null : (int) $c['priceKobo']] : null];
        if ($d === 'LOCKED' || $d === 'AGE_REQUIRED') return $base;
        $media = $db->all("SELECT * FROM media_assets WHERE contentId = ? AND processingStatus = 'READY' ORDER BY sortOrder ASC", [$id]);
        if ($d !== 'OWNER' && $userId) $db->exec('UPDATE content SET viewCount = viewCount + 1 WHERE id = ?', [$id]);
        return $base + ['body' => $c['body'], 'media' => array_map(fn ($m) => ['id' => $m['id'], 'kind' => $m['kind'], 'mimeType' => $m['mimeType'], 'url' => $userId ? Media::signUrl($m['id'], $userId) : null], $media)];
    }

    /** Called by the delivery endpoint: re-verifies access at the moment bytes are requested. */
    public static function authoriseMedia(string $userId, string $assetId): bool
    {
        $db = Db::get();
        $m = $db->one('SELECT contentId FROM media_assets WHERE id = ?', [$assetId]);
        if (!$m || !$m['contentId']) return false;
        $c = $db->one('SELECT * FROM content WHERE id = ?', [$m['contentId']]);
        if (!$c) return false;
        $d = self::decide_access($userId, $c, $db->all('SELECT kind, tierId FROM content_access_rules WHERE contentId = ?', [$c['id']]));
        return $d === 'OWNER' || $d === 'GRANTED';
    }
}
