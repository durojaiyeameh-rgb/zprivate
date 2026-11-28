<?php
declare(strict_types=1);

use Zg\Db;

T::test('public stats: real counts only, synthetic QA accounts excluded, public, no invented numbers', function () {
    T::fresh(devCfg());
    [$s, $b] = T::call('GET', '/platform/stats'); T::eq($s, 200); T::eq($b, ['members' => 0, 'creators' => 0, 'messages' => 0, 'conversations' => 0]);
    [, $acct] = creator('cr@example.com', 'ada_x'); T::call('POST', '/auth/logout');
    $m = person('mem@example.com'); activeSub($m, $acct);
    T::call('POST', '/messages', ['toUsername' => 'ada_x', 'body' => 'hi']);
    T::call('POST', '/auth/logout');
    $b = T::call('GET', '/platform/stats')[1]; T::eq($b['members'], 2); T::eq($b['creators'], 1); T::eq($b['messages'], 1); T::eq($b['conversations'], 1);
    Db::get()->exec('UPDATE users SET isSynthetic = 1 WHERE email = ?', ['mem@example.com']);
    $b = T::call('GET', '/platform/stats')[1]; T::eq($b['members'], 1, 'synthetic accounts never counted'); T::eq($b['messages'], 0);
    T::call('GET', '/platform/stats'); T::call('GET', '/platform/stats');
    T::eq(T::call('GET', '/platform/stats')[1]['members'], 1, 'visits do not change the numbers');
});
