<?php
declare(strict_types=1);

namespace Zg;

/**
 * Creator page listings. A person lists with their email only; the claim link goes to that address and is the proof they own it.
 * The public answer is identical whether or not the address was already listed or claimed, so the endpoint reveals nothing about who is on the platform.
 * Staff may list an address only to invite its owner (source STAFF); that sends the same claim email and publishes nothing.
 */
final class Listings
{
    private const TTL_MS = 7 * 24 * 3_600_000;

    /** @return array{status:string} */
    public static function request(Request $q): array
    {
        if ($q->str('website', 0, 200, false) !== null) return ['status' => 'ok']; // honeypot
        self::list($q->email(), 'SELF', $q->ipHash());
        return ['status' => 'ok'];
    }

    /** @return array{status:string} */
    public static function staffInvite(Auth $a, Request $q): array
    {
        if ($q->bool('consentConfirmed', false) !== true) throw new ApiError(400, 'CONSENT_REQUIRED', 'Confirm that this person asked to be listed.');
        $email = $q->email();
        self::list($email, 'STAFF', null);
        Audit::safe(['actorUserId' => $a->userId, 'action' => 'listing.staff_invite', 'resourceType' => 'creator_listing', 'outcome' => 'SUCCESS', 'requestId' => $q->id]);
        return ['status' => 'ok'];
    }

    /** Staff import of creators who have already agreed to be listed. Every row needs the email and a note of how they agreed. @return array{invited:int,skipped:int} */
    public static function bulkInvite(Auth $a, Request $q): array
    {
        if ($q->bool('consentConfirmed', false) !== true) throw new ApiError(400, 'CONSENT_REQUIRED', 'Confirm that every person on this list agreed to be listed.');
        $rows = $q->body['rows'] ?? null;
        if (!is_array($rows) || !$rows || count($rows) > 200) throw new ApiError(400, 'VALIDATION_FAILED', 'Send between 1 and 200 rows.');
        $ok = 0; $skip = 0;
        foreach ($rows as $r) {
            $email = strtolower(trim((string) ($r['email'] ?? ''))); $note = trim((string) ($r['consentNote'] ?? ''));
            if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254 || $note === '') { $skip++; continue; }
            self::list($email, 'STAFF', null, mb_substr($note, 0, 200));
            $ok++;
        }
        Audit::safe(['actorUserId' => $a->userId, 'action' => 'listing.staff_bulk_invite', 'resourceType' => 'creator_listing', 'outcome' => 'SUCCESS', 'requestId' => $q->id, 'metadata' => ['invited' => $ok, 'skipped' => $skip]]);
        return ['invited' => $ok, 'skipped' => $skip];
    }

    private static function list(string $email, string $source, ?string $ipHash, ?string $consentNote = null): void
    {
        $db = Db::get();
        $row = $db->one('SELECT * FROM creator_listings WHERE email = ?', [$email]);
        if ($row && $row['status'] === 'CLAIMED') return; // already theirs; no second mail
        if (!$row) {
            $id = Db::uuid();
            try {
                $db->insert('creator_listings', ['id' => $id, 'email' => $email, 'source' => $source, 'status' => 'LISTED', 'consentNote' => $consentNote, 'ipHash' => $ipHash, 'createdAt' => Db::now()]);
            } catch (\PDOException $e) {
                if ($db->isDuplicate($e)) return;
                throw $e;
            }
        } else {
            $id = $row['id'];
            // at most one fresh link per address per 10 minutes
            $last = $db->val('SELECT MAX(createdAt) FROM creator_listing_tokens WHERE listingId = ?', [$id]);
            if ($last && Db::ts((string) $last) > (int) (microtime(true) * 1000) - 600_000) return;
        }
        $token = Crypto::newToken();
        $db->exec('UPDATE creator_listing_tokens SET consumedAt = ? WHERE listingId = ? AND consumedAt IS NULL', [Db::now(), $id]);
        $db->insert('creator_listing_tokens', ['id' => Db::uuid(), 'listingId' => $id, 'tokenHash' => Crypto::hashToken($token), 'expiresAt' => Db::now((int) (microtime(true) * 1000) + self::TTL_MS), 'createdAt' => Db::now()]);
        Mailer::send($email, 'claim-page', ['url' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/claim/?token=' . $token]);
    }

    /** Public counts only; never an address or a name. @return array{invited:int,claimed:int} */
    public static function counts(): array
    {
        $db = Db::get();
        return ['invited' => (int) $db->val('SELECT COUNT(*) FROM creator_listings'), 'claimed' => (int) $db->val("SELECT COUNT(*) FROM creator_listings WHERE status = 'CLAIMED'")];
    }

    /** @return array{status:string,email:string} */
    public static function claim(Request $q): array
    {
        $db = Db::get();
        $bad = new ApiError(400, 'INVALID_OR_EXPIRED_TOKEN', 'This link is invalid or has expired. List your email again to get a new one.');
        $t = $db->one('SELECT * FROM creator_listing_tokens WHERE tokenHash = ?', [Crypto::hashToken((string) $q->str('token', 20, 200))]);
        if (!$t || $t['consumedAt'] !== null || Db::ts($t['expiresAt']) <= (int) (microtime(true) * 1000)) throw $bad;
        if ($db->exec('UPDATE creator_listing_tokens SET consumedAt = ? WHERE id = ? AND consumedAt IS NULL', [Db::now(), $t['id']]) !== 1) throw $bad;
        $l = $db->one('SELECT * FROM creator_listings WHERE id = ?', [$t['listingId']]) ?? throw $bad;
        $db->update('creator_listings', ['status' => 'CLAIMED', 'claimedAt' => Db::now()], ['id' => $l['id']]);
        Audit::safe(['action' => 'listing.claimed', 'resourceType' => 'creator_listing', 'resourceId' => $l['id'], 'outcome' => 'SUCCESS', 'requestId' => $q->id, 'ipHash' => $q->ipHash()]);
        return ['status' => 'claimed', 'email' => $l['email']];
    }

    /** @return array<int,array<string,mixed>> */
    public static function queue(): array
    {
        return Db::get()->all('SELECT id, email, source, status, consentNote, createdAt, claimedAt FROM creator_listings ORDER BY createdAt DESC LIMIT 500');
    }
}
