<?php
declare(strict_types=1);

use Zg\Db;

T::test('featured creators: opt-in only, approved only, text only, reshuffled per call', function () {
    T::fresh(devCfg());
    T::eq(T::call('GET', '/creators/featured')[1], [], 'empty platform shows nothing, never placeholders');
    // an unapproved applicant cannot list
    person('app@example.com'); applyCreator('pending_one');
    [$s, $b] = T::call('PUT', '/creators/me/listing', ['listed' => true]); T::eq($s, 409); T::eq($b['error']['code'], 'NOT_APPROVED');
    T::call('POST', '/auth/logout');
    // eight approved creators; only the first six opt in
    for ($i = 1; $i <= 8; $i++) {
        creator("c$i@example.com", "creator_$i");
        if ($i <= 6) { [$s, $b] = T::call('PUT', '/creators/me/listing', ['listed' => true]); T::eq($s, 200); T::eq($b['isListed'], true); }
        T::call('POST', '/auth/logout');
    }
    [$s, $list] = T::call('GET', '/creators/featured'); T::eq($s, 200);
    T::eq(count($list), 6);
    foreach ($list as $c) {
        T::eq(array_keys($c), ['username', 'displayName', 'bio', 'tags']);
        T::ok(!in_array($c['username'], ['creator_7', 'creator_8', 'pending_one'], true), 'unlisted creators never appear');
    }
    T::eq(count(T::call('GET', '/creators/featured?n=3')[1] ?? []), 3, 'n is honoured');
    $seen = [];
    for ($k = 0; $k < 12; $k++) $seen[implode(',', array_column(T::call('GET', '/creators/featured')[1], 'username'))] = 1;
    T::ok(count($seen) > 1, 'order differs between visits');
    // creator can opt out, and a suspended account drops out even if still flagged
    login('c1@example.com'); T::eq(T::call('PUT', '/creators/me/listing', ['listed' => false])[1]['isListed'], false);
    T::ok(!in_array('creator_1', array_column(T::call('GET', '/creators/featured')[1], 'username'), true));
    Db::get()->exec("UPDATE creator_accounts SET status = 'SUSPENDED' WHERE userId = (SELECT id FROM users WHERE email = ?)", ['c2@example.com']);
    T::ok(!in_array('creator_2', array_column(T::call('GET', '/creators/featured')[1], 'username'), true));
});
