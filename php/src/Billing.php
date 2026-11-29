<?php
declare(strict_types=1);
namespace Zg;

/**
 * Subscriptions, one-off purchases and manual bank-transfer payments. Nothing here observes the bank: a payment becomes SUCCEEDED
 * only when an authorised finance officer confirms a matching credit (confirm()). No webhooks, no auto-debit, no simulated success.
 */
final class Billing
{
    private const OPEN = ['INITIATED', 'PENDING'];
    private const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L — references are read out and typed by people

    public static function addMonths(\DateTimeImmutable $d, int $n): \DateTimeImmutable
    {
        $day = (int) $d->format('j');
        $first = $d->setDate((int) $d->format('Y'), (int) $d->format('n'), 1)->modify(($n >= 0 ? '+' : '') . $n . ' month');
        return $first->setDate((int) $first->format('Y'), (int) $first->format('n'), min($day, (int) $first->format('t'))); // 31 Jan + 1 month = 28/29 Feb
    }
    private static function nowMs(): int { return (int) floor(microtime(true) * 1000); }
    private static function dt(?string $s): \DateTimeImmutable { return (new \DateTimeImmutable('@' . intdiv((int) Db::ts($s), 1000)))->setTimezone(new \DateTimeZone('UTC')); }
    private static function dbDate(\DateTimeImmutable $d): string { return Db::now($d->getTimestamp() * 1000); }

    public static function newReference(): string
    {
        $b = random_bytes(8); $o = '';
        for ($i = 0; $i < 8; $i++) $o .= self::ALPHABET[ord($b[$i]) % strlen(self::ALPHABET)];
        return "ZG-$o";
    }

    /** @return array<string,string> */
    private static function bank(): array
    {
        $c = Config::get();
        if ($c->str('PAYMENT_PROVIDER') !== 'bank_transfer' || $c->str('BANK_TRANSFER_BANK_NAME') === '' || $c->str('BANK_TRANSFER_ACCOUNT_NAME') === '' || !preg_match('/^\d{10}$/', $c->str('BANK_TRANSFER_ACCOUNT_NUMBER')))
            throw new ApiError(503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not available yet.');
        return ['bankName' => $c->str('BANK_TRANSFER_BANK_NAME'), 'accountName' => $c->str('BANK_TRANSFER_ACCOUNT_NAME'), 'accountNumber' => $c->str('BANK_TRANSFER_ACCOUNT_NUMBER')];
    }
    /** @param array<string,mixed> $p @return array<string,mixed> */
    private static function instructions(array $p): array
    {
        return ['paymentId' => $p['id'], 'reference' => $p['providerRef'], 'amountKobo' => (int) $p['amountKobo'], 'status' => $p['status'], 'bank' => self::bank(),
            'note' => 'Transfer exactly this amount and put the reference in the narration. Access starts when our finance team confirms the credit — usually within one business day.'];
    }
    private static function payer(Auth $a): void
    {
        Qa::assertNotSynthetic($a->userId, 'payments');
        $p = Db::get()->one('SELECT ageAssuredAt FROM subscriber_profiles WHERE userId = ?', [$a->userId]);
        if (!$p || $p['ageAssuredAt'] === null) throw new ApiError(403, 'AGE_ASSURANCE_REQUIRED', 'Confirm you are 18 or over before paying.');
    }

    /** @return array<string,mixed> */
    private static function newPayment(string $userId, string $creatorAccountId, string $purpose, int $amount, ?string $subId, ?string $purchaseId, string $seq): array
    {
        $db = Db::get(); $id = Db::uuid(); $now = Db::now();
        $row = ['id' => $id, 'userId' => $userId, 'creatorAccountId' => $creatorAccountId, 'purpose' => $purpose, 'subscriptionId' => $subId, 'purchaseId' => $purchaseId, 'provider' => 'bank_transfer',
            'providerRef' => self::newReference(), 'idempotencyKey' => "$purpose:" . ($subId ?? $purchaseId) . ":$seq", 'amountKobo' => $amount, 'currency' => 'NGN',
            'commissionBps' => Revenue::platformBps(), 'status' => 'INITIATED', 'refundedKobo' => 0, 'createdAt' => $now, 'updatedAt' => $now];
        for ($i = 0; ; $i++) {
            try { $db->insert('payments', $row); break; }
            catch (\PDOException $e) { if (!$db->isDuplicate($e) || $i > 3) throw $e; $row['providerRef'] = self::newReference(); } // reference collision: draw again
        }
        return $row;
    }
    private static function openPayment(string $col, string $id): ?array
    {
        return Db::get()->one("SELECT * FROM payments WHERE $col = ? AND status IN ('INITIATED','PENDING') ORDER BY createdAt DESC LIMIT 1", [$id]);
    }

    // ───────────── subscriber ─────────────
    /** @return array<string,mixed> */
    public static function subscribe(Auth $a, Request $q): array
    {
        Gates::assertTransactions(); self::bank(); self::payer($a);
        $db = Db::get();
        $interval = (string) $q->enum('interval', ['MONTHLY', 'ANNUAL']);
        $tier = $db->one('SELECT * FROM membership_tiers WHERE id = ?', [(string) $q->str('tierId', 36, 36)]);
        $acct = $tier ? $db->one('SELECT * FROM creator_accounts WHERE id = ?', [$tier['creatorAccountId']]) : null;
        if (!$tier || !$tier['isActive'] || !$acct || $acct['status'] !== 'APPROVED') throw new ApiError(404, 'NOT_FOUND', 'That membership is not available.');
        if ($acct['userId'] === $a->userId) throw new ApiError(400, 'OWN_TIER', 'You cannot subscribe to yourself.');
        $price = $interval === 'ANNUAL' ? $tier['annualPriceKobo'] : $tier['monthlyPriceKobo'];
        if (!$price) throw new ApiError(400, 'INTERVAL_UNAVAILABLE', 'Annual billing is not offered for this tier.');
        $price = (int) $price;
        $existing = $db->all('SELECT * FROM subscriptions WHERE subscriberId = ? AND creatorAccountId = ?', [$a->userId, $acct['id']]);
        foreach ($existing as $s) if (in_array($s['status'], ['ACTIVE', 'PAST_DUE'], true)) throw new ApiError(409, 'ALREADY_SUBSCRIBED', 'You already have a membership with this creator. Renew or change it from your billing page.');
        $pending = null;
        foreach ($existing as $s) if ($s['status'] === 'INCOMPLETE' && $s['tierId'] === $tier['id'] && $s['billingInterval'] === $interval) { $pending = $s; break; }
        if ($pending && ($open = self::openPayment('subscriptionId', $pending['id']))) return self::instructions($open); // idempotent: same request, same reference
        $subId = $pending['id'] ?? Db::uuid();
        if (!$pending) { $now = Db::now(); $db->insert('subscriptions', ['id' => $subId, 'subscriberId' => $a->userId, 'creatorAccountId' => $acct['id'], 'tierId' => $tier['id'], 'billingInterval' => $interval, 'status' => 'INCOMPLETE', 'priceKobo' => $price, 'currency' => 'NGN', 'cancelAtPeriodEnd' => 0, 'failedPaymentCount' => 0, 'createdAt' => $now, 'updatedAt' => $now]); }
        $n = (int) $db->val('SELECT COUNT(*) FROM payments WHERE subscriptionId = ?', [$subId]);
        $p = self::newPayment($a->userId, $acct['id'], 'SUBSCRIPTION_CHARGE', $price, $subId, null, (string) ($n + 1));
        Audit::record(['actorUserId' => $a->userId, 'action' => 'payment.initiated', 'resourceType' => 'payment', 'resourceId' => $p['id'], 'metadata' => ['purpose' => 'SUBSCRIPTION_CHARGE', 'amountKobo' => $price]]);
        return self::instructions($p);
    }

    /** @return array<string,mixed> */
    private static function ownSub(string $userId, string $id): array
    {
        $s = Db::get()->one('SELECT * FROM subscriptions WHERE id = ?', [$id]);
        if (!$s || $s['subscriberId'] !== $userId) throw new ApiError(404, 'NOT_FOUND', 'Membership not found.');
        return $s;
    }

    /** @return array<string,mixed> */
    public static function renew(Auth $a, string $id): array
    {
        Gates::assertTransactions(); self::bank();
        $s = self::ownSub($a->userId, $id); $db = Db::get();
        if (!in_array($s['status'], ['ACTIVE', 'EXPIRED', 'PAST_DUE'], true)) throw new ApiError(409, 'INVALID_STATE', 'This membership cannot be renewed.');
        $t = $db->one('SELECT * FROM membership_tiers WHERE id = ?', [$s['tierId']]);
        if (!$t || !$t['isActive']) throw new ApiError(409, 'TIER_INACTIVE', 'This tier is no longer offered.');
        $price = $s['billingInterval'] === 'ANNUAL' ? $t['annualPriceKobo'] : $t['monthlyPriceKobo'];
        if (!$price) throw new ApiError(409, 'INTERVAL_UNAVAILABLE', 'This billing interval is no longer offered.');
        if ($open = self::openPayment('subscriptionId', $id)) return self::instructions($open);
        $n = (int) $db->val('SELECT COUNT(*) FROM payments WHERE subscriptionId = ?', [$id]);
        return self::instructions(self::newPayment($a->userId, $s['creatorAccountId'], 'SUBSCRIPTION_CHARGE', (int) $price, $id, null, (string) ($n + 1)));
    }

    /** @return array<string,mixed> */
    public static function cancel(Auth $a, string $id, Request $q): array
    {
        $s = self::ownSub($a->userId, $id); $db = Db::get();
        if ($s['status'] === 'INCOMPLETE') {
            $db->tx(function () use ($db, $id): void {
                $db->update('subscriptions', ['status' => 'CANCELLED', 'cancelledAt' => Db::now(), 'updatedAt' => Db::now()], ['id' => $id]);
                $db->exec("UPDATE payments SET status = 'FAILED', failureCode = 'CANCELLED_BY_USER', updatedAt = ? WHERE subscriptionId = ? AND status IN ('INITIATED','PENDING')", [Db::now(), $id]);
            });
            return ['status' => 'CANCELLED', 'accessUntil' => null];
        }
        if ($s['status'] !== 'ACTIVE') throw new ApiError(409, 'INVALID_STATE', 'This membership is not active.');
        $db->update('subscriptions', ['cancelAtPeriodEnd' => 1, 'cancelledAt' => Db::now(), 'cancellationReason' => $q->str('reason', 0, 300, false), 'updatedAt' => Db::now()], ['id' => $id]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'subscription.cancel_requested', 'resourceType' => 'subscription', 'resourceId' => $id]);
        return ['status' => 'ACTIVE', 'cancelAtPeriodEnd' => true, 'accessUntil' => $s['currentPeriodEnd']];
    }

    /** @return array<string,mixed> */
    public static function purchase(Auth $a, Request $q): array
    {
        Gates::assertTransactions(); self::bank(); self::payer($a);
        $db = Db::get(); $contentId = (string) $q->str('contentId', 36, 36);
        $c = $db->one('SELECT * FROM content WHERE id = ?', [$contentId]);
        $forSale = $c && $c['status'] === 'PUBLISHED' && $c['priceKobo'] && $db->one("SELECT id FROM content_access_rules WHERE contentId = ? AND kind = 'PURCHASE'", [$contentId]);
        if (!$forSale) throw new ApiError(404, 'NOT_FOUND', 'This item is not for sale.');
        if ($c['classification'] !== 'GENERAL') Gates::assertClassification($c['classification']);
        $acct = $db->one('SELECT * FROM creator_accounts WHERE id = ?', [$c['creatorAccountId']]);
        if (!$acct || $acct['status'] !== 'APPROVED') throw new ApiError(404, 'NOT_FOUND', 'This item is not for sale.');
        if ($acct['userId'] === $a->userId) throw new ApiError(400, 'OWN_CONTENT', 'You cannot buy your own content.');
        $nowS = Db::now();
        if ($db->one("SELECT id FROM entitlements WHERE userId = ? AND resourceType = 'CONTENT' AND contentId = ? AND revokedAt IS NULL AND (validUntil IS NULL OR validUntil > ?)", [$a->userId, $contentId, $nowS])) throw new ApiError(409, 'ALREADY_OWNED', 'You already own this.');
        foreach ($db->all("SELECT id FROM purchases WHERE buyerId = ? AND contentId = ? AND status = 'PENDING'", [$a->userId, $contentId]) as $pu)
            if ($open = self::openPayment('purchaseId', $pu['id'])) return self::instructions($open);
        $puId = Db::uuid();
        $db->insert('purchases', ['id' => $puId, 'buyerId' => $a->userId, 'product' => 'CONTENT', 'contentId' => $contentId, 'creatorAccountId' => $acct['id'], 'priceKobo' => (int) $c['priceKobo'], 'currency' => 'NGN', 'status' => 'PENDING', 'createdAt' => Db::now()]);
        $p = self::newPayment($a->userId, $acct['id'], 'PURCHASE', (int) $c['priceKobo'], null, $puId, '1');
        Audit::record(['actorUserId' => $a->userId, 'action' => 'payment.initiated', 'resourceType' => 'payment', 'resourceId' => $p['id'], 'metadata' => ['purpose' => 'PURCHASE', 'amountKobo' => (int) $c['priceKobo']]]);
        return self::instructions($p);
    }

    /** @return array<string,string> */
    public static function markSent(Auth $a, string $id): array
    {
        $db = Db::get();
        $p = $db->one('SELECT * FROM payments WHERE id = ?', [$id]);
        if (!$p || $p['userId'] !== $a->userId) throw new ApiError(404, 'NOT_FOUND', 'Payment not found.');
        $n = $db->exec("UPDATE payments SET status = 'PENDING', updatedAt = ? WHERE id = ? AND status = 'INITIATED'", [Db::now(), $id]);
        if ($n === 0 && $p['status'] !== 'PENDING') throw new ApiError(409, 'INVALID_STATE', 'This payment is already settled or closed.');
        return ['status' => 'PENDING'];
    }

    /** @return array<int,array<string,mixed>> */
    public static function myPayments(Auth $a): array
    {
        return array_map(fn ($p) => ['id' => $p['id'], 'reference' => $p['providerRef'], 'amountKobo' => (int) $p['amountKobo'], 'purpose' => $p['purpose'], 'status' => $p['status'], 'createdAt' => $p['createdAt'], 'settledAt' => $p['settledAt'],
            'refundedKobo' => (int) $p['refundedKobo'], 'failureReason' => $p['status'] === 'FAILED' ? ($p['rejectionReason'] ?? $p['failureCode']) : null],
            Db::get()->all('SELECT * FROM payments WHERE userId = ? ORDER BY createdAt DESC LIMIT 50', [$a->userId]));
    }

    /** @return array<int,array<string,mixed>> */
    public static function mySubscriptions(Auth $a): array
    {
        $db = Db::get(); $now = self::nowMs(); $out = [];
        foreach ($db->all('SELECT * FROM subscriptions WHERE subscriberId = ? ORDER BY createdAt DESC LIMIT 50', [$a->userId]) as $s) {
            $t = $db->one('SELECT name FROM membership_tiers WHERE id = ?', [$s['tierId']]);
            $p = $db->one('SELECT username FROM creator_profiles WHERE creatorAccountId = ?', [$s['creatorAccountId']]);
            // Status is derived from the period so it is right even before the background sweep has run.
            $expired = $s['status'] === 'ACTIVE' && $s['currentPeriodEnd'] && Db::ts($s['currentPeriodEnd']) <= $now;
            $out[] = ['id' => $s['id'], 'tier' => $t['name'] ?? null, 'creator' => $p['username'] ?? null, 'interval' => $s['billingInterval'], 'priceKobo' => (int) $s['priceKobo'],
                'status' => $expired ? 'EXPIRED' : $s['status'], 'currentPeriodEnd' => $s['currentPeriodEnd'], 'cancelAtPeriodEnd' => (bool) $s['cancelAtPeriodEnd']];
        }
        return $out;
    }

    /** Cron (hourly): closes lapsed memberships. Entitlements are time-bound already, so access never outlives the period. */
    public static function sweepExpired(): int
    {
        $db = Db::get(); $n = 0;
        foreach ($db->all("SELECT id, cancelAtPeriodEnd FROM subscriptions WHERE status = 'ACTIVE' AND currentPeriodEnd IS NOT NULL AND currentPeriodEnd <= ?", [Db::now()]) as $s) {
            $db->update('subscriptions', ['status' => $s['cancelAtPeriodEnd'] ? 'CANCELLED' : 'EXPIRED', 'updatedAt' => Db::now()], ['id' => $s['id']]); $n++;
        }
        $db->exec("UPDATE upload_sessions SET status = 'EXPIRED' WHERE status = 'OPEN' AND expiresAt <= ?", [Db::now()]);
        return $n;
    }

    // ───────────── finance staff ─────────────
    /** @return array<int,array<string,mixed>> */
    public static function pending(): array
    {
        return array_map(fn ($p) => ['id' => $p['id'], 'reference' => $p['providerRef'], 'amountKobo' => (int) $p['amountKobo'], 'purpose' => $p['purpose'], 'status' => $p['status'], 'createdAt' => $p['createdAt'], 'claimedSent' => $p['status'] === 'PENDING'],
            Db::get()->all("SELECT * FROM payments WHERE status IN ('PENDING','INITIATED') ORDER BY (status = 'PENDING') DESC, createdAt ASC LIMIT 400"));
    }

    private static function assertNotSelfDealing(string $staffId, array $p): void
    {
        $acct = Db::get()->one('SELECT userId FROM creator_accounts WHERE id = ?', [$p['creatorAccountId']]);
        if ($p['userId'] === $staffId || ($acct && $acct['userId'] === $staffId)) throw new ApiError(403, 'SELF_DEALING', 'You cannot act on a payment you are party to.');
    }

    /** @return array<string,string> */
    public static function confirm(Auth $a, string $id, Request $q): array
    {
        $db = Db::get();
        $p = $db->one('SELECT * FROM payments WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Payment not found.');
        if (!in_array($p['status'], self::OPEN, true)) throw new ApiError(409, 'INVALID_STATE', 'This payment is already settled or closed.');
        self::assertNotSelfDealing($a->userId, $p);
        $ref = trim((string) $q->str('bankReference', 6, 64)); $received = (int) $q->int('receivedKobo', 1, PHP_INT_MAX);
        if ($received !== (int) $p['amountKobo']) throw new ApiError(409, 'AMOUNT_MISMATCH', 'The amount received does not match the amount due. Do not confirm; reject it or contact the payer.', ['dueKobo' => (int) $p['amountKobo'], 'receivedKobo' => $received]);
        try {
            // Confirming money that has really arrived is deliberately NOT blocked by the activation gate: a closed gate stops new charges, not recording funds already received.
            $db->tx(function () use ($db, $p, $ref, $a): void {
                $n = $db->exec("UPDATE payments SET status = 'SUCCEEDED', settledAt = ?, bankReference = ?, confirmedById = ?, updatedAt = ? WHERE id = ? AND status IN ('INITIATED','PENDING')", [Db::now(), $ref, $a->userId, Db::now(), $p['id']]);
                if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This payment was just settled by someone else.');
                self::postCharge($p, $ref);
                self::activate($p);
            }, 'payment:' . $p['id']);
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) throw new ApiError(409, 'BANK_REFERENCE_USED', 'That bank reference has already been used to confirm another payment.');
            throw $e;
        }
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payment.confirmed', 'resourceType' => 'payment', 'resourceId' => $p['id'], 'metadata' => ['bankReference' => $ref, 'amountKobo' => (int) $p['amountKobo']]]);
        Notify::to($p['userId'], 'payment', 'Payment confirmed', 'Your transfer was received. Your access is now active.', '/billing');
        return ['status' => 'SUCCEEDED'];
    }

    /** @return array<string,string> */
    public static function reject(Auth $a, string $id, Request $q): array
    {
        $reason = trim((string) $q->str('reason', 5, 300)); $db = Db::get();
        $p = $db->one('SELECT * FROM payments WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Payment not found.');
        self::assertNotSelfDealing($a->userId, $p);
        $n = $db->exec("UPDATE payments SET status = 'FAILED', failureCode = 'REJECTED_BY_FINANCE', rejectionReason = ?, confirmedById = ?, updatedAt = ? WHERE id = ? AND status IN ('INITIATED','PENDING')", [$reason, $a->userId, Db::now(), $id]);
        if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This payment is already settled or closed.');
        if ($p['purchaseId']) $db->exec("UPDATE purchases SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [$p['purchaseId']]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payment.rejected', 'resourceType' => 'payment', 'resourceId' => $id, 'metadata' => ['reason' => $reason]]);
        Notify::to($p['userId'], 'payment', 'Payment not confirmed', $reason, '/billing');
        return ['status' => 'FAILED'];
    }

    /** @return array<string,int|string|null> */
    private static function splits(array $p): array
    {
        $sp = Revenue::split((int) $p['amountKobo'], (int) $p['commissionBps']);
        $commission = $sp['platform']; $net = $sp['creator']; $studioId = null; $studioShare = 0;
        $db = Db::get();
        $rel = $db->one("SELECT studioId, studioShareBps FROM creator_studio_relationships WHERE creatorAccountId = ? AND status = 'ACTIVE' LIMIT 1", [$p['creatorAccountId']]);
        if ($rel && (int) $rel['studioShareBps'] > 0) {
            $s = $db->one('SELECT id, status FROM studios WHERE id = ?', [$rel['studioId']]);
            if ($s && $s['status'] === 'ACTIVE') { $studioId = $s['id']; $studioShare = intdiv($net * (int) $rel['studioShareBps'], 10_000); }
        }
        return ['commission' => $commission, 'creatorShare' => $net - $studioShare, 'studioShare' => $studioShare, 'studioId' => $studioId];
    }

    private static function postCharge(array $p, string $bankRef): void
    {
        // The rule in force when the money is confirmed applies (an unsettled payment created under an older rate is not paid out at it).
        $p['commissionBps'] = Revenue::platformBps();
        Db::get()->update('payments', ['commissionBps' => $p['commissionBps']], ['id' => $p['id']]);
        $s = self::splits($p);
        Ledger::ensureAccount('PLATFORM_BANK'); Ledger::ensureAccount('PLATFORM_COMMISSION_REVENUE'); Ledger::ensurePayable('CREATOR', $p['creatorAccountId']);
        // Referral reward: carved out of the platform's own commission, never out of the creator's share.
        $ref = Referrals::rewardFor((string) $p['creatorAccountId'], (int) $s['commission']);
        if ($ref) Ledger::ensurePayable('CREATOR', $ref['referrerAccountId']);
        $legs = [['code' => 'PLATFORM_BANK', 'direction' => 'DEBIT', 'amountKobo' => (int) $p['amountKobo']],
            ['code' => 'PLATFORM_COMMISSION_REVENUE', 'direction' => 'CREDIT', 'amountKobo' => $s['commission'] - ($ref['amount'] ?? 0)],
            ['code' => Ledger::payableCode('CREATOR', $p['creatorAccountId']), 'direction' => 'CREDIT', 'amountKobo' => $s['creatorShare']]];
        if ($s['studioId'] && $s['studioShare'] > 0) { Ledger::ensurePayable('STUDIO', $s['studioId']); $legs[] = ['code' => Ledger::payableCode('STUDIO', $s['studioId']), 'direction' => 'CREDIT', 'amountKobo' => $s['studioShare']]; }
        if ($ref) $legs[] = ['code' => Ledger::payableCode('CREATOR', $ref['referrerAccountId']), 'direction' => 'CREDIT', 'amountKobo' => $ref['amount']];
        if (Ledger::post('CHARGE_SETTLED', "charge:{$p['id']}", "Bank transfer {$p['providerRef']} (bank ref $bankRef)", $legs, ['paymentId' => $p['id']]) && $ref) Referrals::recordReward((string) $p['id'], $ref['referrerAccountId'], (string) $p['creatorAccountId'], $ref['amount']);
    }

    private static function activate(array $p): void
    {
        $db = Db::get(); $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        if ($p['subscriptionId']) {
            $sub = $db->one('SELECT * FROM subscriptions WHERE id = ?', [$p['subscriptionId']]);
            $months = $sub['billingInterval'] === 'ANNUAL' ? 12 : 1;
            $running = $sub['status'] === 'ACTIVE' && $sub['currentPeriodEnd'] && Db::ts($sub['currentPeriodEnd']) > $now->getTimestamp() * 1000;
            $start = $running ? self::dt($sub['currentPeriodEnd']) : $now; // paying early never wastes time already paid for
            $end = self::dbDate(self::addMonths($start, $months));
            $db->update('subscriptions', ['status' => 'ACTIVE', 'priceKobo' => (int) $p['amountKobo'], 'currentPeriodStart' => $running && $sub['currentPeriodStart'] ? $sub['currentPeriodStart'] : Db::now(), 'currentPeriodEnd' => $end, 'cancelAtPeriodEnd' => 0, 'cancelledAt' => null, 'failedPaymentCount' => 0, 'updatedAt' => Db::now()], ['id' => $sub['id']]);
            $e = $db->one('SELECT id FROM entitlements WHERE subscriptionId = ? ORDER BY createdAt ASC LIMIT 1', [$sub['id']]);
            if ($e) $db->update('entitlements', ['validUntil' => $end, 'revokedAt' => null, 'revokedReason' => null], ['id' => $e['id']]);
            else $db->insert('entitlements', ['id' => Db::uuid(), 'userId' => $sub['subscriberId'], 'resourceType' => 'CREATOR_TIER', 'source' => 'SUBSCRIPTION', 'creatorAccountId' => $sub['creatorAccountId'], 'tierId' => $sub['tierId'], 'subscriptionId' => $sub['id'], 'validFrom' => Db::now(), 'validUntil' => $end, 'createdAt' => Db::now()]);
            if (!$db->one('SELECT id FROM follows WHERE followerId = ? AND creatorAccountId = ?', [$sub['subscriberId'], $sub['creatorAccountId']]))
                $db->insert('follows', ['id' => Db::uuid(), 'followerId' => $sub['subscriberId'], 'creatorAccountId' => $sub['creatorAccountId'], 'createdAt' => Db::now()]);
        }
        if ($p['purchaseId']) {
            $pu = $db->one('SELECT * FROM purchases WHERE id = ?', [$p['purchaseId']]);
            $db->update('purchases', ['status' => 'COMPLETED', 'completedAt' => Db::now()], ['id' => $pu['id']]);
            $db->insert('entitlements', ['id' => Db::uuid(), 'userId' => $pu['buyerId'], 'resourceType' => 'CONTENT', 'source' => 'PURCHASE', 'creatorAccountId' => $pu['creatorAccountId'], 'contentId' => $pu['contentId'], 'purchaseId' => $pu['id'], 'validFrom' => Db::now(), 'createdAt' => Db::now()]);
        }
    }

    /** @return array<string,string> */
    public static function refund(Auth $a, string $id, Request $q): array
    {
        $db = Db::get();
        $p = $db->one('SELECT * FROM payments WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Payment not found.');
        if (!in_array($p['status'], ['SUCCEEDED', 'PARTIALLY_REFUNDED'], true)) throw new ApiError(409, 'INVALID_STATE', 'Only settled payments can be refunded.');
        self::assertNotSelfDealing($a->userId, $p);
        $amount = (int) $q->int('amountKobo', 1, PHP_INT_MAX); $reason = trim((string) $q->str('reason', 5, 300)); $ref = trim((string) $q->str('bankReference', 6, 64));
        $left = (int) $p['amountKobo'] - (int) $p['refundedKobo'];
        if ($amount > $left) throw new ApiError(400, 'REFUND_TOO_LARGE', 'That is more than is left to refund.', ['refundableKobo' => $left]);
        $full = (int) $p['refundedKobo'] + $amount === (int) $p['amountKobo'];
        $refundId = Db::uuid();
        $db->tx(function () use ($db, $p, $amount, $full, $reason, $ref, $a, $refundId): void {
            // Optimistic claim on the refunded total: two concurrent refunds cannot both pass the limit check.
            $n = $db->exec("UPDATE payments SET refundedKobo = ?, status = ?, updatedAt = ? WHERE id = ? AND refundedKobo = ? AND status IN ('SUCCEEDED','PARTIALLY_REFUNDED')",
                [(int) $p['refundedKobo'] + $amount, $full ? 'REFUNDED' : 'PARTIALLY_REFUNDED', Db::now(), $p['id'], (int) $p['refundedKobo']]);
            if ($n !== 1) throw new ApiError(409, 'CONFLICT', 'This payment changed while you were refunding it. Reload and try again.');
            $db->insert('refunds', ['id' => $refundId, 'paymentId' => $p['id'], 'amountKobo' => $amount, 'reason' => $reason, 'status' => 'COMPLETED', 'requestedById' => $a->userId, 'approvedById' => $a->userId, 'providerRef' => $ref, 'createdAt' => Db::now(), 'completedAt' => Db::now()]);
            self::postRefund($p, $amount, $refundId, $full);
            if ($full) self::revokeAccess($p, $reason);
        }, 'payment:' . $p['id']);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'payment.refunded', 'resourceType' => 'payment', 'resourceId' => $p['id'], 'metadata' => ['refundId' => $refundId, 'amountKobo' => $amount, 'reason' => $reason, 'full' => $full]]);
        return ['refundId' => $refundId, 'status' => $full ? 'REFUNDED' : 'PARTIALLY_REFUNDED'];
    }

    /**
     * Reverses the original split pro rata, so commission and earnings shrink in proportion. A full refund reverses exactly what
     * is left on every account (no rounding drift across partial refunds); otherwise the rounding remainder goes to the account
     * with most room, never beyond what was originally credited.
     */
    private static function postRefund(array $p, int $amount, string $refundId, bool $full): void
    {
        $db = Db::get();
        $orig = $db->one('SELECT id FROM ledger_transactions WHERE idempotencyKey = ?', ["charge:{$p['id']}"]) ?? throw new \LogicException('Original charge posting missing');
        $rem = [];
        foreach ($db->all("SELECT a.code, e.amountKobo FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.accountId WHERE e.transactionId = ? AND e.direction = 'CREDIT'", [$orig['id']]) as $e) $rem[$e['code']] = ['orig' => (int) $e['amountKobo'], 'left' => (int) $e['amountKobo']];
        foreach ($db->all("SELECT a.code, SUM(e.amountKobo) AS s FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.accountId JOIN ledger_transactions t ON t.id = e.transactionId WHERE t.paymentId = ? AND t.kind = 'REFUND' AND e.direction = 'DEBIT' GROUP BY a.code", [$p['id']]) as $r)
            if (isset($rem[$r['code']])) $rem[$r['code']]['left'] -= (int) $r['s'];
        $share = [];
        if ($full) { foreach ($rem as $c => $x) $share[$c] = $x['left']; }
        else {
            foreach ($rem as $c => $x) $share[$c] = min($x['left'], intdiv($x['orig'] * $amount, (int) $p['amountKobo']));
            $short = $amount - array_sum($share);
            uasort($rem, fn ($a, $b) => $b['left'] <=> $a['left']);
            foreach ($rem as $c => $x) { if ($short <= 0) break; $room = $x['left'] - $share[$c]; $add = min($room, $short); $share[$c] += $add; $short -= $add; }
        }
        if (array_sum($share) !== $amount || min($share) < 0) throw new \LogicException('Refund allocation does not add up');
        Ledger::ensureAccount('PLATFORM_BANK');
        $legs = [['code' => 'PLATFORM_BANK', 'direction' => 'CREDIT', 'amountKobo' => $amount]];
        foreach ($share as $c => $v) $legs[] = ['code' => $c, 'direction' => 'DEBIT', 'amountKobo' => $v];
        Ledger::post('REFUND', "refund:$refundId", "Refund of {$p['providerRef']}", $legs, ['paymentId' => $p['id'], 'refundId' => $refundId]);
    }

    private static function revokeAccess(array $p, string $reason): void
    {
        $db = Db::get(); $now = Db::now();
        if ($p['subscriptionId']) {
            $db->exec('UPDATE entitlements SET revokedAt = ?, revokedReason = ? WHERE subscriptionId = ? AND revokedAt IS NULL', [$now, mb_substr("refund: $reason", 0, 300), $p['subscriptionId']]);
            $db->update('subscriptions', ['status' => 'CANCELLED', 'cancelledAt' => $now, 'cancellationReason' => 'refunded', 'updatedAt' => $now], ['id' => $p['subscriptionId']]);
        }
        if ($p['purchaseId']) {
            $db->exec('UPDATE entitlements SET revokedAt = ?, revokedReason = ? WHERE purchaseId = ? AND revokedAt IS NULL', [$now, mb_substr("refund: $reason", 0, 300), $p['purchaseId']]);
            $db->update('purchases', ['status' => 'REFUNDED'], ['id' => $p['purchaseId']]);
        }
    }
}
