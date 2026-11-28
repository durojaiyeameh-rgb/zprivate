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
