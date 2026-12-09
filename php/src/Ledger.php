<?php
declare(strict_types=1);
namespace Zg;

/**
 * Double-entry posting. Every business event is one ledger transaction with a globally unique idempotency key, so replaying
 * an event cannot post twice. Always call inside Db::tx so the state change and its postings commit or roll back together.
 * Unlike PostgreSQL we have no deferred constraint trigger: balance is checked here before any write, and verify() re-proves it.
 */
final class Ledger
{
    private const PLATFORM = [
        'PLATFORM_BANK' => ['Platform bank account', 'ASSET', 'PLATFORM'],
        'PLATFORM_COMMISSION_REVENUE' => ['Platform commission revenue', 'REVENUE', 'PLATFORM'],
        'PLATFORM_REFERRAL_EXPENSE' => ['Member referral bonuses', 'EXPENSE', 'PLATFORM'],
    ];

    public static function payableCode(string $ownerType, string $id): string { return "$ownerType:$id:PAYABLE"; }

    /** @return array<string,mixed> */
    public static function ensureAccount(string $code, ?array $spec = null, ?string $ownerId = null): array
    {
        $db = Db::get();
        if ($a = $db->one('SELECT * FROM ledger_accounts WHERE code = ?', [$code])) return $a;
        $s = $spec ?? self::PLATFORM[$code] ?? throw new \LogicException("Unknown ledger account $code");
        try {
            $db->insert('ledger_accounts', ['id' => Db::uuid(), 'code' => $code, 'name' => $s[0], 'type' => $s[1], 'ownerType' => $s[2], 'ownerId' => $ownerId, 'currency' => 'NGN', 'createdAt' => Db::now()]);
        } catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; }
        return $db->one('SELECT * FROM ledger_accounts WHERE code = ?', [$code]);
    }
    public static function ensurePayable(string $ownerType, string $ownerId): void
    {
        self::ensureAccount(self::payableCode($ownerType, $ownerId), [strtolower($ownerType) . ' earnings payable', 'LIABILITY', $ownerType], $ownerId);
    }

    /**
     * @param array<int,array{code:string,direction:string,amountKobo:int}> $legs
     * @param array<string,string> $links paymentId|refundId|payoutId
     * @return bool false when this idempotency key was already posted
     */
    public static function post(string $kind, string $idem, string $description, array $legs, array $links = []): bool
    {
        $legs = array_values(array_filter($legs, fn ($l) => $l['amountKobo'] > 0));
        $dr = array_sum(array_map(fn ($l) => $l['direction'] === 'DEBIT' ? $l['amountKobo'] : 0, $legs));
        $cr = array_sum(array_map(fn ($l) => $l['direction'] === 'CREDIT' ? $l['amountKobo'] : 0, $legs));
        if (count($legs) < 2 || $dr !== $cr) throw new \LogicException("Refusing unbalanced ledger posting $idem: debits $dr credits $cr");
        $db = Db::get();
        if ($db->one('SELECT id FROM ledger_transactions WHERE idempotencyKey = ?', [$idem])) return false;
        $id = Db::uuid(); $now = Db::now();
        $db->insert('ledger_transactions', ['id' => $id, 'kind' => $kind, 'idempotencyKey' => $idem, 'paymentId' => $links['paymentId'] ?? null, 'refundId' => $links['refundId'] ?? null, 'payoutId' => $links['payoutId'] ?? null, 'description' => mb_substr($description, 0, 300), 'postedAt' => $now]);
        foreach ($legs as $l) {
            $a = $db->one('SELECT id FROM ledger_accounts WHERE code = ?', [$l['code']]) ?? throw new \LogicException("Ledger account {$l['code']} does not exist");
            $db->insert('ledger_entries', ['id' => Db::uuid(), 'transactionId' => $id, 'accountId' => $a['id'], 'direction' => $l['direction'], 'amountKobo' => $l['amountKobo'], 'currency' => 'NGN', 'createdAt' => $now]);
        }
        return true;
    }

    /** Credit-normal balance (liabilities): credits − debits. */
    public static function payableBalance(string $ownerType, string $ownerId): int
    {
        $db = Db::get();
        $a = $db->one('SELECT id FROM ledger_accounts WHERE code = ?', [self::payableCode($ownerType, $ownerId)]);
        if (!$a) return 0;
        $sum = fn (string $d) => (int) $db->val('SELECT COALESCE(SUM(amountKobo),0) FROM ledger_entries WHERE accountId = ? AND direction = ?', [$a['id'], $d]);
        return $sum('CREDIT') - $sum('DEBIT');
    }

    /** Trial balance for the finance console, plus a per-transaction balance check. @return array<string,mixed> */
    public static function summary(): array
    {
        $db = Db::get(); $rows = []; $dr = 0; $cr = 0;
        foreach ($db->all('SELECT * FROM ledger_accounts ORDER BY code') as $a) {
            $d = (int) $db->val("SELECT COALESCE(SUM(amountKobo),0) FROM ledger_entries WHERE accountId = ? AND direction = 'DEBIT'", [$a['id']]);
            $c = (int) $db->val("SELECT COALESCE(SUM(amountKobo),0) FROM ledger_entries WHERE accountId = ? AND direction = 'CREDIT'", [$a['id']]);
            $dr += $d; $cr += $c;
            $rows[] = ['code' => $a['code'], 'type' => $a['type'], 'debitKobo' => $d, 'creditKobo' => $c, 'balanceKobo' => in_array($a['type'], ['ASSET', 'EXPENSE'], true) ? $d - $c : $c - $d];
        }
        $unbalanced = (int) $db->val("SELECT COUNT(*) FROM (SELECT transactionId FROM ledger_entries GROUP BY transactionId HAVING SUM(CASE WHEN direction = 'DEBIT' THEN amountKobo ELSE -amountKobo END) <> 0) x");
        return ['accounts' => $rows, 'totalDebitKobo' => $dr, 'totalCreditKobo' => $cr, 'balanced' => $dr === $cr && $unbalanced === 0, 'unbalancedTransactions' => $unbalanced];
    }
}
