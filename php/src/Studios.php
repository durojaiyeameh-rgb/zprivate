<?php
declare(strict_types=1);
namespace Zg;

final class Studios
{
    private const RESERVED = ['admin', 'api', 'studio', 'studios', 'support', 'zeitgeist', 'help', 'login', 'new'];

    /** @return array<string,string> */
    public static function create(Auth $a, Request $q): array
    {
        Auth::assertLegalPublished();
        $c = Config::get();
        if (!$q->bool('acceptStudioAgreement')) throw new ApiError(400, 'AGREEMENT_REQUIRED', 'Please accept the Studio Agreement.');
        $name = trim((string) $q->str('name', 2, 100));
        $slug = (string) $q->str('slug', 3, 40);
        if (!preg_match('/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/', $slug) || in_array($slug, self::RESERVED, true)) throw new ApiError(400, 'SLUG_UNAVAILABLE', 'That studio address is not available.');
        Users::requireActive($a->userId);
        $db = Db::get(); $id = Db::uuid(); $now = Db::now();
        try {
            $db->tx(function () use ($db, $id, $name, $slug, $now, $a, $c, $q): void {
                $db->insert('studios', ['id' => $id, 'slug' => $slug, 'name' => $name, 'status' => 'PENDING_VERIFICATION', 'createdAt' => $now, 'updatedAt' => $now]);
                $db->insert('studio_members', ['id' => Db::uuid(), 'studioId' => $id, 'userId' => $a->userId, 'role' => 'OWNER', 'permissions' => json_encode(Permissions::STUDIO_GRANTABLE), 'createdAt' => $now]);
                Users::addRole($a->userId, 'STUDIO');
                Users::consent($a->userId, 'STUDIO_AGREEMENT', $c->str('TERMS_VERSION'), null, $q->ipHash());
            });
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) throw new ApiError(409, 'SLUG_UNAVAILABLE', 'That studio address is not available.');
            throw $e;
        }
        Audit::record(['actorUserId' => $a->userId, 'action' => 'studio.created', 'resourceType' => 'studio', 'resourceId' => $id]);
        return ['studioId' => $id, 'status' => 'PENDING_VERIFICATION'];
    }

    /** Same response for "no such studio" and "not yours": no studio enumeration. @return array<string,mixed> */
    private static function requireOwner(string $userId, string $studioId): array
    {
        $db = Db::get();
        $m = $db->one('SELECT * FROM studio_members WHERE studioId = ? AND userId = ?', [$studioId, $userId]);
        if (!$m || $m['revokedAt'] !== null || $m['role'] !== 'OWNER') throw new ApiError(404, 'NOT_FOUND', 'Studio not found.');
        return $db->one('SELECT * FROM studios WHERE id = ?', [$studioId]) ?? throw new ApiError(404, 'NOT_FOUND', 'Studio not found.');
    }

    /** @return array<int,array<string,mixed>> */
    public static function mine(string $userId): array
    {
        return array_map(fn ($r) => ['id' => $r['id'], 'name' => $r['name'], 'slug' => $r['slug'], 'status' => $r['status'], 'role' => $r['role']],
            Db::get()->all('SELECT s.id, s.name, s.slug, s.status, m.role FROM studio_members m JOIN studios s ON s.id = m.studioId WHERE m.userId = ? AND m.revokedAt IS NULL', [$userId]));
    }

    /** @return array<string,string> */
    public static function submitBusiness(Auth $a, string $studioId, Request $q): array
    {
        $studio = self::requireOwner($a->userId, $studioId);
        if ($studio['status'] === 'ACTIVE') return ['status' => 'ALREADY_ACTIVE'];
        $name = trim((string) $q->str('registeredName', 2, 200)); $reg = trim((string) $q->str('registrationNumber', 2, 60));
        $db = Db::get(); $id = Db::uuid();
        $db->exec("UPDATE verification_records SET status = 'EXPIRED', updatedAt = ? WHERE studioId = ? AND kind = 'STUDIO_BUSINESS' AND status IN ('PENDING','NEEDS_REVIEW')", [Db::now(), $studioId]);
        $db->insert('verification_records', ['id' => $id, 'userId' => $a->userId, 'studioId' => $studioId, 'kind' => 'STUDIO_BUSINESS', 'provider' => 'manual', 'status' => 'NEEDS_REVIEW', 'outcome' => json_encode(['registeredName' => $name, 'registrationNumber' => $reg]), 'createdAt' => Db::now(), 'updatedAt' => Db::now()]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'studio.business_submitted', 'resourceType' => 'verification', 'resourceId' => $id]);
        return ['status' => 'NEEDS_REVIEW'];
    }

    /** @return array<string,string> */
    public static function inviteCreator(Auth $a, string $studioId, Request $q): array
    {
        $studio = self::requireOwner($a->userId, $studioId);
        if ($studio['status'] !== 'ACTIVE') throw new ApiError(409, 'STUDIO_NOT_ACTIVE', 'Your studio must be verified before you can invite creators.');
        $c = Config::get();
        $bps = (int) $q->int('studioShareBps', 0, 10_000);
        if ($bps > $c->int('STUDIO_MAX_SHARE_BPS')) throw new ApiError(400, 'SHARE_TOO_HIGH', "A studio's share cannot exceed " . intdiv($c->int('STUDIO_MAX_SHARE_BPS'), 100) . "% of the creator's net revenue.");
        $db = Db::get();
        $p = $db->one("SELECT p.creatorAccountId, a.status, a.userId FROM creator_profiles p JOIN creator_accounts a ON a.id = p.creatorAccountId WHERE p.username = ?", [mb_strtolower(trim((string) $q->str('creatorUsername', 3, 30)))]);
        if (!$p || $p['status'] !== 'APPROVED') throw new ApiError(404, 'CREATOR_NOT_FOUND', 'No approved creator with that username.');
        if ($db->one("SELECT id FROM creator_studio_relationships WHERE studioId = ? AND creatorAccountId = ? AND status IN ('INVITED','ACTIVE')", [$studioId, $p['creatorAccountId']]))
            throw new ApiError(409, 'ALREADY_INVITED', 'This creator already has an open invitation or relationship with your studio.');
        $id = Db::uuid();
        $db->insert('creator_studio_relationships', ['id' => $id, 'creatorAccountId' => $p['creatorAccountId'], 'studioId' => $studioId, 'status' => 'INVITED', 'grantedPermissions' => '[]', 'studioShareBps' => $bps, 'invitedAt' => Db::now()]);
        $cu = $db->one('SELECT email FROM users WHERE id = ?', [$p['userId']]);
        if ($cu) Mailer::send($cu['email'], 'studio-invitation', ['studioName' => $studio['name'], 'url' => $c->str('PUBLIC_WEB_URL') . '/studio/apply/']);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'studio.creator_invited', 'resourceType' => 'studio_relationship', 'resourceId' => $id, 'metadata' => ['studioShareBps' => $bps]]);
        return ['invitationId' => $id];
    }

    /** @return array<string,mixed> */
    private static function myCreatorAccount(string $userId): array
    {
        return Db::get()->one('SELECT * FROM creator_accounts WHERE userId = ?', [$userId]) ?? throw new ApiError(404, 'NOT_FOUND', 'Not found.');
    }

    /** @return array<int,array<string,mixed>> */
    public static function myInvitations(string $userId): array
    {
        $acct = self::myCreatorAccount($userId);
        return array_map(fn ($r) => ['id' => $r['id'], 'studioName' => $r['name'], 'studioSlug' => $r['slug'], 'status' => $r['status'], 'studioShareBps' => (int) $r['studioShareBps'], 'grantedPermissions' => json_decode((string) $r['grantedPermissions'], true), 'invitedAt' => $r['invitedAt']],
            Db::get()->all('SELECT r.*, s.name, s.slug FROM creator_studio_relationships r JOIN studios s ON s.id = r.studioId WHERE r.creatorAccountId = ? ORDER BY r.invitedAt DESC', [$acct['id']]));
    }

    /** @return array<string,string> */
    public static function respond(Auth $a, string $id, Request $q): array
    {
        $acct = self::myCreatorAccount($a->userId);
        $db = Db::get();
        $rel = $db->one('SELECT * FROM creator_studio_relationships WHERE id = ?', [$id]);
        if (!$rel || $rel['creatorAccountId'] !== $acct['id']) throw new ApiError(404, 'NOT_FOUND', 'Invitation not found.');
        if ($rel['status'] !== 'INVITED') throw new ApiError(409, 'INVALID_STATE', 'This invitation has already been answered.');
        if (!$q->bool('accept')) {
            $db->update('creator_studio_relationships', ['status' => 'DECLINED', 'respondedAt' => Db::now()], ['id' => $id]);
            Audit::record(['actorUserId' => $a->userId, 'action' => 'studio.invitation_declined', 'resourceType' => 'studio_relationship', 'resourceId' => $id]);
            return ['status' => 'DECLINED'];
        }
        $grants = array_values(array_unique(array_filter((array) ($q->body['grantedPermissions'] ?? []), 'is_string')));
        $bad = array_values(array_diff($grants, Permissions::STUDIO_GRANTABLE));
        if ($bad) throw new ApiError(400, 'INVALID_GRANT', 'These permissions cannot be granted: ' . implode(', ', $bad) . '.');
        $c = Config::get();
        $db->tx(function () use ($db, $id, $grants, $c, $rel, $a): void {
            $db->update('creator_studio_relationships', ['status' => 'ACTIVE', 'respondedAt' => Db::now(), 'grantedPermissions' => json_encode($grants), 'agreementVersion' => $c->str('TERMS_VERSION')], ['id' => $id]);
            Users::consent($a->userId, 'REVENUE_SHARE_AGREEMENT', $c->str('TERMS_VERSION') . ':' . $rel['studioShareBps'] . 'bps', $id);
        });
        Audit::record(['actorUserId' => $a->userId, 'action' => 'studio.invitation_accepted', 'resourceType' => 'studio_relationship', 'resourceId' => $id, 'metadata' => ['grants' => $grants, 'studioShareBps' => (int) $rel['studioShareBps']]]);
        return ['status' => 'ACTIVE'];
    }

    /** Either party can end the relationship at any time; grants are wiped immediately. @return array<string,string> */
    public static function revoke(Auth $a, string $id): array
    {
        $db = Db::get();
        $rel = $db->one('SELECT r.*, c.userId AS creatorUserId FROM creator_studio_relationships r JOIN creator_accounts c ON c.id = r.creatorAccountId WHERE r.id = ?', [$id]);
        $isCreator = $rel && $rel['creatorUserId'] === $a->userId;
        $m = $rel ? $db->one('SELECT role, revokedAt FROM studio_members WHERE studioId = ? AND userId = ?', [$rel['studioId'], $a->userId]) : null;
        $isOwner = $m && $m['revokedAt'] === null && $m['role'] === 'OWNER';
        if (!$rel || (!$isCreator && !$isOwner)) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
        if (!in_array($rel['status'], ['ACTIVE', 'INVITED'], true)) throw new ApiError(409, 'INVALID_STATE', 'This relationship has already ended.');
        $db->update('creator_studio_relationships', ['status' => 'REVOKED', 'revokedAt' => Db::now(), 'revokedByUserId' => $a->userId, 'grantedPermissions' => '[]'], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'studio.relationship_revoked', 'resourceType' => 'studio_relationship', 'resourceId' => $id, 'metadata' => ['by' => $isCreator ? 'creator' : 'studio']]);
        return ['status' => 'REVOKED'];
    }
}
