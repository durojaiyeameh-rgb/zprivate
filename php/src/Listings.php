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

    private const MAX_ROWS = 500;

    /**
     * Staff import of creators who have already agreed to be listed. Every row needs an email, a note of how they agreed and the date they agreed;
     * display name, username, bio and tags are optional and are only a pre-filled DRAFT the person reviews after claiming. No login account is
     * created: the person proves the email is theirs, registers, and passes the adult/ID review before anything is public.
     * With dryRun the rows are validated and reported but nothing is stored or sent.
     * @return array{dryRun:bool,invited:int,skipped:int,results:array<int,array<string,mixed>>}
     */
    public static function bulkInvite(Auth $a, Request $q): array
    {
        $dry = $q->bool('dryRun', false) === true;
        if (!$dry && $q->bool('consentConfirmed', false) !== true) throw new ApiError(400, 'CONSENT_REQUIRED', 'Confirm that every person on this list agreed to be listed.');
        $rows = $q->body['rows'] ?? null;
        if (!is_array($rows) || !$rows || count($rows) > self::MAX_ROWS) throw new ApiError(400, 'VALIDATION_FAILED', 'Send between 1 and ' . self::MAX_ROWS . ' rows.');
        $send = $q->bool('sendClaimLinks', false) !== false; // default: send
        $db = Db::get();
        $seenEmail = []; $seenUser = []; $results = []; $ok = 0; $skip = 0;
        foreach (array_values($rows) as $i => $r) {
            $r = is_array($r) ? $r : [];
            $n = (int) ($r['row'] ?? $i + 1);
            $v = self::validateRow($r, $seenEmail, $seenUser, $db);
            if (is_string($v)) { $skip++; $results[] = ['row' => $n, 'email' => strtolower(trim((string) ($r['email'] ?? ''))), 'status' => 'SKIPPED', 'reason' => $v]; continue; }
            $seenEmail[$v['email']] = true; if ($v['username'] !== null) $seenUser[$v['username']] = true;
            if (!$dry) self::list($v['email'], 'STAFF', null, $v['consentNote'], $v, $send);
            $ok++; $results[] = ['row' => $n, 'email' => $v['email'], 'status' => $dry ? 'READY' : 'IMPORTED', 'reason' => null];
        }
        if (!$dry) Audit::safe(['actorUserId' => $a->userId, 'action' => 'listing.staff_bulk_invite', 'resourceType' => 'creator_listing', 'outcome' => 'SUCCESS', 'requestId' => $q->id, 'metadata' => ['invited' => $ok, 'skipped' => $skip, 'claimLinksSent' => $send]]);
        return ['dryRun' => $dry, 'invited' => $ok, 'skipped' => $skip, 'results' => $results];
    }

    /**
     * @param array<string,mixed> $r @param array<string,bool> $seenEmail @param array<string,bool> $seenUser
     * @return array<string,mixed>|string normalised row, or the reason it is skipped
     */
    private static function validateRow(array $r, array $seenEmail, array $seenUser, Db $db): array|string
    {
        $email = strtolower(trim((string) ($r['email'] ?? '')));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254) return 'Not a valid email address.';
        if (isset($seenEmail[$email])) return 'Email appears earlier in this file.';
        $note = trim((string) ($r['consentNote'] ?? ''));
        if ($note === '') return 'No consent note (how they agreed).';
        $date = trim((string) ($r['consentDate'] ?? ''));
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $date);
        if ($date === '' || !$d || $d->format('Y-m-d') !== $date) return 'Consent date is missing or not a real date.';
        if ($d > new \DateTimeImmutable('today +1 day')) return 'Consent date is in the future.';
        $existing = $db->one('SELECT status FROM creator_listings WHERE email = ?', [$email]);
        if ($existing && $existing['status'] === 'CLAIMED') return 'Already claimed by its owner.';
        $dn = trim((string) ($r['displayName'] ?? '')); $username = mb_strtolower(trim((string) ($r['username'] ?? ''))); $bio = trim((string) ($r['bio'] ?? ''));
        if ($dn !== '' && (mb_strlen($dn) < 2 || mb_strlen($dn) > 60)) return 'Display name must be 2–60 characters.';
        if ($username !== '') {
            if (Creators::checkUsername($username)) return 'Username must be 3–30 lowercase letters, numbers or underscores, not start/end with _ and not reserved.';
            if (isset($seenUser[$username])) return 'Username appears earlier in this file.';
            if ($db->one('SELECT id FROM creator_profiles WHERE username = ?', [$username])) return 'Username is already taken.';
            if ($db->one('SELECT id FROM creator_listings WHERE stagedUsername = ? AND email <> ?', [$username, $email])) return 'Username is already reserved for another listing.';
        }
        if (mb_strlen($bio) > 2000) return 'Bio is longer than 2000 characters.';
        if (Creators::containsContactDetails("$dn $bio")) return 'Display name or bio contains an email or phone number.';
        $tags = [];
        $rawTags = $r['tags'] ?? [];
        if (is_string($rawTags)) $rawTags = preg_split('/[,;|]/', $rawTags) ?: [];
        foreach ((array) $rawTags as $t) { $t = mb_strtolower(trim((string) $t)); if ($t !== '' && mb_strlen($t) <= 40) $tags[$t] = true; }
        return ['email' => $email, 'consentNote' => mb_substr($note, 0, 200), 'consentDate' => $date, 'displayName' => $dn ?: null, 'username' => $username ?: null, 'bio' => $bio ?: null, 'tags' => array_slice(array_keys($tags), 0, 8)];
    }

    /** @param array<string,mixed>|null $staged */
    private static function list(string $email, string $source, ?string $ipHash, ?string $consentNote = null, ?array $staged = null, bool $sendLink = true, int $cooldownMs = 600_000): void
    {
        $db = Db::get();
        $row = $db->one('SELECT * FROM creator_listings WHERE email = ?', [$email]);
        if ($row && in_array($row['status'], ['CLAIMED', 'REMOVED'], true)) return; // already theirs, or taken down: no mail and never revived
        if (!$row) {
            $id = Db::uuid();
            try {
                $db->insert('creator_listings', ['id' => $id, 'email' => $email, 'source' => $source, 'status' => 'LISTED', 'consentNote' => $consentNote, 'ipHash' => $ipHash, 'createdAt' => Db::now()] + self::stagedCols($staged));
            } catch (\PDOException $e) {
                if ($db->isDuplicate($e)) return;
                throw $e;
            }
        } else {
            $id = $row['id'];
            if ($staged !== null) $db->update('creator_listings', self::stagedCols($staged) + ['consentNote' => $consentNote], ['id' => $id]);
            // at most one fresh link per address per 10 minutes
            $last = $db->val('SELECT MAX(createdAt) FROM creator_listing_tokens WHERE listingId = ?', [$id]);
            if ($last && Db::ts((string) $last) > (int) (microtime(true) * 1000) - $cooldownMs) return;
        }
        if (!$sendLink) return;
        $token = Crypto::newToken();
        $db->exec('UPDATE creator_listing_tokens SET consumedAt = ? WHERE listingId = ? AND consumedAt IS NULL', [Db::now(), $id]);
        $db->insert('creator_listing_tokens', ['id' => Db::uuid(), 'listingId' => $id, 'tokenHash' => Crypto::hashToken($token), 'expiresAt' => Db::now((int) (microtime(true) * 1000) + self::TTL_MS), 'createdAt' => Db::now()]);
        Mailer::send($email, 'claim-page', ['url' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/claim/?token=' . $token]);
    }

    /** Public: pages staff listed with the person's agreement that nobody has claimed yet. Text only (name, handle, bio, tags); never an email. @return array<int,array<string,mixed>> */
    public static function unclaimed(): array
    {
        $rows = Db::get()->all("SELECT stagedUsername, stagedDisplayName, stagedBio, stagedTags FROM creator_listings WHERE status = 'LISTED' AND source = 'STAFF' AND consentDate IS NOT NULL AND consentNote IS NOT NULL AND stagedUsername IS NOT NULL AND stagedDisplayName IS NOT NULL ORDER BY stagedDisplayName LIMIT 300");
        return array_map(function (array $r): array {
            $bio = trim((string) $r['stagedBio']);
            if (mb_strlen($bio) > 180) $bio = rtrim(mb_substr($bio, 0, 177)) . '…';
            return ['username' => $r['stagedUsername'], 'displayName' => $r['stagedDisplayName'], 'bio' => $bio, 'tags' => array_slice((array) json_decode((string) ($r['stagedTags'] ?? '[]'), true), 0, 4)];
        }, $rows);
    }

    /** One unclaimed page for its own public URL. Same fields as a profile plus unclaimed:true; nothing but the text staff staged. @return array<string,mixed>|null */
    public static function unclaimedPage(string $username): ?array
    {
        foreach (self::unclaimed() as $c) {
            if ($c['username'] !== $username) continue;
            $l = Db::get()->one("SELECT stagedBio FROM creator_listings WHERE stagedUsername = ?", [$username]);
            return ['username' => $c['username'], 'displayName' => $c['displayName'], 'bio' => (string) ($l['stagedBio'] ?? ''), 'tags' => $c['tags'], 'followerCount' => 0, 'openMessages' => false, 'accentTheme' => null, 'emerging' => false, 'unclaimed' => true];
        }
        return null;
    }

    /** Public "Claim this page": mails a fresh claim link to the address on file. Same answer whether or not the page exists, and the address is never revealed. @return array{status:string} */
    public static function claimByUsername(Request $q): array
    {
        if ($q->str('website', 0, 200, false) !== null) return ['status' => 'ok']; // honeypot
        $u = mb_strtolower(trim((string) $q->str('username', 3, 30)));
        $l = Db::get()->one("SELECT email FROM creator_listings WHERE stagedUsername = ? AND status = 'LISTED' AND source = 'STAFF'", [$u]);
        if ($l) self::list($l['email'], 'STAFF', $q->ipHash(), null, null, true, 3_600_000);
        return ['status' => 'ok'];
    }

    /** Take a staged page off the public list (the person asked, or it was a mistake). It can never be claimed or re-imported afterwards. @return array{status:string} */
    public static function remove(Auth $a, string $id, Request $q): array
    {
        $reason = trim((string) $q->str('reason', 3, 200));
        $db = Db::get();
        $l = $db->one('SELECT status FROM creator_listings WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Listing not found.');
        if ($l['status'] !== 'LISTED') throw new ApiError(409, 'INVALID_STATE', 'Only unclaimed listings can be removed here.');
        $db->update('creator_listings', ['status' => 'REMOVED', 'stagedUsername' => null], ['id' => $id]);
        $db->exec('UPDATE creator_listing_tokens SET consumedAt = ? WHERE listingId = ? AND consumedAt IS NULL', [Db::now(), $id]);
        Audit::safe(['actorUserId' => $a->userId, 'action' => 'listing.removed', 'resourceType' => 'creator_listing', 'resourceId' => $id, 'outcome' => 'SUCCESS', 'requestId' => $q->id, 'metadata' => ['reason' => $reason]]);
        return ['status' => 'REMOVED'];
    }

    /** @param array<string,mixed>|null $s @return array<string,mixed> */
    private static function stagedCols(?array $s): array
    {
        if ($s === null) return [];
        return ['consentDate' => $s['consentDate'], 'stagedDisplayName' => $s['displayName'], 'stagedUsername' => $s['username'], 'stagedBio' => $s['bio'], 'stagedTags' => $s['tags'] ? json_encode($s['tags']) : null];
    }

    /** The pre-filled draft staff staged for this verified address, if the listing was claimed. Only a suggestion: the person edits and submits it themselves. @return array<string,mixed>|null */
    public static function suggestedProfile(string $userId): ?array
    {
        $db = Db::get();
        $u = $db->one('SELECT email, emailVerifiedAt FROM users WHERE id = ?', [$userId]);
        if (!$u || $u['emailVerifiedAt'] === null) return null;
        $l = $db->one("SELECT stagedDisplayName, stagedUsername, stagedBio, stagedTags FROM creator_listings WHERE email = ? AND status = 'CLAIMED'", [strtolower((string) $u['email'])]);
        if (!$l || ($l['stagedDisplayName'] === null && $l['stagedUsername'] === null && $l['stagedBio'] === null)) return null;
        return ['username' => $l['stagedUsername'], 'displayName' => $l['stagedDisplayName'], 'bio' => $l['stagedBio'], 'tags' => $l['stagedTags'] ? json_decode((string) $l['stagedTags'], true) : []];
    }

    /** Public counts only; never an address or a name. @return array{invited:int,claimed:int} */
    public static function counts(): array
    {
        $db = Db::get();
        return ['invited' => (int) $db->val("SELECT COUNT(*) FROM creator_listings WHERE status <> 'REMOVED'"), 'claimed' => (int) $db->val("SELECT COUNT(*) FROM creator_listings WHERE status = 'CLAIMED'")];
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
        if ($l['status'] === 'REMOVED') throw $bad;
        $db->update('creator_listings', ['status' => 'CLAIMED', 'claimedAt' => Db::now()], ['id' => $l['id']]);
        Audit::safe(['action' => 'listing.claimed', 'resourceType' => 'creator_listing', 'resourceId' => $l['id'], 'outcome' => 'SUCCESS', 'requestId' => $q->id, 'ipHash' => $q->ipHash()]);
        return ['status' => 'claimed', 'email' => $l['email']];
    }

    /** @return array<int,array<string,mixed>> */
    public static function queue(): array
    {
        return Db::get()->all('SELECT id, email, source, status, consentNote, consentDate, stagedUsername, stagedDisplayName, createdAt, claimedAt FROM creator_listings ORDER BY createdAt DESC LIMIT 500');
    }
}
