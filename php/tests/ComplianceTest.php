<?php
declare(strict_types=1);

use Zg\Db;
use Zg\Gates;

T::test('compliance: staff-only; legal drafts are marked DRAFT until a named human attests counsel approval; registers trace to sources; approvals never move a gate', function () {
    T::fresh(devCfg());
    person('plain@example.com');
    T::eq(T::call('GET', '/admin/compliance')[0], 403, 'members cannot see it');
    T::call('POST', '/auth/logout'); staffer('mod2@example.com', ['MODERATOR']);
    T::eq(T::call('PUT', '/admin/compliance/items/OB-01', ['status' => 'CLOSED', 'evidenceNote' => 'x'])[0], 403, 'moderators cannot change records');
    T::call('POST', '/auth/logout'); staffer('root3@example.com', ['SUPER_ADMIN']);
    [$s, $c] = T::call('GET', '/admin/compliance'); T::eq($s, 200);
    T::ok(str_contains($c['disclaimer'], 'Not legal advice'));
    T::ok(count($c['documents']) >= 14, 'all required policy documents exist');
    foreach ($c['documents'] as $d) { T::eq($d['status'], 'DRAFT_FOR_LEGAL_REVIEW', $d['slug']); T::ok(str_contains((string) $d['banner'], 'DRAFT FOR LEGAL REVIEW'), $d['slug'] . ' banner'); }
    T::ok(count($c['questions']) >= 5 && count($c['risks']) >= 5 && count($c['vendors']) >= 3 && count($c['regulators']) >= 5);
    // traceability: every obligation names its law, a risk level, whether counsel is needed, and an honest verification state; nothing claims to be a counsel-verified provision
    foreach ($c['obligations'] as $o) {
        T::ok($o['law'] !== '' && $o['risk'] !== '' && $o['owner'] !== '' && $o['evidence'] !== '', $o['ref'] . ' complete');
        T::ok(in_array($o['ver'], ['SECONDARY_CONFIRMED', 'NOT_VERIFIED', 'UNRESOLVED'], true), $o['ref'] . ' verification state');
        if ($o['prov'] !== null && $o['ver'] === 'SECONDARY_CONFIRMED') T::ok($o['url'] !== null || str_contains($o['prov'], 'secondary') || str_contains($o['prov'], 'reported'), $o['ref'] . ' source caveat');
        T::ok($o['counsel'] === true, $o['ref'] . ' needs counsel');
    }
    $refs = array_column($c['obligations'], 'ref'); T::eq(count($refs), count(array_unique($refs)), 'unique refs');
    $adult = array_values(array_filter($c['obligations'], fn ($o) => $o['ref'] === 'OB-01'))[0]; T::eq($adult['ver'], 'UNRESOLVED'); T::eq($adult['blocks'], true);
    T::ok($c['readiness']['launchBlockingOpen'] >= 1, 'blockers listed');

    // evidence is mandatory to close an item
    $gatesBefore = Gates::state();
    T::eq(T::call('PUT', '/admin/compliance/items/OB-01', ['status' => 'CLOSED'])[1]['error']['code'], 'EVIDENCE_REQUIRED');
    T::eq(T::call('PUT', '/admin/compliance/items/NOPE', ['status' => 'OPEN'])[0], 404);
    T::eq(T::call('PUT', '/admin/compliance/items/OB-01', ['status' => 'IN_PROGRESS', 'owner' => 'Counsel X', 'reviewDate' => '2026-12-15'])[0], 200);
    // approving a document needs a named counsel and evidence
    T::eq(T::call('POST', '/admin/compliance/docs/terms-of-service/approve', ['counselName' => 'A. Lawyer'])[0], 400);
    T::eq(T::call('POST', '/admin/compliance/docs/not-a-doc/approve', ['counselName' => 'A. Lawyer', 'evidenceNote' => 'Signed approval letter dated 2026-12-01 on file'])[0], 404);
    T::eq(T::call('POST', '/admin/compliance/docs/terms-of-service/approve', ['counselName' => 'A. Lawyer', 'evidenceNote' => 'Signed approval letter dated 2026-12-01 on file'])[0], 200);
    $c2 = T::call('GET', '/admin/compliance')[1];
    $terms = array_values(array_filter($c2['documents'], fn ($d) => $d['slug'] === 'terms-of-service'))[0]; T::eq($terms['status'], 'COUNSEL_APPROVED'); T::eq($terms['banner'], null);
    $priv = array_values(array_filter($c2['documents'], fn ($d) => $d['slug'] === 'privacy-policy'))[0]; T::eq($priv['status'], 'DRAFT_FOR_LEGAL_REVIEW', 'others stay draft');
    T::ok(count($c2['history']) >= 2, 'history recorded');
    // approvals and evidence NEVER open or change an activation gate
    T::eq(Gates::state(), $gatesBefore, 'gate state unchanged by compliance actions');
    // documents carry the banner at fetch time
    $doc = T::call('GET', '/admin/compliance/docs/cookie-policy')[1]; T::ok(str_contains($doc['banner'], 'DRAFT FOR LEGAL REVIEW')); T::ok(str_contains($doc['body'], 'Cookie'));
    T::eq(T::call('GET', '/admin/compliance/docs/..%2f..%2fconfig')[0], 404, 'no path traversal');
    // no route anywhere lets software flip a gate from compliance data
    $src = file_get_contents(__DIR__ . '/../src/Compliance.php'); T::ok(!str_contains($src, 'Gates::') && !str_contains($src, 'config.php'), 'Compliance never touches gates');
});
