<?php
declare(strict_types=1);

use Zg\Config;
use Zg\Db;
use Zg\Revenue;

T::test('revenue: one rule, 95/5, integer-only, sums exactly, rounding never short-changes the creator', function () {
    T::fresh(devCfg());
    T::eq(Revenue::platformBps(), 500); T::eq(Revenue::creatorBps(), 9500); T::eq(Revenue::platformBps() + Revenue::creatorBps(), 10_000);
    T::eq(Revenue::split(1_000_000), ['platform' => 50_000, 'creator' => 950_000]);
    foreach ([1, 7, 19, 99, 333, 100_001, 123_456_789] as $amt) {
        $s = Revenue::split($amt); T::eq($s['platform'] + $s['creator'], $amt, "sums for $amt"); T::ok($s['platform'] <= intdiv($amt * 5, 100) + 0, 'platform rounded down'); T::ok($s['creator'] >= intdiv($amt * 95, 100), 'creator never below exact 95% floor');
    }
    T::eq(Revenue::split(0), ['platform' => 0, 'creator' => 0]);
    $d = Revenue::describe(); T::eq($d['creatorPercent'], 95); T::eq($d['platformPercent'], 5);
    T::eq(T::call('GET', '/platform/revenue-rule')[1]['creatorPercent'], 95, 'public API states the same rule');
    // guard rails: a mistyped config cannot silently take a big share
    T::fresh(devCfg(['PLATFORM_COMMISSION_BPS' => 9000]));
    try { Revenue::platformBps(); T::ok(false, 'must reject'); } catch (\RuntimeException $e) { T::ok(true); }
});

T::test('revenue: subscription charge, one-off purchase and referral all use the same rule; refunds reverse pro rata; no stale 85/15 left in code', function () {
    T::fresh(devCfg());
    [, $acct] = creator(); $t = tier(500_000); $post = textPost([['kind' => 'PURCHASE']], 300_000); publish($post);
    T::call('POST', '/auth/logout'); person('buyer@example.com');
    $sub = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY'])[1]['paymentId'];
    $pur = T::call('POST', '/billing/purchases', ['contentId' => $post])[1]['paymentId'];
    T::call('POST', '/auth/logout'); finance();
    $x = T::call('POST', "/admin/finance/payments/$sub/confirm", ['bankReference' => 'REV-BANK-1', 'receivedKobo' => 500_000]); T::eq($x[0], 200, 'sub:' . json_encode($x[1]));
    $x = T::call('POST', "/admin/finance/payments/$pur/confirm", ['bankReference' => 'REV-BANK-2', 'receivedKobo' => 300_000]); T::eq($x[0], 200, 'pur:' . json_encode($x[1]));
    T::eq(bal("CREATOR:$acct:PAYABLE"), 760_000, 'creator 95% of 800,000'); T::eq(bal('PLATFORM_COMMISSION_REVENUE'), 40_000, 'platform 5% of 800,000'); ledgerBalanced();
    foreach (Db::get()->all('SELECT commissionBps FROM payments') as $p) T::eq((int) $p['commissionBps'], 500);
    // partial refund of the purchase (100,000): creator side -95,000, platform side -5,000
    $rf = T::call('POST', "/admin/finance/payments/$pur/refund", ['amountKobo' => 100_000, 'reason' => 'goodwill refund', 'bankReference' => 'REF-REV1']); T::eq($rf[0], 200, json_encode($rf[1]));
    T::eq(bal("CREATOR:$acct:PAYABLE"), 665_000); T::eq(bal('PLATFORM_COMMISSION_REVENUE'), 35_000); ledgerBalanced();
    // regression guard: no hardcoded 15%/85% split may exist in server code
    $hits = [];
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator(__DIR__ . '/../src')) as $f) {
        if ($f->getExtension() !== 'php') continue;
        $src = file_get_contents($f->getPathname());
        if (preg_match('/\b1500\b|\b8500\b|\*\s*0\.85|\*\s*85\s*\/|\b15\s*%\s*(commission|platform)/i', $src)) $hits[] = $f->getFilename();
    }
    T::eq($hits, [], 'no stale split constants');
});
