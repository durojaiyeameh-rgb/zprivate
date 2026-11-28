<?php
declare(strict_types=1);

use Zg\{Bootstrap, Config, Db};

T::test('bootstrap: creates one super-admin with an unusable password and a one-time link that sets the password; idempotent', function () {
    $dir = sys_get_temp_dir() . '/zg-boot-' . bin2hex(random_bytes(4)); mkdir($dir, 0700, true);
    T::fresh(['BOOTSTRAP_ADMIN_EMAIL' => 'Circle@Zeitgeist.ng']);
    $path = Bootstrap::superAdmin($dir); T::ok($path !== null && is_file($path));
    T::eq(substr(sprintf('%o', fileperms($path)), -4), '0600');
    $u = Db::get()->one('SELECT * FROM users WHERE email = ?', ['circle@zeitgeist.ng']);
    T::eq($u['status'], 'ACTIVE'); T::ok(in_array('SUPER_ADMIN', json_decode($u['roles'], true), true)); T::ok($u['emailVerifiedAt'] !== null);
    T::eq(Bootstrap::superAdmin($dir), null, 'second run does nothing once a super-admin exists');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users'), 1);
    // nobody can sign in with a guessed password before the link is used
    [$s] = T::call('POST', '/auth/login', ['email' => 'circle@zeitgeist.ng', 'password' => 'Anything-Else-123!']); T::eq($s, 401);
    preg_match('#token=([A-Za-z0-9_-]+)#', (string) file_get_contents($path), $m);
    [$s, $b] = T::call('POST', '/auth/reset-password', ['token' => $m[1], 'password' => 'Fresh-Owner-Pass-93!x']); T::eq($s, 200, json_encode($b));
    [$s, $b] = T::call('POST', '/auth/reset-password', ['token' => $m[1], 'password' => 'Fresh-Owner-Pass-94!x']); T::ok($s >= 400, 'link is single-use');
    [$s, $b] = T::call('POST', '/auth/login', ['email' => 'circle@zeitgeist.ng', 'password' => 'Fresh-Owner-Pass-93!x']); T::eq($s, 200, json_encode($b));
    [$s, $b] = T::call('GET', '/admin/moderation/content'); T::eq($s, 403, 'staff routes still demand multi-factor step-up');
});

T::test('bootstrap: no email configured → nothing happens', function () {
    T::fresh([]);
    T::eq(Bootstrap::superAdmin(sys_get_temp_dir()), null);
});

T::test('bootstrap: reissue only with the flag file, only for the owner account, single-use link', function () {
    $dir = sys_get_temp_dir() . '/zg-boot-' . bin2hex(random_bytes(4)); mkdir($dir, 0700, true);
    T::fresh(['BOOTSTRAP_ADMIN_EMAIL' => 'circle@zeitgeist.ng']);
    Bootstrap::superAdmin($dir);
    T::eq(Bootstrap::reissue($dir), null, 'no flag → nothing');
    touch($dir . '/reissue-admin-link.flag');
    $p = Bootstrap::reissue($dir); T::ok($p !== null && is_file($p)); T::ok(!is_file($dir . '/reissue-admin-link.flag'), 'flag consumed');
    preg_match('#token=([A-Za-z0-9_-]+)#', (string) file_get_contents($p), $m);
    [$s] = T::call('POST', '/auth/reset-password', ['token' => $m[1], 'password' => 'Fresh-Owner-Pass-93!x']); T::eq($s, 200);
    // a non-owner address never gets a link
    T::fresh(['BOOTSTRAP_ADMIN_EMAIL' => 'someone-else@example.com']);
    $reg = person('user@example.com'); touch($dir . '/reissue-admin-link.flag'); T::eq(Bootstrap::reissue($dir), null);
});

T::test('account profile: name can be edited, trimmed and validated; needs a session', function () {
    T::fresh([]);
    [$s] = T::call('POST', '/account/profile', ['displayName' => 'x']); T::eq($s, 401);
    person('me@example.com', 'First Name');
    [$s, $b] = T::call('POST', '/account/profile', ['displayName' => "  Ada   Lovelace  "]); T::eq($s, 200); T::eq($b['displayName'], 'Ada Lovelace');
    T::eq(T::call('GET', '/auth/session')[1]['user']['displayName'], 'Ada Lovelace');
    [$s] = T::call('POST', '/account/profile', ['displayName' => '<script>']); T::eq($s, 400);
    [$s] = T::call('POST', '/account/profile', ['displayName' => str_repeat('a', 61)]); T::eq($s, 400);
});
