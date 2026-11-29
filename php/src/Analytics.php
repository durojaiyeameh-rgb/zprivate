<?php
declare(strict_types=1);
namespace Zg;

/** Creator analytics. Money figures come from the ledger, so they always agree with Earnings and payouts. */
final class Analytics
{
    /** @return array<string,mixed> */
    public static function creator(Auth $a, int $days): array
    {
        $days = max(7, min(180, $days));
        $db = Db::get();
        $acct = $db->one('SELECT id, status FROM creator_accounts WHERE userId = ?', [$a->userId]);
        if (!$acct || $acct['status'] !== 'APPROVED') throw new ApiError(409, 'NOT_APPROVED', 'Analytics are available to approved creators.');
        $id = (string) $acct['id'];
        $since = Db::now((int) (microtime(true) * 1000) - $days * 86_400_000);
        $n = fn (string $sql, array $p = []) => (int) $db->val($sql, $p);

        $active = $n("SELECT COUNT(*) FROM subscriptions WHERE creatorAccountId = ? AND status = 'ACTIVE'", [$id]);
        $new = $n("SELECT COUNT(*) FROM subscriptions WHERE creatorAccountId = ? AND status <> 'INCOMPLETE' AND createdAt >= ?", [$id, $since]);
        $lost = $n("SELECT COUNT(*) FROM subscriptions WHERE creatorAccountId = ? AND status = 'CANCELLED' AND cancelledAt >= ?", [$id, $since]);
        $mrr = $n("SELECT COALESCE(SUM(CASE WHEN billingInterval = 'ANNUAL' THEN priceKobo / 12 ELSE priceKobo END),0) FROM subscriptions WHERE creatorAccountId = ? AND status = 'ACTIVE'", [$id]);
        $startActive = max(1, $active - $new + $lost);

        $acc = $db->one('SELECT id FROM ledger_accounts WHERE code = ?', [Ledger::payableCode('CREATOR', $id)]);
        $daily = []; $net = 0;
        if ($acc) {
            foreach ($db->all("SELECT SUBSTR(createdAt, 1, 10) AS d, direction, SUM(amountKobo) AS s FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transactionId
                WHERE e.accountId = ? AND e.createdAt >= ? AND t.kind IN ('CHARGE_SETTLED','REFUND') GROUP BY SUBSTR(createdAt, 1, 10), direction", [$acc['id'], $since]) as $r) {
                $v = (int) $r['s'] * ($r['direction'] === 'CREDIT' ? 1 : -1); $daily[$r['d']] = ($daily[$r['d']] ?? 0) + $v; $net += $v;
            }
        }
        $series = [];
        for ($i = $days - 1; $i >= 0; $i--) { $d = gmdate('Y-m-d', time() - $i * 86400); $series[] = ['date' => $d, 'netKobo' => $daily[$d] ?? 0]; }

        $tiers = $db->all("SELECT t.name, t.monthlyPriceKobo, COUNT(s.id) AS members FROM membership_tiers t LEFT JOIN subscriptions s ON s.tierId = t.id AND s.status = 'ACTIVE'
            WHERE t.creatorAccountId = ? GROUP BY t.id, t.name, t.monthlyPriceKobo, t.tierRank ORDER BY t.tierRank", [$id]);
        return [
            'days' => $days, 'activeMembers' => $active, 'newMembers' => $new, 'lostMembers' => $lost,
            'churnPercent' => round(100 * $lost / $startActive, 1), 'monthlyRecurringKobo' => $mrr,
            'netEarningsKobo' => $net, 'avgPerMemberKobo' => $active > 0 ? intdiv($mrr, $active) : 0,
            'tiers' => array_map(fn ($t) => ['name' => $t['name'], 'monthlyPriceKobo' => (int) $t['monthlyPriceKobo'], 'members' => (int) $t['members']], $tiers),
            'daily' => $series,
            'content' => ['published' => $n("SELECT COUNT(*) FROM content WHERE creatorAccountId = ? AND status = 'PUBLISHED'", [$id]), 'lastPublishedAt' => $db->val("SELECT MAX(publishedAt) FROM content WHERE creatorAccountId = ? AND status = 'PUBLISHED'", [$id])],
        ];
    }
}
