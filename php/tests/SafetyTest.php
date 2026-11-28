<?php
declare(strict_types=1);

use Zg\Db;
use Zg\Crypto;

function staffer(string $email, array $roles): string
{
    $id = person($email, 'Staff');
    Db::get()->update('users', ['roles' => json_encode($roles)], ['id' => $id]);
    T::call('POST', '/auth/logout'); login($email);
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret'];
    T::call('POST', '/auth/mfa/confirm', ['code' => Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login($email);
    T::call('POST', '/auth/mfa/verify', ['code' => Crypto::totp($secret, time() + 30)]);
    return $id;
}
function activeSub(string $memberId, string $acct): void
{
    $tier = (string) Db::get()->val('SELECT id FROM membership_tiers WHERE creatorAccountId = ? LIMIT 1', [$acct]);
    Db::get()->insert('subscriptions', ['id' => Db::uuid(), 'subscriberId' => $memberId, 'creatorAccountId' => $acct, 'tierId' => $tier ?: Db::uuid(), 'billingInterval' => 'MONTHLY', 'status' => 'ACTIVE', 'priceKobo' => 500000, 'currency' => 'NGN', 'failedPaymentCount' => 0, 'createdAt' => Db::now(), 'updatedAt' => Db::now()]);
}

T::test('messaging: needs membership, encrypted at rest, private to the pair, creator can block', function () {
    T::fresh(devCfg());
    [, $acct] = creator('cr@example.com', 'ada_x'); T::call('POST', '/auth/logout');
    $m = person('mem@example.com', 'Member One');
    [$s, $b] = T::call('POST', '/messages', ['toUsername' => 'ada_x', 'body' => 'hello']); T::eq($s, 403); T::eq($b['error']['code'], 'MEMBERSHIP_REQUIRED');
    activeSub($m, $acct);
    [$s, $b] = T::call('POST', '/messages', ['toUsername' => 'ada_x', 'body' => 'hello there, secret text']); T::eq($s, 200); $tid = $b['threadId'];
    T::ok(!str_contains((string) Db::get()->val('SELECT bodyEnc FROM messages LIMIT 1'), 'secret text'), 'ciphertext at rest');
    [, $r] = T::call('GET', "/messages/threads/$tid"); T::eq($r['messages'][0]['body'], 'hello there, secret text'); T::eq($r['messages'][0]['mine'], true);
    // a third person cannot see it
    T::call('POST', '/auth/logout'); person('other@example.com');
    T::eq(T::call('GET', "/messages/threads/$tid")[0], 404);
    T::eq(T::call('POST', "/messages/threads/$tid", ['body' => 'x'])[0], 404);
    // the creator sees an unread count, a discreet notification, can reply and then block
    T::call('POST', '/auth/logout'); login('cr@example.com');
    T::eq(T::call('GET', '/messages/unread')[1]['unread'], 1);
    $n = T::call('GET', '/notifications')[1]; T::eq($n['unread'] >= 1, true);
    foreach ($n['items'] as $i) T::ok(!str_contains($i['title'] . $i['body'], 'secret'), 'notification never leaks text');
    T::eq(T::call('POST', "/messages/threads/$tid", ['body' => 'welcome'])[0], 200);
    T::eq(T::call('POST', "/messages/threads/$tid/block")[0], 200);
    T::eq(T::call('POST', "/messages/threads/$tid", ['body' => 'again'])[0], 403);
    T::call('POST', '/auth/logout'); login('mem@example.com');
    T::eq(T::call('POST', "/messages/threads/$tid", ['body' => 'hi'])[1]['error']['code'], 'BLOCKED');
    T::eq(T::call('POST', "/messages/threads/$tid/block")[0], 403, 'members cannot block creators');
    T::eq(T::call('POST', '/notifications/read', [])[1]['updated'] >= 0, true);
    T::eq(T::call('GET', '/notifications')[1]['unread'], 0);
});

T::test('reports: validated, deduped silently, queue is staff-only, reported message readable only via its report', function () {
    T::fresh(devCfg());
    [, $acct] = creator('cr@example.com', 'ada_x'); T::call('POST', '/auth/logout');
    $m = person('mem@example.com'); activeSub($m, $acct);
    $tid = T::call('POST', '/messages', ['toUsername' => 'ada_x', 'body' => 'plain text'])[1]['threadId'];
    T::call('POST', '/auth/logout'); login('cr@example.com');
    $mid = (string) Db::get()->val('SELECT id FROM messages LIMIT 1');
    T::call('POST', '/auth/logout'); login('mem@example.com');
    T::eq(T::call('POST', '/reports', ['targetType' => 'CREATOR', 'targetId' => $acct, 'reason' => 'BOGUS'])[0], 400);
    T::eq(T::call('POST', '/reports', ['targetType' => 'CREATOR', 'targetId' => Db::uuid(), 'reason' => 'SPAM'])[0], 404);
    T::eq(T::call('POST', '/reports', ['targetType' => 'MESSAGE', 'targetId' => $mid, 'reason' => 'HARASSMENT'])[0], 404, 'cannot report your own message');
    T::eq(T::call('POST', '/reports', ['targetType' => 'CREATOR', 'targetId' => $acct, 'reason' => 'UNDERAGE'])[1], ['status' => 'received']);
    T::eq(T::call('POST', '/reports', ['targetType' => 'CREATOR', 'targetId' => $acct, 'reason' => 'UNDERAGE'])[1], ['status' => 'received']);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM reports'), 1, 'duplicate collapsed');
    T::eq(T::call('GET', '/admin/reports')[0], 403);
    // creator reports the member's message
    T::call('POST', '/auth/logout'); login('cr@example.com');
    T::eq(T::call('POST', '/reports', ['targetType' => 'MESSAGE', 'targetId' => $mid, 'reason' => 'HARASSMENT'])[0], 200);
    T::call('POST', '/auth/logout'); staffer('mod@example.com', ['MODERATOR']);
    [$s, $q] = T::call('GET', '/admin/reports'); T::eq($s, 200); T::eq(count($q), 2); T::eq($q[0]['priority'], 1, 'urgent first');
    $msgReport = array_values(array_filter($q, fn ($x) => $x['targetType'] === 'MESSAGE'))[0]['id'];
    T::eq(T::call('GET', "/admin/reports/$msgReport/message")[1]['body'], 'plain text');
    T::eq(T::call('POST', "/admin/reports/$msgReport/decide", ['decision' => 'DISMISSED', 'note' => 'not abusive'])[0], 200);
    T::eq(T::call('POST', "/admin/reports/$msgReport/decide", ['decision' => 'DISMISSED', 'note' => 'again again'])[0], 409);
    T::eq(T::call('GET', '/admin/overview')[1]['queues']['reports'], 1);
});

T::test('appeals: creator appeals a takedown once; only senior staff decide; overturn returns it to moderation', function () {
    T::fresh(devCfg());
    creator('cr@example.com', 'ada_x'); $cid = textPost([['kind' => 'FOLLOWERS']]);
    T::eq(T::call('POST', '/appeals', ['contentId' => $cid, 'statement' => str_repeat('x', 30)])[0], 409, 'not removed yet');
    Db::get()->update('content', ['status' => 'TAKEN_DOWN', 'takedownReason' => 'test'], ['id' => $cid]);
    T::eq(T::call('POST', '/appeals', ['contentId' => $cid, 'statement' => 'short'])[0], 400);
    [$s, $b] = T::call('POST', '/appeals', ['contentId' => $cid, 'statement' => 'This was a mistake because the work is lawful.']); T::eq($s, 200); $aid = $b['id'];
    T::eq(T::call('POST', '/appeals', ['contentId' => $cid, 'statement' => 'This was a mistake because the work is lawful.'])[0], 409);
    T::call('POST', '/auth/logout'); person('x@example.com');
    T::eq(T::call('POST', '/appeals', ['contentId' => $cid, 'statement' => 'Not my content but trying anyway here.'])[0], 403, 'members have no appeal rights');
    T::call('POST', '/auth/logout'); staffer('mod@example.com', ['MODERATOR']);
    T::eq(T::call('GET', '/admin/appeals')[0], 403, 'moderators cannot decide appeals');
    T::call('POST', '/auth/logout'); staffer('boss@example.com', ['SUPER_ADMIN']);
    T::eq(count(T::call('GET', '/admin/appeals')[1]), 1);
    T::eq(T::call('POST', "/admin/appeals/$aid/decide", ['decision' => 'OVERTURNED', 'note' => 'Reviewed and lawful.'])[0], 200);
    T::eq(Db::get()->val('SELECT status FROM content WHERE id = ?', [$cid]), 'PENDING_MODERATION');
    T::call('POST', '/auth/logout'); login('cr@example.com');
    T::ok(count(T::call('GET', '/notifications')[1]['items']) >= 1);
});

T::test('admin users: search, suspend kills sessions, owners and self protected; settings gate pause needs step-up', function () {
    T::fresh(devCfg());
    $v = person('victim@example.com', 'Vic Tim'); T::call('POST', '/auth/logout');
    $sup = staffer('support@example.com', ['SUPPORT_ADMIN']);
    [$s, $l] = T::call('GET', '/admin/users?q=victim'); T::eq($s, 200); T::eq(count($l), 1); T::eq($l[0]['displayName'], 'Vic Tim');
    T::eq(T::call('GET', '/admin/users?q=%25')[1], [], 'wildcards are literal');
    T::eq(T::call('POST', "/admin/users/$sup/suspend", ['reason' => 'self test'])[0], 403, 'not self');
    T::eq(T::call('GET', '/admin/settings')[0], 403);
    T::eq(T::call('POST', "/admin/users/$v/suspend", ['reason' => 'abuse report #1'])[1]['status'], 'SUSPENDED');
    T::eq(T::call('POST', "/admin/users/$v/suspend", ['reason' => 'abuse report #1'])[0], 409);
    T::call('POST', '/auth/logout');
    [$s] = T::call('POST', '/auth/login', ['email' => 'victim@example.com', 'password' => 'Correct-Horse-Battery-9!']); T::ok($s >= 400, 'suspended user cannot sign in');
    $boss = staffer('boss@example.com', ['SUPER_ADMIN']);
    T::eq(T::call('POST', "/admin/users/$sup/suspend", ['reason' => 'staff change test'])[0], 200, 'super admin may suspend staff');
    T::eq(T::call('POST', "/admin/users/$v/reinstate", ['reason' => 'resolved ok'])[1]['status'], 'ACTIVE');
    T::eq(T::call('POST', "/admin/users/$boss/suspend", ['reason' => 'nope nope'])[0], 403);
    [$s, $st] = T::call('GET', '/admin/settings'); T::eq($s, 200); T::eq($st['config']['commissionPercent'], 15);
    T::eq(T::call('POST', '/admin/settings/gate', ['gate' => 'explicitContent', 'enabled' => false])[0], 200);
    T::eq(T::call('GET', '/platform/status')[1]['explicitContentEnabled'], false);
    T::eq(T::call('POST', '/admin/settings/gate', ['gate' => 'bogus', 'enabled' => false])[0], 400);
});
