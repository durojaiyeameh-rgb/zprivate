<?php
declare(strict_types=1);
namespace Zg;

/**
 * Private member↔creator messaging. A member may open a conversation only with a creator they hold an active membership with;
 * either side can then reply. Bodies are encrypted at rest. Staff can read a message ONLY when someone has reported it.
 */
final class Messaging
{
    private const MAX = 2000;

    private static function body(Request $q): string
    {
        $b = trim((string) $q->str('body', 1, self::MAX));
        if (preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f]/', $b)) throw new ApiError(400, 'VALIDATION_FAILED', 'That message contains unsupported characters.');
        return $b;
    }

    private static function blocked(string $a, string $b): bool
    {
        return (bool) Db::get()->one('SELECT 1 AS x FROM user_blocks WHERE (blockerId = ? AND blockedId = ?) OR (blockerId = ? AND blockedId = ?)', [$a, $b, $b, $a]);
    }

    /** @return array<string,mixed> */
    public static function start(Auth $a, Request $q): array
    {
        Users::requireActive($a->userId);
        $username = mb_strtolower(trim((string) $q->str('toUsername', 3, 30)));
        $db = Db::get();
        $c = $db->one("SELECT p.displayName, p.username, p.openMessages, ca.id AS accountId, ca.userId FROM creator_profiles p JOIN creator_accounts ca ON ca.id = p.creatorAccountId WHERE p.username = ? AND ca.status = 'APPROVED'", [$username]) ?? throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        if ($c['userId'] === $a->userId) throw new ApiError(400, 'VALIDATION_FAILED', 'You cannot message yourself.');
        if (!(int) $c['openMessages'] && !$db->one("SELECT 1 AS x FROM subscriptions WHERE subscriberId = ? AND creatorAccountId = ? AND status = 'ACTIVE'", [$a->userId, $c['accountId']]))
            throw new ApiError(403, 'MEMBERSHIP_REQUIRED', 'You can message creators you have an active membership with.');
        if (self::blocked($a->userId, $c['userId'])) throw new ApiError(403, 'BLOCKED', 'You cannot message this creator.');
        $body = self::body($q);
        $t = $db->one('SELECT id FROM message_threads WHERE memberId = ? AND creatorAccountId = ?', [$a->userId, $c['accountId']]);
        if (!$t) {
            $id = Db::uuid(); $now = Db::now();
            $db->insert('message_threads', ['id' => $id, 'memberId' => $a->userId, 'creatorUserId' => $c['userId'], 'creatorAccountId' => $c['accountId'], 'memberUnread' => 0, 'creatorUnread' => 0, 'createdAt' => $now, 'lastMessageAt' => $now]);
            $t = ['id' => $id];
        }
        return self::append($a, (string) $t['id'], $body);
    }

    /** @return array<string,mixed> */
    public static function reply(Auth $a, string $threadId, Request $q): array
    {
        Users::requireActive($a->userId);
        return self::append($a, $threadId, self::body($q));
    }

    /** @return array<string,mixed> */
    private static function append(Auth $a, string $threadId, string $body): array
    {
        $db = Db::get();
        $t = self::mine($a, $threadId);
        $other = $t['memberId'] === $a->userId ? $t['creatorUserId'] : $t['memberId'];
        if (self::blocked($a->userId, $other)) throw new ApiError(403, 'BLOCKED', 'You cannot send messages in this conversation.');
        $isMember = $t['memberId'] === $a->userId;
        $mid = Db::uuid(); $now = Db::now();
        $db->tx(function () use ($db, $mid, $threadId, $a, $body, $now, $isMember): void {
            $db->insert('messages', ['id' => $mid, 'threadId' => $threadId, 'senderId' => $a->userId, 'bodyEnc' => Crypto::encrypt($body, 'msg:' . $threadId), 'createdAt' => $now]);
            $col = $isMember ? 'creatorUnread' : 'memberUnread';
            $db->exec("UPDATE message_threads SET lastMessageAt = ?, $col = $col + 1 WHERE id = ?", [$now, $threadId]);
        });
        // Discreet: the notification never contains the message text or the sender's name.
        Notify::to($other, 'message', 'You have a new message', '', '/inbox?thread=' . $threadId);
        return ['id' => $mid, 'threadId' => $threadId];
    }

    /** @return array<string,mixed> */
    private static function mine(Auth $a, string $threadId): array
    {
        $t = Db::get()->one('SELECT * FROM message_threads WHERE id = ?', [$threadId]);
        if (!$t || ($t['memberId'] !== $a->userId && $t['creatorUserId'] !== $a->userId)) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
        return $t;
    }

    /** @return array<int,array<string,mixed>> */
    public static function threads(Auth $a): array
    {
        $db = Db::get();
        $rows = $db->all('SELECT * FROM message_threads WHERE memberId = ? OR creatorUserId = ? ORDER BY lastMessageAt DESC LIMIT 100', [$a->userId, $a->userId]);
        $out = [];
        foreach ($rows as $t) {
            $isMember = $t['memberId'] === $a->userId;
            if ($isMember) $who = $db->one('SELECT displayName, username FROM creator_profiles WHERE creatorAccountId = ?', [$t['creatorAccountId']]);
            else { $p = $db->one('SELECT displayName FROM subscriber_profiles WHERE userId = ?', [$t['memberId']]); $who = ['displayName' => $p['displayName'] ?? 'Member', 'username' => null]; }
            $out[] = ['id' => $t['id'], 'with' => ['displayName' => $who['displayName'] ?? 'Member', 'username' => $who['username'] ?? null, 'isCreator' => $isMember],
                'unread' => (int) ($isMember ? $t['memberUnread'] : $t['creatorUnread']), 'lastMessageAt' => $t['lastMessageAt']];
        }
        return $out;
    }

    /** @return array<string,mixed> */
    public static function read(Auth $a, string $threadId): array
    {
        $db = Db::get();
        $t = self::mine($a, $threadId);
        $isMember = $t['memberId'] === $a->userId;
        $rows = $db->all('SELECT id, senderId, bodyEnc, createdAt FROM messages WHERE threadId = ? ORDER BY createdAt DESC LIMIT 100', [$threadId]);
        $db->exec('UPDATE message_threads SET ' . ($isMember ? 'memberUnread' : 'creatorUnread') . ' = 0 WHERE id = ?', [$threadId]);
        $other = $isMember ? $t['creatorUserId'] : $t['memberId'];
        return ['id' => $threadId, 'blocked' => self::blocked($a->userId, $other), 'canBlock' => !$isMember,
            'messages' => array_map(fn ($m) => ['id' => $m['id'], 'mine' => $m['senderId'] === $a->userId, 'body' => Crypto::decrypt((string) $m['bodyEnc'], 'msg:' . $threadId), 'createdAt' => $m['createdAt']], array_reverse($rows))];
    }

    /** Creators can stop a member contacting them; blocks are mutual for messaging purposes. @return array<string,bool> */
    public static function block(Auth $a, string $threadId): array
    {
        $t = self::mine($a, $threadId);
        if ($t['creatorUserId'] !== $a->userId) throw new ApiError(403, 'FORBIDDEN', 'Only the creator can block a member.');
        try { Db::get()->insert('user_blocks', ['blockerId' => $a->userId, 'blockedId' => $t['memberId'], 'createdAt' => Db::now()]); } catch (\PDOException $e) { if (!Db::get()->isDuplicate($e)) throw $e; }
        Audit::record(['actorUserId' => $a->userId, 'action' => 'messaging.member_blocked', 'resourceType' => 'message_thread', 'resourceId' => $threadId]);
        return ['blocked' => true];
    }

    public static function unreadTotal(string $userId): int
    {
        return (int) Db::get()->val('SELECT COALESCE(SUM(CASE WHEN memberId = ? THEN memberUnread ELSE creatorUnread END),0) FROM message_threads WHERE memberId = ? OR creatorUserId = ?', [$userId, $userId, $userId]);
    }
}
