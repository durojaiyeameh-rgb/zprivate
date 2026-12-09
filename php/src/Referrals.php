<?php
declare(strict_types=1);
namespace Zg;

/**
 * Approved creators invite other creators. When the invited person is approved, the inviter earns a share of the PLATFORM'S commission
 * (never of the invited creator's earnings) on that creator's confirmed payments for 12 months. Funded entirely out of commission revenue.
 */
final class Referrals
{
    public const SHARE_BPS = 2000;      // 20% of the platform commission (1% of the payment at a 5% commission)
    public const WINDOW_MONTHS = 12;
    public const BONUS_KOBO = 10_000;        // N100 to the inviter
    public const BONUS_WINDOW_HOURS = 24;    // the invited member must follow a creator within this long of signing up
    public const BONUS_DAILY_CAP = 25;       // most bonuses one inviter can earn in any rolling 24 hours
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
            'cashout' => Payouts::earnings(Payouts::memberOwner($a->userId)),
            'code' => $code, 'link' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/register/?ref=' . $code,
            'signedUp' => count($rows), 'pending' => $count('PENDING'), 'active' => $count('ACTIVE'), 'expired' => $count('EXPIRED'),
            'earnedKobo' => (int) $db->val('SELECT COALESCE(SUM(amountKobo),0) FROM referral_rewards WHERE referrerAccountId = ?', [$acct['id']]),
            'shareOfCommissionPercent' => self::SHARE_BPS / 100, 'windowMonths' => self::WINDOW_MONTHS,
        ];
    }

    /** Every member can invite; the code is created the first time it is needed. */
    public static function ensureCode(string $userId): string
    {
        $db = Db::get();
        $code = (string) $db->val('SELECT code FROM referral_codes WHERE userId = ?', [$userId]);
        for ($i = 0; $i < 8 && $code === ''; $i++) {
            $try = ''; for ($k = 0; $k < 8; $k++) $try .= self::ALPHABET[random_int(0, strlen(self::ALPHABET) - 1)];
            try { $db->insert('referral_codes', ['userId' => $userId, 'code' => $try, 'createdAt' => Db::now()]); $code = $try; }
            catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; $code = (string) $db->val('SELECT code FROM referral_codes WHERE userId = ?', [$userId]); }
        }
        return $code;
    }

    /** @return array<string,mixed> what a member sees on their invite card */
    public static function memberView(Auth $a): array
    {
        $db = Db::get();
        $code = self::ensureCode($a->userId);
        $nowMs = (int) (microtime(true) * 1000);
        $invited = $db->all('SELECT r.referredUserId, u.createdAt FROM referrals r JOIN users u ON u.id = r.referredUserId WHERE r.referrerUserId = ?', [$a->userId]);
        $earned = (int) $db->val('SELECT COUNT(*) FROM referral_bonuses WHERE referrerUserId = ?', [$a->userId]);
        $open = 0;
        foreach ($invited as $i) if (Db::ts($i['createdAt']) + self::BONUS_WINDOW_HOURS * 3_600_000 > $nowMs && !$db->one('SELECT id FROM referral_bonuses WHERE referredUserId = ?', [$i['referredUserId']])) $open++;
        return [
            'code' => $code, 'link' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/register/?ref=' . $code,
            'invited' => count($invited), 'rewarded' => $earned, 'stillInWindow' => $open,
            'earnedKobo' => (int) $db->val('SELECT COALESCE(SUM(amountKobo),0) FROM referral_bonuses WHERE referrerUserId = ?', [$a->userId]),
            'bonusKobo' => self::BONUS_KOBO, 'windowHours' => self::BONUS_WINDOW_HOURS, 'dailyCap' => self::BONUS_DAILY_CAP,
        ];
    }

    /**
     * Called after a member follows a creator. Pays the inviter once per invited member, only when every check passes. Never throws:
     * a problem here must not undo the follow. @return bool true when a bonus was paid
     */
    public static function onFollow(string $followerUserId, string $creatorAccountId): bool
    {
        try {
            $db = Db::get();
            $ref = $db->one('SELECT referrerUserId FROM referrals WHERE referredUserId = ?', [$followerUserId]);
            if (!$ref || $db->one('SELECT id FROM referral_bonuses WHERE referredUserId = ?', [$followerUserId])) return false;
            $referrer = (string) $ref['referrerUserId'];
            $new = $db->one('SELECT status, emailVerifiedAt, isSynthetic, createdAt FROM users WHERE id = ?', [$followerUserId]);
            $inv = $db->one('SELECT status, emailVerifiedAt, isSynthetic FROM users WHERE id = ?', [$referrer]);
            if (!$new || !$inv || $new['status'] !== 'ACTIVE' || $inv['status'] !== 'ACTIVE' || $new['emailVerifiedAt'] === null || $inv['emailVerifiedAt'] === null) return false;
            if ((int) $new['isSynthetic'] === 1 || (int) $inv['isSynthetic'] === 1) return false;   // QA accounts never earn or pay
            $nowMs = (int) (microtime(true) * 1000);
            if ($nowMs - Db::ts($new['createdAt']) > self::BONUS_WINDOW_HOURS * 3_600_000) return false;
            $acct = $db->one('SELECT userId, status FROM creator_accounts WHERE id = ?', [$creatorAccountId]);
            if (!$acct || $acct['status'] !== 'APPROVED' || $acct['userId'] === $referrer || $acct['userId'] === $followerUserId) return false; // not your own page, not the inviter's
            if ($db->one('SELECT blockerId FROM user_blocks WHERE (blockerId = ? AND blockedId = ?) OR (blockerId = ? AND blockedId = ?)', [$referrer, $followerUserId, $followerUserId, $referrer])) return false;
            $since = Db::now($nowMs - 86_400_000);
            if ((int) $db->val('SELECT COUNT(*) FROM referral_bonuses WHERE referrerUserId = ? AND createdAt > ?', [$referrer, $since]) >= self::BONUS_DAILY_CAP) return false;
            $paid = false;
            $db->tx(function () use ($db, $referrer, $followerUserId, $creatorAccountId, &$paid): void {
                Ledger::ensureAccount('PLATFORM_REFERRAL_EXPENSE');
                Ledger::ensurePayable('MEMBER', $referrer);
                $db->insert('referral_bonuses', ['id' => Db::uuid(), 'referredUserId' => $followerUserId, 'referrerUserId' => $referrer, 'creatorAccountId' => $creatorAccountId, 'amountKobo' => self::BONUS_KOBO, 'createdAt' => Db::now()]);
                $paid = Ledger::post('REFERRAL_BONUS', 'refbonus:' . $followerUserId, 'Referral bonus: invited member followed a creator within 24 hours', [
                    ['code' => 'PLATFORM_REFERRAL_EXPENSE', 'direction' => 'DEBIT', 'amountKobo' => self::BONUS_KOBO],
                    ['code' => Ledger::payableCode('MEMBER', $referrer), 'direction' => 'CREDIT', 'amountKobo' => self::BONUS_KOBO],
                ]);
            });
            if ($paid) Notify::to($referrer, 'referral', 'You earned ₦100', 'Someone you invited joined and followed a creator in their first 24 hours. Your invite card shows your total.', '/feed');
            return $paid;
        } catch (\Throwable $e) {
            if (!($e instanceof \PDOException && Db::get()->isDuplicate($e))) error_log('referral bonus skipped: ' . $e->getMessage());
            return false;
        }
    }

    /** @return array<string,mixed> staff view of what the programme has cost; no personal details */
    public static function bonusSummary(): array
    {
        $db = Db::get();
        return ['count' => (int) $db->val('SELECT COUNT(*) FROM referral_bonuses'), 'totalKobo' => (int) $db->val('SELECT COALESCE(SUM(amountKobo),0) FROM referral_bonuses'),
            'last24hCount' => (int) $db->val('SELECT COUNT(*) FROM referral_bonuses WHERE createdAt > ?', [Db::now((int) (microtime(true) * 1000) - 86_400_000)]),
            'topInviters' => $db->all('SELECT SUBSTR(referrerUserId, 1, 8) AS inviter, COUNT(*) AS bonuses FROM referral_bonuses GROUP BY referrerUserId ORDER BY bonuses DESC LIMIT 5')];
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
