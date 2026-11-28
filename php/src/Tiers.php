<?php
declare(strict_types=1);
namespace Zg;

final class Tiers
{
    private const MAX_ACTIVE = 5, MIN_KOBO = 50_000, MAX_KOBO = 100_000_000;

    /** @param array<string,mixed> $t @return array<string,mixed> */
    private static function shape(array $t): array
    {
        return ['id' => $t['id'], 'name' => $t['name'], 'description' => $t['description'], 'benefits' => json_decode((string) $t['benefits'], true), 'rank' => (int) $t['tierRank'],
            'monthlyPriceKobo' => (int) $t['monthlyPriceKobo'], 'annualPriceKobo' => $t['annualPriceKobo'] === null ? null : (int) $t['annualPriceKobo'], 'isActive' => (bool) $t['isActive']];
    }
    /** @return array<string,mixed> */
    public static function approvedCreator(string $userId, string $msg = 'Only approved creators can offer memberships.'): array
    {
        $a = Db::get()->one('SELECT * FROM creator_accounts WHERE userId = ?', [$userId]);
        if (!$a || $a['status'] !== 'APPROVED') throw new ApiError(403, 'CREATOR_NOT_APPROVED', $msg);
        return $a;
    }
    /** @return array<int,string> */
    private static function benefits(Request $q): array
    {
        $out = [];
        foreach ((array) ($q->body['benefits'] ?? []) as $b) {
            if (!is_string($b)) throw new ApiError(400, 'VALIDATION_FAILED', 'benefits must be text.');
            if (trim($b) !== '') { if (mb_strlen($b) > 100) throw new ApiError(400, 'VALIDATION_FAILED', 'A benefit can be at most 100 characters.'); $out[] = trim($b); }
        }
        return array_slice($out, 0, 8);
    }

    /** @return array<string,mixed> */
    public static function create(Auth $a, Request $q): array
    {
        $acct = self::approvedCreator($a->userId);
        $db = Db::get();
        if ((int) $db->val('SELECT COUNT(*) FROM membership_tiers WHERE creatorAccountId = ? AND isActive = 1', [$acct['id']]) >= self::MAX_ACTIVE) throw new ApiError(409, 'TIER_LIMIT', 'You can have at most ' . self::MAX_ACTIVE . ' active tiers.');
        $id = Db::uuid(); $now = Db::now();
        $annual = $q->int('annualPriceKobo', self::MIN_KOBO, self::MAX_KOBO * 12, false);
        $row = ['id' => $id, 'creatorAccountId' => $acct['id'], 'name' => trim((string) $q->str('name', 2, 40)), 'description' => (string) ($q->str('description', 0, 300, false) ?? ''), 'benefits' => json_encode(self::benefits($q)),
            'tierRank' => $q->int('rank', 1, 10), 'monthlyPriceKobo' => $q->int('monthlyPriceKobo', self::MIN_KOBO, self::MAX_KOBO), 'annualPriceKobo' => $annual, 'currency' => 'NGN', 'isActive' => 1, 'createdAt' => $now, 'updatedAt' => $now];
        try { $db->insert('membership_tiers', $row); } catch (\PDOException $e) { if ($db->isDuplicate($e)) throw new ApiError(409, 'TIER_NAME_TAKEN', 'You already have a tier with that name.'); throw $e; }
        Audit::record(['actorUserId' => $a->userId, 'action' => 'tier.created', 'resourceType' => 'membership_tier', 'resourceId' => $id]);
        return self::shape($row);
    }

    /** @return array<string,mixed> */
    public static function update(Auth $a, string $id, Request $q): array
    {
        $acct = self::approvedCreator($a->userId);
        $db = Db::get();
        $t = $db->one('SELECT * FROM membership_tiers WHERE id = ?', [$id]);
        if (!$t || $t['creatorAccountId'] !== $acct['id']) throw new ApiError(404, 'NOT_FOUND', 'Tier not found.');
        $set = [];
        if (($v = $q->str('name', 2, 40, false)) !== null) $set['name'] = trim($v);
        if (array_key_exists('description', $q->body)) $set['description'] = (string) ($q->str('description', 0, 300, false) ?? '');
        if (array_key_exists('benefits', $q->body)) $set['benefits'] = json_encode(self::benefits($q));
        if (($v = $q->int('rank', 1, 10, false)) !== null) $set['tierRank'] = $v;
        if (($v = $q->int('monthlyPriceKobo', self::MIN_KOBO, self::MAX_KOBO, false)) !== null) $set['monthlyPriceKobo'] = $v;
        if (($v = $q->int('annualPriceKobo', self::MIN_KOBO, self::MAX_KOBO * 12, false)) !== null) $set['annualPriceKobo'] = $v;
        if (($v = $q->bool('isActive', false)) !== null) $set['isActive'] = $v ? 1 : 0;
        if (($set['isActive'] ?? null) === 1 && !$t['isActive'] && (int) $db->val('SELECT COUNT(*) FROM membership_tiers WHERE creatorAccountId = ? AND isActive = 1', [$acct['id']]) >= self::MAX_ACTIVE)
            throw new ApiError(409, 'TIER_LIMIT', 'You can have at most ' . self::MAX_ACTIVE . ' active tiers.');
        if (!$set) throw new ApiError(400, 'NOTHING_TO_UPDATE', 'Nothing to change.');
        // Existing subscriptions keep the price they signed up at (subscriptions.priceKobo is a snapshot); a change shows at renewal.
        try { $db->update('membership_tiers', $set + ['updatedAt' => Db::now()], ['id' => $id]); } catch (\PDOException $e) { if ($db->isDuplicate($e)) throw new ApiError(409, 'TIER_NAME_TAKEN', 'You already have a tier with that name.'); throw $e; }
        Audit::record(['actorUserId' => $a->userId, 'action' => 'tier.updated', 'resourceType' => 'membership_tier', 'resourceId' => $id, 'metadata' => ['fields' => array_keys($set)]]);
        return self::shape($db->one('SELECT * FROM membership_tiers WHERE id = ?', [$id]));
    }

    /** @return array<int,array<string,mixed>> */
    public static function mine(Auth $a): array
    {
        $acct = self::approvedCreator($a->userId);
        return array_map([self::class, 'shape'], Db::get()->all('SELECT * FROM membership_tiers WHERE creatorAccountId = ? ORDER BY tierRank ASC', [$acct['id']]));
    }

    /** @return array<int,array<string,mixed>> */
    public static function publicFor(string $username): array
    {
        $p = Db::get()->one('SELECT p.creatorAccountId, a.status FROM creator_profiles p JOIN creator_accounts a ON a.id = p.creatorAccountId WHERE p.username = ?', [mb_strtolower($username)]);
        if (!$p || $p['status'] !== 'APPROVED') throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        return array_map([self::class, 'shape'], Db::get()->all('SELECT * FROM membership_tiers WHERE creatorAccountId = ? AND isActive = 1 ORDER BY tierRank ASC', [$p['creatorAccountId']]));
    }
}
