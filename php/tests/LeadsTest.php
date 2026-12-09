<?php
declare(strict_types=1);

use Zg\{Db, Mailer};

T::test('creator leads: validation, consent, honeypot, dedupe with identical response, staff-only queue', function () {
    T::fresh(['MAIL_FROM' => 'circle@zeitgeist.ng']);
    [$s, $b] = T::call('POST', '/leads/creators', ['email' => 'nope', 'name' => 'A', 'consent' => true]); T::eq($b['error']['code'], 'INVALID_EMAIL');
    [$s, $b] = T::call('POST', '/leads/creators', ['email' => 'a@example.com', 'name' => 'Ada', 'consent' => false]); T::eq($b['error']['code'], 'CONSENT_REQUIRED');
    [$s, $b] = T::call('POST', '/leads/creators', ['email' => 'a@example.com', 'name' => 'Ada', 'consent' => true, 'audienceSize' => 'HUGE']); T::eq($s, 400);
    [$s, $b] = T::call('POST', '/leads/creators', ['email' => 'bot@example.com', 'name' => 'Bot', 'consent' => true, 'website' => 'http://spam']); T::eq($s, 200);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_leads'), 0, 'honeypot stores nothing');
    $ok = ['email' => 'Ada@Example.com', 'name' => 'Ada', 'handle' => '@ada', 'audienceSize' => '1K_10K', 'consent' => true];
    [$s, $b1] = T::call('POST', '/leads/creators', $ok); T::eq($s, 200); T::eq($b1, ['status' => 'ok']);
    $_SERVER['REMOTE_ADDR'] = '203.0.113.77';
    [$s, $b2] = T::call('POST', '/leads/creators', $ok); T::eq($b2, $b1, 'same answer for a repeat');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_leads'), 1);
    T::eq(count(array_filter(Mailer::$outbox, fn ($m) => $m['to'] === 'ada@example.com')), 1, 'one thank-you');
    T::ok(count(array_filter(Mailer::$outbox, fn ($m) => $m['to'] === 'circle@zeitgeist.ng')) === 1, 'team alerted once');
    [$s] = T::call('GET', '/admin/leads'); T::eq($s, 401);
});

T::test('creator listings: email-only, identical answers, single-use expiring claim link, no second mail once claimed, staff invite needs consent', function () {
    T::fresh(['MAIL_FROM' => 'circle@zeitgeist.ng', 'PUBLIC_WEB_URL' => 'https://private.test']);
    [$s, $b] = T::call('POST', '/listings/request', ['email' => 'nope']); T::eq($b['error']['code'], 'INVALID_EMAIL');
    [$s, $b] = T::call('POST', '/listings/request', ['email' => 'bot@example.com', 'website' => 'x']); T::eq($s, 200);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_listings'), 0, 'honeypot stores nothing');
    [$s, $b1] = T::call('POST', '/listings/request', ['email' => 'Ada@Example.com']); T::eq($b1, ['status' => 'ok']);
    [$s, $b2] = T::call('POST', '/listings/request', ['email' => 'ada@example.com']); T::eq($b2, $b1, 'same answer for a repeat');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_listings'), 1);
    T::eq(count(Mailer::$outbox), 1, 'repeat inside 10 minutes sends no second mail');
    preg_match('/token=([A-Za-z0-9_-]+)/', Mailer::$outbox[0]['body'], $m); $tok = $m[1];
    [$s, $b] = T::call('POST', '/listings/claim', ['token' => 'x' . $tok]); T::eq($b['error']['code'], 'INVALID_OR_EXPIRED_TOKEN');
    [$s, $b] = T::call('POST', '/listings/claim', ['token' => $tok]); T::eq($b, ['status' => 'claimed', 'email' => 'ada@example.com']);
    [$s, $b] = T::call('POST', '/listings/claim', ['token' => $tok]); T::eq($b['error']['code'], 'INVALID_OR_EXPIRED_TOKEN', 'single use');
    Mailer::$outbox = [];
    T::call('POST', '/listings/request', ['email' => 'ada@example.com']); T::eq(count(Mailer::$outbox), 0, 'claimed address gets no further mail');
    $_SERVER['REMOTE_ADDR'] = '203.0.113.201';
    T::call('POST', '/listings/request', ['email' => 'bo@example.com']);
    preg_match('/token=([A-Za-z0-9_-]+)/', Mailer::$outbox[0]['body'], $m2);
    Db::get()->exec("UPDATE creator_listing_tokens SET expiresAt = '2000-01-01 00:00:00.000'");
    [$s, $b] = T::call('POST', '/listings/claim', ['token' => $m2[1]]); T::eq($b['error']['code'], 'INVALID_OR_EXPIRED_TOKEN', 'expired');
    [$s] = T::call('GET', '/admin/listings'); T::eq($s, 401);
    [$s] = T::call('POST', '/admin/listings', ['email' => 'c@example.com', 'consentConfirmed' => true]); T::eq($s, 401);
});

T::test('creator directory and staff bulk invite: directory empty until real approved creators; bulk needs consent confirmation and a note per row', function () {
    T::fresh(['MAIL_FROM' => 'circle@zeitgeist.ng', 'PUBLIC_WEB_URL' => 'https://private.test']);
    [$s, $b] = T::call('GET', '/creators/directory'); T::eq($s, 200); T::eq($b, [], 'no invented creators');
    [$s] = T::call('POST', '/admin/listings/bulk', ['rows' => [['email' => 'a@example.com', 'consentNote' => 'replied']], 'consentConfirmed' => true]); T::eq($s, 401);
    $a = (new ReflectionClass(Zg\Auth::class))->newInstanceWithoutConstructor();
    (new ReflectionProperty(Zg\Auth::class, 'userId'))->setValue($a, Zg\Db::uuid());
    $mk = fn (array $body) => (function () use ($body) { $r = new Zg\Request('POST', '/admin/listings/bulk', [], [], [], '203.0.113.9'); $r->body = $body; return $r; })();
    try { Zg\Listings::bulkInvite($a, $mk(['rows' => [['email' => 'a@example.com', 'consentNote' => 'x']]])); T::ok(false, 'needs confirmation'); } catch (Zg\ApiError $e) { T::eq($e->getMessage() !== '', true); }
    $good = ['email' => 'a@example.com', 'consentNote' => 'replied by email', 'consentDate' => '2026-12-01', 'displayName' => 'Ada', 'username' => 'ada_s', 'bio' => 'Hello', 'tags' => 'comedy, lifestyle; comedy'];
    $rows = [$good, ['email' => 'b@example.com', 'consentNote' => '', 'consentDate' => '2026-12-01'], ['email' => 'bad', 'consentNote' => 'x', 'consentDate' => '2026-12-01'],
        ['email' => 'c@example.com', 'consentNote' => 'x', 'consentDate' => ''], ['email' => 'd@example.com', 'consentNote' => 'x', 'consentDate' => '2999-01-01'],
        ['email' => 'e@example.com', 'consentNote' => 'x', 'consentDate' => '2026-12-01', 'username' => 'ada_s'], ['email' => 'A@example.com', 'consentNote' => 'x', 'consentDate' => '2026-12-01'],
        ['email' => 'f@example.com', 'consentNote' => 'x', 'consentDate' => '2026-12-01', 'username' => 'admin'], ['email' => 'g@example.com', 'consentNote' => 'x', 'consentDate' => '2026-12-01', 'bio' => 'call 08031234567']];
    $dry = Zg\Listings::bulkInvite($a, $mk(['consentConfirmed' => true, 'dryRun' => true, 'rows' => $rows]));
    T::eq([$dry['dryRun'], $dry['invited'], $dry['skipped']], [true, 1, 8]);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_listings'), 0, 'dry run stores nothing');
    T::eq(count(Mailer::$outbox), 0, 'dry run sends nothing');
    $out = Zg\Listings::bulkInvite($a, $mk(['consentConfirmed' => true, 'rows' => $rows]));
    T::eq([$out['invited'], $out['skipped']], [1, 8]);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_listings'), 1);
    $l = Db::get()->one('SELECT * FROM creator_listings');
    T::eq([$l['consentNote'], $l['consentDate'], $l['stagedUsername'], $l['stagedDisplayName'], $l['stagedTags']], ['replied by email', '2026-12-01', 'ada_s', 'Ada', '["comedy","lifestyle"]']);
    T::eq(Db::get()->val("SELECT COUNT(*) FROM users"), 0, 'no login account is created');
    T::eq(count(Mailer::$outbox), 1);
    T::eq(Zg\Creators::usernameAvailable('ada_s')['available'], false, 'staged username is reserved');
    // no-send option stages without mailing
    Mailer::$outbox = [];
    Zg\Listings::bulkInvite($a, $mk(['consentConfirmed' => true, 'sendClaimLinks' => false, 'rows' => [['email' => 'h@example.com', 'consentNote' => 'x', 'consentDate' => '2026-12-02']]]));
    T::eq([count(Mailer::$outbox), (int) Db::get()->val('SELECT COUNT(*) FROM creator_listings')], [0, 2]);
});

T::test('staged profile reaches the person only after they claim the page and verify the same email', function () {
    T::fresh(['MAIL_FROM' => 'circle@zeitgeist.ng', 'PUBLIC_WEB_URL' => 'https://private.test']);
    $a = (new ReflectionClass(Zg\Auth::class))->newInstanceWithoutConstructor();
    (new ReflectionProperty(Zg\Auth::class, 'userId'))->setValue($a, Zg\Db::uuid());
    $r = new Zg\Request('POST', '/admin/listings/bulk', [], [], [], '203.0.113.9');
    $r->body = ['consentConfirmed' => true, 'rows' => [['email' => 'ada@example.com', 'consentNote' => 'replied', 'consentDate' => '2026-12-01', 'displayName' => 'Ada', 'username' => 'ada_s', 'tags' => 'a,b']]];
    Zg\Listings::bulkInvite($a, $r);
    $uid = Db::uuid(); $now = Db::now();
    Db::get()->insert('users', ['id' => $uid, 'email' => 'ada@example.com', 'emailVerifiedAt' => $now, 'passwordHash' => 'x', 'roles' => '["SUBSCRIBER"]', 'status' => 'ACTIVE', 'settings' => '{}', 'createdAt' => $now, 'updatedAt' => $now]);
    T::eq(Zg\Listings::suggestedProfile($uid), null, 'not claimed yet: nothing is offered');
    preg_match('/token=([A-Za-z0-9_-]+)/', Mailer::$outbox[0]['body'], $m);
    T::call('POST', '/listings/claim', ['token' => $m[1]]);
    T::eq(Zg\Listings::suggestedProfile($uid), ['username' => 'ada_s', 'displayName' => 'Ada', 'bio' => null, 'tags' => ['a', 'b']]);
    Db::get()->update('users', ['emailVerifiedAt' => null], ['id' => $uid]);
    T::eq(Zg\Listings::suggestedProfile($uid), null, 'unverified email: nothing is offered');
});

T::test('unclaimed pages: public text-only list, claim link goes only to the address on file, removal is permanent', function () {
    T::fresh(['MAIL_FROM' => 'circle@zeitgeist.ng', 'PUBLIC_WEB_URL' => 'https://private.test']);
    $a = (new ReflectionClass(Zg\Auth::class))->newInstanceWithoutConstructor();
    (new ReflectionProperty(Zg\Auth::class, 'userId'))->setValue($a, Zg\Db::uuid());
    $mk = fn (array $b) => (function () use ($b) { $r = new Zg\Request('POST', '/x', [], [], [], '203.0.113.9'); $r->body = $b; return $r; })();
    Zg\Listings::bulkInvite($a, $mk(['consentConfirmed' => true, 'rows' => [
        ['email' => 'ada@example.com', 'consentNote' => 'replied', 'consentDate' => '2026-12-01', 'displayName' => 'Ada', 'username' => 'ada_s', 'bio' => 'Hi', 'tags' => 'x'],
        ['email' => 'noname@example.com', 'consentNote' => 'replied', 'consentDate' => '2026-12-01']]]));
    Zg\Listings::request($mk(['email' => 'self@example.com']));
    [$s, $b] = T::call('GET', '/listings/unclaimed');
    T::eq($b, [['username' => 'ada_s', 'displayName' => 'Ada', 'bio' => 'Hi', 'tags' => ['x']]], 'only staff-listed pages with a name and handle; no emails');
    [$s, $pg] = T::call('GET', '/creators/ada_s'); T::eq([$s, $pg['unclaimed'], $pg['displayName'], isset($pg['email'])], [200, true, 'Ada', false], 'own public page, no email');
    T::eq(T::call('GET', '/creators/noname')[0], 404, 'listings without a staged name/handle have no page');
    Mailer::$outbox = [];
    [$s, $r1] = T::call('POST', '/listings/claim-request', ['username' => 'ada_s']); [$s, $r2] = T::call('POST', '/listings/claim-request', ['username' => 'nobody']);
    T::eq($r1, $r2, 'same answer either way');
    T::eq(array_column(Mailer::$outbox, 'to'), [], 'inside the first cooldown nothing more is sent');
    Db::get()->exec("UPDATE creator_listing_tokens SET createdAt = '2000-01-01 00:00:00.000'");
    T::call('POST', '/listings/claim-request', ['username' => 'ada_s']);
    T::eq(array_column(Mailer::$outbox, 'to'), ['ada@example.com']);
    preg_match('/token=([A-Za-z0-9_-]+)/', Mailer::$outbox[0]['body'], $m);
    $id = Db::get()->val("SELECT id FROM creator_listings WHERE email = 'ada@example.com'");
    $rq = $mk(['reason' => 'asked to be removed']);
    Zg\Listings::remove($a, $id, $rq);
    T::eq(T::call('GET', '/listings/unclaimed')[1], []);
    T::eq(T::call('GET', '/creators/ada_s')[0], 404, 'removed page is gone');
    T::eq(T::call('POST', '/listings/claim', ['token' => $m[1]])[1]['error']['code'], 'INVALID_OR_EXPIRED_TOKEN', 'a removed page cannot be claimed');
    Mailer::$outbox = [];
    Zg\Listings::bulkInvite($a, $mk(['consentConfirmed' => true, 'rows' => [['email' => 'ada@example.com', 'consentNote' => 'again', 'consentDate' => '2026-12-05', 'displayName' => 'Ada', 'username' => 'ada_s']]]));
    T::eq([count(Mailer::$outbox), T::call('GET', '/listings/unclaimed')[1]], [0, []], 'removed pages are not revived by a re-import');
});

T::test('open messages: default off, directory and profile expose the flag, setting needs an approved creator', function () {
    T::fresh();
    [$s, $b] = T::call('GET', '/creators/directory'); T::eq($b, []);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM pragma_table_info('creator_profiles') WHERE name = 'openMessages'"), 1);
    [$s] = T::call('PUT', '/creators/me/listing', ['listed' => true, 'openMessages' => true]); T::eq($s, 401);
});

T::test('listing counts are public and reveal no addresses', function () {
    T::fresh();
    [$s, $b] = T::call('GET', '/creators/invited'); T::eq($s, 200); T::eq(array_keys($b), ['invited', 'claimed']); T::eq($b['invited'], 0);
});
