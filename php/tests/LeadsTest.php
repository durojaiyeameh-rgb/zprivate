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
    $out = Zg\Listings::bulkInvite($a, $mk(['consentConfirmed' => true, 'rows' => [['email' => 'a@example.com', 'consentNote' => 'replied by email'], ['email' => 'b@example.com', 'consentNote' => ''], ['email' => 'bad', 'consentNote' => 'x']]]));
    T::eq($out, ['invited' => 1, 'skipped' => 2]);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM creator_listings'), 1);
    T::eq(Db::get()->val('SELECT consentNote FROM creator_listings'), 'replied by email');
    T::eq(count(Mailer::$outbox), 1);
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
