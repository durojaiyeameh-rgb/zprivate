<?php
declare(strict_types=1);

use Zg\{Config, Crypto, Db, Mailer};

const PW = 'correct-horse-battery-9';

function register(string $email = 'ada@example.com', array $over = []): array
{
    return T::call('POST', '/auth/register', $over + ['email' => $email, 'password' => PW, 'displayName' => 'Ada L', 'ageConfirmed' => true, 'acceptTerms' => true]);
}
function verify(): void
{
    $m = end(Mailer::$outbox);
    preg_match('/token=([\w-]+)/', $m['body'], $mm);
    [$s] = T::call('POST', '/auth/verify-email', ['token' => $mm[1]]);
    T::eq($s, 200, 'verify');
}
function login(string $email = 'ada@example.com', string $pw = PW, bool $newIp = true): array
{
    if ($newIp) $_SERVER['REMOTE_ADDR'] = '198.51.100.' . random_int(1, 250); // per-IP throttles are tested separately
    [$s, $b] = T::call('POST', '/auth/login', ['email' => $email, 'password' => $pw]);
    if ($s === 200) T::$csrf = $b['csrfToken'];
    return [$s, $b];
}

T::test('health live + platform status are public and gates default closed', function () {
    [$s, $b] = T::call('GET', '/health/live'); T::eq($s, 200); T::eq($b['status'], 'ok');
    [$s, $b] = T::call('GET', '/platform/status');
    T::eq($s, 200);
    T::eq($b['transactionsEnabled'], false); T::eq($b['restrictedContentEnabled'], false); T::eq($b['explicitContentEnabled'], false);
});

T::test('unknown route 404 and wrong method 405 use the error envelope', function () {
    [$s, $b] = T::call('GET', '/nope'); T::eq($s, 404); T::eq($b['error']['code'], 'NOT_FOUND'); T::ok(isset($b['error']['requestId']));
    [$s, $b] = T::call('GET', '/auth/login'); T::eq($s, 405);
});

T::test('registration is refused while legal texts are unpublished (production)', function () {
    T::fresh(['TERMS_VERSION' => '0-unpublished']);
    [$s, $b] = register();
    T::eq($s, 503); T::eq($b['error']['code'], 'REGISTRATION_CLOSED');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users'), 0);
});

T::test('registration is refused when email is not configured (no silent success)', function () {
    T::fresh(['MAIL_MODE' => 'disabled']);
    [$s, $b] = register();
    T::eq($s, 503); T::eq($b['error']['code'], 'EMAIL_NOT_CONFIGURED');
});

T::test('register → verify → login → session → logout, with consent records and audit chain', function () {
    [$s, $b] = register(); T::eq($s, 200); T::eq($b['status'], 'verification_sent');
    $db = Db::get();
    T::eq((int) $db->val('SELECT COUNT(*) FROM consent_records'), 3);
    T::eq($db->val("SELECT status FROM users"), 'PENDING_VERIFICATION');
    [$s, $b] = login(); T::eq($s, 403); T::eq($b['error']['code'], 'EMAIL_NOT_VERIFIED');
    verify();
    [$s, $b] = login(); T::eq($s, 200); T::eq($b['mfaRequired'], false);
    T::ok(isset(T::$jar['__Host-zg_session']), 'session cookie set');
    [$s, $b] = T::call('GET', '/auth/session'); T::eq($s, 200);
    T::eq($b['user']['email'], 'ada@example.com'); T::eq($b['user']['roles'], ['SUBSCRIBER']); T::eq($b['csrfToken'], T::$csrf);
    [$s] = T::call('POST', '/auth/logout'); T::eq($s, 200);
    [$s] = T::call('GET', '/auth/session'); T::eq($s, 401);
    // audit chain is linear and verifiable
    $rows = $db->all('SELECT * FROM audit_logs ORDER BY seq');
    T::ok(count($rows) >= 3, 'audit rows written');
    $prev = null;
    foreach ($rows as $r) { T::eq($r['prevHash'], $prev, 'chain link'); $prev = $r['hash']; }
});

T::test('registration does not reveal whether an email already exists', function () {
    register(); verify();
    $n = count(Mailer::$outbox);
    [$s1, $b1] = register(); [$s2, $b2] = register('new@example.com');
    T::eq($s1, $s2); T::eq($b1, $b2);
    T::eq(Mailer::$outbox[$n]['subject'], 'Sign in to ZEITGEIST PRIVATE');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users'), 2);
});

T::test('age and terms confirmation are mandatory; weak passwords are refused', function () {
    [$s, $b] = register('a@example.com', ['ageConfirmed' => false]); T::eq($b['error']['code'], 'AGE_CONFIRMATION_REQUIRED');
    [$s, $b] = register('a@example.com', ['acceptTerms' => false]); T::eq($b['error']['code'], 'TERMS_REQUIRED');
    [$s, $b] = register('a@example.com', ['password' => 'password123']); T::eq($b['error']['code'], 'WEAK_PASSWORD');
    [$s, $b] = register('adaxyz@example.com', ['password' => 'adaxyz-is-me-1', 'displayName' => 'Someone']); T::eq($b['error']['code'], 'WEAK_PASSWORD');
    [$s, $b] = register('not-an-email'); T::eq($b['error']['code'], 'INVALID_EMAIL');
});

T::test('login: wrong password and unknown user give the same error; lockout after 5 failures', function () {
    register(); verify();
    [$s1, $b1] = login('ada@example.com', 'wrong-password-1'); [$s2, $b2] = login('ghost@example.com', 'wrong-password-1');
    T::eq($s1, 401); T::eq($b1['error']['message'], $b2['error']['message']);
    for ($i = 0; $i < 4; $i++) login('ada@example.com', 'wrong-password-1');
    [$s, $b] = login(); // correct password but now locked
    T::eq($s, 429); T::eq($b['error']['code'], 'ACCOUNT_LOCKED');
});

T::test('CSRF is enforced on unsafe methods with a session', function () {
    register(); verify(); login();
    [$s, $b] = T::call('POST', '/auth/revoke-nothing', [], [], false); // route doesn't exist: 404 before csrf
    T::eq($s, 404);
    [$s, $b] = T::call('POST', '/auth/sessions/revoke-others', [], [], false);
    T::eq($s, 403); T::eq($b['error']['code'], 'CSRF_FAILED');
    [$s] = T::call('POST', '/auth/sessions/revoke-others'); T::eq($s, 200);
});

T::test('protected routes need a session (default deny)', function () {
    foreach ([['GET', '/auth/session'], ['POST', '/auth/logout'], ['POST', '/auth/change-password'], ['POST', '/auth/mfa/setup']] as [$m, $p]) {
        [$s, $b] = T::call($m, $p, [], [], false);
        T::eq($s, 401, "$m $p"); T::eq($b['error']['code'], 'UNAUTHENTICATED');
    }
});

T::test('password reset: neutral response, single-use token, sessions revoked', function () {
    register(); verify(); login();
    [$s, $b] = T::call('POST', '/auth/forgot-password', ['email' => 'nobody@example.com']); T::eq($s, 200);
    $before = count(Mailer::$outbox);
    [$s] = T::call('POST', '/auth/forgot-password', ['email' => 'ada@example.com']); T::eq($s, 200);
    T::eq(count(Mailer::$outbox), $before + 1);
    preg_match('/token=([\w-]+)/', end(Mailer::$outbox)['body'], $m);
    [$s, $b] = T::call('POST', '/auth/reset-password', ['token' => $m[1], 'password' => 'a-brand-new-passphrase-7']); T::eq($s, 200);
    [$s, $b] = T::call('POST', '/auth/reset-password', ['token' => $m[1], 'password' => 'another-passphrase-88']); T::eq($b['error']['code'], 'INVALID_OR_EXPIRED_TOKEN');
    [$s] = T::call('GET', '/auth/session'); T::eq($s, 401, 'old session revoked');
    T::$jar = [];
    [$s] = login('ada@example.com', PW); T::eq($s, 401);
    [$s] = login('ada@example.com', 'a-brand-new-passphrase-7'); T::eq($s, 200);
});

T::test('MFA: setup, confirm, login requires code, replay refused, recovery code single-use', function () {
    register(); verify(); login();
    [$s, $b] = T::call('POST', '/auth/mfa/setup'); T::eq($s, 200); $secret = $b['secret'];
    [$s, $b] = T::call('POST', '/auth/mfa/confirm', ['code' => '000000']); T::eq($b['error']['code'], 'INVALID_MFA_CODE');
    $code = Crypto::totp($secret, time());
    [$s, $b] = T::call('POST', '/auth/mfa/confirm', ['code' => $code]); T::eq($s, 200); $recovery = $b['recoveryCodes']; T::eq(count($recovery), 8);
    T::call('POST', '/auth/logout');
    [$s, $b] = login(); T::eq($s, 200); T::eq($b['mfaRequired'], true);
    [$s, $b] = T::call('GET', '/auth/session'); T::eq($s, 200); T::eq($b['mfaRequired'], true); // partial session may read its own state
    [$s] = T::call('POST', '/auth/change-password', ['currentPassword' => PW, 'newPassword' => 'xyz-new-passphrase-5']); T::eq($s, 401, 'MFA_REQUIRED blocks other routes');
    [$s, $b] = T::call('POST', '/auth/mfa/verify', ['code' => $code]); T::eq($b['error']['code'], 'INVALID_MFA_CODE'); // same step as enrolment → replay
    $next = Crypto::totp($secret, time() + 30);
    [$s] = T::call('POST', '/auth/mfa/verify', ['code' => $next]); T::eq($s, 200);
    T::call('POST', '/auth/logout'); login();
    [$s] = T::call('POST', '/auth/mfa/verify', ['code' => $recovery[0]]); T::eq($s, 200);
    T::call('POST', '/auth/logout'); login();
    [$s, $b] = T::call('POST', '/auth/mfa/verify', ['code' => $recovery[0]]); T::eq($s, 401, 'recovery code is single-use');
});

T::test('field encryption binds context (AAD) and uses the key ring', function () {
    $e = Crypto::encrypt('Ada Lovelace', 'private_identities.legalNameEnc:row-1');
    T::eq(Crypto::decrypt($e, 'private_identities.legalNameEnc:row-1'), 'Ada Lovelace');
    $threw = false;
    try { Crypto::decrypt($e, 'private_identities.legalNameEnc:row-2'); } catch (\RuntimeException) { $threw = true; }
    T::ok($threw, 'ciphertext moved to another row must not decrypt');
    T::eq(Crypto::blindIndex(' AB 123 ', 'id'), Crypto::blindIndex('ab123', 'id'));
});

T::test('TOTP matches the RFC 6238 SHA-1 test vector', function () {
    $secret = Crypto::base32Encode('12345678901234567890');
    T::eq(Crypto::totp($secret, 59), '287082');
    T::eq(Crypto::totp($secret, 1111111109), '081804');
});

T::test('rate limit: 5 registrations/hour per IP then 429', function () {
    $last = 0;
    for ($i = 0; $i < 7; $i++) { [$last] = register("u$i@example.com", ['password' => 'tiny']); }
    T::eq($last, 429);
});

T::test('health/live and platform/status still answer (gates closed) when the database is unreachable', function () {
    $bad = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]); // no tables at all
    Db::set(new Db($bad));
    [$s, $b] = T::call('GET', '/health/live'); T::eq($s, 200);
    [$s, $b] = T::call('GET', '/platform/status'); T::eq($s, 200); T::eq($b['transactionsEnabled'], false);
    [$s, $b] = T::call('GET', '/health/ready'); T::eq($s, 503); T::eq($b['error']['details']['checks']['database'], 'up'); T::eq($b['error']['details']['checks']['schema'], 'down');
});
