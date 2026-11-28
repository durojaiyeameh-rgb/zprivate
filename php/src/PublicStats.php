<?php
declare(strict_types=1);
namespace Zg;

/** Real, public community numbers. Counts only genuine accounts (never synthetic QA accounts) and never invents or inflates anything. */
final class PublicStats
{
    /** @return array{members:int,creators:int,messages:int,conversations:int} */
    public static function get(): array
    {
        $db = Db::get();
        $n = fn (string $sql) => (int) $db->val($sql);
        return [
            'members' => $n("SELECT COUNT(*) FROM users WHERE status = 'ACTIVE' AND isSynthetic = 0"),
            'creators' => $n("SELECT COUNT(*) FROM creator_accounts a JOIN users u ON u.id = a.userId WHERE a.status = 'APPROVED' AND u.isSynthetic = 0"),
            'messages' => $n("SELECT COUNT(*) FROM messages m JOIN users u ON u.id = m.senderId WHERE u.isSynthetic = 0"),
            'conversations' => $n("SELECT COUNT(*) FROM message_threads t JOIN users u ON u.id = t.memberId WHERE u.isSynthetic = 0"),
        ];
    }
}
