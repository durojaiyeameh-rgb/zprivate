<?php
declare(strict_types=1);

use Zg\{Content, Config, Crypto, Db, Ledger, Mailer, Media, Payouts};

const OPEN_CFG = ['LIVE_TRANSACTIONS_ENABLED' => true, 'LEGAL_APPROVAL_REF' => 'LEGAL-TEST', 'PAYMENT_PROVIDER' => 'bank_transfer', 'PAYMENT_PROVIDER_APPROVAL_REF' => 'PP-TEST',
    'BANK_TRANSFER_BANK_NAME' => 'Kuda MFB', 'BANK_TRANSFER_ACCOUNT_NAME' => 'Shey Deal Dey Company', 'BANK_TRANSFER_ACCOUNT_NUMBER' => '0123456789'];

function storageDir(): string { $d = sys_get_temp_dir() . '/zg-test-' . bin2hex(random_bytes(4)); mkdir($d, 0700, true); return $d; }
function devCfg(array $extra = []): array { return array_merge(OPEN_CFG, ['APP_ENV' => 'development', 'MEDIA_SCAN_MODE' => 'skip', 'STORAGE_DIR' => storageDir()], $extra); }

/** Approved creator (shortcut: DB flip instead of the full identity review, which PeopleTest covers). Leaves them logged in. */
function creator(string $email = 'cr@example.com', string $username = 'ada_x'): array
{
    $uid = person($email);
    applyCreator($username);
    $acct = (string) Db::get()->val('SELECT id FROM creator_accounts WHERE userId = ?', [$uid]);
    Db::get()->update('creator_accounts', ['status' => 'APPROVED', 'approvedAt' => Db::now()], ['id' => $acct]);
    Db::get()->update('users', ['roles' => json_encode(['SUBSCRIBER', 'INDIVIDUAL_CREATOR'])], ['id' => $uid]);
    T::call('POST', '/auth/logout'); login($email);
    return [$uid, $acct];
}
function finance(string $email = 'fin@example.com'): string
{
    $id = person($email, 'Fin Officer');
    Db::get()->update('users', ['roles' => json_encode(['FINANCE_ADMIN'])], ['id' => $id]);
    T::call('POST', '/auth/logout'); login($email);
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret'];
    T::call('POST', '/auth/mfa/confirm', ['code' => Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login($email);
    T::call('POST', '/auth/mfa/verify', ['code' => Crypto::totp($secret, time() + 30)]);
    return $id;
}
function tier(int $monthly = 500_000): string
{
    [$s, $b] = T::call('POST', '/studio/tiers', ['name' => 'Gold', 'rank' => 2, 'monthlyPriceKobo' => $monthly, 'annualPriceKobo' => $monthly * 10, 'benefits' => ['Early access']]);
    T::eq($s, 200, 'tier ' . json_encode($b));
    return $b['id'];
}
function textPost(array $rules, ?int $price = null, string $cls = 'GENERAL'): string
{
    [$s, $b] = T::call('POST', '/studio/content', ['type' => 'TEXT', 'title' => 'Hello', 'body' => 'Members only words', 'classification' => $cls]); T::eq($s, 200, json_encode($b)); $id = $b['id'];
    [$s, $b] = T::call('PUT', "/studio/content/$id/access", ['rules' => $rules] + ($price ? ['priceKobo' => $price] : [])); T::eq($s, 200, json_encode($b));
    [$s, $b] = T::call('POST', "/studio/content/$id/rights", ['ownsRights' => true, 'allParticipantsAdultAndConsented' => true]); T::eq($s, 200);
    return $id;
}
function publish(string $contentId): void
{
    [$s] = T::call('POST', "/studio/content/$contentId/submit"); T::eq($s, 200, 'submit');
    Db::get()->update('content', ['status' => 'PUBLISHED', 'publishedAt' => Db::now()], ['id' => $contentId]);
}
function jpeg(): string { return "\xFF\xD8\xFF\xE0" . str_repeat("\x00", 40); }
function uploadJpeg(): string
{
    $body = jpeg();
    [$s, $b] = T::call('POST', '/media/uploads', ['mimeType' => 'image/jpeg', 'sizeBytes' => strlen($body)]); T::eq($s, 200, json_encode($b));
    [$s, $b] = T::raw('PUT', '/media/uploads/' . $b['uploadId'], $body, 'image/jpeg'); T::eq($s, 200, json_encode($b));
    return $b['assetId'];
}
function ledgerBalanced(): void { $l = Ledger::summary(); T::ok($l['balanced'], 'ledger balanced ' . json_encode($l)); }
function bal(string $code): int { foreach (Ledger::summary()['accounts'] as $a) if ($a['code'] === $code) return $a['balanceKobo']; return 0; }

T::test('tiers: creator-only, limits, duplicate names, public listing shows only active tiers', function () {
    person('sub@example.com');
    [$s, $b] = T::call('POST', '/studio/tiers', ['name' => 'X', 'rank' => 1, 'monthlyPriceKobo' => 500_000]); T::eq($s, 403);
    creator();
    [$s, $b] = T::call('POST', '/studio/tiers', ['name' => 'Cheap', 'rank' => 1, 'monthlyPriceKobo' => 100]); T::eq($b['error']['code'], 'VALIDATION_FAILED', 'min price ₦500');
    $id = tier();
    [$s, $b] = T::call('POST', '/studio/tiers', ['name' => 'Gold', 'rank' => 1, 'monthlyPriceKobo' => 500_000]); T::eq($b['error']['code'], 'TIER_NAME_TAKEN');
    T::call('POST', '/studio/tiers', ['name' => 'Silver', 'rank' => 1, 'monthlyPriceKobo' => 100_000]);
    [$s, $b] = T::call('PUT', "/studio/tiers/$id", ['isActive' => false]); T::eq($b['isActive'], false);
    T::call('POST', '/auth/logout');
    [$s, $b] = T::call('GET', '/creators/ada_x/tiers'); T::eq($s, 200); T::eq(array_column($b, 'name'), ['Silver']);
    [$s] = T::call('GET', '/creators/nobody_x/tiers'); T::eq($s, 404);
});

T::test('content: gates fail closed for restricted classes; full lifecycle with moderation; locked/public views; no existence leak', function () {
    T::fresh(devCfg());
    creator();
    [$s, $b] = T::call('POST', '/studio/content', ['type' => 'TEXT', 'title' => 'x', 'classification' => 'EXPLICIT']); T::eq($s, 503); T::eq($b['error']['code'], 'ACTIVATION_GATE_CLOSED');
    $t = tier();
    $id = textPost([['kind' => 'PUBLIC_PREVIEW'], ['kind' => 'TIER', 'tierId' => $t]]);
    [$s, $b] = T::call('PUT', "/studio/content/$id/access", ['rules' => [['kind' => 'PURCHASE']]]); T::eq($b['error']['code'], 'PRICE_REQUIRED');
    [$s, $b] = T::call('PUT', "/studio/content/$id/access", ['rules' => [['kind' => 'TIER', 'tierId' => Db::uuid()]]]); T::eq($b['error']['code'], 'INVALID_TIER');
    [$s, $b] = T::call('GET', "/content/$id"); T::eq($b['access'], 'OWNER');
    [$s, $b] = T::call('POST', "/studio/content/$id/submit"); T::eq($s, 200); T::eq($b['status'], 'PENDING_MODERATION');
    [$s, $b] = T::call('PUT', "/studio/content/$id", ['title' => 'edit']); T::eq($b['error']['code'], 'NOT_EDITABLE');
    [$s] = T::call('GET', "/content/$id"); T::eq($s, 200);
    T::call('POST', '/auth/logout');
    [$s, $b] = T::call('GET', "/content/$id"); T::eq($s, 404, 'unpublished content does not exist for the public');
    // a moderator (separate user) decides
    $m = person('mod@example.com', 'Moddy'); Db::get()->update('users', ['roles' => json_encode(['MODERATOR'])], ['id' => $m]);
    T::call('POST', '/auth/logout'); login('mod@example.com');
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret']; T::call('POST', '/auth/mfa/confirm', ['code' => Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login('mod@example.com'); T::call('POST', '/auth/mfa/verify', ['code' => Crypto::totp($secret, time() + 30)]);
    [$s, $q] = T::call('GET', '/admin/moderation/content'); T::eq(count($q), 1);
    [$s, $b] = T::call('POST', "/admin/moderation/content/$id/decide", ['decision' => 'REJECT']); T::eq($b['error']['code'], 'REASON_REQUIRED');
    [$s, $b] = T::call('POST', "/admin/moderation/content/$id/decide", ['decision' => 'APPROVE']); T::eq($b['status'], 'PUBLISHED');
    T::call('POST', '/auth/logout');
    [$s, $b] = T::call('GET', '/content/public'); T::eq(count($b), 1); T::eq($b[0]['creator']['username'], 'ada_x'); T::ok(!isset($b[0]['body']) && !isset($b[0]['media']), 'metadata only');
    [$s, $b] = T::call('GET', "/content/$id"); T::eq($b['access'], 'GRANTED', 'public preview');
    // a restricted classification cannot be published once the gate is closed, even if submitted earlier
    T::fresh(devCfg(['RESTRICTED_CONTENT_ENABLED' => true]));
    creator(); $r = textPost([['kind' => 'FOLLOWERS']], null, 'SENSUAL');
    [$s] = T::call('POST', "/studio/content/$r/submit"); T::eq($s, 200);
    Db::get()->insert('policy_settings', ['key' => 'gates.restricted_content', 'value' => 'false', 'updatedAt' => Db::now()]);
    T::call('POST', '/auth/logout'); $m = person('mod@example.com'); Db::get()->update('users', ['roles' => json_encode(['MODERATOR'])], ['id' => $m]);
    T::call('POST', '/auth/logout'); login('mod@example.com');
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret']; T::call('POST', '/auth/mfa/confirm', ['code' => Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login('mod@example.com'); T::call('POST', '/auth/mfa/verify', ['code' => Crypto::totp($secret, time() + 30)]);
    [$s, $b] = T::call('POST', "/admin/moderation/content/$r/decide", ['decision' => 'APPROVE']); T::eq($s, 503); T::eq($b['error']['code'], 'ACTIVATION_GATE_CLOSED');
});

T::test('media: scanner-less uploads fail closed; type sniffing; signed user-bound URLs re-checked at delivery; takedown cuts access', function () {
    T::fresh(OPEN_CFG + ['STORAGE_DIR' => storageDir()]); // production-like: scan required, no scanner
    creator();
    $asset = uploadJpeg();
    T::eq(Db::get()->val('SELECT processingStatus FROM media_assets WHERE id = ?', [$asset]), 'UPLOADED', 'not READY without a scan');
    [$s, $b] = T::call('POST', '/studio/content', ['type' => 'PHOTO', 'title' => 'p', 'classification' => 'GENERAL']); $cid = $b['id'];
    T::call('PUT', "/studio/content/$cid/access", ['rules' => [['kind' => 'FOLLOWERS']]]); T::call('POST', "/studio/content/$cid/rights", ['ownsRights' => true, 'allParticipantsAdultAndConsented' => true]);
    T::eq(T::call('POST', "/studio/content/$cid/media/$asset")[0], 200);
    [$s, $b] = T::call('POST', "/studio/content/$cid/submit"); T::eq($b['error']['code'], 'MEDIA_NOT_READY');
    [$s, $b] = T::call('POST', '/media/uploads', ['mimeType' => 'image/jpeg', 'sizeBytes' => 40]); [$s, $b] = T::raw('PUT', '/media/uploads/' . $b['uploadId'], "GIF89a" . str_repeat('x', 30), 'image/jpeg'); T::eq($b['error']['code'], 'CONTENT_MISMATCH');
    [$s, $b] = T::call('POST', '/media/uploads', ['mimeType' => 'application/x-php', 'sizeBytes' => 20]); T::eq($b['error']['code'], 'UNSUPPORTED_TYPE');
    [$s, $b] = T::call('POST', '/media/uploads', ['mimeType' => 'image/jpeg', 'sizeBytes' => 999_999_999]); T::eq($s, 413);
    [$s, $b] = T::call('POST', '/media/uploads', ['mimeType' => 'image/jpeg', 'sizeBytes' => 100]); [$s, $b] = T::raw('PUT', '/media/uploads/' . $b['uploadId'], jpeg() . str_repeat('x', 100), 'image/jpeg'); T::eq($s, 413);
    // storage is outside any web root and keys are creator-scoped + unguessable
    $key = (string) Db::get()->val('SELECT storageKey FROM media_assets WHERE id = ?', [$asset]);
    T::ok(preg_match('#^u/[0-9a-f-]{36}/[0-9a-f]{36}\.jpg$#', $key) === 1); T::ok(is_file(Config::get()->str('STORAGE_DIR') . '/' . $key));

    // dev path with scanner skipped: full delivery checks
    T::fresh(devCfg());
    [$cu] = creator(); $asset = uploadJpeg();
    [$s, $b] = T::call('POST', '/studio/content', ['type' => 'PHOTO', 'title' => 'p', 'classification' => 'GENERAL']); $cid = $b['id'];
    T::call('PUT', "/studio/content/$cid/access", ['rules' => [['kind' => 'FOLLOWERS']]]); T::call('POST', "/studio/content/$cid/rights", ['ownsRights' => true, 'allParticipantsAdultAndConsented' => true]);
    T::call('POST', "/studio/content/$cid/media/$asset"); T::eq(T::call('POST', "/studio/content/$cid/media/" . Db::uuid())[0], 404);
    publish($cid);
    $acct = (string) Db::get()->val('SELECT creatorAccountId FROM content WHERE id = ?', [$cid]);
    [$s, $b] = T::call('GET', "/content/$cid"); T::eq($b['access'], 'OWNER'); $ownerUrl = $b['media'][0]['url']; T::ok(str_contains($ownerUrl, '/api/v1/media/'));
    $path = fn (string $u) => substr($u, strlen('/api/v1'));
    // a subscriber who does not follow: locked, no media url, cannot use the owner's link
    T::call('POST', '/auth/logout'); $sub = person('sub@example.com');
    [$s, $b] = T::call('GET', "/content/$cid"); T::eq($b['access'], 'LOCKED'); T::ok(!isset($b['media']));
    [$s, $b] = T::call('GET', $path($ownerUrl)); T::eq($b['error']['code'], 'LINK_INVALID', 'link is bound to the user it was minted for');
    // follow → granted → URL works and returns the exact bytes
    Db::get()->insert('follows', ['id' => Db::uuid(), 'followerId' => $sub, 'creatorAccountId' => $acct, 'createdAt' => Db::now()]);
    [$s, $b] = T::call('GET', "/content/$cid"); T::eq($b['access'], 'GRANTED'); $url = $b['media'][0]['url'];
    ob_start(); $req = new Zg\Request('GET', $path(explode('?', $url)[0]), [], T::$jar, [], '203.0.113.9'); parse_str(explode('?', $url)[1], $qs); $req->query = $qs; ob_end_clean();
    [$s, $out] = T::rawGet($path($url)); T::eq($s, 200); T::eq($out, jpeg(), 'exact bytes');
    // tampering and expiry
    [$s, $b] = T::call('GET', preg_replace('/exp=\d+/', 'exp=' . (time() + 99999), $path($url))); T::eq($b['error']['code'], 'LINK_INVALID', 'tampered expiry');
    $expired = Media::signUrl($asset, $sub); [, , $q] = [0, 0, 0]; $old = time() - 10; $sig = (new ReflectionMethod(Media::class, 'mac'))->invoke(null, $asset, $sub, $old);
    [$s, $b] = T::call('GET', "/media/$asset?uid=$sub&exp=$old&sig=$sig"); T::eq($b['error']['code'], 'LINK_INVALID', 'expired link');
    // unfollow → the already-minted URL stops working (access re-checked at delivery)
    Db::get()->exec('DELETE FROM follows');
    [$s, $b] = T::call('GET', $path($url)); T::eq($s, 404);
    Db::get()->insert('follows', ['id' => Db::uuid(), 'followerId' => $sub, 'creatorAccountId' => $acct, 'createdAt' => Db::now()]);
    T::eq(T::rawGet($path($url))[0], 200);
    Db::get()->update('content', ['status' => 'TAKEN_DOWN'], ['id' => $cid]);
    [$s, $b] = T::call('GET', $path($url)); T::eq($s, 404, 'takedown cuts access immediately');
    T::call('POST', '/auth/logout');
    [$s] = T::call('GET', $path($url)); T::eq($s, 401, 'delivery needs a session');
});

T::test('payments: closed gate refuses charges; bank-transfer subscription → pending → finance confirms; ledger balanced; access starts only then', function () {
    T::fresh(devCfg(['LIVE_TRANSACTIONS_ENABLED' => false]));
    [$cu, $acct] = creator(); $t = tier(); $post = textPost([['kind' => 'TIER', 'tierId' => $t]]); publish($post);
    T::call('POST', '/auth/logout'); person('sub@example.com');
    [$s, $b] = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY']); T::eq($s, 503); T::eq($b['error']['code'], 'ACTIVATION_GATE_CLOSED');
    T::fresh(devCfg());
    [$cu, $acct] = creator(); $t = tier(); $post = textPost([['kind' => 'TIER', 'tierId' => $t]]); publish($post);
    T::call('POST', '/auth/logout'); $sub = person('sub@example.com');
    [$s, $b] = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY']); T::eq($s, 200, json_encode($b));
    T::ok(preg_match('/^ZG-[2-9A-HJKMNP-Z]{8}$/', $b['reference']) === 1, 'reference format'); T::eq($b['amountKobo'], 500_000); T::eq($b['bank']['accountName'], 'Shey Deal Dey Company'); $pay = $b['paymentId']; $ref = $b['reference'];
    [$s, $b] = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY']); T::eq($b['reference'], $ref, 'same request → same reference');
    [$s, $b] = T::call('GET', "/content/$post"); T::eq($b['access'], 'LOCKED', 'no access before confirmation');
    [$s, $b] = T::call('POST', "/billing/payments/$pay/sent"); T::eq($b['status'], 'PENDING');
    [$s] = T::call('GET', '/admin/finance/payments/pending'); T::eq($s, 403);
    T::call('POST', '/auth/logout'); finance();
    [$s, $b] = T::call('GET', '/admin/finance/payments/pending'); T::eq($b[0]['reference'], $ref); T::eq($b[0]['claimedSent'], true);
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-REF-1', 'receivedKobo' => 400_000]); T::eq($b['error']['code'], 'AMOUNT_MISMATCH');
    T::eq(Db::get()->val('SELECT status FROM payments WHERE id = ?', [$pay]), 'PENDING', 'mismatch leaves it open');
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-REF-1', 'receivedKobo' => 500_000]); T::eq($s, 200, json_encode($b)); T::eq($b['status'], 'SUCCEEDED');
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-REF-2', 'receivedKobo' => 500_000]); T::eq($b['error']['code'], 'INVALID_STATE', 'cannot confirm twice');
    ledgerBalanced();
    T::eq(bal('PLATFORM_BANK'), 500_000); T::eq(bal('PLATFORM_COMMISSION_REVENUE'), 25_000, '5% platform share'); T::eq(bal("CREATOR:$acct:PAYABLE"), 475_000, 'creator receives 95%');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM follows WHERE followerId = ?', [$sub]), 1, 'subscriber follows creator');
    T::call('POST', '/auth/logout'); login('sub@example.com');
    [$s, $b] = T::call('GET', "/content/$post"); T::eq($b['access'], 'GRANTED');
    [$s, $b] = T::call('GET', '/billing/subscriptions'); T::eq($b[0]['status'], 'ACTIVE');
    [$s, $b] = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY']); T::eq($b['error']['code'], 'ALREADY_SUBSCRIBED');
    // the same bank credit cannot confirm a second payment
    [$s, $b] = T::call('POST', "/billing/subscriptions/" . Db::get()->val('SELECT id FROM subscriptions') . "/renew"); T::eq($s, 200); $pay2 = $b['paymentId'];
    T::call('POST', '/auth/logout'); finance_login();
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay2/confirm", ['bankReference' => 'KUDA-REF-1', 'receivedKobo' => 500_000]); T::eq($b['error']['code'], 'BANK_REFERENCE_USED');
    T::eq(Db::get()->val('SELECT status FROM payments WHERE id = ?', [$pay2]), 'INITIATED', 'rolled back cleanly');
    ledgerBalanced();
    // early renewal extends from the end of the paid period, never wasting time already paid for
    $end1 = Db::ts((string) Db::get()->val('SELECT currentPeriodEnd FROM subscriptions'));
    T::eq(T::call('POST', "/admin/finance/payments/$pay2/confirm", ['bankReference' => 'KUDA-REF-3', 'receivedKobo' => 500_000])[0], 200);
    $end2 = Db::ts((string) Db::get()->val('SELECT currentPeriodEnd FROM subscriptions'));
    T::ok($end2 - $end1 >= 27 * 86_400_000 && $end2 - $end1 <= 31 * 86_400_000, 'renewal adds one month to the existing period end');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM entitlements'), 1, 'one entitlement per subscription');
});

/** Logs a finance user back in with a fresh step-up. TOTP replay protection allows only a few codes per window, so the verified state is set directly. */
function finance_login(string $email = 'fin@example.com'): void
{
    login($email);
    Db::get()->exec('UPDATE sessions SET mfaPassedAt = ? WHERE userId = (SELECT id FROM users WHERE email = ?) AND mfaPassedAt IS NULL', [Db::now(), $email]);
}

T::test('refunds: partial then full; pro-rata reversal keeps the ledger balanced; full refund revokes access; self-dealing refused', function () {
    T::fresh(devCfg());
    [$cu, $acct] = creator(); $t = tier(); $post = textPost([['kind' => 'TIER', 'tierId' => $t]]); publish($post);
    T::call('POST', '/auth/logout'); $sub = person('sub@example.com');
    [, $b] = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY']); $pay = $b['paymentId'];
    T::call('POST', '/auth/logout'); finance();
    T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-REF-1', 'receivedKobo' => 500_000]);
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/refund", ['amountKobo' => 600_000, 'reason' => 'goodwill', 'bankReference' => 'OUT-0001']); T::eq($b['error']['code'], 'REFUND_TOO_LARGE');
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/refund", ['amountKobo' => 100_001, 'reason' => 'partial goodwill', 'bankReference' => 'OUT-0001']); T::eq($b['status'], 'PARTIALLY_REFUNDED');
    ledgerBalanced(); T::eq(bal('PLATFORM_BANK'), 500_000 - 100_001);
    T::eq(bal('PLATFORM_COMMISSION_REVENUE') + bal("CREATOR:$acct:PAYABLE"), 500_000 - 100_001, 'commission + creator shrink together, to the kobo');
    T::call('POST', '/auth/logout'); login('sub@example.com'); T::eq(T::call('GET', "/content/$post")[1]['access'], 'GRANTED', 'partial refund keeps access');
    T::call('POST', '/auth/logout'); finance_login();
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/refund", ['amountKobo' => 399_999, 'reason' => 'the rest', 'bankReference' => 'OUT-0002']); T::eq($b['status'], 'REFUNDED');
    ledgerBalanced(); T::eq(bal('PLATFORM_BANK'), 0); T::eq(bal("CREATOR:$acct:PAYABLE"), 0);
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/refund", ['amountKobo' => 1, 'reason' => 'again', 'bankReference' => 'OUT-0003']); T::eq($b['error']['code'], 'INVALID_STATE');
    T::call('POST', '/auth/logout'); login('sub@example.com'); T::eq(T::call('GET', "/content/$post")[1]['access'], 'LOCKED', 'full refund revokes access');
    T::eq(Db::get()->val('SELECT status FROM subscriptions'), 'CANCELLED');
});

T::test('finance cannot act on a payment they are party to', function () {
    T::fresh(devCfg());
    [$cu, $acct] = creator();
    T::call('POST', '/auth/logout'); $fin = finance();
    $pid = Db::uuid(); $now = Db::now();
    Db::get()->insert('payments', ['id' => $pid, 'userId' => $fin, 'creatorAccountId' => $acct, 'purpose' => 'PURCHASE', 'provider' => 'bank_transfer', 'providerRef' => 'ZG-AAAAAAAA', 'idempotencyKey' => 'k', 'amountKobo' => 500_000, 'currency' => 'NGN', 'commissionBps' => 1500, 'status' => 'PENDING', 'refundedKobo' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pid/confirm", ['bankReference' => 'KUDA-X-1', 'receivedKobo' => 500_000]); T::eq($b['error']['code'], 'SELF_DEALING');
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pid/reject", ['reason' => 'nope nope']); T::eq($b['error']['code'], 'SELF_DEALING');
    $pid2 = Db::uuid();
    Db::get()->insert('payments', ['id' => $pid2, 'userId' => $cu, 'creatorAccountId' => $acct, 'purpose' => 'PURCHASE', 'provider' => 'bank_transfer', 'providerRef' => 'ZG-BBBBBBBB', 'idempotencyKey' => 'k2', 'amountKobo' => 500_000, 'currency' => 'NGN', 'commissionBps' => 1500, 'status' => 'PENDING', 'refundedKobo' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
    Db::get()->update('creator_accounts', ['userId' => $fin], ['id' => $acct]);
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pid2/confirm", ['bankReference' => 'KUDA-X-2', 'receivedKobo' => 500_000]); T::eq($b['error']['code'], 'SELF_DEALING', 'also when the payee is the officer');
});

T::test('studio revenue share splits the creator net; one-off purchases grant a content entitlement; rejection leaves nothing behind', function () {
    T::fresh(devCfg());
    [$cu, $acct] = creator(); $post = textPost([['kind' => 'PURCHASE']], 300_000); publish($post);
    $studioId = Db::uuid(); $now = Db::now();
    Db::get()->insert('studios', ['id' => $studioId, 'slug' => 'night-owl', 'name' => 'Night Owl', 'status' => 'ACTIVE', 'createdAt' => $now, 'updatedAt' => $now]);
    Db::get()->insert('creator_studio_relationships', ['id' => Db::uuid(), 'creatorAccountId' => $acct, 'studioId' => $studioId, 'status' => 'ACTIVE', 'grantedPermissions' => '[]', 'studioShareBps' => 1000, 'invitedAt' => $now]);
    T::call('POST', '/auth/logout'); $buyer = person('buyer@example.com');
    [$s, $b] = T::call('POST', '/billing/purchases', ['contentId' => $post]); T::eq($s, 200, json_encode($b)); $pay = $b['paymentId']; T::eq($b['amountKobo'], 300_000);
    [$s, $b] = T::call('POST', '/billing/purchases', ['contentId' => $post]); T::eq($b['paymentId'], $pay, 'idempotent');
    T::eq(T::call('GET', "/content/$post")[1]['access'], 'LOCKED');
    T::call('POST', '/auth/logout'); finance();
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-REF-9', 'receivedKobo' => 300_000]); T::eq($s, 200, json_encode($b));
    // 5% of 300,000 = 15,000; creator side 285,000; studio 10% of that = 28,500; creator 256,500
    T::eq(bal('PLATFORM_COMMISSION_REVENUE'), 15_000); T::eq(bal("STUDIO:$studioId:PAYABLE"), 28_500); T::eq(bal("CREATOR:$acct:PAYABLE"), 256_500); ledgerBalanced();
    T::call('POST', '/auth/logout'); login('buyer@example.com');
    T::eq(T::call('GET', "/content/$post")[1]['access'], 'GRANTED');
    [$s, $b] = T::call('POST', '/billing/purchases', ['contentId' => $post]); T::eq($b['error']['code'], 'ALREADY_OWNED');
    // rejection of another buyer's payment: failed, purchase failed, no ledger rows, no access
    T::call('POST', '/auth/logout'); $b2 = person('buyer2@example.com');
    [, $b] = T::call('POST', '/billing/purchases', ['contentId' => $post]); $pay2 = $b['paymentId'];
    T::call('POST', '/auth/logout'); finance_login();
    $before = (int) Db::get()->val('SELECT COUNT(*) FROM ledger_entries');
    [$s, $b] = T::call('POST', "/admin/finance/payments/$pay2/reject", ['reason' => 'no matching credit']); T::eq($b['status'], 'FAILED');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM ledger_entries'), $before); T::eq(Db::get()->val("SELECT status FROM purchases WHERE buyerId = ?", [$b2]), 'FAILED');
    T::call('POST', '/auth/logout'); login('buyer2@example.com'); T::eq(T::call('GET', "/content/$post")[1]['access'], 'LOCKED');
    [, $my] = T::call('GET', '/billing/payments'); T::eq($my[0]['status'], 'FAILED'); T::eq($my[0]['failureReason'], 'no matching credit');
});

T::test('payouts: encrypted destinations, verification, minimum, balance & replay safety, segregation of duties, ledger on paid only', function () {
    T::fresh(devCfg());
    [$cu, $acct] = creator(); $t = tier(10_000_000); $post = textPost([['kind' => 'TIER', 'tierId' => $t]]); publish($post);
    T::call('POST', '/auth/logout'); person('sub@example.com');
    [, $b] = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY']); $pay = $b['paymentId'];
    T::call('POST', '/auth/logout'); finance();
    T::eq(T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-REF-1', 'receivedKobo' => 10_000_000])[0], 200);
    T::call('POST', '/auth/logout'); login('cr@example.com');
    [$s, $e] = T::call('GET', '/studio/earnings'); T::eq($e['payableKobo'], 9_500_000); T::eq($e['minimumPayoutKobo'], 10_000_000); T::eq($e['canRequest'], false, 'below the ₦100,000 default minimum');
    [$s, $d] = T::call('POST', '/studio/payout-destinations', ['bankCode' => '090267', 'accountNumber' => '0123456789', 'accountName' => 'Ada Okoye']); T::eq($s, 200); T::eq($d['accountNumberMasked'], '******6789'); T::eq($d['isVerified'], false);
    $row = Db::get()->one('SELECT * FROM payout_destinations'); T::ok(!str_contains($row['accountNumberEnc'], '0123456789') && !str_contains($row['accountNameEnc'], 'Okoye'), 'encrypted at rest');
    [$s, $b] = T::call('POST', '/studio/payout-destinations', ['bankCode' => '090267', 'accountNumber' => '12345', 'accountName' => 'x y']); T::eq($s, 400);
    [$s, $b] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 10_000_000]); T::eq($b['error']['code'], 'DESTINATION_UNVERIFIED');
    // lower the minimum through policy so a request is possible with this small balance
    Db::get()->insert('policy_settings', ['key' => 'payout.minimum_kobo', 'value' => '100000', 'updatedAt' => Db::now()]);
    [$s, $b] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 50_000]); T::eq($b['error']['code'], 'BELOW_MINIMUM');
    T::call('POST', '/auth/logout'); finance_login();
    [$s, $u] = T::call('GET', '/admin/finance/payout-destinations/unverified'); T::eq(count($u), 1);
    [$s, $b] = T::call('POST', '/admin/finance/payout-destinations/' . $d['id'] . '/verify', ['accountNameConfirmed' => false]); T::eq($s, 400);
    T::eq(T::call('POST', '/admin/finance/payout-destinations/' . $d['id'] . '/verify', ['accountNameConfirmed' => true])[0], 200);
    T::call('POST', '/auth/logout'); login('cr@example.com');
    [$s, $b] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 9_600_000]); T::eq($b['error']['code'], 'INSUFFICIENT_BALANCE'); T::eq($b['error']['details']['availableKobo'], 9_500_000);
    $key = 'idem-key-0123456789abcdef';
    [$s, $p1] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 5_000_000, 'idempotencyKey' => $key]); T::eq($s, 200); T::eq($p1['status'], 'REQUESTED');
    [$s, $p2] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 5_000_000, 'idempotencyKey' => $key]); T::eq($p2['id'], $p1['id'], 'replay → same payout');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM payouts'), 1);
    [$s, $e] = T::call('GET', '/studio/earnings'); T::eq($e['reservedKobo'], 5_000_000); T::eq($e['availableKobo'], 4_500_000);
    [$s, $b] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 5_000_000]); T::eq($b['error']['code'], 'INSUFFICIENT_BALANCE', 'reservation counts');
    [$s, $b] = T::call('POST', '/studio/payout-destinations/' . $d['id'] . '/remove'); T::eq($b['error']['code'], 'IN_USE');
    T::call('POST', '/auth/logout'); finance_login();
    [$s, $b] = T::call('GET', '/admin/finance/payouts/' . $p1['id'] . '/transfer-details'); T::eq($b['error']['code'], 'INVALID_STATE', 'details only once approved');
    [$s, $b] = T::call('POST', '/admin/finance/payouts/' . $p1['id'] . '/paid', ['bankReference' => 'OUT-REF-1']); T::eq($b['error']['code'], 'INVALID_STATE', 'cannot pay an unapproved payout');
    T::eq(T::call('POST', '/admin/finance/payouts/' . $p1['id'] . '/approve')[0], 200);
    [$s, $b] = T::call('GET', '/admin/finance/payouts/' . $p1['id'] . '/transfer-details'); T::eq($b['accountNumber'], '0123456789'); T::eq($b['accountName'], 'Ada Okoye');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM audit_logs WHERE action = 'payout.destination_viewed'"), 1, 'viewing bank details is audited');
    $before = bal("CREATOR:$acct:PAYABLE");
    [$s, $b] = T::call('POST', '/admin/finance/payouts/' . $p1['id'] . '/paid', ['bankReference' => 'OUT-REF-1']); T::eq($b['status'], 'PAID');
    T::eq(bal("CREATOR:$acct:PAYABLE"), $before - 5_000_000, 'money leaves the ledger only when paid'); T::eq(bal('PLATFORM_BANK'), 10_000_000 - 5_000_000); ledgerBalanced();
    [$s, $b] = T::call('POST', '/admin/finance/payouts/' . $p1['id'] . '/paid', ['bankReference' => 'OUT-REF-1']); T::eq($b['error']['code'], 'INVALID_STATE', 'no double payment');
    // a failed payout releases the reservation and posts nothing
    T::call('POST', '/auth/logout'); login('cr@example.com');
    [$s, $p3] = T::call('POST', '/studio/payouts', ['destinationId' => $d['id'], 'amountKobo' => 3_000_000]); T::eq($s, 200);
    T::call('POST', '/auth/logout'); finance_login();
    T::call('POST', '/admin/finance/payouts/' . $p3['id'] . '/approve');
    $rows = (int) Db::get()->val('SELECT COUNT(*) FROM ledger_entries');
    [$s, $b] = T::call('POST', '/admin/finance/payouts/' . $p3['id'] . '/failed', ['reason' => 'bank rejected the transfer']); T::eq($b['status'], 'FAILED');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM ledger_entries'), $rows); T::call('POST', '/auth/logout'); login('cr@example.com');
    T::eq(T::call('GET', '/studio/earnings')[1]['availableKobo'], 4_500_000);
});

T::test('a finance officer who is also the beneficiary cannot approve, verify or pay their own payout', function () {
    T::fresh(devCfg());
    [$cu, $acct] = creator();
    Db::get()->insert('policy_settings', ['key' => 'payout.minimum_kobo', 'value' => '100', 'updatedAt' => Db::now()]);
    $dest = Db::uuid(); $now = Db::now();
    Db::get()->insert('payout_destinations', ['id' => $dest, 'ownerType' => 'CREATOR', 'ownerId' => $acct, 'bankCode' => '090267', 'accountNumberEnc' => Crypto::encrypt('0123456789', "payout_destinations.accountNumberEnc:$acct"), 'accountNameEnc' => Crypto::encrypt('Ada', "payout_destinations.accountNameEnc:$acct"), 'isVerified' => 1, 'createdAt' => $now]);
    $pid = Db::uuid();
    Db::get()->insert('payouts', ['id' => $pid, 'ownerType' => 'CREATOR', 'ownerId' => $acct, 'destinationId' => $dest, 'amountKobo' => 1000, 'currency' => 'NGN', 'status' => 'REQUESTED', 'idempotencyKey' => 'x', 'requestedById' => $cu, 'requestedAt' => $now]);
    Db::get()->update('users', ['roles' => json_encode(['FINANCE_ADMIN'])], ['id' => $cu]);
    T::call('POST', '/auth/logout'); login('cr@example.com');
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret']; T::call('POST', '/auth/mfa/confirm', ['code' => Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login('cr@example.com'); T::call('POST', '/auth/mfa/verify', ['code' => Crypto::totp($secret, time() + 30)]);
    [$s, $b] = T::call('POST', "/admin/finance/payouts/$pid/approve"); T::eq($b['error']['code'], 'SELF_DEALING');
    [$s, $b] = T::call('POST', "/admin/finance/payout-destinations/$dest/verify", ['accountNameConfirmed' => true]); T::eq($b['error']['code'], 'SELF_DEALING');
});

T::test('ledger refuses unbalanced and replayed postings', function () {
    Ledger::ensureAccount('PLATFORM_BANK'); Ledger::ensureAccount('PLATFORM_COMMISSION_REVENUE');
    try { Ledger::post('ADJUSTMENT', 'bad-1', 'x', [['code' => 'PLATFORM_BANK', 'direction' => 'DEBIT', 'amountKobo' => 100], ['code' => 'PLATFORM_COMMISSION_REVENUE', 'direction' => 'CREDIT', 'amountKobo' => 99]]); T::ok(false, 'must refuse'); } catch (LogicException $e) { T::ok(true); }
    $legs = [['code' => 'PLATFORM_BANK', 'direction' => 'DEBIT', 'amountKobo' => 100], ['code' => 'PLATFORM_COMMISSION_REVENUE', 'direction' => 'CREDIT', 'amountKobo' => 100]];
    T::eq(Ledger::post('ADJUSTMENT', 'ok-1', 'x', $legs), true); T::eq(Ledger::post('ADJUSTMENT', 'ok-1', 'x', $legs), false, 'replay is a no-op');
    T::eq(bal('PLATFORM_BANK'), 100); ledgerBalanced();
});

T::test('month arithmetic: 31 Jan + 1 month is the end of February, not March', function () {
    $d = fn (string $s) => new DateTimeImmutable($s, new DateTimeZone('UTC'));
    T::eq(Zg\Billing::addMonths($d('2027-01-31 10:00:00'), 1)->format('Y-m-d'), '2027-02-28');
    T::eq(Zg\Billing::addMonths($d('2028-01-31'), 1)->format('Y-m-d'), '2028-02-29');
    T::eq(Zg\Billing::addMonths($d('2026-12-15'), 12)->format('Y-m-d'), '2027-12-15');
    T::eq(Zg\Billing::addMonths($d('2026-11-30'), 3)->format('Y-m-d'), '2027-02-28');
});
