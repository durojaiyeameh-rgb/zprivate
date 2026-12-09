<?php
declare(strict_types=1);
namespace Zg;

/** Members follow approved creators. Following is free and visible only as a count; it is also what can earn an inviter a referral bonus. */
final class Follows
{
    /** @return array{following:bool,followerCount:int} */
    public static function follow(Auth $a, string $username): array
    {
        Qa::assertNotSynthetic($a->userId, 'following creators');
        $db = Db::get();
        $c = self::creator($username);
        if ($c['userId'] === $a->userId) throw new ApiError(409, 'OWN_PAGE', 'You can’t follow your own page.');
        if ($db->one('SELECT blockerId FROM user_blocks WHERE blockerId = ? AND blockedId = ?', [$c['userId'], $a->userId])) throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        try { $db->insert('follows', ['id' => Db::uuid(), 'followerId' => $a->userId, 'creatorAccountId' => $c['id'], 'createdAt' => Db::now()]); }
        catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; }
        $n = self::recount($c['id']);
        Referrals::onFollow($a->userId, $c['id']);
        return ['following' => true, 'followerCount' => $n];
    }

    /** @return array{following:bool,followerCount:int} */
    public static function unfollow(Auth $a, string $username): array
    {
        $c = self::creator($username);
        Db::get()->exec('DELETE FROM follows WHERE followerId = ? AND creatorAccountId = ?', [$a->userId, $c['id']]);
        return ['following' => false, 'followerCount' => self::recount($c['id'])];
    }

    /** @return array<string,array<int,string>> */
    public static function mine(string $userId): array
    {
        $rows = Db::get()->all("SELECT p.username FROM follows f JOIN creator_profiles p ON p.creatorAccountId = f.creatorAccountId JOIN creator_accounts a ON a.id = f.creatorAccountId WHERE f.followerId = ? AND a.status = 'APPROVED' ORDER BY f.createdAt DESC LIMIT 500", [$userId]);
        return ['usernames' => array_column($rows, 'username')];
    }

    /** @return array{id:string,userId:string} */
    private static function creator(string $username): array
    {
        $u = mb_strtolower(trim($username));
        if (!preg_match('/^[a-z0-9_]{3,30}$/', $u)) throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        $r = Db::get()->one("SELECT a.id, a.userId FROM creator_profiles p JOIN creator_accounts a ON a.id = p.creatorAccountId WHERE p.username = ? AND a.status = 'APPROVED'", [$u]);
        if (!$r) throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        return ['id' => (string) $r['id'], 'userId' => (string) $r['userId']];
    }

    private static function recount(string $creatorAccountId): int
    {
        $db = Db::get();
        $n = (int) $db->val('SELECT COUNT(*) FROM follows WHERE creatorAccountId = ?', [$creatorAccountId]);
        $db->exec('UPDATE creator_profiles SET followerCount = ? WHERE creatorAccountId = ?', [$n, $creatorAccountId]);
        return $n;
    }
}
