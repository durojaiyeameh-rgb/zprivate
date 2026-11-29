<?php
declare(strict_types=1);

use Zg\Db;
use Zg\Referrals;

T::test('referrals: code for approved creators only; sign-up attribution is silent; reward is carved from the commission; ledger stays balanced; analytics agree', function () {
    T::fresh(devCfg());
    person('plain@example.com');
    T::eq(T::call('GET', '/studio/referrals')[0], 403, 'members have no referral page');
    T::call('POST', '/auth/logout');
    [, $acctA] = creator('a@example.com', 'alpha_x');
    [$s, $r] = T::call('GET', '/studio/referrals'); T::eq($s, 200); $code = $r['code'];
    T::ok(preg_match('/^[A-Z2-9]{8}$/', $code) === 1); T::eq(T::call('GET', '/studio/referrals')[1]['code'], $code, 'stable code');
    T::ok(str_ends_with($r['link'], "/register/?ref=$code"));
    T::call('POST', '/auth/logout');
    // sign-up with the code is recorded; an unknown code is ignored without error
    T::eq(register('c@example.com', ['referralCode' => $code])[0], 200);
    T::eq(register('d@example.com', ['referralCode' => 'NOPE1234'])[0], 200);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM referrals'), 1);
    T::eq(Db::get()->val('SELECT status FROM referrals'), 'PENDING', 'no reward window until approved');
    $cid = (string) Db::get()->val('SELECT id FROM users WHERE email = ?', ['c@example.com']);
    Referrals::activate($cid);
    T::eq(Db::get()->val('SELECT status FROM referrals'), 'ACTIVE');
    Db::get()->exec('DELETE FROM referrals');

    // creator B is referred by A (window open), earns through a confirmed payment
    [$ub, $acctB] = creator('b@example.com', 'bee_x');
    Db::get()->insert('referrals', ['id' => Db::uuid(), 'referrerUserId' => (string) Db::get()->val('SELECT id FROM users WHERE email = ?', ['a@example.com']), 'referredUserId' => $ub, 'code' => $code, 'status' => 'ACTIVE', 'activatedAt' => Db::now(), 'expiresAt' => Db::now((int) (microtime(true) * 1000) + 86_400_000), 'createdAt' => Db::now()]);
    $t = tier(); T::call('POST', '/auth/logout'); person('sub@example.com');
    $b = T::call('POST', '/billing/subscriptions', ['tierId' => $t, 'interval' => 'MONTHLY'])[1]; $pay = $b['paymentId'];
    T::call('POST', "/billing/payments/$pay/sent"); T::call('POST', '/auth/logout'); finance();
    T::eq(T::call('POST', "/admin/finance/payments/$pay/confirm", ['bankReference' => 'KUDA-G-1', 'receivedKobo' => 500_000])[0], 200);
    ledgerBalanced();
    T::eq(bal("CREATOR:$acctB:PAYABLE"), 425_000, 'referred creator keeps their full 85%');
    T::eq(bal("CREATOR:$acctA:PAYABLE"), 15_000, 'referrer gets 20% of the commission');
    T::eq(bal('PLATFORM_COMMISSION_REVENUE'), 60_000, 'platform commission funds the reward');
    T::eq((int) Db::get()->val('SELECT amountKobo FROM referral_rewards'), 15_000);
    T::call('POST', '/auth/logout'); login('a@example.com');
    T::eq(T::call('GET', '/studio/referrals')[1]['earnedKobo'], 15_000);
    // expired window: no further reward
    Db::get()->exec("UPDATE referrals SET expiresAt = '2000-01-01 00:00:00.000'");
    T::eq(Referrals::rewardFor($acctB, 75_000), null);

    // analytics for B reconcile with the ledger
    T::call('POST', '/auth/logout'); login('b@example.com');
    [$s, $a] = T::call('GET', '/studio/analytics?days=30'); T::eq($s, 200);
    T::eq($a['activeMembers'], 1); T::eq($a['monthlyRecurringKobo'], 500_000); T::eq($a['netEarningsKobo'], 425_000);
    T::eq(array_sum(array_column($a['daily'], 'netKobo')), 425_000); T::eq(count($a['daily']), 30); T::eq($a['tiers'][0]['members'], 1);
    T::eq(T::call('GET', '/studio/analytics?days=9999')[1]['days'], 180, 'range is clamped');
    T::call('POST', '/auth/logout'); login('sub@example.com');
    T::ok(T::call('GET', '/studio/analytics')[0] >= 403, 'members cannot read creator analytics');
    // funnel and overdue payments for staff
    T::call('POST', '/auth/logout'); finance_login();
    $o = T::call('GET', '/admin/overview')[1]; T::eq($o['funnel']['approved'], 2); T::ok(isset($o['finance']['paymentsOverdue']));
});
