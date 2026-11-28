<?php
declare(strict_types=1);
namespace Zg;

/** In-app notifications. Never throws: a failed notification must not undo the action that caused it. Text is discreet by design. */
final class Notify
{
    public static function to(string $userId, string $kind, string $title, string $body = '', ?string $url = null): void
    {
        try {
            Db::get()->insert('notifications', ['id' => Db::uuid(), 'userId' => $userId, 'kind' => $kind, 'title' => mb_substr($title, 0, 120), 'body' => mb_substr($body, 0, 500), 'url' => $url, 'createdAt' => Db::now()]);
        } catch (\Throwable $e) { error_log('notify failed: ' . $e->getMessage()); }
    }

    /** @return array{items:array<int,array<string,mixed>>,unread:int} */
    public static function list(string $userId): array
    {
        $db = Db::get();
        $rows = $db->all('SELECT id, kind, title, body, url, readAt, createdAt FROM notifications WHERE userId = ? ORDER BY createdAt DESC LIMIT 50', [$userId]);
        return ['items' => $rows, 'unread' => (int) $db->val('SELECT COUNT(*) FROM notifications WHERE userId = ? AND readAt IS NULL', [$userId])];
    }

    /** @return array<string,int> */
    public static function markRead(string $userId, Request $q): array
    {
        $db = Db::get();
        $ids = $q->body['ids'] ?? null;
        if ($ids === null) return ['updated' => $db->exec('UPDATE notifications SET readAt = ? WHERE userId = ? AND readAt IS NULL', [Db::now(), $userId])];
        if (!is_array($ids) || count($ids) > 100) throw new ApiError(400, 'VALIDATION_FAILED', 'ids must be a list of at most 100.');
        $n = 0;
        foreach ($ids as $id) if (is_string($id)) $n += $db->exec('UPDATE notifications SET readAt = ? WHERE id = ? AND userId = ? AND readAt IS NULL', [Db::now(), $id, $userId]);
        return ['updated' => $n];
    }
}
