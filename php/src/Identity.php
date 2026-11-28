<?php
declare(strict_types=1);
namespace Zg;

final class Identity
{
    public static function ageOn(\DateTimeImmutable $dob, \DateTimeImmutable $on): int
    {
        return (int) $dob->diff($on)->y;
    }
    private static function ctx(string $field, string $userId): string { return "identity.private_identities.$field:$userId"; }
    private static function docNo(string $s): string { return strtoupper(preg_replace('/[\s-]/', '', $s) ?? $s); }

    /** @return array<string,string> */
    public static function submitOwn(Auth $a, Request $q): array
    {
        Qa::assertNotSynthetic($a->userId, 'identity verification'); // test personas never carry identity documents
        $c = Config::get();
        if ($c->str('VERIFICATION_PROVIDER') !== 'manual') throw new ApiError(503, 'VERIFICATION_NOT_CONFIGURED', 'Identity verification is not available yet.');
        $legal = trim((string) $q->str('legalName', 2, 200));
        $dobS = (string) $q->str('dateOfBirth', 10, 10);
        $dob = \DateTimeImmutable::createFromFormat('!Y-m-d', $dobS, new \DateTimeZone('UTC'));
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        if (!$dob || $dob->format('Y-m-d') !== $dobS || $dob > $now) throw new ApiError(400, 'INVALID_DATE_OF_BIRTH', 'Enter a valid date of birth.');
        if (self::ageOn($dob, $now) < $c->int('MIN_AGE_YEARS')) {
            // Nothing about the person is stored when they are under age.
            Audit::record(['actorUserId' => $a->userId, 'action' => 'identity.underage_rejected', 'resourceType' => 'user', 'resourceId' => $a->userId, 'outcome' => 'DENIED']);
            throw new ApiError(403, 'UNDERAGE', 'You must be at least ' . $c->int('MIN_AGE_YEARS') . ' to use this part of the service.');
        }
        $address = $q->str('address', 0, 500, false); $docType = $q->str('idDocumentType', 0, 60, false); $docNum = $q->str('idDocumentNumber', 0, 60, false);
        $db = Db::get();
        $blind = null; $dup = false;
        if ($docNum) {
            $blind = Crypto::blindIndex(self::docNo($docNum), 'id-document');
            $other = $db->one('SELECT userId FROM private_identities WHERE idDocumentBlindIndex = ?', [$blind]);
            if ($other && $other['userId'] !== $a->userId) { $dup = true; $blind = null; } // flagged for the reviewer; never revealed to the submitter
        }
        $enc = fn (string $f, ?string $v) => $v !== null && $v !== '' ? Crypto::encrypt($v, self::ctx($f, $a->userId)) : null;
        $data = ['legalNameEnc' => Crypto::encrypt($legal, self::ctx('legalNameEnc', $a->userId)), 'dateOfBirthEnc' => Crypto::encrypt($dobS, self::ctx('dateOfBirthEnc', $a->userId)),
            'addressEnc' => $enc('addressEnc', $address !== null ? trim($address) : null), 'idDocumentTypeEnc' => $enc('idDocumentTypeEnc', $docType !== null ? trim($docType) : null),
            'idDocumentNumberEnc' => $enc('idDocumentNumberEnc', $docNum ? self::docNo($docNum) : null), 'idDocumentBlindIndex' => $blind, 'erasedAt' => null, 'updatedAt' => Db::now()];
        $recId = Db::uuid();
        $db->tx(function () use ($db, $a, $data, $recId, $dup): void {
            $ex = $db->one('SELECT id FROM private_identities WHERE userId = ?', [$a->userId]);
            if ($ex) $db->update('private_identities', $data, ['userId' => $a->userId]);
            else $db->insert('private_identities', ['id' => Db::uuid(), 'userId' => $a->userId, 'encryptionKeyVersion' => Config::get()->activeKeyVersion, 'createdAt' => Db::now()] + $data);
            // A new submission supersedes any earlier open one.
            $db->exec("UPDATE verification_records SET status = 'EXPIRED', updatedAt = ? WHERE userId = ? AND kind = 'CREATOR_IDENTITY' AND status IN ('PENDING','NEEDS_REVIEW')", [Db::now(), $a->userId]);
            $db->insert('verification_records', ['id' => $recId, 'userId' => $a->userId, 'kind' => 'CREATOR_IDENTITY', 'provider' => 'manual', 'status' => 'NEEDS_REVIEW', 'outcome' => json_encode(['duplicateSuspected' => $dup]), 'createdAt' => Db::now(), 'updatedAt' => Db::now()]);
        });
        Audit::record(['actorUserId' => $a->userId, 'action' => 'identity.submitted', 'resourceType' => 'verification', 'resourceId' => $recId, 'ipHash' => $q->ipHash()]);
        return ['verificationId' => $recId, 'status' => 'NEEDS_REVIEW'];
    }

    /** @return array<int,array<string,mixed>> */
    public static function myVerifications(string $userId): array
    {
        return array_map(fn ($r) => ['id' => $r['id'], 'kind' => $r['kind'], 'status' => $r['status'], 'submittedAt' => $r['createdAt'], 'rejectionReason' => $r['status'] === 'REJECTED' ? $r['rejectionReason'] : null],
            Db::get()->all('SELECT * FROM verification_records WHERE userId = ? ORDER BY createdAt DESC', [$userId]));
    }

    /** Reviewer queue — no identity data, only record metadata and the duplicate flag. @return array<int,array<string,mixed>> */
    public static function queue(?string $kind): array
    {
        $sql = "SELECT * FROM verification_records WHERE status = 'NEEDS_REVIEW'" . ($kind ? ' AND kind = ?' : '') . ' ORDER BY createdAt ASC LIMIT 100';
        return array_map(fn ($r) => ['id' => $r['id'], 'userId' => $r['userId'], 'studioId' => $r['studioId'], 'kind' => $r['kind'], 'submittedAt' => $r['createdAt'], 'flags' => json_decode((string) $r['outcome'], true)],
            Db::get()->all($sql, $kind ? [$kind] : []));
    }

    /** @return array<string,string> */
    public static function review(Auth $a, string $id, Request $q): array
    {
        $decision = (string) $q->enum('decision', ['APPROVED', 'REJECTED']);
        $reason = $q->str('reason', 0, 500, false);
        if ($decision === 'REJECTED' && trim((string) $reason) === '') throw new ApiError(400, 'REASON_REQUIRED', 'A reason is required when rejecting.');
        $db = Db::get();
        $rec = $db->one('SELECT * FROM verification_records WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Verification record not found.');
        if ($rec['status'] !== 'NEEDS_REVIEW') throw new ApiError(409, 'ALREADY_DECIDED', 'This record has already been decided.');
        if ($rec['userId'] === $a->userId) throw new ApiError(403, 'SELF_REVIEW', 'You cannot review your own verification.');
        if ($decision === 'APPROVED' && !empty(((array) json_decode((string) $rec['outcome'], true))['duplicateSuspected']))
            throw new ApiError(409, 'DUPLICATE_SUSPECTED', 'Possible duplicate identity: resolve it before approving (reject, or escalate).');
        $exp = $decision === 'APPROVED' && $rec['kind'] === 'CREATOR_IDENTITY' ? Db::now((int) (microtime(true) * 1000) + 2 * 365 * 86_400_000) : null;
        $n = $db->exec("UPDATE verification_records SET status = ?, reviewedById = ?, reviewedAt = ?, rejectionReason = ?, expiresAt = ?, updatedAt = ? WHERE id = ? AND status = 'NEEDS_REVIEW'",
            [$decision, $a->userId, Db::now(), $decision === 'REJECTED' ? trim((string) $reason) : null, $exp, Db::now(), $id]);
        if ($n !== 1) throw new ApiError(409, 'ALREADY_DECIDED', 'This record has already been decided.');
        if ($decision === 'APPROVED' && $rec['kind'] === 'STUDIO_BUSINESS' && $rec['studioId']) $db->update('studios', ['status' => 'ACTIVE', 'updatedAt' => Db::now()], ['id' => $rec['studioId']]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'verification.' . strtolower($decision), 'resourceType' => 'verification', 'resourceId' => $id, 'metadata' => ['kind' => $rec['kind']]]);
        return ['status' => $decision];
    }

    public static function hasApprovedCreatorIdentity(string $userId): bool
    {
        $r = Db::get()->one("SELECT expiresAt FROM verification_records WHERE userId = ? AND kind = 'CREATOR_IDENTITY' AND status = 'APPROVED' ORDER BY createdAt DESC LIMIT 1", [$userId]);
        return $r !== null && ($r['expiresAt'] === null || Db::ts($r['expiresAt']) > (int) (microtime(true) * 1000));
    }
    public static function hasSubmittedCreatorIdentity(string $userId): bool
    {
        return Db::get()->one("SELECT id FROM verification_records WHERE userId = ? AND kind = 'CREATOR_IDENTITY' AND status IN ('NEEDS_REVIEW','APPROVED') LIMIT 1", [$userId]) !== null;
    }

    /**
     * Privileged read of legal identity: identity:read (SUPER_ADMIN only), recent MFA step-up (router), stated reason, and the audit
     * record is written FIRST — if auditing fails nothing is returned. @return array<string,mixed>
     */
    public static function readForStaff(Auth $a, string $subject, Request $q): array
    {
        $reason = trim((string) $q->str('reason', 10, 500));
        $row = Db::get()->one('SELECT * FROM private_identities WHERE userId = ?', [$subject]);
        if (!$row || $row['erasedAt'] !== null) throw new ApiError(404, 'NOT_FOUND', 'No identity record.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'identity.read', 'resourceType' => 'private_identity', 'resourceId' => $subject, 'metadata' => ['reason' => $reason]]);
        $dec = fn (string $f, ?string $v) => $v ? Crypto::decrypt($v, self::ctx($f, $subject)) : null;
        return ['userId' => $subject, 'legalName' => $dec('legalNameEnc', $row['legalNameEnc']), 'dateOfBirth' => $dec('dateOfBirthEnc', $row['dateOfBirthEnc']), 'address' => $dec('addressEnc', $row['addressEnc']),
            'idDocumentType' => $dec('idDocumentTypeEnc', $row['idDocumentTypeEnc']), 'idDocumentNumber' => $dec('idDocumentNumberEnc', $row['idDocumentNumberEnc'])];
    }

    /** Right-to-erasure: overwrite ciphertext, drop the blind index, keep a tombstone. Audit retained. @return array<string,string> */
    public static function erase(string $userId, string $actor): array
    {
        $db = Db::get();
        if (!$db->one('SELECT id FROM private_identities WHERE userId = ?', [$userId])) return ['status' => 'nothing_to_erase'];
        $db->update('private_identities', ['legalNameEnc' => Crypto::encrypt('', self::ctx('legalNameEnc', $userId)), 'dateOfBirthEnc' => Crypto::encrypt('', self::ctx('dateOfBirthEnc', $userId)),
            'addressEnc' => null, 'idDocumentTypeEnc' => null, 'idDocumentNumberEnc' => null, 'idDocumentBlindIndex' => null, 'erasedAt' => Db::now(), 'updatedAt' => Db::now()], ['userId' => $userId]);
        Audit::record(['actorUserId' => $actor, 'action' => 'identity.erased', 'resourceType' => 'private_identity', 'resourceId' => $userId]);
        return ['status' => 'erased'];
    }
}
