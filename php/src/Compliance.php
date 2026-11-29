<?php
declare(strict_types=1);
namespace Zg;

/**
 * Admin-only Legal & Compliance Centre. Registers and draft policies ship with the code; staff record status, owners, review dates and evidence.
 * A policy is only "COUNSEL_APPROVED" when a named human attests, with evidence, that qualified counsel approved it. Software, tests and AI output never set that,
 * and no state here can open a feature gate: readiness() is read-only.
 */
final class Compliance
{
    public const BANNER = 'DRAFT FOR LEGAL REVIEW: not approved by qualified counsel. Do not publish as final.';
    private const STATUSES = ['OPEN', 'IN_PROGRESS', 'EVIDENCED', 'COUNSEL_REVIEWED', 'CLOSED'];
    private const DOC_TITLES = ['terms-of-service', 'privacy-policy', 'cookie-policy', 'creator-agreement', 'studio-agreement', 'content-rights-consent-declaration', 'acceptable-use-policy', 'content-moderation-policy', 'copyright-takedown-policy', 'refund-cancellation-policy', 'community-standards', 'data-retention-policy', 'incident-response-policy', 'law-enforcement-request-procedure', 'content-policy'];

    /** @return array<string,mixed> */
    private static function seed(): array { return require dirname(__DIR__) . '/legal/registers.php'; }

    private static function docTitle(string $slug): string
    {
        $f = dirname(__DIR__) . "/legal/drafts/$slug.md";
        $first = is_file($f) ? (string) strtok((string) file_get_contents($f), "\n") : '';
        return trim(preg_replace('/^#\s*(ZEITGEIST PRIVATE\s*[—-]\s*)?/', '', $first)) ?: $slug;
    }

    /** @return array<string,mixed> */
    public static function overview(): array
    {
        $db = Db::get(); $seed = self::seed();
        $state = []; foreach ($db->all('SELECT * FROM compliance_items') as $r) $state[$r['ref']] = $r;
        $items = array_map(function ($o) use ($state) {
            $s = $state[$o['ref']] ?? null;
            return $o + ['status' => $s['status'] ?? 'OPEN', 'ownerAssigned' => $s['owner'] ?? null, 'reviewDate' => $s['reviewDate'] ?? null, 'evidenceNote' => $s['evidenceNote'] ?? null];
        }, $seed['obligations']);
        $docs = []; $ds = []; foreach ($db->all('SELECT * FROM compliance_docs') as $r) $ds[$r['slug']] = $r;
        foreach (self::DOC_TITLES as $slug) {
            $d = $ds[$slug] ?? null; $approved = $d && $d['status'] === 'COUNSEL_APPROVED';
            $docs[] = ['slug' => $slug, 'title' => self::docTitle($slug), 'status' => $approved ? 'COUNSEL_APPROVED' : 'DRAFT_FOR_LEGAL_REVIEW', 'banner' => $approved ? null : self::BANNER,
                'counselName' => $approved ? $d['counselName'] : null, 'approvedAt' => $approved ? $d['approvedAt'] : null];
        }
        $open = array_values(array_filter($items, fn ($i) => $i['blocks'] && !in_array($i['status'], ['COUNSEL_REVIEWED', 'CLOSED'], true)));
        return ['disclaimer' => 'Research notes to brief counsel. Not legal advice and not a legal opinion. Nothing here is a regulatory approval.',
            'obligations' => $items, 'regulators' => $seed['regulators'], 'risks' => $seed['risks'], 'questions' => $seed['questions'], 'vendors' => $seed['vendors'], 'documents' => $docs,
            'readiness' => ['launchBlockingOpen' => count($open), 'blockers' => array_map(fn ($i) => ['ref' => $i['ref'], 'title' => $i['title']], $open),
                'draftDocumentsAwaitingCounsel' => count(array_filter($docs, fn ($d) => $d['status'] !== 'COUNSEL_APPROVED')),
                'note' => 'Informational only. Gates are never opened from this screen; activation is a separate, explicit administrator action.'],
            'history' => array_map(fn ($h) => ['at' => $h['createdAt'], 'subject' => $h['subject'], 'action' => $h['action'], 'note' => $h['note']], $db->all('SELECT createdAt, subject, action, note FROM compliance_history ORDER BY createdAt DESC LIMIT 50'))];
    }

    /** @return array<string,string> */
    public static function document(string $slug): array
    {
        if (!in_array($slug, self::DOC_TITLES, true)) throw new ApiError(404, 'NOT_FOUND', 'Document not found.');
        $f = dirname(__DIR__) . "/legal/drafts/$slug.md";
        if (!is_file($f)) throw new ApiError(404, 'NOT_FOUND', 'Document not found.');
        $d = Db::get()->one('SELECT status FROM compliance_docs WHERE slug = ?', [$slug]);
        $approved = $d && $d['status'] === 'COUNSEL_APPROVED';
        return ['slug' => $slug, 'title' => self::docTitle($slug), 'status' => $approved ? 'COUNSEL_APPROVED' : 'DRAFT_FOR_LEGAL_REVIEW', 'banner' => $approved ? '' : self::BANNER, 'body' => (string) file_get_contents($f)];
    }

    /** @return array<string,string> */
    public static function updateItem(Auth $a, string $ref, Request $q): array
    {
        $known = array_column(self::seed()['obligations'], 'ref');
        if (!in_array($ref, $known, true)) throw new ApiError(404, 'NOT_FOUND', 'Item not found.');
        $status = (string) $q->enum('status', self::STATUSES);
        $note = trim((string) $q->str('evidenceNote', 0, 1000, false));
        if (in_array($status, ['EVIDENCED', 'COUNSEL_REVIEWED', 'CLOSED'], true) && mb_strlen($note) < 20) throw new ApiError(400, 'EVIDENCE_REQUIRED', 'Describe the evidence (at least 20 characters) before marking this ' . strtolower($status) . '.');
        $owner = trim((string) $q->str('owner', 0, 120, false)); $rd = (string) $q->str('reviewDate', 0, 10, false);
        if ($rd !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $rd)) throw new ApiError(400, 'VALIDATION_FAILED', 'reviewDate must be YYYY-MM-DD.');
        $row = ['status' => $status, 'owner' => $owner ?: null, 'reviewDate' => $rd ?: null, 'evidenceNote' => $note ?: null, 'updatedById' => $a->userId, 'updatedAt' => Db::now()];
        $db = Db::get();
        if ($db->one('SELECT ref FROM compliance_items WHERE ref = ?', [$ref])) $db->update('compliance_items', $row, ['ref' => $ref]); else $db->insert('compliance_items', ['ref' => $ref] + $row);
        self::log($a, $ref, 'item.' . strtolower($status), $note);
        return ['ref' => $ref, 'status' => $status];
    }

    /** A named human attests that qualified counsel approved this document. Software cannot call this on its own behalf: it needs a step-up-authenticated staff session. */
    public static function approveDocument(Auth $a, string $slug, Request $q): array
    {
        self::document($slug);
        $counsel = trim((string) $q->str('counselName', 3, 120)); $note = trim((string) $q->str('evidenceNote', 20, 1000));
        $row = ['status' => 'COUNSEL_APPROVED', 'counselName' => $counsel, 'evidenceNote' => $note, 'approvedById' => $a->userId, 'approvedAt' => Db::now()];
        $db = Db::get();
        if ($db->one('SELECT slug FROM compliance_docs WHERE slug = ?', [$slug])) $db->update('compliance_docs', $row, ['slug' => $slug]); else $db->insert('compliance_docs', ['slug' => $slug] + $row);
        self::log($a, $slug, 'document.counsel_approved', "$counsel: $note");
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'compliance.document_approved', 'resourceType' => 'compliance_doc', 'resourceId' => $slug, 'metadata' => ['counsel' => $counsel]]);
        return ['slug' => $slug, 'status' => 'COUNSEL_APPROVED'];
    }

    private static function log(Auth $a, string $subject, string $action, string $note): void
    {
        Db::get()->insert('compliance_history', ['id' => Db::uuid(), 'actorUserId' => $a->userId, 'subject' => $subject, 'action' => $action, 'note' => mb_substr($note, 0, 1000) ?: null, 'createdAt' => Db::now()]);
    }
}
