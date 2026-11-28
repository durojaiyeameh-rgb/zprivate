<?php
declare(strict_types=1);
namespace Zg;

/** Reports (content, creators, messages) and creator appeals against takedowns. */
final class Safety
{
    private const REASONS = ['ILLEGAL', 'UNDERAGE', 'NON_CONSENSUAL', 'HARASSMENT', 'IMPERSONATION', 'SPAM', 'OTHER'];
    private const HIGH = ['ILLEGAL', 'UNDERAGE', 'NON_CONSENSUAL'];

    /** @return array<string,string> */
    public static function report(Auth $a, Request $q): array
    {
        $type = (string) $q->enum('targetType', ['CONTENT', 'CREATOR', 'MESSAGE']);
        if ($type === 'CREATOR' && isset($q->body['targetUsername'])) {
            $acc = Db::get()->one("SELECT ca.id FROM creator_profiles p JOIN creator_accounts ca ON ca.id = p.creatorAccountId WHERE p.username = ?", [mb_strtolower(trim((string) $q->body['targetUsername']))]);
            $target = (string) ($acc['id'] ?? throw new ApiError(404, 'NOT_FOUND', 'We could not find what you are reporting.'));
        } else $target = $q->uuidFrom('targetId');
        $reason = (string) $q->enum('reason', self::REASONS);
        $details = trim((string) ($q->str('details', 0, 1000, false) ?? ''));
        $db = Db::get();
        if ($reason === 'OTHER' && mb_strlen($details) < 10) throw new ApiError(400, 'VALIDATION_FAILED', 'Please tell us what is wrong.');
        $ok = match ($type) {
            'CONTENT' => (bool) $db->one("SELECT 1 AS x FROM content WHERE id = ?", [$target]),
            'CREATOR' => (bool) $db->one("SELECT 1 AS x FROM creator_accounts WHERE id = ?", [$target]),
            'MESSAGE' => (bool) $db->one('SELECT 1 AS x FROM messages m JOIN message_threads t ON t.id = m.threadId WHERE m.id = ? AND (t.memberId = ? OR t.creatorUserId = ?) AND m.senderId <> ?', [$target, $a->userId, $a->userId, $a->userId]),
        };
        if (!$ok) throw new ApiError(404, 'NOT_FOUND', 'We could not find what you are reporting.');
        // One report per person per target, ever: it keeps the unique index safe when reports are decided, and gives a repeat reporter no signal.
        if ($db->one('SELECT 1 AS x FROM reports WHERE reporterId = ? AND targetType = ? AND targetId = ?', [$a->userId, $type, $target])) return ['status' => 'received'];
        try {
            $id = Db::uuid();
            $db->insert('reports', ['id' => $id, 'reporterId' => $a->userId, 'targetType' => $type, 'targetId' => $target, 'reason' => $reason, 'priority' => in_array($reason, self::HIGH, true) ? 1 : 0, 'details' => $details, 'status' => 'OPEN', 'createdAt' => Db::now()]);
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) return ['status' => 'received']; // identical to a first report: no signal to a repeat reporter
            throw $e;
        }
        Audit::record(['actorUserId' => $a->userId, 'action' => 'report.created', 'resourceType' => 'report', 'resourceId' => $id, 'metadata' => ['targetType' => $type, 'reason' => $reason]]);
        return ['status' => 'received'];
    }

    /** @return array<int,array<string,mixed>> */
    public static function reportQueue(): array
    {
        return Db::get()->all("SELECT id, targetType, targetId, reason, priority, details, createdAt FROM reports WHERE status = 'OPEN' ORDER BY priority DESC, createdAt ASC LIMIT 100");
    }

    /** @return array<string,string> */
    public static function decideReport(Auth $a, string $id, Request $q): array
    {
        $decision = (string) $q->enum('decision', ['ACTIONED', 'DISMISSED']);
        $note = trim((string) $q->str('note', 5, 500));
        $db = Db::get();
        $r = $db->one('SELECT * FROM reports WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Report not found.');
        if ($r['reporterId'] === $a->userId) throw new ApiError(403, 'SELF_REVIEW', 'You cannot decide a report you filed.');
        $n = $db->exec("UPDATE reports SET status = ?, decidedById = ?, decisionNote = ?, decidedAt = ? WHERE id = ? AND status = 'OPEN'", [$decision, $a->userId, $note, Db::now(), $id]);
        if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This report has already been decided.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'report.' . strtolower($decision), 'resourceType' => 'report', 'resourceId' => $id]);
        Notify::to($r['reporterId'], 'report', 'Your report was reviewed', $decision === 'ACTIONED' ? 'We took action. Thank you for helping keep Private safe.' : 'We looked at it and did not find a breach of our rules.');
        return ['status' => $decision];
    }

    /** A moderator may read a message only because it was reported, and only that message. Audited. @return array<string,mixed> */
    public static function reportedMessage(Auth $a, string $reportId): array
    {
        $db = Db::get();
        $r = $db->one("SELECT * FROM reports WHERE id = ? AND targetType = 'MESSAGE'", [$reportId]) ?? throw new ApiError(404, 'NOT_FOUND', 'Report not found.');
        $m = $db->one('SELECT id, threadId, bodyEnc, createdAt FROM messages WHERE id = ?', [$r['targetId']]) ?? throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'message.read_reported', 'resourceType' => 'message', 'resourceId' => $m['id'], 'metadata' => ['reportId' => $reportId]]);
        return ['id' => $m['id'], 'body' => Crypto::decrypt((string) $m['bodyEnc'], 'msg:' . $m['threadId']), 'createdAt' => $m['createdAt']];
    }

    // ── appeals ──
    /** @return array<string,string> */
    public static function appeal(Auth $a, Request $q): array
    {
        $cid = $q->uuidFrom('contentId');
        $statement = trim((string) $q->str('statement', 20, 2000));
        $db = Db::get();
        $c = $db->one('SELECT c.id, c.status, ca.userId FROM content c JOIN creator_accounts ca ON ca.id = c.creatorAccountId WHERE c.id = ?', [$cid]);
        if (!$c || $c['userId'] !== $a->userId) throw new ApiError(404, 'NOT_FOUND', 'Content not found.');
        if (!in_array($c['status'], ['TAKEN_DOWN', 'REJECTED'], true)) throw new ApiError(409, 'INVALID_STATE', 'Only removed or rejected content can be appealed.');
        if ($db->one("SELECT 1 AS x FROM appeals WHERE contentId = ? AND status = 'OPEN'", [$cid])) throw new ApiError(409, 'ALREADY_OPEN', 'You already have an appeal open for this item.');
        $id = Db::uuid();
        $db->insert('appeals', ['id' => $id, 'userId' => $a->userId, 'contentId' => $cid, 'statement' => $statement, 'status' => 'OPEN', 'createdAt' => Db::now()]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'appeal.created', 'resourceType' => 'appeal', 'resourceId' => $id]);
        return ['id' => $id, 'status' => 'OPEN'];
    }

    /** @return array<int,array<string,mixed>> */
    public static function myAppeals(Auth $a): array
    {
        return Db::get()->all('SELECT a.id, a.contentId, a.status, a.decisionNote, a.createdAt, c.title FROM appeals a JOIN content c ON c.id = a.contentId WHERE a.userId = ? ORDER BY a.createdAt DESC LIMIT 50', [$a->userId]);
    }

    /** @return array<int,array<string,mixed>> */
    public static function appealQueue(): array
    {
        return Db::get()->all("SELECT a.id, a.contentId, a.statement, a.createdAt, c.title, c.status AS contentStatus, c.takedownReason FROM appeals a JOIN content c ON c.id = a.contentId WHERE a.status = 'OPEN' ORDER BY a.createdAt ASC LIMIT 100");
    }

    /** Decided by a different person than whoever took the content down is not provable here, so it is restricted to senior staff (perm). @return array<string,string> */
    public static function decideAppeal(Auth $a, string $id, Request $q): array
    {
        $decision = (string) $q->enum('decision', ['UPHELD', 'OVERTURNED']);
        $note = trim((string) $q->str('note', 5, 500));
        $db = Db::get();
        $ap = $db->one('SELECT * FROM appeals WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Appeal not found.');
        if ($ap['userId'] === $a->userId) throw new ApiError(403, 'SELF_REVIEW', 'You cannot decide your own appeal.');
        $db->tx(function () use ($db, $ap, $decision, $note, $a, $id): void {
            $n = $db->exec("UPDATE appeals SET status = ?, decidedById = ?, decisionNote = ?, decidedAt = ? WHERE id = ? AND status = 'OPEN'", [$decision, $a->userId, $note, Db::now(), $id]);
            if ($n !== 1) throw new ApiError(409, 'INVALID_STATE', 'This appeal has already been decided.');
            // Overturning sends the item back through moderation rather than straight to the public.
            if ($decision === 'OVERTURNED') $db->exec("UPDATE content SET status = 'PENDING_MODERATION', takenDownAt = NULL, takedownReason = NULL, updatedAt = ? WHERE id = ? AND status IN ('TAKEN_DOWN','REJECTED')", [Db::now(), $ap['contentId']]);
        });
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'appeal.' . strtolower($decision), 'resourceType' => 'appeal', 'resourceId' => $id]);
        Notify::to($ap['userId'], 'appeal', $decision === 'OVERTURNED' ? 'Your appeal succeeded' : 'Your appeal was not upheld', $note, '/studio/content');
        return ['status' => $decision];
    }
}
