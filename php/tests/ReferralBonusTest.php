<?php
declare(strict_types=1);

use Zg\{Db, Ledger, Lifecycle, Mailer, Referrals};

/** Registers + verifies + logs in a new member who used an invite code. Leaves them logged in. */
function invited(string $email, string $code): string
{
    T::call('POST', '/auth/logout');
    T::eq(register($email, ['displayName' => 'New Friend', 'referralCode' => $code])[0], 200, 'register');
    verify(); login($email);
    return (string) Db::get()->val('SELECT id FROM users WHERE email = ?', [$email]);
}
function codeFor(string $email): string
{
    T::call('POST', '/auth/logout'); login($email);
    [$s, $b] = T::call('GET', '/referrals/mine'); T::eq($s, 200, 'invite card'); return $b['code'];
}
function memberBalance(string $uid): int { return Ledger::payableBalance('MEMBER', $uid); }

T::test('referral bonus: N100 to the inviter when the invited member follows a creator within 24 hours; once only; ledger balanced', function () {
    T::fresh(devCfg());
    creator('cr@example.com', 'ada_x');
    $inviter = person('inv@example.com', 'Inviter');
    [$s, $card] = T::call('GET', '/referrals/mine'); T::eq($s, 200);
    T::ok(preg_match('/^[A-Z2-9]{8}$/', $card['code']) === 1, 'any member gets a code'); T::eq($card['bonusKobo'], 10_000); T::eq($card['windowHours'], 24);
    T::eq(T::call('GET', '/referrals/mine')[1]['code'], $card['code'], 'stable code');
    $friend = invited('friend@example.com', $card['code']);
    T::eq(T::call('POST', '/creators/ada_x/follow')[0], 200, 'follow');
    T::eq(memberBalance($inviter), 10_000, 'inviter credited N100');
    T::eq(memberBalance($friend), 0, 'the new member earns nothing');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM notifications WHERE userId = ? AND kind = ?', [$inviter, 'referral']), 2, 'welcome note + earned note'); // sign-up note + bonus note
    T::eq(T::call('POST', '/creators/ada_x/follow')[0], 200, 'idempotent follow');
    T::call('DELETE', '/creators/ada_x/follow'); T::call('POST', '/creators/ada_x/follow');
    T::eq(memberBalance($inviter), 10_000, 're-following never pays twice');
    T::eq(Ledger::summary()['balanced'], true, 'ledger balanced');
    T::call('POST', '/auth/logout'); login('inv@example.com');
    $v = T::call('GET', '/referrals/mine')[1]; T::eq($v['invited'], 1); T::eq($v['rewarded'], 1); T::eq($v['earnedKobo'], 10_000);
    T::eq(Referrals::bonusSummary()['totalKobo'], 10_000);
});

T::test('referral bonus: nothing is paid after 24 hours, for your own page, for no invite, for QA accounts, or past the daily cap', function () {
    T::fresh(devCfg());
    [$crUid] = creator('cr@example.com', 'ada_x');
    // inviter is the creator being followed
    $code = codeFor('cr@example.com'); invited('f1@example.com', $code); T::call('POST', '/creators/ada_x/follow');
    T::eq(memberBalance($crUid), 0, 'following the inviter’s own page earns nothing');
    // too late
    $inv = person('inv@example.com'); $code2 = T::call('GET', '/referrals/mine')[1]['code'];
    $late = invited('late@example.com', $code2);
    Db::get()->update('users', ['createdAt' => Db::now((int) (microtime(true) * 1000) - 25 * 3_600_000)], ['id' => $late]);
    T::call('POST', '/creators/ada_x/follow'); T::eq(memberBalance($inv), 0, 'follow after 24 hours earns nothing');
    // no invite at all
    person('plain@example.com'); T::eq(T::call('POST', '/creators/ada_x/follow')[0], 200); T::eq((int) Db::get()->val('SELECT COUNT(*) FROM referral_bonuses'), 0);
    // QA accounts never earn or pay
    $q = invited('qa@example.com', $code2); Db::get()->update('users', ['isSynthetic' => 1], ['id' => $q]);
    T::eq(T::call('POST', '/creators/ada_x/follow')[0], 403, 'synthetic accounts cannot follow');
    // daily cap
    for ($i = 0; $i < Referrals::BONUS_DAILY_CAP; $i++) Db::get()->insert('referral_bonuses', ['id' => Db::uuid(), 'referredUserId' => Db::uuid(), 'referrerUserId' => $inv, 'creatorAccountId' => Db::uuid(), 'amountKobo' => 10_000, 'createdAt' => Db::now()]);
    invited('capped@example.com', $code2); T::call('POST', '/creators/ada_x/follow');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM referral_bonuses WHERE referrerUserId = ?', [$inv]), Referrals::BONUS_DAILY_CAP, 'cap holds');
    T::eq(memberBalance($inv), 0, 'nothing posted to the ledger beyond the cap');
});

T::test('follow: needs a session, an approved creator and not your own page; counts stay right', function () {
    T::fresh(devCfg());
    T::eq(T::call('POST', '/creators/ada_x/follow')[0], 401, 'anonymous');
    creator('cr@example.com', 'ada_x');
    T::eq(T::call('POST', '/creators/ada_x/follow')[0], 409, 'own page');
    person('m@example.com');
    T::eq(T::call('POST', '/creators/nobody_here/follow')[0], 404);
    T::eq(T::call('POST', '/creators/ada_x/follow')[1]['followerCount'], 1);
    T::eq(T::call('GET', '/me/following')[1]['usernames'], ['ada_x']);
    T::eq(T::call('DELETE', '/creators/ada_x/follow')[1]['followerCount'], 0);
    T::eq(T::call('GET', '/me/following')[1]['usernames'], []);
});

T::test('welcome story: queued at sign-up for 7 hours later, sent once to verified members, honours opt-out, never to unverified or QA addresses', function () {
    T::fresh(devCfg());
    $uid = person('a@example.com', 'Ada');
    $row = Db::get()->one("SELECT sendAt, sentAt FROM scheduled_emails WHERE userId = ? AND kind = 'welcome_story'", [$uid]);
    T::ok($row !== null && $row['sentAt'] === null, 'queued');
    $createdAt = Db::ts((string) Db::get()->val('SELECT createdAt FROM users WHERE id = ?', [$uid]));
    T::eq(round((Db::ts($row['sendAt']) - $createdAt) / 3_600_000), 7.0, 'seven hours after sign-up');
    T::eq(Lifecycle::tick()['sent'], 0, 'not before it is due');
    Db::get()->update('scheduled_emails', ['sendAt' => Db::now((int) (microtime(true) * 1000) - 60_000)], ['userId' => $uid]);
    Mailer::$outbox = [];
    T::eq(Lifecycle::tick()['sent'], 1, 'sent when due');
    $m = array_values(array_filter(Mailer::$outbox, fn ($x) => str_contains($x['subject'], 'Danfo')));
    T::eq(count($m), 1); T::eq($m[0]['to'], 'a@example.com');
    foreach (['₦100', '24 hours', '/register/?ref=', '/unsubscribe/?u='] as $needle) T::ok(str_contains($m[0]['body'], $needle), "story mentions $needle");
    T::eq(Lifecycle::tick()['sent'], 0, 'never twice');
    // opt out via the signed link
    $uid2 = person('b@example.com', 'Bola'); Db::get()->update('scheduled_emails', ['sendAt' => Db::now((int) (microtime(true) * 1000) - 60_000)], ['userId' => $uid2]);
    preg_match('/u=([^&\s]+)&t=([^\s]+)/', Lifecycle::unsubscribeUrl($uid2), $mm);
    T::eq(T::call('POST', '/email/unsubscribe', ['u' => urldecode($mm[1]), 't' => 'forged'], [], false)[0], 400, 'forged link rejected');
    T::eq(T::call('POST', '/email/unsubscribe', ['u' => urldecode($mm[1]), 't' => urldecode($mm[2])], [], false)[0], 200, 'real link works');
    Mailer::$outbox = []; Lifecycle::tick(); T::eq(count(array_filter(Mailer::$outbox, fn ($x) => str_contains($x['subject'], 'Danfo'))), 0, 'opted-out member is not mailed');
    // unverified: waits, then is skipped after 48h, never mailed
    T::call('POST', '/auth/logout'); register('c@example.com'); $uid3 = (string) Db::get()->val('SELECT id FROM users WHERE email = ?', ['c@example.com']);
    Db::get()->update('scheduled_emails', ['sendAt' => Db::now((int) (microtime(true) * 1000) - 60_000)], ['userId' => $uid3]);
    Mailer::$outbox = []; Lifecycle::tick(); T::eq(count(array_filter(Mailer::$outbox, fn ($x) => str_contains($x['subject'], 'Danfo'))), 0, 'unverified waits');
    Db::get()->update('scheduled_emails', ['sendAt' => Db::now((int) (microtime(true) * 1000) - 49 * 3_600_000)], ['userId' => $uid3]);
    Lifecycle::tick(); T::eq(Db::get()->val('SELECT skippedReason FROM scheduled_emails WHERE userId = ?', [$uid3]), 'unverified');
});
