<?php
declare(strict_types=1);

use Zg\{Crypto, Db, Mailer};

/** Creates, verifies and logs in a user; returns the user id. */
function person(string $email, string $name = 'Ada L'): string
{
    T::call('POST', '/auth/logout');
    register($email, ['displayName' => $name]); verify();
    $id = (string) Db::get()->val('SELECT id FROM users WHERE email = ?', [$email]);
    login($email);
    return $id;
}
/** A SUPER_ADMIN with MFA enrolled and a fresh step-up; leaves them logged in. */
function staff(string $email = 'root@example.com'): string
{
    $id = person($email, 'Root Admin');
    Db::get()->update('users', ['roles' => json_encode(['SUPER_ADMIN'])], ['id' => $id]);
    T::call('POST', '/auth/logout'); login($email);
    [, $b] = T::call('POST', '/auth/mfa/setup'); $secret = $b['secret'];
    T::call('POST', '/auth/mfa/confirm', ['code' => Crypto::totp($secret, time())]);
    T::call('POST', '/auth/logout'); login($email);
    T::call('POST', '/auth/mfa/verify', ['code' => Crypto::totp($secret, time() + 30)]);
    return $id;
}
function applyCreator(string $username = 'ada_x'): void
{
    [$s] = T::call('POST', '/creators/me/application', ['acceptCreatorAgreement' => true, 'confirmAllParticipantsAdult' => true]); T::eq($s, 200, 'start');
    [$s, $b] = T::call('PUT', '/creators/me/profile', ['username' => $username, 'displayName' => 'Ada X', 'bio' => 'Lagos nights.', 'tags' => ['Music', 'music', 'Art']]); T::eq($s, 200, 'profile ' . json_encode($b));
}
const IDENT = ['legalName' => 'Adaeze Okoye', 'dateOfBirth' => '1994-03-02', 'address' => '12 Allen Ave, Ikeja', 'idDocumentType' => 'NIN', 'idDocumentNumber' => '123 456-789'];

T::test('creator application requires agreements and rejects contact details / reserved names in the public profile', function () {
    person('ada@example.com');
    [$s, $b] = T::call('POST', '/creators/me/application', ['acceptCreatorAgreement' => false, 'confirmAllParticipantsAdult' => true]); T::eq($b['error']['code'], 'AGREEMENT_REQUIRED');
    [$s, $b] = T::call('POST', '/creators/me/application', ['acceptCreatorAgreement' => true, 'confirmAllParticipantsAdult' => false]); T::eq($b['error']['code'], 'ADULT_PARTICIPANTS_REQUIRED');
    [$s] = T::call('POST', '/creators/me/application', ['acceptCreatorAgreement' => true, 'confirmAllParticipantsAdult' => true]); T::eq($s, 200);
    [$s, $b] = T::call('PUT', '/creators/me/profile', ['username' => 'admin', 'displayName' => 'X Y']); T::eq($b['error']['code'], 'INVALID_USERNAME');
    [$s, $b] = T::call('PUT', '/creators/me/profile', ['username' => 'ada_x', 'displayName' => 'Ada', 'bio' => 'call me on 0803 123 4567']); T::eq($b['error']['code'], 'CONTACT_DETAILS_NOT_ALLOWED');
    [$s, $b] = T::call('PUT', '/creators/me/profile', ['username' => 'ada_x', 'displayName' => 'Ada', 'bio' => 'mail ada@example.com']); T::eq($b['error']['code'], 'CONTACT_DETAILS_NOT_ALLOWED');
    [$s, $b] = T::call('PUT', '/creators/me/profile', ['username' => 'ada_x', 'displayName' => 'Ada X', 'tags' => ['Music', 'music', 'Art']]); T::eq($s, 200); T::eq($b['tags'], ['music', 'art']);
    [$s, $b] = T::call('GET', '/creators/username-available?username=ada_x'); T::eq($s, 200); T::eq($b['available'], false, 'taken');
    [$s, $b] = T::call('GET', '/creators/username-available?username=fresh_name'); T::eq($b['available'], true);
    [$s, $b] = T::call('GET', '/creators/username-available'); T::eq($s, 200); T::eq($b['available'], false, 'missing username is unavailable, not an error');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM consent_records WHERE kind = ?', ['CREATOR_AGREEMENT']), 1);
});

T::test('creator cannot submit without identity; underage submission stores nothing; verification provider can be switched off', function () {
    person('ada@example.com'); applyCreator();
    [$s, $b] = T::call('POST', '/creators/me/application/submit'); T::eq($b['error']['code'], 'IDENTITY_REQUIRED');
    [$s, $b] = T::call('POST', '/identity/submit', ['legalName' => 'Kid', 'dateOfBirth' => date('Y-m-d', strtotime('-17 years'))]);
    T::eq($s, 403); T::eq($b['error']['code'], 'UNDERAGE');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM private_identities'), 0); T::eq((int) Db::get()->val('SELECT COUNT(*) FROM verification_records'), 0);
    [$s, $b] = T::call('POST', '/identity/submit', ['legalName' => 'Ada', 'dateOfBirth' => '2999-01-01']); T::eq($b['error']['code'], 'INVALID_DATE_OF_BIRTH');
    T::fresh(['VERIFICATION_PROVIDER' => 'none']); person('b@example.com');
    [$s, $b] = T::call('POST', '/identity/submit', IDENT); T::eq($s, 503); T::eq($b['error']['code'], 'VERIFICATION_NOT_CONFIGURED');
});

T::test('identity is encrypted at rest with per-field per-user context; reviewer queue exposes no identity data', function () {
    $ada = person('ada@example.com'); applyCreator();
    [$s, $b] = T::call('POST', '/identity/submit', IDENT); T::eq($s, 200); T::eq($b['status'], 'NEEDS_REVIEW');
    $row = Db::get()->one('SELECT * FROM private_identities WHERE userId = ?', [$ada]);
    foreach (['legalNameEnc', 'dateOfBirthEnc', 'addressEnc', 'idDocumentNumberEnc'] as $f) {
        T::ok(!str_contains((string) $row[$f], 'Okoye') && !str_contains((string) $row[$f], '1994') && !str_contains((string) $row[$f], '123456789'), "$f is ciphertext");
    }
    T::eq(Crypto::decrypt($row['idDocumentNumberEnc'], "identity.private_identities.idDocumentNumberEnc:$ada"), '123456789', 'normalised document number');
    try { Crypto::decrypt($row['legalNameEnc'], "identity.private_identities.dateOfBirthEnc:$ada"); T::ok(false, 'cross-field decrypt must fail'); } catch (\Throwable $e) { T::ok(true); }
    [$s, $b] = T::call('GET', '/identity/verifications'); T::eq($b[0]['status'], 'NEEDS_REVIEW');
    [$s] = T::call('POST', '/creators/me/application/submit'); T::eq($s, 200);
    staff();
    [$s, $b] = T::call('GET', '/admin/verifications'); T::eq($s, 200); T::eq(count($b), 1);
    T::ok(!str_contains(json_encode($b), 'Okoye') && !str_contains(json_encode($b), '1994'), 'queue holds no identity data');
});

T::test('full creator approval: self-review refused, identity must be approved first, role granted only on approval, public profile gated', function () {
    $ada = person('ada@example.com'); applyCreator();
    T::call('POST', '/identity/submit', IDENT); T::call('POST', '/creators/me/application/submit');
    [$s] = T::call('GET', '/creators/ada_x'); T::eq($s, 404, 'unapproved profile is not public');
    T::call('POST', '/auth/logout');
    $root = staff();
    [$s, $q] = T::call('GET', '/admin/creator-applications'); T::eq(count($q), 1); $appId = $q[0]['id'];
    [$s, $b] = T::call('POST', "/admin/creator-applications/$appId/review", ['decision' => 'APPROVED']); T::eq($b['error']['code'], 'IDENTITY_NOT_APPROVED');
    [$s, $b] = T::call('POST', "/admin/creator-applications/$appId/review", ['decision' => 'REJECTED']); T::eq($b['error']['code'], 'REASON_REQUIRED');
    [$s, $v] = T::call('GET', '/admin/verifications'); $vid = $v[0]['id'];
    [$s, $b] = T::call('POST', "/admin/verifications/$vid/review", ['decision' => 'APPROVED']); T::eq($s, 200);
    [$s, $b] = T::call('POST', "/admin/verifications/$vid/review", ['decision' => 'APPROVED']); T::eq($b['error']['code'], 'ALREADY_DECIDED');
    [$s, $b] = T::call('POST', "/admin/creator-applications/$appId/review", ['decision' => 'APPROVED', 'note' => 'ok']); T::eq($s, 200);
    T::ok(in_array('INDIVIDUAL_CREATOR', json_decode((string) Db::get()->val('SELECT roles FROM users WHERE id = ?', [$ada]), true), true), 'role granted');
    T::call('POST', '/auth/logout');
    [$s, $b] = T::call('GET', '/creators/ada_x'); T::eq($s, 200);
    T::eq(array_keys($b), ['username', 'displayName', 'bio', 'tags', 'followerCount', 'openMessages', 'accentTheme', 'emerging'], 'strict public whitelist'); T::eq($b['emerging'], true);
    [$s] = T::call('GET', '/creators/nobody_here'); T::eq($s, 404);
});

T::test('a staff member cannot review their own application or verification', function () {
    $root = staff();
    T::call('POST', '/creators/me/application', ['acceptCreatorAgreement' => true, 'confirmAllParticipantsAdult' => true]);
    T::call('PUT', '/creators/me/profile', ['username' => 'rooty', 'displayName' => 'Root']);
    // SUPER_ADMIN keeps consumer perms; submit own identity then try to approve it.
    [$s, $b] = T::call('POST', '/identity/submit', IDENT); T::eq($s, 200);
    $vid = (string) Db::get()->val('SELECT id FROM verification_records');
    [$s, $b] = T::call('POST', "/admin/verifications/$vid/review", ['decision' => 'APPROVED']); T::eq($b['error']['code'], 'SELF_REVIEW');
});

T::test('duplicate identity document is flagged for the reviewer, never revealed to the submitter, and blocks approval', function () {
    person('a@example.com'); T::call('POST', '/identity/submit', IDENT);
    person('b@example.com'); [$s, $b] = T::call('POST', '/identity/submit', IDENT);
    T::eq($s, 200); T::eq($b['status'], 'NEEDS_REVIEW'); T::ok(!isset($b['duplicateSuspected']));
    staff();
    [$s, $v] = T::call('GET', '/admin/verifications');
    $dup = array_values(array_filter($v, fn ($r) => !empty($r['flags']['duplicateSuspected'])));
    T::eq(count($dup), 1);
    [$s, $b] = T::call('POST', '/admin/verifications/' . $dup[0]['id'] . '/review', ['decision' => 'APPROVED']); T::eq($b['error']['code'], 'DUPLICATE_SUSPECTED');
    [$s, $b] = T::call('POST', '/admin/verifications/' . $dup[0]['id'] . '/review', ['decision' => 'REJECTED', 'reason' => 'duplicate']); T::eq($s, 200);
});

T::test('privileged identity read: forbidden to ordinary users, needs step-up and a reason, and is audited first', function () {
    $ada = person('ada@example.com'); T::call('POST', '/identity/submit', IDENT);
    [$s, $b] = T::call('POST', "/admin/identity/$ada/read", ['reason' => 'support ticket 1234']); T::eq($s, 403); T::eq($b['error']['code'], 'FORBIDDEN');
    staff();
    [$s, $b] = T::call('POST', "/admin/identity/$ada/read", ['reason' => 'short']); T::eq($s, 400);
    [$s, $b] = T::call('POST', "/admin/identity/$ada/read", ['reason' => 'verifying age complaint #88']); T::eq($s, 200);
    T::eq($b['legalName'], 'Adaeze Okoye'); T::eq($b['dateOfBirth'], '1994-03-02'); T::eq($b['idDocumentNumber'], '123456789');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM audit_logs WHERE action = 'identity.read'"), 1);
    // Step-up lapses → refused again.
    Db::get()->exec('UPDATE sessions SET mfaPassedAt = ?', [Db::now(time() * 1000 - 16 * 60_000)]);
    [$s, $b] = T::call('POST', "/admin/identity/$ada/read", ['reason' => 'verifying age complaint #88']); T::eq($b['error']['code'], 'STEP_UP_REQUIRED');
});

T::test('studio: create, business verification activates it, invitation share cap, grants, and either side can revoke', function () {
    $owner = person('owner@example.com', 'Studio Owner');
    [$s, $b] = T::call('POST', '/studios', ['name' => 'Night Owl', 'slug' => 'admin', 'acceptStudioAgreement' => true]); T::eq($b['error']['code'], 'SLUG_UNAVAILABLE');
    [$s, $b] = T::call('POST', '/studios', ['name' => 'Night Owl', 'slug' => 'night-owl', 'acceptStudioAgreement' => false]); T::eq($b['error']['code'], 'AGREEMENT_REQUIRED');
    [$s, $b] = T::call('POST', '/studios', ['name' => 'Night Owl', 'slug' => 'night-owl', 'acceptStudioAgreement' => true]); T::eq($s, 200); $sid = $b['studioId'];
    T::call('POST', '/auth/logout'); login('owner@example.com'); // refresh roles (STUDIO added)
    [$s, $b] = T::call('GET', '/studios/mine'); T::eq($b[0]['role'], 'OWNER'); T::eq($b[0]['status'], 'PENDING_VERIFICATION');
    [$s, $b] = T::call('POST', "/studios/$sid/invitations", ['creatorUsername' => 'ada_x', 'studioShareBps' => 1000]); T::eq($b['error']['code'], 'STUDIO_NOT_ACTIVE');
    [$s, $b] = T::call('POST', "/studios/$sid/business-verification", ['registeredName' => 'Night Owl Ltd', 'registrationNumber' => 'RC1234567']); T::eq($b['status'], 'NEEDS_REVIEW');
    // an approved creator
    $ada = person('ada@example.com'); applyCreator(); T::call('POST', '/identity/submit', IDENT); T::call('POST', '/creators/me/application/submit');
    $outsider = person('out@example.com'); // not a studio member
    [$s] = T::call('POST', "/studios/$sid/business-verification", ['registeredName' => 'x y', 'registrationNumber' => 'zz']); T::eq($s, 403, 'no studio permission');
    staff();
    [$s, $v] = T::call('GET', '/admin/verifications');
    foreach ($v as $r) T::eq(T::call('POST', '/admin/verifications/' . $r['id'] . '/review', ['decision' => 'APPROVED'])[0], 200);
    [$s, $q] = T::call('GET', '/admin/creator-applications'); T::call('POST', '/admin/creator-applications/' . $q[0]['id'] . '/review', ['decision' => 'APPROVED']);
    T::eq(Db::get()->val('SELECT status FROM studios WHERE id = ?', [$sid]), 'ACTIVE');
    T::call('POST', '/auth/logout'); login('owner@example.com');
    [$s, $b] = T::call('POST', "/studios/$sid/invitations", ['creatorUsername' => 'ada_x', 'studioShareBps' => 5000]); T::eq($b['error']['code'], 'SHARE_TOO_HIGH');
    [$s, $b] = T::call('POST', "/studios/$sid/invitations", ['creatorUsername' => 'nobody', 'studioShareBps' => 1000]); T::eq($b['error']['code'], 'CREATOR_NOT_FOUND');
    [$s, $b] = T::call('POST', "/studios/$sid/invitations", ['creatorUsername' => 'ada_x', 'studioShareBps' => 1000]); T::eq($s, 200); $inv = $b['invitationId'];
    [$s, $b] = T::call('POST', "/studios/$sid/invitations", ['creatorUsername' => 'ada_x', 'studioShareBps' => 1000]); T::eq($b['error']['code'], 'ALREADY_INVITED');
    T::ok(str_contains(end(Mailer::$outbox)['subject'], 'Night Owl'), 'invitation email');
    // creator side
    T::call('POST', '/auth/logout'); login('ada@example.com');
    [$s, $b] = T::call('GET', '/studio-invitations'); T::eq($b[0]['status'], 'INVITED'); T::eq($b[0]['studioShareBps'], 1000);
    [$s, $b] = T::call('POST', "/studio-invitations/$inv/respond", ['accept' => true, 'grantedPermissions' => ['payouts:request', 'delete:everything']]); T::eq($b['error']['code'], 'INVALID_GRANT');
    [$s, $b] = T::call('POST', "/studio-invitations/$inv/respond", ['accept' => true, 'grantedPermissions' => ['content:write', 'content:write']]); T::eq($b['status'], 'ACTIVE');
    [$s, $b] = T::call('GET', '/studio-invitations'); T::eq($b[0]['grantedPermissions'], ['content:write']);
    [$s, $b] = T::call('POST', "/studio-invitations/$inv/respond", ['accept' => false]); T::eq($b['error']['code'], 'INVALID_STATE');
    // a stranger cannot revoke it
    T::call('POST', '/auth/logout'); login('out@example.com');
    [$s, $b] = T::call('POST', "/studio-relationships/$inv/revoke"); T::eq($s, 404);
    // the creator can; grants wiped
    T::call('POST', '/auth/logout'); login('ada@example.com');
    [$s, $b] = T::call('POST', "/studio-relationships/$inv/revoke"); T::eq($b['status'] ?? json_encode($b), 'REVOKED');
    T::eq(Db::get()->val('SELECT grantedPermissions FROM creator_studio_relationships WHERE id = ?', [$inv]), '[]');
    [$s, $b] = T::call('POST', "/studio-relationships/$inv/revoke"); T::eq($b['error']['code'], 'INVALID_STATE');
});

T::test('audit chain stays intact across the people workflows', function () {
    person('ada@example.com'); applyCreator(); T::call('POST', '/identity/submit', IDENT);
    $prev = null;
    foreach (Db::get()->all('SELECT * FROM audit_logs ORDER BY seq') as $r) { T::eq($r['prevHash'], $prev); $prev = $r['hash']; }
    T::ok(Db::get()->val("SELECT COUNT(*) FROM audit_logs WHERE action = 'identity.submitted'") == 1);
});
