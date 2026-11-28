<?php
declare(strict_types=1);

use Zg\{Auth, Config, Db, Mailer, Qa};

/** Fresh DB + seeded synthetic accounts into a temp storage dir. @return array{creds:string,storage:string,report:array<string,mixed>} */
function qaSeeded(array $cfg = []): array
{
    $storage = storageDir();
    T::fresh(array_merge(['APP_ENV' => 'development', 'STORAGE_DIR' => $storage, 'PUBLIC_WEB_URL' => 'https://private.example.test'], $cfg));
    $creds = $storage . '/qa-credentials.csv';
    $rep = Qa::seed(['apply' => true, 'credentialsPath' => $creds]);
    return ['creds' => $creds, 'storage' => $storage, 'report' => $rep];
}
/** @return array<string,string> email => password */
function qaPasswords(string $file): array
{
    $fh = fopen($file, 'rb'); fgetcsv($fh); $m = [];
    while (($r = fgetcsv($fh)) !== false) $m[$r[1]] = $r[2];
    return $m;
}

T::test('QA dataset: exactly 105 fictional Nigerian adults, 80 F / 25 M, unique usernames, slugs, numbers; reserved test emails; no contact details', function () {
    $d = Qa::loadDataset();
    T::eq(Qa::validateDataset($d), [], 'dataset problems');
    T::eq(count($d['profiles']), 105);
    T::eq(count(array_filter($d['profiles'], fn ($p) => $p['gender'] === 'FEMALE')), 80);
    T::eq(count(array_filter($d['profiles'], fn ($p) => $p['gender'] === 'MALE')), 25);
    T::eq(count(array_unique(array_column($d['profiles'], 'zone'))), 6, 'all six geopolitical zones');
    T::ok(count(array_unique(array_column($d['profiles'], 'state'))) >= 30, 'at least 30 states');
    T::ok(count(array_unique(array_column($d['profiles'], 'bio'))) === 105, 'no duplicate biographies');
    T::ok(!in_array(1, array_column($d['profiles'], 'number'), true), 'number 1 is reserved for the owner');
});

T::test('QA seed: dry run writes nothing; apply creates all 105 once; a second run is a no-op; passwords are hashed, credential file is 0600', function () {
    $storage = storageDir();
    T::fresh(['APP_ENV' => 'development', 'STORAGE_DIR' => $storage]);
    $real = person('real.user@example.com');
    $before = Db::get()->one('SELECT * FROM users WHERE id = ?', [$real]);
    $dry = Qa::seed(['apply' => false]);
    T::ok($dry['ok'] && count($dry['toCreate']) === 105 && $dry['created'] === [], 'dry run plans 105');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM qa_accounts'), 0, 'dry run wrote nothing');
    $creds = $storage . '/c.csv';
    $rep = Qa::seed(['apply' => true, 'credentialsPath' => $creds]);
    T::eq(count($rep['created']), 105);
    T::eq(substr(sprintf('%o', fileperms($creds)), -4), '0600', 'credential file mode');
    $again = Qa::seed(['apply' => true, 'credentialsPath' => $storage . '/c2.csv']);
    T::eq($again['created'], [], 'idempotent'); T::eq(count($again['alreadySeeded']), 105); T::ok(!is_file($storage . '/c2.csv'), 'no second credential file');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users WHERE isSynthetic = 1'), 105);
    T::eq(Db::get()->one('SELECT * FROM users WHERE id = ?', [$real]), $before, 'the real user row is byte-for-byte unchanged');
    $pw = qaPasswords($creds);
    foreach (Db::get()->all('SELECT email, passwordHash FROM users WHERE isSynthetic = 1') as $u) {
        T::ok(!str_contains($u['passwordHash'], $pw[$u['email']]) && str_starts_with($u['passwordHash'], '$'), 'password stored hashed');
    }
    T::eq(count(array_unique($pw)), 105, 'every password differs');
});

T::test('QA validation: every check in the brief passes against the seeded database (incl. images load and every credential authenticates)', function () {
    $s = qaSeeded();
    $res = Qa::validate(['credentialsFile' => $s['creds']]);
    foreach ($res as $r) T::ok($r['pass'], 'FAILED: ' . $r['name'] . ' ' . $r['detail']);
    T::ok(count($res) >= 20, 'checks ran');
});

T::test('QA seed aborts with NOTHING written if any username, email or number collides with a real record, and never overwrites it', function () {
    $storage = storageDir();
    T::fresh(['APP_ENV' => 'development', 'STORAGE_DIR' => $storage]);
    $d = Qa::loadDataset(); $p = $d['profiles'][3];
    person('somebody@example.com'); applyCreator($p['username']);          // a real creator already owns this username
    $real = Db::get()->one('SELECT * FROM creator_profiles WHERE username = ?', [$p['username']]);
    $rep = Qa::seed(['apply' => true, 'credentialsPath' => $storage . '/c.csv']);
    T::ok(!$rep['ok'] && count($rep['conflicts']) === 1 && $rep['conflicts'][0]['qaId'] === $p['qaId'], 'conflict reported');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM qa_accounts'), 0, 'nothing written');
    T::eq(Db::get()->one('SELECT * FROM creator_profiles WHERE username = ?', [$p['username']]), $real, 'real profile untouched');
});

T::test('QA seed on a database without migration 006 fails clearly instead of half-working', function () {
    T::fresh(['APP_ENV' => 'development']);
    Db::get()->exec('DROP TABLE qa_accounts');
    try { Qa::seed(['apply' => false]); T::ok(false, 'should have thrown'); } catch (RuntimeException $e) { T::ok(str_contains($e->getMessage(), 'Migration 006'), $e->getMessage()); }
});

T::test('QA accounts cannot sign in unless QA_LOGIN_ENABLED, never receive email, and sign in normally when enabled', function () {
    $s = qaSeeded(); $pw = qaPasswords($s['creds']); $email = 'qa-user-0007@example.com';
    [$st, $b] = login($email, $pw[$email]); T::eq($st, 401, 'locked out by default'); T::eq($b['error']['code'], 'INVALID_CREDENTIALS');
    Config::set(new Config(array_merge(['APP_ENV' => 'development', 'MAIL_MODE' => 'memory', 'MAIL_FROM' => 'x@test.local', 'SESSION_SECRET' => str_repeat('s', 64), 'BLIND_INDEX_KEY' => str_repeat('b', 64), 'DATA_ENCRYPTION_KEYS' => '1:' . base64_encode(str_repeat('k', 32)), 'QA_LOGIN_ENABLED' => true, 'STORAGE_DIR' => $s['storage']])));
    [$st] = login($email, $pw[$email]); T::eq($st, 200, 'signs in when QA login is open');
    Mailer::$outbox = []; Mailer::send($email, 'password-reset', ['url' => 'https://x']); T::eq(Mailer::$outbox, [], 'no mail to a synthetic mailbox');
    Mailer::send('real@example.com', 'password-reset', ['url' => 'https://x']); T::eq(count(Mailer::$outbox), 1, 'real addresses still get mail');
});

T::test('QA profiles are invisible to the public and to non-staff (indistinguishable 404); staff with qa:read see them labelled SYNTHETIC QA', function () {
    $s = qaSeeded(); $d = Qa::loadDataset()['profiles'][0];
    T::call('POST', '/auth/logout');
    [$st] = T::call('GET', '/creators/' . $d['username']); T::eq($st, 404, 'public by username');
    [$st] = T::call('GET', '/creators/' . $d['number']); T::eq($st, 404, 'public by number');
    [$st, $none] = T::call('GET', '/creators/no_such_person'); T::eq($st, 404);
    person('visitor@example.com');
    [$st, $b] = T::call('GET', '/creators/' . $d['username']); T::eq($st, 404, 'ordinary signed-in user'); T::eq($b['error']['code'], $none['error']['code'], 'same error as a non-existent creator');
    staff('root@example.com');
    [$st, $b] = T::call('GET', '/creators/' . $d['username']); T::eq($st, 200, 'staff by username'); T::ok($b['synthetic'] === true && $b['label'] === 'SYNTHETIC QA' && $b['qaId'] === $d['qaId']);
    [$st, $b] = T::call('GET', '/creators/' . $d['number']); T::eq($st, 200, 'staff by number');
    $sub = array_values(array_filter(Qa::loadDataset()['profiles'], fn ($p) => $p['accountType'] === 'SUBSCRIBER'))[0];
    [$st] = T::call('GET', '/creators/' . $sub['username']); T::eq($st, 200, 'subscriber profile also resolves for staff');
});

T::test('QA accounts cannot pay, request payouts, submit identity, apply as creators or be approved, even when a staff member tries', function () {
    $s = qaSeeded(['VERIFICATION_PROVIDER' => 'manual', 'QA_LOGIN_ENABLED' => true]); $pw = qaPasswords($s['creds']);
    $creator = array_values(array_filter(Qa::loadDataset()['profiles'], fn ($p) => $p['accountType'] === 'CREATOR'))[0];
    login($creator['email'], $pw[$creator['email']]);
    [$st, $b] = T::call('POST', '/identity/submit', ['legalName' => 'Test Person', 'dateOfBirth' => '1990-01-01', 'idDocumentType' => 'NIN', 'idDocumentNumber' => '12345678901']);
    T::eq($st, 403); T::eq($b['error']['code'], 'QA_ACCOUNT_RESTRICTED');
    [$st, $b] = T::call('POST', '/creators/me/application/submit'); T::eq($b['error']['code'], 'QA_ACCOUNT_RESTRICTED');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM verification_records'), 0);
    // staff cannot approve one either
    $uid = Db::get()->val('SELECT userId FROM qa_accounts WHERE qaId = ?', [$creator['qaId']]);
    Db::get()->update('creator_accounts', ['status' => 'SUBMITTED'], ['userId' => $uid]);
    $acct = Db::get()->val('SELECT id FROM creator_accounts WHERE userId = ?', [$uid]);
    T::call('POST', '/auth/logout'); staff('root@example.com');
    [$st, $b] = T::call('POST', "/admin/creator-applications/$acct/review", ['decision' => 'APPROVED']); T::eq($b['error']['code'], 'QA_ACCOUNT_RESTRICTED');
    T::eq(Db::get()->val('SELECT status FROM creator_accounts WHERE userId = ?', [$uid]), 'SUBMITTED', 'still not approved');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM users WHERE isSynthetic = 1 AND roles <> '[\"SUBSCRIBER\"]'"), 0, 'no role was granted');
});

T::test('QA admin API: summary, filters, search, preview, images, CSV export; ordinary users and non-QA staff are refused', function () {
    qaSeeded();
    person('plain@example.com');
    [$st] = T::call('GET', '/admin/qa/summary'); T::eq($st, 403, 'non-staff refused');
    T::call('POST', '/auth/logout'); staff('root@example.com');
    [$st, $b] = T::call('GET', '/admin/qa/summary'); T::eq($st, 200);
    T::eq($b['total'], 105); T::eq($b['female'], 80); T::eq($b['male'], 25); T::eq($b['label'], 'SYNTHETIC QA');
    T::eq(array_sum($b['byZone']), 105); T::eq($b['byType']['CREATOR'], 75); T::eq($b['byType']['SUBSCRIBER'], 30); T::eq($b['genuineUsers'], 2, 'the two real users only');
    [$st, $b] = T::call('GET', '/admin/qa/accounts?gender=MALE&type=CREATOR&pageSize=100'); T::eq($b['total'], 17);
    [$st, $b] = T::call('GET', '/admin/qa/accounts?zone=North%20East'); T::eq($b['total'], 12);
    [$st, $b] = T::call('GET', '/admin/qa/accounts?q=' . rawurlencode('folasade')); T::eq($b['total'], 1); $one = $b['items'][0]; T::eq($one['label'], 'SYNTHETIC QA');
    [$st, $b] = T::call('GET', '/admin/qa/accounts?q=' . rawurlencode('%')); T::eq($b['total'], 0, 'LIKE wildcards are escaped');
    [$st, $b] = T::call('GET', '/admin/qa/accounts/' . $one['qaId']); T::eq($st, 200); T::eq($b['username'], 'folasade_frames');
    [$st, $b] = T::call('GET', '/admin/qa/accounts/' . $one['publicNumber']); T::eq($b['qaId'], $one['qaId'], 'by number');
    [$st, $img] = T::rawGet('/admin/qa/accounts/' . $one['userId'] . '/image/avatar'); T::eq($st, 200); T::ok(substr($img, 8, 4) === 'WEBP', 'avatar is a WebP');
    [$st] = T::rawGet('/admin/qa/accounts/' . $one['userId'] . '/image/banner'); T::eq($st, 200);
    [$st, $csv] = T::rawGet('/admin/qa/export.csv'); T::eq($st, 200);
    $rows = array_map('str_getcsv', array_filter(explode("\n", trim($csv)))); T::eq(count($rows), 106, 'header + 105'); T::eq($rows[0][0], 'QA ID'); T::eq($rows[1][1], 'SYNTHETIC QA');
    T::ok(str_starts_with($rows[1][10], 'https://') || str_starts_with($rows[1][10], 'http'), 'absolute profile URL: ' . $rows[1][10]);
    [$st, $b] = T::call('GET', '/admin/qa/accounts/' . Db::get()->val("SELECT id FROM users WHERE email = 'plain@example.com'")); T::eq($st, 404, 'a real user is never addressable here');
});

T::test('QA admin actions: edit, deactivate/reactivate, bulk, guarded delete; real users can never be touched; actions are audited and need step-up', function () {
    $s = qaSeeded(['QA_LOGIN_ENABLED' => true]); $pw = qaPasswords($s['creds']);
    $realId = person('real@example.com');
    T::call('POST', '/auth/logout');
    // manage actions need a recent MFA step-up
    $rootId = person('root@example.com'); Db::get()->update('users', ['roles' => json_encode(['SUPER_ADMIN'])], ['id' => $rootId]);
    T::call('POST', '/auth/logout'); login('root@example.com');
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret'];
    T::call('POST', '/auth/mfa/confirm', ['code' => Zg\Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login('root@example.com');
    [$st, $b] = T::call('POST', '/auth/mfa/verify', ['code' => Zg\Crypto::totp($secret, time() + 30)]);
    $acct = Qa::find('ZP-QA-0010'); $id = $acct['userId'];
    [$st, $b] = T::call('PATCH', "/admin/qa/accounts/$id", ['bio' => 'Updated test biography, long enough to count as complete.', 'state' => 'Kano', 'city' => 'Kano']); T::eq($st, 200); T::eq($b['zone'], 'North West'); T::eq($b['bio'], 'Updated test biography, long enough to count as complete.');
    [$st, $b] = T::call('PATCH', "/admin/qa/accounts/$id", ['bio' => 'call me on 0803 123 4567']); T::eq($b['error']['code'], 'CONTACT_DETAILS_NOT_ALLOWED');
    [$st, $b] = T::call('POST', "/admin/qa/accounts/$id/deactivate"); T::eq($st, 200); T::eq($b['accountStatus'], 'SUSPENDED');
    [$st, $b] = T::call('GET', '/admin/qa/summary'); T::eq($b['byAccountStatus']['SUSPENDED'], 1);
    [$st, $b] = T::call('POST', "/admin/qa/accounts/$id/reactivate"); T::eq($b['accountStatus'], 'ACTIVE');
    [$st, $b] = T::call('POST', '/admin/qa/accounts/' . $realId . '/deactivate'); T::eq($st, 404, 'real user cannot be deactivated here');
    T::eq(Db::get()->val('SELECT status FROM users WHERE id = ?', [$realId]), 'ACTIVE');
    [$st, $b] = T::call('DELETE', "/admin/qa/accounts/$id", ['confirm' => 'nope']); T::eq($b['error']['code'], 'CONFIRMATION_REQUIRED');
    [$st, $b] = T::call('DELETE', '/admin/qa/accounts/' . $realId, ['confirm' => 'ZP-QA-0010']); T::eq($st, 404, 'real user cannot be deleted here');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users WHERE id = ?', [$realId]), 1);
    [$st, $b] = T::call('POST', '/admin/qa/bulk', ['action' => 'deactivate', 'ids' => ['ZP-QA-0001', 'ZP-QA-0002', 'ZP-QA-9999', $realId]]);
    T::eq(array_column($b['results'], 'ok'), [true, true, false, false]);
    [$st, $b] = T::call('POST', '/admin/qa/bulk', ['action' => 'delete', 'ids' => ['ZP-QA-0001']]); T::eq($b['error']['code'], 'CONFIRMATION_REQUIRED', 'bulk delete needs the phrase');
    [$st, $b] = T::call('POST', '/admin/qa/bulk', ['action' => 'delete', 'ids' => ['ZP-QA-0001', 'ZP-QA-0002'], 'confirm' => Qa::DELETE_PHRASE]); T::eq(array_column($b['results'], 'ok'), [true, true]);
    $files = (int) Db::get()->val("SELECT COUNT(*) FROM media_assets WHERE processingStatus = 'READY'");
    [$st, $b] = T::call('DELETE', "/admin/qa/accounts/$id", ['confirm' => 'ZP-QA-0010']); T::eq($st, 200);
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM qa_accounts'), 102); T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users WHERE id = ?', [$id]), 0);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM media_assets WHERE processingStatus = 'READY'"), $files - 2, 'its two image rows went with it (creator: avatar + banner)');
    T::ok((int) Db::get()->val("SELECT COUNT(*) FROM audit_logs WHERE action LIKE 'qa.%'") >= 8, 'audited');
    // a synthetic account with commercial activity can never be hard-deleted
    $keep = Qa::find('ZP-QA-0020');
    Db::get()->insert('follows', ['id' => Zg\Db::uuid(), 'followerId' => $keep['userId'], 'creatorAccountId' => Zg\Db::uuid(), 'createdAt' => Zg\Db::now()]);
    [$st, $b] = T::call('DELETE', '/admin/qa/accounts/' . $keep['userId'], ['confirm' => 'ZP-QA-0020']); T::eq($b['error']['code'], 'HAS_ACTIVITY');
});

T::test('QA admin: reading needs MFA-enrolled staff; changing or deleting needs a FRESH MFA step-up', function () {
    qaSeeded();
    staff('root@example.com');
    $id = Qa::find('ZP-QA-0030')['userId'];
    [$st] = T::call('GET', '/admin/qa/summary'); T::eq($st, 200, 'read allowed');
    Db::get()->exec('UPDATE sessions SET mfaPassedAt = ?', [Db::now((int) (microtime(true) * 1000) - 20 * 60_000)]); // step-up older than 15 minutes
    [$st] = T::call('GET', '/admin/qa/summary'); T::eq($st, 200, 'read still allowed');
    [$st, $b] = T::call('POST', "/admin/qa/accounts/$id/deactivate"); T::eq($st, 403); T::eq($b['error']['code'], 'STEP_UP_REQUIRED');
    [$st, $b] = T::call('DELETE', "/admin/qa/accounts/$id", ['confirm' => 'ZP-QA-0030']); T::eq($b['error']['code'], 'STEP_UP_REQUIRED');
    T::eq(Db::get()->val('SELECT status FROM users WHERE id = ?', [$id]), 'ACTIVE', 'nothing changed');
});

T::test('owner number: only a real SUPER_ADMIN can receive reserved number 1; synthetic and ordinary users cannot; it is set once', function () {
    $s = qaSeeded();
    $rootId = person('owner@example.com'); Db::get()->update('users', ['roles' => json_encode(['SUPER_ADMIN'])], ['id' => $rootId]);
    person('plain2@example.com');
    foreach (['plain2@example.com', 'qa-user-0001@example.com'] as $bad) { try { Qa::assignOwnerNumber($bad); T::ok(false, "$bad accepted"); } catch (RuntimeException) {} }
    T::eq(Qa::assignOwnerNumber('owner@example.com')['status'], 'assigned');
    T::eq(Qa::assignOwnerNumber('owner@example.com')['status'], 'unchanged');
    T::eq((int) Db::get()->val('SELECT publicNumber FROM users WHERE id = ?', [$rootId]), 1);
    foreach (Qa::validate() as $r) T::ok($r['pass'], 'still valid after owner number: ' . $r['name']);
});

T::test('numbers and flags are enforced by the database itself (unique number, 1..1e9, adult band, NG only)', function () {
    qaSeeded(); $db = Db::get();
    $n = (int) $db->val('SELECT publicNumber FROM users WHERE isSynthetic = 1 LIMIT 1');
    foreach ([
        fn () => $db->exec("UPDATE users SET publicNumber = $n WHERE isSynthetic = 0 AND id = (SELECT id FROM users WHERE isSynthetic = 0 LIMIT 1)") ?: throw new PDOException('no real user', 0),
        fn () => $db->exec('UPDATE users SET publicNumber = 0 WHERE isSynthetic = 1 AND email = ?', ['qa-user-0001@example.com']),
        fn () => $db->exec('UPDATE users SET publicNumber = 1000000001 WHERE isSynthetic = 1 AND email = ?', ['qa-user-0001@example.com']),
        fn () => $db->exec("UPDATE qa_accounts SET ageBand = '12-17' WHERE qaId = 'ZP-QA-0001'"),
        fn () => $db->exec("UPDATE qa_accounts SET country = 'GH' WHERE qaId = 'ZP-QA-0001'"),
        fn () => $db->exec("UPDATE qa_accounts SET username = 'folasade_frames' WHERE qaId = 'ZP-QA-0002'"),
    ] as $i => $f) { try { $f(); T::ok(false, "statement $i was accepted"); } catch (PDOException) {} }
});

T::test('Site notices: defaults are public; staff save all at once; the sample labels cannot be blanked; reset restores defaults; non-staff refused', function () {
    T::fresh(['APP_ENV' => 'development']);
    [$st, $b] = T::call('GET', '/site/texts'); T::eq($st, 200); T::ok(str_contains($b['sampleStrip'], 'not real people or accounts'));
    person('plain@example.com');
    [$st] = T::call('PUT', '/admin/site/texts', ['texts' => ['footerNote' => 'x']]); T::eq($st, 403);
    T::call('POST', '/auth/logout'); staff('root@example.com');
    [$st, $b] = T::call('GET', '/admin/site/texts'); T::eq($st, 200); T::eq(count($b['items']), 5);
    [$st, $b] = T::call('PUT', '/admin/site/texts', ['texts' => ['footerNote' => 'Adults only. 18+', 'featuredNote' => 'New featured note.']]); T::eq($st, 200);
    [, $pub] = T::call('GET', '/site/texts'); T::eq($pub['footerNote'], 'Adults only. 18+'); T::eq($pub['featuredNote'], 'New featured note.');
    [$st, $b] = T::call('PUT', '/admin/site/texts', ['texts' => ['samplePage' => '']]); T::eq($st, 400); T::eq($b['error']['code'], 'NOTICE_REQUIRED');
    [$st] = T::call('PUT', '/admin/site/texts', ['texts' => ['nope' => 'x']]); T::eq($st, 400);
    [$st, $b] = T::call('PUT', '/admin/site/texts', ['texts' => ['sampleStrip' => 'Fictional profiles for illustration; none is a real account.']]); T::eq($st, 200);
    [$st] = T::call('PUT', '/admin/site/texts', ['reset' => true]); T::eq($st, 200);
    [, $pub] = T::call('GET', '/site/texts'); T::ok(str_contains($pub['footerNote'], '18 and over') && str_contains($pub['sampleStrip'], 'not real people'));
});

T::test('Admin "Create QA accounts" button: needs staff, step-up, backup confirmation and the typed phrase; then seeds once and is idempotent', function () {
    $storage = storageDir(); putenv('ZG_CONFIG_DIR=' . $storage); T::fresh(['APP_ENV' => 'development', 'STORAGE_DIR' => $storage]);
    person('plain@example.com');
    [$st] = T::call('POST', '/admin/qa/seed', ['confirmBackup' => true, 'confirm' => Qa::SEED_PHRASE]); T::eq($st, 403);
    T::call('POST', '/auth/logout'); staff('root@example.com');
    [$st, $b] = T::call('POST', '/admin/qa/seed', ['confirm' => Qa::SEED_PHRASE]); T::eq($b['error']['code'], 'CONFIRMATION_REQUIRED');
    [$st, $b] = T::call('POST', '/admin/qa/seed', ['confirmBackup' => true, 'confirm' => 'yes']); T::eq($b['error']['code'], 'CONFIRMATION_REQUIRED');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM qa_accounts'), 0);
    [$st, $b] = T::call('POST', '/admin/qa/seed', ['confirmBackup' => true, 'confirm' => Qa::SEED_PHRASE]); T::eq($st, 200); T::eq($b['created'], 105); T::ok($b['ok']);
    [$st, $b] = T::call('POST', '/admin/qa/seed', ['confirmBackup' => true, 'confirm' => Qa::SEED_PHRASE]); T::eq($b['created'], 0); T::eq($b['alreadySeeded'], 105);
    [, $l] = T::call('GET', '/admin/qa/accounts?pageSize=1'); T::ok(str_starts_with($l['items'][0]['samplePath'], '/samples/'));
});
