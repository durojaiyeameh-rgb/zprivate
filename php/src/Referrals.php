<?php
declare(strict_types=1);
namespace Zg;

/**
 * Approved creators invite other creators. When the invited person is approved, the inviter earns a share of the PLATFORM'S commission
 * (never of the invited creator's earnings) on that creator's confirmed payments for 12 months. Funded entirely out of commission revenue.
 */
final class Referrals
{
    public const SHARE_BPS = 2000;      // 20% of the platform commission (3% of the payment at a 15% commission)
    public const WINDOW_MONTHS = 12;
    private const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

    /** @return array<string,mixed> */
    public static function mine(Auth $a): array
    {
        $db = Db::get();
        $acct = $db->one("SELECT id, status FROM creator_accounts WHERE userId = ?", [$a->userId]);
        if (!$acct || $acct['status'] !== 'APPROVED') throw new ApiError(409, 'NOT_APPROVED', 'Referral links are available to approved creators.');
        $code = (string) $db->val('SELECT code FROM referral_codes WHERE userId = ?', [$a->userId]);
        if ($code === '') {
            for ($i = 0; $i < 8 && $code === ''; $i++) {
                $try = ''; for ($k = 0; $k < 8; $k++) $try .= self::ALPHABET[random_int(0, strlen(self::ALPHABET) - 1)];
                try { $db->insert('referral_codes', ['userId' => $a->userId, 'code' => $try, 'createdAt' => Db::now()]); $code = $try; }
                catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; $code = (string) $db->val('SELECT code FROM referral_codes WHERE userId = ?', [$a->userId]); }
            }
        }
        $rows = $db->all('SELECT status, activatedAt, expiresAt, createdAt FROM referrals WHERE referrerUserId = ? ORDER BY createdAt DESC LIMIT 200', [$a->userId]);
        $count = fn (string $s) => count(array_filter($rows, fn ($r) => $r['status'] === $s));
        return [
            'code' => $code, 'link' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/register/?ref=' . $code,
            'signedUp' => count($rows), 'pending' => $count('PENDING'), 'active' => $count('ACTIVE'), 'expired' => $count('EXPIRED'),
            'earnedKobo' => (int) $db->val('SELECT COALESCE(SUM(amountKobo),0) FROM referral_rewards WHERE referrerAccountId = ?', [$acct['id']]),
            'shareOfCommissionPercent' => self::SHARE_BPS / 100, 'windowMonths' => self::WINDOW_MONTHS,
        ];
    }

    /** Called at sign-up. Silent by design: a bad or missing code never affects registration and never reveals which codes exist. */
    public static function attribute(string $newUserId, mixed $code): void
    {
        try {
            $code = is_string($code) ? strtoupper(trim($code)) : '';
            if (!preg_match('/^[A-Z0-9]{6,12}$/', $code)) return;
            $db = Db::get();
            $owner = $db->one('SELECT userId FROM referral_codes WHERE code = ?', [$code]);
            if (!$owner || $owner['userId'] === $newUserId) return;
            $db->insert('referrals', ['id' => Db::uuid(), 'referrerUserId' => $owner['userId'], 'referredUserId' => $newUserId, 'code' => $code, 'status' => 'PENDING', 'createdAt' => Db::now()]);
        } catch (\Throwable $e) { error_log('referral attribution skipped: ' . $e->getMessage()); }
    }

    /** The invited person has been approved as a creator: the 12-month reward window starts now. */
    public static function activate(string $referredUserId): void
    {
        Db::get()->exec("UPDATE referrals SET status = 'ACTIVE', activatedAt = ?, expiresAt = ? WHERE referredUserId = ? AND status = 'PENDING'",
            [Db::now(), Db::now((int) (microtime(true) * 1000) + self::WINDOW_MONTHS * 30 * 86_400_000), $referredUserId]);
    }

    /** @return array{referrerAccountId:string,amount:int}|null reward carved out of the commission for one confirmed payment */
    public static function rewardFor(string $creatorAccountId, int $commissionKobo): ?array
    {
        if ($commissionKobo <= 0) return null;
        $db = Db::get();
        $r = $db->one("SELECT r.referrerUserId, r.expiresAt, ca.id AS referrerAccountId, u.status AS ustatus, ca.status AS astatus
            FROM creator_accounts me JOIN referrals r ON r.referredUserId = me.userId AND r.status = 'ACTIVE'
            JOIN creator_accounts ca ON ca.userId = r.referrerUserId JOIN users u ON u.id = r.referrerUserId WHERE me.id = ?", [$creatorAccountId]);
        if (!$r || $r['astatus'] !== 'APPROVED' || $r['ustatus'] !== 'ACTIVE') return null;
        if ($r['expiresAt'] !== null && (string) $r['expiresAt'] < Db::now()) { $db->exec("UPDATE referrals SET status = 'EXPIRED' WHERE referredUserId = (SELECT userId FROM creator_accounts WHERE id = ?)", [$creatorAccountId]); return null; }
        $amount = intdiv($commissionKobo * self::SHARE_BPS, 10_000);
        return $amount > 0 ? ['referrerAccountId' => (string) $r['referrerAccountId'], 'amount' => $amount] : null;
    }

    public static function recordReward(string $paymentId, string $referrerAccountId, string $referredAccountId, int $amount): void
    {
        try { Db::get()->insert('referral_rewards', ['id' => Db::uuid(), 'referrerAccountId' => $referrerAccountId, 'referredAccountId' => $referredAccountId, 'paymentId' => $paymentId, 'amountKobo' => $amount, 'createdAt' => Db::now()]); }
        catch (\PDOException $e) { if (!Db::get()->isDuplicate($e)) throw $e; }
    }
}
