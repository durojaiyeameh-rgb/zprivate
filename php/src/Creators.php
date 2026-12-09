<?php
declare(strict_types=1);
namespace Zg;

final class Creators
{
    private const EMERGING_DAYS = 90;
    private const RESERVED = ['admin', 'administrator', 'root', 'support', 'help', 'staff', 'moderator', 'mod', 'official', 'security', 'trust', 'safety', 'zeitgeist', 'zeitgeistprivate', 'private', 'api', 'www', 'app', 'login', 'logout', 'register', 'signup', 'signin', 'settings', 'studio', 'studios', 'creator', 'creators', 'explore', 'discover', 'search', 'about', 'terms', 'privacy', 'legal', 'policy', 'content', 'billing', 'payments', 'payouts', 'finance', 'press', 'media', 'abuse', 'report', 'null', 'undefined', 'me', 'new'];
    private const MSG = ['FORMAT' => 'Use 3–30 lowercase letters, numbers or underscores.', 'EDGE_UNDERSCORE' => 'A username cannot start or end with an underscore.', 'RESERVED' => 'That username is not available.'];

    public static function checkUsername(string $raw): ?string
    {
        $u = mb_strtolower(trim($raw));
        if (!preg_match('/^[a-z0-9_]{3,30}$/', $u)) return 'FORMAT';
        if (str_starts_with($u, '_') || str_ends_with($u, '_')) return 'EDGE_UNDERSCORE';
        if (in_array($u, self::RESERVED, true) || in_array(str_replace('_', '', $u), self::RESERVED, true)) return 'RESERVED';
        return null;
    }

    /** Stops contact details leaking into the public pseudonymous profile. */
    public static function containsContactDetails(string $t): bool
    {
        return (bool) preg_match('/[^\s@]+@[^\s@]+\.[a-z]{2,}/i', $t) || (bool) preg_match('/(?:\+?234|0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}/', preg_replace('/\s{2,}/', ' ', $t) ?? $t);
    }

    /** @return array{available:bool,reason?:string} */
    public static function usernameAvailable(string $raw, ?string $userId = null): array
    {
        $p = self::checkUsername($raw);
        if ($p) return ['available' => false, 'reason' => self::MSG[$p]];
        $u = mb_strtolower(trim($raw));
        $taken = Db::get()->one('SELECT id FROM creator_profiles WHERE username = ?', [$u]) ?? self::reservedForOther($u, $userId);
        return $taken ? ['available' => false, 'reason' => self::MSG['RESERVED']] : ['available' => true];
    }

    /** A username staged on someone else's creator listing is reserved for that person until they claim it. */
    private static function reservedForOther(string $username, ?string $userId): ?array
    {
        $db = Db::get();
        $mine = $userId ? (string) $db->val('SELECT email FROM users WHERE id = ?', [$userId]) : '';
        return $db->one('SELECT id FROM creator_listings WHERE stagedUsername = ? AND email <> ?', [$username, strtolower($mine)]);
    }

    /** @return array<string,mixed> */
    private static function mine(string $userId): array
    {
        return Db::get()->one('SELECT * FROM creator_accounts WHERE userId = ?', [$userId]) ?? throw new ApiError(404, 'NO_APPLICATION', 'Start a creator application first.');
    }

    /** @return array<string,mixed> */
    public static function start(Auth $a, Request $q): array
    {
        Auth::assertLegalPublished();
        $c = Config::get();
        if (!$q->bool('acceptCreatorAgreement')) throw new ApiError(400, 'AGREEMENT_REQUIRED', 'Please accept the Creator Agreement.');
        if (!$q->bool('confirmAllParticipantsAdult')) throw new ApiError(400, 'ADULT_PARTICIPANTS_REQUIRED', 'Everyone who appears in your content must be at least ' . $c->int('MIN_AGE_YEARS') . '.');
        Users::requireActive($a->userId);
        $db = Db::get();
        if ($ex = $db->one('SELECT status FROM creator_accounts WHERE userId = ?', [$a->userId])) return ['creatorStatus' => $ex['status']];
        $id = Db::uuid(); $now = Db::now();
        $db->tx(function () use ($db, $id, $a, $now, $c, $q): void {
            $db->insert('creator_accounts', ['id' => $id, 'userId' => $a->userId, 'type' => 'INDIVIDUAL', 'status' => 'DRAFT', 'createdAt' => $now, 'updatedAt' => $now]);
            Users::consent($a->userId, 'CREATOR_AGREEMENT', $c->str('TERMS_VERSION'), null, $q->ipHash());
            Users::consent($a->userId, 'AGE_DECLARATION', 'participants-min-age-' . $c->int('MIN_AGE_YEARS'), null, $q->ipHash());
        });
        Audit::record(['actorUserId' => $a->userId, 'action' => 'creator.application_started', 'resourceType' => 'creator_account', 'resourceId' => $id]);
        return ['creatorStatus' => 'DRAFT'];
    }

    /** @return array<string,mixed> */
    public static function upsertProfile(Auth $a, Request $q): array
    {
        $acct = self::mine($a->userId);
        if (in_array($acct['status'], ['SUSPENDED', 'UNDER_REVIEW'], true)) throw new ApiError(409, 'LOCKED', 'Your profile cannot be edited right now.');
        $username = mb_strtolower(trim((string) $q->str('username', 3, 30)));
        if ($p = self::checkUsername($username)) throw new ApiError(400, 'INVALID_USERNAME', self::MSG[$p]);
        if (self::reservedForOther($username, $a->userId)) throw new ApiError(409, 'USERNAME_TAKEN', 'That username is not available.');
        $dn = trim((string) $q->str('displayName', 2, 60));
        $bio = trim((string) ($q->str('bio', 0, 2000, false) ?? ''));
        if (self::containsContactDetails("$dn $bio")) throw new ApiError(400, 'CONTACT_DETAILS_NOT_ALLOWED', 'Keep emails and phone numbers out of your public profile.');
        $tags = [];
        foreach ((array) ($q->body['tags'] ?? []) as $t) { if (is_string($t) && trim($t) !== '') $tags[mb_strtolower(trim($t))] = true; }
        $tags = array_slice(array_keys($tags), 0, 8);
        $db = Db::get();
        $ex = $db->one('SELECT * FROM creator_profiles WHERE creatorAccountId = ?', [$acct['id']]);
        if ($ex && $acct['status'] === 'APPROVED' && $ex['username'] !== $username) throw new ApiError(409, 'USERNAME_LOCKED', 'Your username cannot be changed after approval. Contact support.');
        $now = Db::now();
        try {
            if ($ex) $db->update('creator_profiles', ['username' => $username, 'displayName' => $dn, 'bio' => $bio, 'tags' => json_encode($tags), 'updatedAt' => $now], ['id' => $ex['id']]);
            else $db->insert('creator_profiles', ['id' => Db::uuid(), 'creatorAccountId' => $acct['id'], 'username' => $username, 'displayName' => $dn, 'bio' => $bio, 'tags' => json_encode($tags), 'isListed' => 0, 'followerCount' => 0, 'seoIndexable' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) throw new ApiError(409, 'USERNAME_TAKEN', 'That username is not available.');
            throw $e;
        }
        return ['username' => $username, 'displayName' => $dn, 'bio' => $bio, 'tags' => $tags];
    }

    /** @return array<string,mixed> */
    public static function submit(Auth $a): array
    {
        Qa::assertNotSynthetic($a->userId, 'creator applications');
        $acct = self::mine($a->userId);
        if (!in_array($acct['status'], ['DRAFT', 'REJECTED'], true)) throw new ApiError(409, 'INVALID_STATE', 'This application has already been submitted.');
        $db = Db::get();
        if (!$db->one('SELECT id FROM creator_profiles WHERE creatorAccountId = ?', [$acct['id']])) throw new ApiError(400, 'PROFILE_REQUIRED', 'Complete your public profile first.');
        if (!Identity::hasSubmittedCreatorIdentity($a->userId)) throw new ApiError(400, 'IDENTITY_REQUIRED', 'Submit your identity details for verification first.');
        $db->update('creator_accounts', ['status' => 'SUBMITTED', 'submittedAt' => Db::now(), 'reviewNote' => null, 'updatedAt' => Db::now()], ['id' => $acct['id']]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'creator.application_submitted', 'resourceType' => 'creator_account', 'resourceId' => $acct['id']]);
        return ['creatorStatus' => 'SUBMITTED'];
    }

    /** @return array<string,mixed> */
    public static function myApplication(string $userId): array
    {
        $db = Db::get();
        $acct = $db->one('SELECT * FROM creator_accounts WHERE userId = ?', [$userId]);
        if (!$acct) return ['creatorStatus' => null, 'suggestedProfile' => Listings::suggestedProfile($userId)];
        $p = $db->one('SELECT * FROM creator_profiles WHERE creatorAccountId = ?', [$acct['id']]);
        return ['creatorStatus' => $acct['status'], 'reviewNote' => $acct['status'] === 'REJECTED' ? $acct['reviewNote'] : null,
            'profile' => $p ? ['username' => $p['username'], 'displayName' => $p['displayName'], 'bio' => $p['bio'], 'tags' => json_decode((string) $p['tags'], true), 'isListed' => (bool) $p['isListed'], 'openMessages' => (bool) $p['openMessages']] : null];
    }

    /** @return array<int,array<string,mixed>> */
    public static function reviewQueue(): array
    {
        $rows = Db::get()->all("SELECT a.id, a.userId, a.status, a.submittedAt, p.username, p.displayName FROM creator_accounts a LEFT JOIN creator_profiles p ON p.creatorAccountId = a.id WHERE a.status IN ('SUBMITTED','UNDER_REVIEW') ORDER BY a.submittedAt ASC LIMIT 100");
        return array_map(fn ($r) => ['id' => $r['id'], 'userId' => $r['userId'], 'status' => $r['status'], 'submittedAt' => $r['submittedAt'], 'username' => $r['username'], 'displayName' => $r['displayName']], $rows);
    }

    /** @return array<string,string> */
    public static function review(Auth $a, string $id, Request $q): array
    {
        $decision = (string) $q->enum('decision', ['APPROVED', 'REJECTED']);
        $note = $q->str('note', 0, 1000, false);
        if ($decision === 'REJECTED' && trim((string) $note) === '') throw new ApiError(400, 'REASON_REQUIRED', 'A note is required when rejecting.');
        $db = Db::get();
        $acct = $db->one('SELECT * FROM creator_accounts WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'Application not found.');
        if (!in_array($acct['status'], ['SUBMITTED', 'UNDER_REVIEW'], true)) throw new ApiError(409, 'INVALID_STATE', 'This application is not awaiting review.');
        if ($acct['userId'] === $a->userId) throw new ApiError(403, 'SELF_REVIEW', 'You cannot review your own application.');
        if (Qa::isSyntheticUser($acct['userId'])) throw new ApiError(403, 'QA_ACCOUNT_RESTRICTED', 'Synthetic QA accounts cannot be reviewed or approved.');
        $now = Db::now();
        if ($decision === 'APPROVED') {
            // Fail closed: approval is impossible without a current, human-approved identity verification.
            if (!Identity::hasApprovedCreatorIdentity($acct['userId'])) throw new ApiError(409, 'IDENTITY_NOT_APPROVED', 'Identity verification must be approved first.');
            $db->tx(function () use ($db, $acct, $a, $now, $note): void {
                $db->update('creator_accounts', ['status' => 'APPROVED', 'approvedAt' => $now, 'reviewedById' => $a->userId, 'reviewedAt' => $now, 'reviewNote' => $note !== null ? trim($note) : null, 'updatedAt' => $now], ['id' => $acct['id']]);
                Users::addRole($acct['userId'], 'INDIVIDUAL_CREATOR');
                Referrals::activate($acct['userId']);
                $db->update('creator_profiles', ['emergingUntil' => Db::now((int) (microtime(true) * 1000) + self::EMERGING_DAYS * 86_400_000)], ['creatorAccountId' => $acct['id']]);
            });
        } else {
            $db->update('creator_accounts', ['status' => 'REJECTED', 'reviewedById' => $a->userId, 'reviewedAt' => $now, 'reviewNote' => trim((string) $note), 'updatedAt' => $now], ['id' => $acct['id']]);
        }
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'creator.application_' . strtolower($decision), 'resourceType' => 'creator_account', 'resourceId' => $acct['id']]);
        Notify::to($acct['userId'], 'creator', $decision === 'APPROVED' ? 'You’re approved as a creator' : 'Your creator application needs changes', $decision === 'APPROVED' ? 'Your studio is open. Create your first membership tier.' : trim((string) $note), $decision === 'APPROVED' ? '/studio/tiers' : '/studio/apply');
        return ['status' => $decision];
    }

    /** Public, unauthenticated. Strict whitelist: nothing internal ever leaves here. @return array<string,mixed> */
    public static function publicProfile(string $username, ?Auth $viewer = null): array
    {
        $u = mb_strtolower(trim($username));
        if ($qa = Qa::viewable($u, $viewer)) return $qa; // synthetic personas: staff with qa:read only, everyone else gets the normal 404
        if (!preg_match('/^[a-z0-9_]{3,30}$/', $u)) throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        $p = Db::get()->one("SELECT p.*, a.status AS acctStatus FROM creator_profiles p JOIN creator_accounts a ON a.id = p.creatorAccountId WHERE p.username = ?", [$u]);
        if (!$p) { if ($l = Listings::unclaimedPage($u)) return $l; }
        if (!$p || $p['acctStatus'] !== 'APPROVED') throw new ApiError(404, 'NOT_FOUND', 'Creator not found.');
        return ['username' => $p['username'], 'displayName' => $p['displayName'], 'bio' => $p['bio'], 'tags' => json_decode((string) $p['tags'], true),
            'followerCount' => (int) $p['followerCount'], 'openMessages' => (bool) $p['openMessages'], 'accentTheme' => $p['accentTheme'], 'emerging' => $p['emergingUntil'] !== null && Db::ts($p['emergingUntil']) > (int) (microtime(true) * 1000)];
    }
    /** Approved creators choose for themselves whether they appear in the public "featured" rotation. @return array<string,bool> */
    public static function setListing(Auth $a, Request $q): array
    {
        $acct = self::mine($a->userId);
        if ($acct['status'] !== 'APPROVED') throw new ApiError(409, 'NOT_APPROVED', 'Only approved creators can be featured.');
        $listed = (bool) $q->bool('listed');
        $set = ['isListed' => $listed ? 1 : 0, 'updatedAt' => Db::now()];
        $open = $q->bool('openMessages', false);
        if ($open !== null) $set['openMessages'] = $open ? 1 : 0;
        $n = Db::get()->update('creator_profiles', $set, ['creatorAccountId' => $acct['id']]);
        Audit::record(['actorUserId' => $a->userId, 'action' => $listed ? 'creator.listed' : 'creator.unlisted', 'resourceType' => 'creator_account', 'resourceId' => $acct['id']]);
        return ['isListed' => $listed, 'openMessages' => (bool) ($open ?? false)];
    }

    /**
     * Public, unauthenticated, different on every call. Only approved creators who switched listing on; text fields only,
     * never media, so nothing explicit can appear on the open homepage. @return array<int,array<string,mixed>>
     */
    public static function featured(int $n = 6): array
    {
        $n = max(1, min(12, $n));
        $rows = Db::get()->all("SELECT p.username, p.displayName, p.bio, p.tags FROM creator_profiles p JOIN creator_accounts a ON a.id = p.creatorAccountId WHERE p.isListed = 1 AND a.status = 'APPROVED' LIMIT 500");
        shuffle($rows);
        return array_map(function (array $r): array {
            $bio = trim((string) $r['bio']);
            if (mb_strlen($bio) > 140) $bio = rtrim(mb_substr($bio, 0, 137)) . '…';
            return ['username' => $r['username'], 'displayName' => $r['displayName'], 'bio' => $bio, 'tags' => array_slice((array) json_decode((string) $r['tags'], true), 0, 3)];
        }, array_slice($rows, 0, $n));
    }

    /** Public directory: only creators who are approved (age and identity verified) and chose to be listed. Nothing is invented or pre-filled. */
    public static function directory(): array
    {
        $rows = Db::get()->all("SELECT p.username, p.displayName, p.bio, p.tags, p.openMessages FROM creator_profiles p JOIN creator_accounts a ON a.id = p.creatorAccountId WHERE p.isListed = 1 AND a.status = 'APPROVED' ORDER BY p.displayName LIMIT 200");
        return array_map(function (array $r): array {
            $bio = trim((string) $r['bio']);
            if (mb_strlen($bio) > 180) $bio = rtrim(mb_substr($bio, 0, 177)) . '…';
            return ['username' => $r['username'], 'displayName' => $r['displayName'], 'bio' => $bio, 'tags' => array_slice((array) json_decode((string) $r['tags'], true), 0, 4), 'openMessages' => (bool) $r['openMessages']];
        }, $rows);
    }
}
