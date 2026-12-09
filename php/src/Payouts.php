<?php
declare(strict_types=1);
namespace Zg;

/** Creator/studio earnings and manual payouts. Finance makes the bank transfer by hand and records it; only then does money leave the ledger. */
final class Payouts
{
    public const DEFAULT_MIN_KOBO = 10_000_000; // ₦100,000 — owner-approved 2026-11-28 (DECISIONS D-05); policy `payout.minimum_kobo` overrides
    public const MEMBER_MIN_KOBO = 300_000; // ₦3,000 — owner decision 2026-12-09; policy `payout.member_minimum_kobo` overrides
    private const OPEN = ['REQUESTED', 'APPROVED', 'PROCESSING'];

    /** @return array{type:string,id:string} */
    public static function creatorOwner(string $userId): array
    {
        $a = Db::get()->one('SELECT id, status FROM creator_accounts WHERE userId = ?', [$userId]);
        if (!$a || $a['status'] !== 'APPROVED') throw new ApiError(403, 'CREATOR_NOT_APPROVED', 'Only approved creators have earnings.');
        return ['type' => 'CREATOR', 'id' => $a['id']];
    }
    /** Any signed-in member can hold referral earnings. @return array{type:string,id:string} */
    public static function memberOwner(string $userId): array { return ['type' => 'MEMBER', 'id' => $userId]; }
    /** @return array{type:string,id:string} */
    public static function studioOwner(string $userId, string $studioId): array
    {
        $db = Db::get();
        $m = $db->one('SELECT role, revokedAt FROM studio_members WHERE studioId = ? AND userId = ?', [$studioId, $userId]);
        $s = $m && $m['revokedAt'] === null && $m['role'] === 'OWNER' ? $db->one('SELECT id, status FROM studios WHERE id = ?', [$studioId]) : null;
        if (!$s) throw new ApiError(404, 'NOT_FOUND', 'Studio not found.');
        if ($s['status'] !== 'ACTIVE') throw new ApiError(403, 'STUDIO_NOT_ACTIVE', 'Your studio must be verified first.');
        return ['type' => 'STUDIO', 'id' => $s['id']];
    }
    /** @return array<int,string> The platform users who benefit — used to stop staff paying themselves. */
    private static function beneficiaries(string $type, string $id): array
    {
        $db = Db::get();
        if ($type === 'MEMBER') return [$id];
        if ($type === 'CREATOR') { $a = $db->one('SELECT userId FROM creator_accounts WHERE id = ?', [$id]); return $a ? [$a['userId']] : []; }
        return array_column($db->all('SELECT userId FROM studio_members WHERE studioId = ? AND revokedAt IS NULL', [$id]), 'userId');
    }

    private static function minimum(string $type = 'CREATOR'): int
    {
        $key = $type === 'MEMBER' ? 'payout.member_minimum_kobo' : 'payout.minimum_kobo';
        $r = Db::get()->one('SELECT `value` FROM policy_settings WHERE `key` = ?', [$key]);
        $v = $r ? json_decode((string) $r['value'], true) : null;
        return is_int($v) && $v > 0 ? $v : ($type === 'MEMBER' ? self::MEMBER_MIN_KOBO : self::DEFAULT_MIN_KOBO);
    }
    private static function reserved(array $o): int
    {
        return (int) Db::get()->val("SELECT COALESCE(SUM(amountKobo),0) FROM payouts WHERE ownerType = ? AND ownerId = ? AND status IN ('REQUESTED','APPROVED','PROCESSING')", [$o['type'], $o['id']]);
    }

    /** @return array<string,mixed> */
    public static function earnings(array $o): array
    {
        $payable = Ledger::payableBalance($o['type'], $o['id']); $reserved = self::reserved($o); $min = self::minimum($o['type']); $avail = $payable - $reserved;
        return ['payableKobo' => $payable, 'reservedKobo' => $reserved, 'availableKobo' => max(0, $avail), 'minimumPayoutKobo' => $min, 'canRequest' => $avail >= $min];
    }

    // ── destinations ──
    private static function ctx(string $ownerId): string { return "payout_destinations.accountNumberEnc:$ownerId"; }
    private static function nameCtx(string $ownerId): string { return "payout_destinations.accountNameEnc:$ownerId"; }
    /** @return array<string,mixed> */
    private static function mask(array $d): array
    {
        return ['id' => $d['id'], 'bankCode' => $d['bankCode'], 'accountNumberMasked' => '******' . substr(Crypto::decrypt($d['accountNumberEnc'], self::ctx($d['ownerId'])), -4), 'isVerified' => (bool) $d['isVerified'], 'createdAt' => $d['createdAt']];
    }
    /** @return array<string,mixed> */
    public static function addDestination(Auth $a, array $o, Request $q): array
    {
        $db = Db::get();
        $bank = (string) $q->str('bankCode', 3, 6); $acctNo = (string) $q->str('accountNumber', 10, 10); $name = trim((string) $q->str('accountName', 2, 80));
        if (!preg_match('/^\d{3,6}$/', $bank) || !preg_match('/^\d{10}$/', $acctNo)) throw new ApiError(400, 'VALIDATION_FAILED', 'Account number must be 10 digits.');
        if ((int) $db->val('SELECT COUNT(*) FROM payout_destinations WHERE ownerType = ? AND ownerId = ? AND revokedAt IS NULL', [$o['type'], $o['id']]) >= 5) throw new ApiError(409, 'DESTINATION_LIMIT', 'Remove an old bank account before adding another.');
        $row = ['id' => Db::uuid(), 'ownerType' => $o['type'], 'ownerId' => $o['id'], 'bankCode' => $bank, 'accountNumberEnc' => Crypto::encrypt($acctNo, self::ctx($o['id'])), 'accountNameEnc' => Crypto::encrypt($name, self::nameCtx($o['id'])), 'isVerified' => 0, 'createdAt' => Db::now()];
        $db->insert('payout_destinations', $row);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'payout_destination.added', 'resourceType' => 'payout_destination', 'resourceId' => $row['id']]);
        return self::mask($row); // new accounts are unverified until finance checks the name with the bank
    }
    /** @return array<int,array<string,mixed>> */
    public static function destinations(array $o): array
    {
        return array_map([self::class, 'mask'], Db::get()->all('SELECT * FROM payout_destinations WHERE ownerType = ? AND ownerId = ? AND revokedAt IS NULL', [$o['type'], $o['id']]));
    }
    /** @return array<string,bool> */
    public static function removeDestination(Auth $a, array $o, string $id): array
    {
        $db = Db::get();
        $d = $db->one('SELECT * FROM payout_destinations WHERE id = ?', [$id]);
        if (!$d || $d['ownerId'] !== $o['id'] || $d['ownerType'] !== $o['type'] || $d['revokedAt'] !== null) throw new ApiError(404, 'NOT_FOUND', 'Bank account not found.');
        if ($db->one("SELECT id FROM payouts WHERE destinationId = ? AND status IN ('REQUESTED','APPROVED','PROCESSING')", [$id])) throw new ApiError(409, 'IN_USE', 'A payout to this account is in progress.');
        $db->update('payout_destinations', ['revokedAt' => Db::now()], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'payout_destination.removed', 'resourceType' => 'payout_destination', 'resourceId' => $id]);
        return ['removed' => true];
    }
    /** @return array<string,bool> */
    public static function verifyDestination(Auth $a, string $id, Request $q): array
    {
        if (!$q->bool('accountNameConfirmed')) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Confirm the bank name-enquiry matches the account holder.');
        $db = Db::get();
        $d = $db->one('SELECT * FROM payout_destinations WHERE id = ?', [$id]);
        if (!$d || $d['revokedAt'] !== null) throw new ApiError(404, 'NOT_FOUND', 'Bank account not found.');
        if (in_array($a->userId, self::beneficiaries($d['ownerType'], $d['ownerId']), true)) throw new ApiError(403, 'SELF_DEALING', 'You cannot verify your own bank account.');
        $db->update('payout_destinations', ['isVerified' => 1], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payout_destination.verified', 'resourceType' => 'payout_destination', 'resourceId' => $id]);
        return ['isVerified' => true];
    }
    /** @return array<int,array<string,mixed>> */
    public static function unverifiedDestinations(): array
    {
        return array_map(fn ($d) => ['id' => $d['id'], 'ownerType' => $d['ownerType'], 'ownerId' => $d['ownerId'], 'bankCode' => $d['bankCode'], 'createdAt' => $d['createdAt']],
            Db::get()->all('SELECT * FROM payout_destinations WHERE isVerified = 0 AND revokedAt IS NULL'));
    }

    // ── payout lifecycle ──
    /** @return array<string,mixed> */
    private static function shape(array $p): array
    {
        return ['id' => $p['id'], 'amountKobo' => (int) $p['amountKobo'], 'status' => $p['status'], 'requestedAt' => $p['requestedAt'], 'paidAt' => $p['paidAt'], 'failureReason' => $p['failureReason']];
    }
    /** @return array<string,mixed> */
    public static function request(Auth $a, array $o, Request $q): array
    {
        Qa::assertNotSynthetic($a->userId, 'payouts');
        $amount = (int) $q->int('amountKobo', 1, PHP_INT_MAX); $min = self::minimum($o['type']);
        if ($amount < $min) throw new ApiError(400, 'BELOW_MINIMUM', 'The minimum payout is ₦' . number_format($min / 100) . '.', ['minimumKobo' => $min]);
        $db = Db::get();
        $dest = $db->one('SELECT * FROM payout_destinations WHERE id = ?', [(string) $q->str('destinationId', 36, 36)]);
        if (!$dest || $dest['ownerId'] !== $o['id'] || $dest['ownerType'] !== $o['type'] || $dest['revokedAt'] !== null) throw new ApiError(404, 'NOT_FOUND', 'Bank account not found.');
        if (!$dest['isVerified'] && $o['type'] !== 'MEMBER') throw new ApiError(409, 'DESTINATION_UNVERIFIED', 'This bank account is awaiting verification by our finance team.');
        $key = "payout:{$o['type']}:{$o['id']}:" . ($q->str('idempotencyKey', 16, 64, false) ?? Db::uuid());
        $payout = $db->tx(function () use ($db, $o, $amount, $dest, $key, $a): array {
            if ($again = $db->one('SELECT * FROM payouts WHERE idempotencyKey = ?', [$key])) return $again + ['createdNow' => false]; // replayed request → same payout, never two
            $avail = Ledger::payableBalance($o['type'], $o['id']) - self::reserved($o);
            if ($amount > $avail) throw new ApiError(409, 'INSUFFICIENT_BALANCE', 'That is more than your available balance.', ['availableKobo' => max(0, $avail)]);
            $row = ['id' => Db::uuid(), 'ownerType' => $o['type'], 'ownerId' => $o['id'], 'destinationId' => $dest['id'], 'amountKobo' => $amount, 'currency' => 'NGN', 'status' => 'REQUESTED', 'idempotencyKey' => $key, 'requestedById' => $a->userId, 'requestedAt' => Db::now(), 'failureReason' => null, 'paidAt' => null];
            $db->insert('payouts', $row);
            return $row;
        }, "payout:{$o['type']}:{$o['id']}");
        Audit::record(['actorUserId' => $a->userId, 'action' => 'payout.requested', 'resourceType' => 'payout', 'resourceId' => $payout['id'], 'metadata' => ['amountKobo' => $amount]]);
        if ($o['type'] === 'MEMBER' && ($payout['createdNow'] ?? true)) self::alertFinance($a->userId, $payout, $dest);
        return self::shape($payout);
    }
    /** Emails the finance inbox. Masked account only: the full number is shown to the officer inside the audited admin screen. */
    private static function alertFinance(string $userId, array $p, array $dest): void
    {
        try {
            $u = Db::get()->one('SELECT u.email, sp.displayName FROM users u LEFT JOIN subscriber_profiles sp ON sp.userId = u.id WHERE u.id = ?', [$userId]);
            $to = Config::get()->str('PAYOUT_ALERT_EMAIL') ?: 'circle@zeitgeist.ng';
            Mailer::send($to, 'payout-request', ['id' => $p['id'], 'name' => (string) (($u['displayName'] ?? '') ?: 'A member'), 'email' => (string) ($u['email'] ?? ''), 'amount' => number_format(((int) $p['amountKobo']) / 100),
                'bank' => (string) $dest['bankCode'], 'account' => '******' . substr(Crypto::decrypt($dest['accountNumberEnc'], self::ctx($dest['ownerId'])), -4), 'holder' => Crypto::decrypt($dest['accountNameEnc'], self::nameCtx($dest['ownerId'])),
                'verified' => $dest['isVerified'] ? 'yes' : 'no, check the name with the bank first', 'link' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/admin/']);
        } catch (\Throwable $e) { error_log('payout alert failed: ' . $e->getMessage()); }
    }

    /** @return array<int,array<string,mixed>> */
    public static function mine(array $o): array
    {
        return array_map([self::class, 'shape'], Db::get()->all('SELECT * FROM payouts WHERE ownerType = ? AND ownerId = ? ORDER BY requestedAt DESC LIMIT 50', [$o['type'], $o['id']]));
    }
    /** @return array<string,string> */
    public static function cancel(Auth $a, array $o, string $id): array
    {
        $n = Db::get()->exec("UPDATE payouts SET status = 'CANCELLED' WHERE id = ? AND ownerType = ? AND ownerId = ? AND status = 'REQUESTED'", [$id, $o['type'], $o['id']]);
        if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'Only a payout that has not been approved can be cancelled.');
        Audit::record(['actorUserId' => $a->userId, 'action' => 'payout.cancelled', 'resourceType' => 'payout', 'resourceId' => $id]);
        return ['status' => 'CANCELLED'];
    }

    // ── finance staff ──
    /** @return array<int,array<string,mixed>> */
    public static function queue(): array
    {
        return array_map(fn ($p) => self::shape($p) + ['ownerType' => $p['ownerType'], 'destinationId' => $p['destinationId']],
            Db::get()->all("SELECT * FROM payouts WHERE status IN ('REQUESTED','APPROVED') ORDER BY (status = 'REQUESTED') DESC, requestedAt ASC"));
    }
    /** Full bank details, for the officer who is about to make the transfer. Every view is audited (first). @return array<string,mixed> */
    public static function transferDetails(Auth $a, string $id): array
    {
        $db = Db::get();
        $p = $db->one('SELECT * FROM payouts WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Payout not found.');
        if ($p['status'] !== 'APPROVED') throw new ApiError(409, 'INVALID_STATE', 'Bank details are shown only for approved payouts.');
        self::assertNotBeneficiary($a->userId, $p);
        $d = $db->one('SELECT * FROM payout_destinations WHERE id = ?', [$p['destinationId']]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payout.destination_viewed', 'resourceType' => 'payout', 'resourceId' => $id]);
        return self::shape($p) + ['bankCode' => $d['bankCode'], 'accountNumber' => Crypto::decrypt($d['accountNumberEnc'], self::ctx($d['ownerId'])), 'accountName' => Crypto::decrypt($d['accountNameEnc'], self::nameCtx($d['ownerId']))];
    }
    private static function assertNotBeneficiary(string $staffId, array $p): void
    {
        if ($staffId === $p['requestedById'] || in_array($staffId, self::beneficiaries($p['ownerType'], $p['ownerId']), true)) throw new ApiError(403, 'SELF_DEALING', 'You cannot act on your own payout.');
    }
    /** @return array<string,mixed> */
    private static function find(string $id): array
    {
        return Db::get()->one('SELECT * FROM payouts WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Payout not found.');
    }
    /** @return array<string,string> */
    public static function approve(Auth $a, string $id): array
    {
        $db = Db::get(); $p = self::find($id);
        self::assertNotBeneficiary($a->userId, $p);
        $d = $db->one('SELECT isVerified, revokedAt FROM payout_destinations WHERE id = ?', [$p['destinationId']]);
        if (!$d || !$d['isVerified'] || $d['revokedAt'] !== null) throw new ApiError(409, 'DESTINATION_UNVERIFIED', 'The bank account is no longer verified.');
        $n = $db->exec("UPDATE payouts SET status = 'APPROVED', approvedById = ?, approvedAt = ? WHERE id = ? AND status = 'REQUESTED'", [$a->userId, Db::now(), $id]);
        if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This payout is not awaiting approval.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payout.approved', 'resourceType' => 'payout', 'resourceId' => $id]);
        return ['status' => 'APPROVED'];
    }
    /** @return array<string,string> */
    public static function reject(Auth $a, string $id, Request $q): array
    {
        $reason = trim((string) $q->str('reason', 5, 300)); $p = self::find($id);
        self::assertNotBeneficiary($a->userId, $p);
        $n = Db::get()->exec("UPDATE payouts SET status = 'REJECTED', failureReason = ? WHERE id = ? AND status IN ('REQUESTED','APPROVED')", [$reason, $id]);
        if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This payout can no longer be rejected.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payout.rejected', 'resourceType' => 'payout', 'resourceId' => $id, 'metadata' => ['reason' => $reason]]);
        return ['status' => 'REJECTED'];
    }
    /** Finance made the bank transfer by hand and records it. Only now does money leave the ledger. @return array<string,string> */
    public static function markPaid(Auth $a, string $id, Request $q): array
    {
        $ref = trim((string) $q->str('bankReference', 6, 64)); $p = self::find($id); $db = Db::get();
        self::assertNotBeneficiary($a->userId, $p);
        $db->tx(function () use ($db, $id, $p, $ref): void {
            $n = $db->exec("UPDATE payouts SET status = 'PAID', paidAt = ?, providerRef = ? WHERE id = ? AND status = 'APPROVED'", [Db::now(), $ref, $id]);
            if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This payout is not approved, or was already paid.');
            Ledger::ensureAccount('PLATFORM_BANK');
            Ledger::post('PAYOUT', "payout:$id", 'Payout to ' . strtolower($p['ownerType']) . " (bank ref $ref)", [
                ['code' => Ledger::payableCode($p['ownerType'], $p['ownerId']), 'direction' => 'DEBIT', 'amountKobo' => (int) $p['amountKobo']],
                ['code' => 'PLATFORM_BANK', 'direction' => 'CREDIT', 'amountKobo' => (int) $p['amountKobo']]], ['payoutId' => $id]);
        }, "payout:{$p['ownerType']}:{$p['ownerId']}");
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payout.paid', 'resourceType' => 'payout', 'resourceId' => $id, 'metadata' => ['bankReference' => $ref]]);
        return ['status' => 'PAID'];
    }
    /** @return array<string,string> */
    public static function markFailed(Auth $a, string $id, Request $q): array
    {
        $reason = trim((string) $q->str('reason', 5, 300)); $p = self::find($id);
        self::assertNotBeneficiary($a->userId, $p);
        $n = Db::get()->exec("UPDATE payouts SET status = 'FAILED', failureReason = ? WHERE id = ? AND status = 'APPROVED'", [$reason, $id]);
        if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'Only an approved, unpaid payout can be marked failed.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payout.failed', 'resourceType' => 'payout', 'resourceId' => $id, 'metadata' => ['reason' => $reason]]);
        return ['status' => 'FAILED']; // nothing was ledgered, so the balance is untouched and the reservation is released
    }
}
