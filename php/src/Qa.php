<?php
declare(strict_types=1);
namespace Zg;

/**
 * Synthetic QA accounts: fictional test personas that live in the real tables but are fenced off from everything genuine.
 *
 * Fences (all fail closed):
 *  - users.isSynthetic = 1 and users.accountEnvironment = 'SYNTHETIC_QA' on every one of them; qa_accounts holds the QA-only fields.
 *  - They can only sign in while QA_LOGIN_ENABLED is true (default false), and never receive email (Mailer).
 *  - No role beyond SUBSCRIBER, no age assurance, no consent records, no identity record, no creator approval, no payments or payouts:
 *    the existing gates (age assurance, identity verification, creator review, activation gates) therefore stay closed to them, and the
 *    guards below refuse the few paths where a staff action could otherwise push them through.
 *  - Public profile lookups return 404 for them; only staff holding qa:read see a profile, labelled SYNTHETIC QA.
 *  - Every query that counts or ranks genuine users must filter users.isSynthetic = 0 (see genuineUserCount()).
 * The seeder only ever INSERTS. It never updates or deletes a row it did not create, and aborts on any conflict with a real record.
 */
final class Qa
{
    public const ENV = 'SYNTHETIC_QA';
    public const GROUP = 'QA-SYNTHETIC-2026-11';
    public const DELETE_PHRASE = 'DELETE SYNTHETIC';
    public const STATES = ['Lagos', 'Ogun', 'Oyo', 'Osun', 'Ondo', 'Ekiti', 'FCT', 'Kwara', 'Kogi', 'Niger', 'Plateau', 'Benue', 'Nasarawa', 'Enugu', 'Anambra', 'Imo', 'Abia', 'Ebonyi',
        'Rivers', 'Delta', 'Edo', 'Akwa Ibom', 'Cross River', 'Bayelsa', 'Kano', 'Kaduna', 'Katsina', 'Sokoto', 'Zamfara', 'Kebbi', 'Jigawa', 'Borno', 'Adamawa', 'Bauchi', 'Gombe', 'Yobe', 'Taraba'];
    private const ADULT_BANDS = ['18-24', '25-34', '35-44', '45-54', '55+'];

    // ───────────────────────── guards used by the rest of the app ─────────────────────────

    public static function isSyntheticAddress(string $email): bool
    {
        return (bool) preg_match('/^qa-user-\d{4}@example\.com$/i', trim($email));
    }

    public static function isSyntheticUser(string $userId): bool
    {
        try { return (int) Db::get()->val('SELECT isSynthetic FROM users WHERE id = ?', [$userId]) === 1; }
        catch (\Throwable) { return false; }
    }

    /** Refuses actions that would make a test persona look like, or act as, a real customer or creator. */
    public static function assertNotSynthetic(string $userId, string $what): void
    {
        if (self::isSyntheticUser($userId)) throw new ApiError(403, 'QA_ACCOUNT_RESTRICTED', "Synthetic QA accounts cannot use $what.");
    }

    /** The only correct way to count real users (analytics, dashboards, commercial reporting). */
    public static function genuineUserCount(): int
    {
        return (int) Db::get()->val('SELECT COUNT(*) FROM users WHERE isSynthetic = 0');
    }

    /** Staff-only view of a synthetic profile for the public profile route. Returns null when $key is not a QA identity. @return array<string,mixed>|null */
    public static function viewable(string $key, ?Auth $viewer): ?array
    {
        $db = Db::get();
        $row = ctype_digit($key)
            ? $db->one('SELECT q.* FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE u.publicNumber = ?', [(int) $key])
            : $db->one('SELECT * FROM qa_accounts WHERE username = ?', [$key]);
        if (!$row) return null;
        if (!$viewer || !Permissions::can($viewer->roles, 'qa:read')) throw new ApiError(404, 'NOT_FOUND', 'Creator not found.'); // identical to "does not exist"
        return ['username' => $row['username'], 'displayName' => $row['displayName'], 'bio' => $row['bio'], 'tags' => json_decode((string) $row['tags'], true), 'followerCount' => 0,
            'accentTheme' => null, 'emerging' => false, 'synthetic' => true, 'qaId' => $row['qaId'], 'label' => 'SYNTHETIC QA', 'accountType' => $row['accountType'],
            'location' => $row['city'] . ', ' . $row['state'], 'avatarUrl' => '/api/v1/admin/qa/accounts/' . $row['userId'] . '/image/avatar'];
    }

    // ───────────────────────── dataset ─────────────────────────

    public static function datasetPath(): string { return dirname(__DIR__) . '/qa/dataset.json'; }

    /** @return array<string,mixed> */
    public static function loadDataset(?string $path = null): array
    {
        $raw = @file_get_contents($path ?? self::datasetPath());
        if ($raw === false) throw new \RuntimeException('QA dataset not found');
        $d = json_decode($raw, true);
        if (!is_array($d) || ($d['environment'] ?? '') !== self::ENV || !is_array($d['profiles'] ?? null)) throw new \RuntimeException('QA dataset is malformed');
        return $d;
    }

    /** Static checks on the dataset itself (before the database is touched). @return array<int,string> problems */
    public static function validateDataset(array $d): array
    {
        $p = $d['profiles']; $bad = [];
        $c = $d['counts'] ?? [];
        if (count($p) !== ($c['total'] ?? -1)) $bad[] = 'profile count does not match counts.total';
        $f = count(array_filter($p, fn ($x) => $x['gender'] === 'FEMALE')); $m = count(array_filter($p, fn ($x) => $x['gender'] === 'MALE'));
        if ($f !== ($c['female'] ?? -1) || $m !== ($c['male'] ?? -1)) $bad[] = "gender split $f/$m does not match counts";
        foreach (['qaId', 'username', 'slug', 'permalink', 'number', 'email'] as $k) if (count(array_unique(array_column($p, $k))) !== count($p)) $bad[] = "$k is not unique";
        $nums = array_column($p, 'number'); sort($nums);
        for ($i = 1; $i < count($nums); $i++) if ($nums[$i] - $nums[$i - 1] <= 1) $bad[] = 'sequential numbers';
        foreach ($p as $x) {
            if ($x['number'] < 1 || $x['number'] > 1_000_000_000 || $x['number'] === 1) $bad[] = "{$x['qaId']}: number out of range or reserved";
            if (Creators::checkUsername($x['username'])) $bad[] = "{$x['qaId']}: invalid username";
            if ($x['country'] !== 'NG' || !in_array($x['state'], self::STATES, true)) $bad[] = "{$x['qaId']}: not a Nigerian state";
            if (!in_array($x['ageBand'], self::ADULT_BANDS, true)) $bad[] = "{$x['qaId']}: age band is not adult";
            if (Creators::containsContactDetails($x['displayName'] . ' ' . $x['bio'])) $bad[] = "{$x['qaId']}: contact details in profile";
            if (!self::isSyntheticAddress($x['email'])) $bad[] = "{$x['qaId']}: email is not a reserved test address";
            if (!in_array($x['accountType'], ['CREATOR', 'SUBSCRIBER'], true) || !in_array($x['gender'], ['FEMALE', 'MALE'], true)) $bad[] = "{$x['qaId']}: bad type/gender";
        }
        return array_values(array_unique($bad));
    }

    // ───────────────────────── seeding (INSERT-only, idempotent) ─────────────────────────

    /** @return string 24-char random password that satisfies the app's own policy */
    private static function newPassword(string $email, string $display): string
    {
        $alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!#$%*+-=?';
        do {
            $pw = '';
            for ($i = 0; $i < 24; $i++) $pw .= $alpha[random_int(0, strlen($alpha) - 1)];
        } while (Auth::checkPassword($pw, $email, $display) !== [] || !preg_match('/[a-z]/', $pw) || !preg_match('/[A-Z]/', $pw) || !preg_match('/\d/', $pw));
        return $pw;
    }

    /**
     * Dry-run by default. Reports what exists, what would be created and any conflict with REAL records; $apply = true inserts.
     * Options: apply, path (dataset), imagesDir, storageDir, credentialsPath, baseUrl, now.
     * @param array<string,mixed> $o @return array<string,mixed>
     */
    public static function seed(array $o = []): array
    {
        $db = Db::get(); $cfg = Config::get();
        $apply = (bool) ($o['apply'] ?? false);
        $ds = self::loadDataset($o['path'] ?? null);
        $imagesDir = rtrim((string) ($o['imagesDir'] ?? dirname(__DIR__) . '/qa'), '/');
        $storage = rtrim((string) ($o['storageDir'] ?? $cfg->str('STORAGE_DIR')), '/');
        $base = rtrim((string) ($o['baseUrl'] ?? $cfg->str('PUBLIC_WEB_URL')), '/');
        $rep = ['apply' => $apply, 'environment' => $cfg->str('APP_ENV'), 'baseUrl' => $base, 'datasetProblems' => self::validateDataset($ds), 'existingUsers' => 0, 'alreadySeeded' => [], 'toCreate' => [], 'conflicts' => [], 'created' => [], 'credentialsFile' => null];

        if ($rep['datasetProblems']) return $rep + ['ok' => false];
        try { $db->val('SELECT COUNT(*) FROM qa_accounts'); $db->val('SELECT isSynthetic FROM users LIMIT 1'); }
        catch (\Throwable $e) { throw new \RuntimeException('Migration 006 has not been applied. Run bin/migrate.php first.'); }
        $rep['existingUsers'] = (int) $db->val('SELECT COUNT(*) FROM users WHERE isSynthetic = 0');

        foreach ($ds['profiles'] as $p) {
            if ($db->one('SELECT userId FROM qa_accounts WHERE qaId = ?', [$p['qaId']])) { $rep['alreadySeeded'][] = $p['qaId']; continue; }
            $why = [];
            if ($db->one('SELECT id FROM users WHERE email = ?', [$p['email']])) $why[] = 'email in use';
            if ($db->one('SELECT id FROM users WHERE publicNumber = ?', [$p['number']])) $why[] = 'number in use';
            if ($db->one('SELECT id FROM creator_profiles WHERE username = ?', [$p['username']])) $why[] = 'username in use by a creator';
            if ($db->one('SELECT userId FROM qa_accounts WHERE username = ? OR slug = ? OR permalink = ?', [$p['username'], $p['slug'], $p['permalink']])) $why[] = 'username/slug in use';
            foreach (['avatar', 'banner'] as $k) if (!empty($p[$k]) && !is_file("$imagesDir/{$p[$k]}")) $why[] = "missing image {$p[$k]}";
            if ($why) $rep['conflicts'][] = ['qaId' => $p['qaId'], 'reasons' => $why]; else $rep['toCreate'][] = $p['qaId'];
        }
        $rep['ok'] = $rep['conflicts'] === [];
        if (!$apply || !$rep['ok'] || $rep['toCreate'] === []) return $rep;

        if ($storage === '') throw new \RuntimeException('STORAGE_DIR is not configured.');
        $creds = [];
        $credPath = $o['credentialsPath'] ?? null;
        if ($credPath === null) throw new \RuntimeException('credentialsPath is required to apply (the generated passwords must be stored somewhere safe).');
        if (!is_dir(dirname($credPath)) || !is_writable(dirname($credPath))) throw new \RuntimeException('credentialsPath directory is not writable.');
        $want = array_flip($rep['toCreate']);
        try {
            foreach ($ds['profiles'] as $p) {
                if (!isset($want[$p['qaId']])) continue;
                $mine = [];
                try {
                  $res = $db->tx(function () use ($db, $p, $imagesDir, $storage, &$mine, &$creds): array {
                    $now = Db::now(); $uid = Db::uuid();
                    $pw = self::newPassword($p['email'], $p['displayName']);
                    $db->insert('users', ['id' => $uid, 'email' => $p['email'], 'emailVerifiedAt' => $now, 'passwordHash' => Crypto::hashPassword($pw), 'roles' => '["SUBSCRIBER"]', 'status' => 'ACTIVE',
                        'settings' => '{}', 'createdAt' => $now, 'updatedAt' => $now, 'accountEnvironment' => self::ENV, 'isSynthetic' => 1, 'publicNumber' => $p['number']]);
                    // No ageAssuredAt and no consent records on purpose: a test persona must not pass age assurance or consent gates.
                    $db->insert('subscriber_profiles', ['id' => Db::uuid(), 'userId' => $uid, 'displayName' => $p['displayName'], 'createdAt' => $now, 'updatedAt' => $now]);
                    $owner = $uid;
                    if ($p['accountType'] === 'CREATOR') {
                        $owner = Db::uuid();
                        // DRAFT forever: never submitted, never approved, no identity record. Listing and SEO stay off.
                        $db->insert('creator_accounts', ['id' => $owner, 'userId' => $uid, 'type' => 'INDIVIDUAL', 'status' => 'DRAFT', 'createdAt' => $now, 'updatedAt' => $now]);
                        $db->insert('creator_profiles', ['id' => Db::uuid(), 'creatorAccountId' => $owner, 'username' => $p['username'], 'displayName' => $p['displayName'], 'bio' => $p['bio'],
                            'tags' => json_encode($p['tags']), 'isListed' => 0, 'followerCount' => 0, 'seoIndexable' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
                    }
                    $assets = ['avatar' => null, 'banner' => null];
                    foreach (['avatar', 'banner'] as $k) {
                        if (empty($p[$k])) continue;
                        $bytes = (string) file_get_contents("$imagesDir/{$p[$k]}");
                        if (!Media::sniffMatches('image/webp', $bytes) || hash('sha256', $bytes) !== ($p[$k . 'Sha256'] ?? '')) throw new \RuntimeException("Image integrity check failed for {$p[$k]}");
                        $key = "u/$owner/" . bin2hex(random_bytes(18)) . '.webp';
                        $path = "$storage/$key";
                        if (!is_dir(dirname($path)) && !@mkdir(dirname($path), 0700, true) && !is_dir(dirname($path))) throw new \RuntimeException('Cannot create storage directory.');
                        if (@file_put_contents($path, $bytes, LOCK_EX) === false) throw new \RuntimeException('Cannot write image.');
                        @chmod($path, 0600); $mine[] = $path;
                        $aid = Db::uuid(); $assets[$k] = $aid;
                        // The same private-media table real uploads use. For subscribers (no creator account) creatorAccountId holds the user id.
                        $db->insert('media_assets', ['id' => $aid, 'creatorAccountId' => $owner, 'contentId' => null, 'kind' => 'IMAGE', 'storageKey' => $key, 'mimeType' => 'image/webp', 'sizeBytes' => strlen($bytes),
                            'sha256' => hash('sha256', $bytes), 'sortOrder' => 0, 'processingStatus' => 'READY', 'malwareScanStatus' => 'GENERATED_BY_SEED', 'isPublicPreview' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
                    }
                    if ($assets['avatar']) {
                        $db->update('subscriber_profiles', ['avatarAssetId' => $assets['avatar']], ['userId' => $uid]);
                        if ($p['accountType'] === 'CREATOR') $db->update('creator_profiles', ['avatarAssetId' => $assets['avatar'], 'bannerAssetId' => $assets['banner']], ['creatorAccountId' => $owner]);
                    }
                    $db->insert('qa_accounts', ['userId' => $uid, 'qaId' => $p['qaId'], 'qaGroup' => self::GROUP, 'gender' => $p['gender'], 'firstName' => $p['firstName'], 'lastName' => $p['lastName'],
                        'displayName' => $p['displayName'], 'username' => $p['username'], 'slug' => $p['slug'], 'permalink' => $p['permalink'], 'country' => 'NG', 'zone' => $p['zone'], 'state' => $p['state'],
                        'city' => $p['city'], 'accountType' => $p['accountType'], 'ageBand' => $p['ageBand'], 'bio' => $p['bio'], 'tags' => json_encode($p['tags']), 'avatarAssetId' => $assets['avatar'],
                        'bannerAssetId' => $assets['banner'], 'profileComplete' => 1, 'creationStatus' => 'SEEDED', 'datasetVersion' => 1, 'createdAt' => $now, 'updatedAt' => $now]);
                    $creds[] = [$p['qaId'], $p['email'], $pw, $p['username'], $p['number'], $uid];
                    return ['qaId' => $p['qaId'], 'userId' => $uid];
                  });
                } catch (\Throwable $e) {
                    foreach ($mine as $f) @unlink($f); // this profile's rows are rolled back, so its files go too
                    throw $e;
                }
                $rep['created'][] = $res;
            }
        } catch (\Throwable $e) {
            // profiles committed before the failure stay (each is atomic); keep their credentials so nothing is orphaned
            self::writeCredentials($credPath, $creds, true);
            throw $e;
        }
        self::writeCredentials($credPath, $creds, false);
        $rep['credentialsFile'] = $credPath;
        Audit::safe(['action' => 'qa.seed', 'resourceType' => 'qa_accounts', 'outcome' => 'SUCCESS', 'metadata' => ['created' => count($rep['created']), 'alreadySeeded' => count($rep['alreadySeeded']), 'environment' => $cfg->str('APP_ENV')]]);
        return $rep;
    }

    /** Admin-only credential report: file mode 0600, outside the web root, never logged, never in the database. @param array<int,array<int,mixed>> $rows */
    private static function writeCredentials(string $path, array $rows, bool $partial): void
    {
        if ($rows === []) return;
        $fh = fopen($path, 'xb');
        if (!$fh) throw new \RuntimeException('Credential file already exists or cannot be created: ' . $path);
        @chmod($path, 0600);
        fputcsv($fh, ['qaId', 'email', 'temporaryPassword', 'username', 'publicNumber', 'userId']);
        foreach ($rows as $r) fputcsv($fh, $r);
        fclose($fh);
        if ($partial) error_log('QA seed failed part-way; credentials for the accounts that were created are in ' . $path);
    }

    // ───────────────────────── admin: read ─────────────────────────

    /** @return array<string,mixed> */
    public static function stats(): array
    {
        $db = Db::get();
        $group = fn (string $sql) => array_column($db->all($sql), 'n', 'k');
        return [
            'label' => 'SYNTHETIC QA', 'environment' => self::ENV,
            'total' => (int) $db->val('SELECT COUNT(*) FROM qa_accounts'),
            'female' => (int) $db->val("SELECT COUNT(*) FROM qa_accounts WHERE gender = 'FEMALE'"),
            'male' => (int) $db->val("SELECT COUNT(*) FROM qa_accounts WHERE gender = 'MALE'"),
            'byZone' => $group('SELECT zone AS k, COUNT(*) AS n FROM qa_accounts GROUP BY zone ORDER BY zone'),
            'byState' => $group('SELECT state AS k, COUNT(*) AS n FROM qa_accounts GROUP BY state ORDER BY state'),
            'byType' => $group('SELECT accountType AS k, COUNT(*) AS n FROM qa_accounts GROUP BY accountType'),
            'byCreationStatus' => $group('SELECT creationStatus AS k, COUNT(*) AS n FROM qa_accounts GROUP BY creationStatus'),
            'byAccountStatus' => $group('SELECT u.status AS k, COUNT(*) AS n FROM qa_accounts q JOIN users u ON u.id = q.userId GROUP BY u.status'),
            'profilesComplete' => (int) $db->val('SELECT COUNT(*) FROM qa_accounts WHERE profileComplete = 1'),
            'genuineUsers' => self::genuineUserCount(),
            'syntheticUsers' => (int) $db->val('SELECT COUNT(*) FROM users WHERE isSynthetic = 1'),
        ];
    }

    public const SEED_PHRASE = 'CREATE QA ACCOUNTS';

    /** Admin "Create QA accounts" button. Same insert-only seed as the CLI; the owner must confirm a backup exists. @return array<string,mixed> */
    public static function seedFromAdmin(Auth $a, Request $req): array
    {
        if (($req->body['confirmBackup'] ?? false) !== true) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Confirm that a database backup has been taken.');
        if (($req->body['confirm'] ?? '') !== self::SEED_PHRASE) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Type ' . self::SEED_PHRASE . ' to confirm.');
        $dir = Config::dir();
        $file = $dir . '/qa-credentials-' . gmdate('Ymd-His') . '.csv';
        $rep = self::seed(['apply' => true, 'credentialsPath' => $file]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'qa.seed', 'resourceType' => 'qa_accounts', 'metadata' => ['created' => count($rep['created']), 'conflicts' => count($rep['conflicts'])]]);
        return ['ok' => (bool) ($rep['ok'] ?? false), 'created' => count($rep['created']), 'alreadySeeded' => count($rep['alreadySeeded']), 'conflicts' => $rep['conflicts'], 'credentialsFile' => $rep['credentialsFile'] ? basename((string) $rep['credentialsFile']) : null, 'credentialsFolder' => $rep['credentialsFile'] ? 'zprivate-app-config on the server (cPanel File Manager)' : null];
    }

    private static function like(string $s): string { return '%' . strtr($s, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%'; }

    /** @param array<string,string> $f @return array<string,mixed> */
    public static function listAccounts(array $f, int $page = 1, int $size = 25): array
    {
        $where = ['u.isSynthetic = 1']; $p = [];
        if (($f['q'] ?? '') !== '') {
            $where[] = "(q.qaId LIKE ? ESCAPE '!' OR q.username LIKE ? ESCAPE '!' OR q.displayName LIKE ? ESCAPE '!' OR q.firstName LIKE ? ESCAPE '!' OR q.lastName LIKE ? ESCAPE '!' OR q.city LIKE ? ESCAPE '!' OR q.state LIKE ? ESCAPE '!')";
            for ($i = 0; $i < 7; $i++) $p[] = self::like(mb_substr($f['q'], 0, 60));
        }
        foreach (['gender' => 'q.gender', 'zone' => 'q.zone', 'state' => 'q.state', 'type' => 'q.accountType', 'status' => 'u.status', 'creationStatus' => 'q.creationStatus'] as $k => $col) {
            if (($f[$k] ?? '') !== '') { $where[] = "$col = ?"; $p[] = $f[$k]; }
        }
        $w = implode(' AND ', $where);
        $db = Db::get();
        $total = (int) $db->val("SELECT COUNT(*) FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE $w", $p);
        $size = max(1, min(100, $size)); $page = max(1, $page);
        $rows = $db->all("SELECT q.*, u.status AS accountStatus, u.publicNumber, u.email, u.createdAt AS userCreatedAt FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE $w ORDER BY q.qaId ASC LIMIT $size OFFSET " . (($page - 1) * $size), $p);
        return ['total' => $total, 'page' => $page, 'pageSize' => $size, 'items' => array_map([self::class, 'row'], $rows)];
    }

    /** @param array<string,mixed> $r @return array<string,mixed> */
    private static function row(array $r): array
    {
        return ['userId' => $r['userId'], 'qaId' => $r['qaId'], 'label' => 'SYNTHETIC QA', 'publicNumber' => (int) $r['publicNumber'], 'gender' => $r['gender'], 'firstName' => $r['firstName'], 'lastName' => $r['lastName'],
            'displayName' => $r['displayName'], 'username' => $r['username'], 'slug' => $r['slug'], 'permalink' => $r['permalink'], 'numericPermalink' => '/u/' . $r['publicNumber'], 'samplePath' => '/samples/' . $r['slug'] . '/', 'zone' => $r['zone'], 'state' => $r['state'],
            'city' => $r['city'], 'accountType' => $r['accountType'], 'ageBand' => $r['ageBand'], 'bio' => $r['bio'], 'tags' => json_decode((string) $r['tags'], true), 'email' => $r['email'],
            'accountStatus' => $r['accountStatus'], 'creationStatus' => $r['creationStatus'], 'profileComplete' => (bool) $r['profileComplete'], 'createdAt' => $r['userCreatedAt'],
            'avatarUrl' => $r['avatarAssetId'] ? '/api/v1/admin/qa/accounts/' . $r['userId'] . '/image/avatar' : null, 'bannerUrl' => $r['bannerAssetId'] ? '/api/v1/admin/qa/accounts/' . $r['userId'] . '/image/banner' : null];
    }

    /** @return array<string,mixed> */
    public static function find(string $key): array
    {
        $db = Db::get();
        $by = match (true) {
            (bool) preg_match('/^ZP-QA-\d{4}$/i', $key) => ['q.qaId = ?', strtoupper($key)],
            (bool) preg_match('/^[0-9a-f-]{36}$/', $key) => ['q.userId = ?', $key],
            ctype_digit($key) => ['u.publicNumber = ?', (int) $key],
            default => ['q.username = ?', mb_strtolower($key)],
        };
        $r = $db->one("SELECT q.*, u.status AS accountStatus, u.publicNumber, u.email, u.createdAt AS userCreatedAt FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE u.isSynthetic = 1 AND {$by[0]}", [$by[1]]);
        return self::row($r ?? throw new ApiError(404, 'NOT_FOUND', 'Synthetic account not found.'));
    }

    /** @return array{0:string,1:string} [bytes, mime] */
    public static function image(string $userId, string $kind): array
    {
        $col = $kind === 'banner' ? 'bannerAssetId' : 'avatarAssetId';
        $a = Db::get()->one("SELECT $col AS a FROM qa_accounts WHERE userId = ?", [$userId]);
        if (!$a || !$a['a']) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
        return Media::readBytes((string) $a['a']);
    }

    // ───────────────────────── admin: change (only ever on synthetic rows) ─────────────────────────

    /** @return array<string,mixed> the synthetic user row; throws if the target is not synthetic */
    private static function target(string $userId): array
    {
        return Db::get()->one('SELECT u.id, u.status, u.isSynthetic, q.qaId FROM users u JOIN qa_accounts q ON q.userId = u.id WHERE u.id = ? AND u.isSynthetic = 1 AND u.accountEnvironment = ?', [$userId, self::ENV])
            ?? throw new ApiError(404, 'NOT_FOUND', 'Synthetic account not found.');
    }

    /** @return array<string,mixed> */
    public static function edit(Auth $a, string $userId, Request $q): array
    {
        $t = self::target($userId); $db = Db::get();
        $set = []; $now = Db::now();
        if (isset($q->body['displayName'])) $set['displayName'] = trim((string) $q->str('displayName', 2, 60));
        if (isset($q->body['bio'])) $set['bio'] = trim((string) $q->str('bio', 0, 2000, false));
        if (isset($q->body['city'])) $set['city'] = trim((string) $q->str('city', 2, 60));
        if (isset($q->body['state'])) $set['state'] = (string) $q->enum('state', self::STATES);
        if (isset($q->body['tags'])) {
            $tags = [];
            foreach ((array) $q->body['tags'] as $x) if (is_string($x) && trim($x) !== '') $tags[mb_strtolower(trim($x))] = true;
            $set['tags'] = json_encode(array_slice(array_keys($tags), 0, 8));
        }
        if (!$set) throw new ApiError(400, 'NOTHING_TO_CHANGE', 'Nothing to change.');
        if (Creators::containsContactDetails(($set['bio'] ?? '') . ' ' . ($set['displayName'] ?? '')))
            throw new ApiError(400, 'CONTACT_DETAILS_NOT_ALLOWED', 'Keep emails and phone numbers out of profiles.');
        if (isset($set['state'])) { $zone = self::zoneOf($set['state']); $set['zone'] = $zone; }
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'qa.edit', 'resourceType' => 'qa_account', 'resourceId' => $userId, 'metadata' => ['qaId' => $t['qaId'], 'fields' => array_keys($set)]]);
        $db->tx(function () use ($db, $userId, $set, $now): void {
            $db->update('qa_accounts', $set + ['updatedAt' => $now], ['userId' => $userId]);
            if (isset($set['displayName'])) $db->update('subscriber_profiles', ['displayName' => $set['displayName'], 'updatedAt' => $now], ['userId' => $userId]);
            $cp = array_intersect_key($set, ['displayName' => 1, 'bio' => 1, 'tags' => 1]);
            if ($cp) $db->exec('UPDATE creator_profiles SET ' . implode(',', array_map(fn ($c) => "$c = ?", array_keys($cp))) . ', updatedAt = ? WHERE creatorAccountId = (SELECT id FROM creator_accounts WHERE userId = ?)', [...array_values($cp), $now, $userId]);
            $row = $db->one('SELECT displayName, bio, city, state, tags, avatarAssetId FROM qa_accounts WHERE userId = ?', [$userId]);
            $complete = mb_strlen((string) $row['displayName']) >= 2 && mb_strlen((string) $row['bio']) >= 20 && $row['city'] && $row['state'] && count((array) json_decode((string) $row['tags'], true)) >= 1 && $row['avatarAssetId'];
            $db->update('qa_accounts', ['profileComplete' => $complete ? 1 : 0], ['userId' => $userId]);
        });
        return self::find($userId);
    }

    private static function zoneOf(string $state): string
    {
        foreach ([['South West', ['Lagos', 'Ogun', 'Oyo', 'Osun', 'Ondo', 'Ekiti']], ['North Central', ['FCT', 'Kwara', 'Kogi', 'Niger', 'Plateau', 'Benue', 'Nasarawa']],
            ['South East', ['Enugu', 'Anambra', 'Imo', 'Abia', 'Ebonyi']], ['South South', ['Rivers', 'Delta', 'Edo', 'Akwa Ibom', 'Cross River', 'Bayelsa']],
            ['North West', ['Kano', 'Kaduna', 'Katsina', 'Sokoto', 'Zamfara', 'Kebbi', 'Jigawa']], ['North East', ['Borno', 'Adamawa', 'Bauchi', 'Gombe', 'Yobe', 'Taraba']]] as [$z, $ss])
            if (in_array($state, $ss, true)) return $z;
        throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown state.', ['field' => 'state']);
    }

    /** @return array<string,mixed> */
    public static function setActive(Auth $a, string $userId, bool $active): array
    {
        $t = self::target($userId);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => $active ? 'qa.reactivate' : 'qa.deactivate', 'resourceType' => 'qa_account', 'resourceId' => $userId, 'metadata' => ['qaId' => $t['qaId']]]);
        Db::get()->update('users', ['status' => $active ? 'ACTIVE' : 'SUSPENDED', 'updatedAt' => Db::now()], ['id' => $userId]);
        Db::get()->update('qa_accounts', ['creationStatus' => $active ? 'SEEDED' : 'DEACTIVATED', 'updatedAt' => Db::now()], ['userId' => $userId]);
        if (!$active) Auth::revokeAll($userId);
        return self::find($userId);
    }

    /** Hard delete of a synthetic account and everything the seeder created for it. Refuses if the account has ANY commercial activity. @return array<string,string> */
    public static function delete(Auth $a, string $userId, string $confirm): array
    {
        $t = self::target($userId); $db = Db::get();
        if (!hash_equals($t['qaId'], strtoupper(trim($confirm)))) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Type the account\'s QA ID to confirm deletion.');
        foreach ([['subscriptions', 'subscriberId'], ['purchases', 'buyerId'], ['payments', 'userId'], ['entitlements', 'userId'], ['follows', 'followerId']] as [$tbl, $col])
            if ((int) $db->val("SELECT COUNT(*) FROM $tbl WHERE $col = ?", [$userId]) > 0) throw new ApiError(409, 'HAS_ACTIVITY', "This account has records in $tbl and cannot be deleted. Deactivate it instead.");
        $acct = $db->one('SELECT id FROM creator_accounts WHERE userId = ?', [$userId]);
        if ($acct && (int) $db->val('SELECT COUNT(*) FROM content WHERE creatorAccountId = ?', [$acct['id']]) > 0) throw new ApiError(409, 'HAS_ACTIVITY', 'This account has content and cannot be deleted. Deactivate it instead.');
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'qa.delete', 'resourceType' => 'qa_account', 'resourceId' => $userId, 'metadata' => ['qaId' => $t['qaId']]]);
        $owners = array_filter([$userId, $acct['id'] ?? null]);
        $files = [];
        foreach ($owners as $o) foreach ($db->all('SELECT storageKey FROM media_assets WHERE creatorAccountId = ?', [$o]) as $m) $files[] = $m['storageKey'];
        $db->tx(function () use ($db, $userId, $acct, $owners): void {
            foreach ($owners as $o) $db->exec('DELETE FROM media_assets WHERE creatorAccountId = ?', [$o]);
            if ($acct) { $db->exec('DELETE FROM creator_categories WHERE creatorProfileId IN (SELECT id FROM creator_profiles WHERE creatorAccountId = ?)', [$acct['id']]); $db->exec('DELETE FROM creator_profiles WHERE creatorAccountId = ?', [$acct['id']]); $db->exec('DELETE FROM creator_accounts WHERE id = ?', [$acct['id']]); }
            foreach (['sessions', 'auth_tokens', 'subscriber_profiles'] as $tbl) $db->exec("DELETE FROM $tbl WHERE userId = ?", [$userId]);
            $db->exec('DELETE FROM qa_accounts WHERE userId = ?', [$userId]);
            $db->exec('DELETE FROM users WHERE id = ? AND isSynthetic = 1', [$userId]);
        });
        $root = rtrim(Config::get()->str('STORAGE_DIR'), '/');
        foreach ($files as $k) if (preg_match('#^u/[0-9a-f-]{36}/[0-9a-f]{36}\.[a-z0-9]{2,4}$#', $k)) @unlink("$root/$k");
        return ['status' => 'deleted', 'qaId' => $t['qaId']];
    }

    /** @param array<int,string> $ids @return array<int,array<string,mixed>> per-item results; one failure never stops the rest */
    public static function bulk(Auth $a, string $action, array $ids, ?string $confirm): array
    {
        if (count($ids) < 1 || count($ids) > 200) throw new ApiError(400, 'VALIDATION_FAILED', 'Choose between 1 and 200 accounts.', ['field' => 'ids']);
        if ($action === 'delete' && $confirm !== self::DELETE_PHRASE) throw new ApiError(400, 'CONFIRMATION_REQUIRED', 'Type ' . self::DELETE_PHRASE . ' to confirm a bulk delete.');
        $out = [];
        foreach (array_values(array_unique($ids)) as $id) {
            try {
                $acct = self::find((string) $id); $uid = (string) $acct['userId'];
                match ($action) { 'deactivate' => self::setActive($a, $uid, false), 'reactivate' => self::setActive($a, $uid, true), 'delete' => self::delete($a, $uid, (string) $acct['qaId']),
                    default => throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown action.') };
                $out[] = ['id' => $id, 'ok' => true];
            } catch (ApiError $e) { $out[] = ['id' => $id, 'ok' => false, 'error' => $e->errCode]; }
        }
        return $out;
    }

    // ───────────────────────── CSV export ─────────────────────────

    /** Spreadsheet formula injection guard: a cell starting with = + - @ gets a leading apostrophe. */
    private static function cell(mixed $v): string
    {
        $s = (string) $v;
        return $s !== '' && strpos("=+-@\t\r", $s[0]) !== false ? "'" . $s : $s;
    }

    public static function exportCsv(): string
    {
        $base = rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/');
        $fh = fopen('php://temp', 'w+');
        fputcsv($fh, ['QA ID', 'Label', 'Gender', 'Fictional Name', 'Display Name', 'Username', 'Slug', 'Nigerian Location', 'Zone', 'Unique Number', 'Profile URL', 'Numeric URL', 'Account Type', 'Age Band', 'Account Status', 'Creation Status', 'Profile Complete', 'Test Email', 'Created At']);
        foreach (Db::get()->all('SELECT q.*, u.status AS accountStatus, u.publicNumber, u.email, u.createdAt AS userCreatedAt FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE u.isSynthetic = 1 ORDER BY q.qaId ASC') as $r) {
            fputcsv($fh, array_map([self::class, 'cell'], [$r['qaId'], 'SYNTHETIC QA', $r['gender'], $r['firstName'] . ' ' . $r['lastName'], $r['displayName'], $r['username'], $r['slug'], $r['city'] . ', ' . $r['state'],
                $r['zone'], $r['publicNumber'], $base . $r['permalink'], $base . '/u/' . $r['publicNumber'], $r['accountType'], $r['ageBand'], $r['accountStatus'], $r['creationStatus'], $r['profileComplete'] ? 'YES' : 'NO', $r['email'], $r['userCreatedAt']]));
        }
        rewind($fh);
        return (string) stream_get_contents($fh);
    }

    // ───────────────────────── validation (run after seeding, in any environment) ─────────────────────────

    /**
     * Read-only. Checks the SEEDED STATE against the brief. $opts: counts [total,female,male], credentialsFile (verifies every test password hashes correctly).
     * @param array<string,mixed> $opts @return array<int,array{name:string,pass:bool,detail:string}>
     */
    public static function validate(array $opts = []): array
    {
        $db = Db::get(); $out = [];
        $add = function (string $name, bool $pass, string $detail = '') use (&$out): void { $out[] = ['name' => $name, 'pass' => $pass, 'detail' => $detail]; };
        $cnt = fn (string $sql, array $p = []): int => (int) $db->val($sql, $p);
        $c = $opts['counts'] ?? ['total' => 105, 'female' => 80, 'male' => 25];
        $total = $cnt('SELECT COUNT(*) FROM qa_accounts');
        $add("Exactly {$c['total']} accounts exist", $total === $c['total'], "found $total");
        $f = $cnt("SELECT COUNT(*) FROM qa_accounts WHERE gender = 'FEMALE'"); $m = $cnt("SELECT COUNT(*) FROM qa_accounts WHERE gender = 'MALE'");
        $add("Exactly {$c['female']} are female", $f === $c['female'], "found $f"); $add("Exactly {$c['male']} are male", $m === $c['male'], "found $m");
        $add('Every account is tagged synthetic (isSynthetic=1, accountEnvironment=SYNTHETIC_QA, reserved test email)',
            $cnt('SELECT COUNT(*) FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE u.isSynthetic = 1 AND u.accountEnvironment = ?', [self::ENV]) === $total
            && $cnt("SELECT COUNT(*) FROM qa_accounts q JOIN users u ON u.id = q.userId WHERE u.email LIKE 'qa-user-%@example.com'") === $total, '');
        $add('No synthetic flag is set on any account outside qa_accounts', $cnt('SELECT COUNT(*) FROM users u LEFT JOIN qa_accounts q ON q.userId = u.id WHERE (u.isSynthetic = 1 OR u.accountEnvironment <> ?) AND q.userId IS NULL', ['PRODUCTION']) === 0, '');
        $add('All accounts are Nigerian (country NG, known state and zone)', $cnt("SELECT COUNT(*) FROM qa_accounts WHERE country = 'NG'") === $total && $cnt('SELECT COUNT(*) FROM qa_accounts WHERE zone = \'\' OR state = \'\' OR city = \'\'') === 0, '');
        $add('All profiles represent adults (adult age band, 18+)', $cnt("SELECT COUNT(*) FROM qa_accounts WHERE ageBand IN ('18-24','25-34','35-44','45-54','55+')") === $total, '');
        foreach (['username' => 'username', 'slug' => 'slug', 'permalink' => 'permalink', 'qaId' => 'QA ID'] as $col => $label)
            $add("Every $label is unique", $cnt("SELECT COUNT(DISTINCT $col) FROM qa_accounts") === $total, '');
        $add('Every numerical identifier is unique', $cnt('SELECT COUNT(DISTINCT u.publicNumber) FROM users u JOIN qa_accounts q ON q.userId = u.id WHERE u.publicNumber IS NOT NULL') === $total, '');
        $add('Every numerical identifier is between 1 and 1,000,000,000', $cnt('SELECT COUNT(*) FROM users u JOIN qa_accounts q ON q.userId = u.id WHERE u.publicNumber BETWEEN 1 AND 1000000000') === $total, '');
        $add('Numbers show no sequential pattern', (function () use ($db): bool { $n = array_map('intval', array_column($db->all('SELECT u.publicNumber AS n FROM users u JOIN qa_accounts q ON q.userId = u.id ORDER BY u.publicNumber'), 'n')); for ($i = 1; $i < count($n); $i++) if ($n[$i] - $n[$i - 1] <= 1) return false; return true; })(), '');
        // every profile resolves through the application (by username and by number), for staff; and 404s for the public
        $staff = new Auth('validator', 'validator@local', ['SUPER_ADMIN'], 'validator', true, null, '');
        $bad = 0; $hidden = 0;
        foreach ($db->all('SELECT q.username, u.publicNumber FROM qa_accounts q JOIN users u ON u.id = q.userId') as $r) {
            try { if (!self::viewable($r['username'], $staff) || !self::viewable((string) $r['publicNumber'], $staff)) $bad++; } catch (\Throwable) { $bad++; }
            try { self::viewable($r['username'], null); $hidden++; } catch (ApiError $e) { if ($e->status !== 404) $hidden++; }
        }
        $add('Every profile URL resolves for staff (by username and by number)', $bad === 0, "$bad failed");
        $add('No profile URL is visible to the public (404 for visitors)', $hidden === 0, "$hidden leaked");
        $imgBad = 0;
        foreach ($db->all('SELECT userId, avatarAssetId, bannerAssetId, accountType FROM qa_accounts') as $r) {
            try { [$b, $mime] = self::image($r['userId'], 'avatar'); if ($mime !== 'image/webp' || !Media::sniffMatches($mime, $b)) $imgBad++; } catch (\Throwable) { $imgBad++; }
            if ($r['accountType'] === 'CREATOR') { try { [$b, $mime] = self::image($r['userId'], 'banner'); if (!Media::sniffMatches($mime, $b)) $imgBad++; } catch (\Throwable) { $imgBad++; } }
        }
        $add('Every profile image (and creator cover) loads through the media store', $imgBad === 0, "$imgBad failed");
        if (!empty($opts['credentialsFile']) && is_file($opts['credentialsFile'])) {
            $fh = fopen($opts['credentialsFile'], 'rb'); fgetcsv($fh); $okc = 0; $nc = 0;
            while (($r = fgetcsv($fh)) !== false) { $nc++; $u = $db->one('SELECT passwordHash, status, emailVerifiedAt FROM users WHERE email = ?', [$r[1]]); if ($u && $u['status'] === 'ACTIVE' && $u['emailVerifiedAt'] !== null && Crypto::verifyPassword($r[2], $u['passwordHash'])) $okc++; }
            fclose($fh);
            $add('Every account in the credential report authenticates (hash verifies, ACTIVE, email marked verified)', $nc > 0 && $okc === $nc, "$okc of $nc");
        }
        $add('No payment, subscription, purchase, entitlement or payout exists for any synthetic account', array_sum(array_map(fn ($q) => $cnt($q), [
            'SELECT COUNT(*) FROM payments WHERE userId IN (SELECT userId FROM qa_accounts)', 'SELECT COUNT(*) FROM subscriptions WHERE subscriberId IN (SELECT userId FROM qa_accounts)',
            'SELECT COUNT(*) FROM purchases WHERE buyerId IN (SELECT userId FROM qa_accounts)', 'SELECT COUNT(*) FROM entitlements WHERE userId IN (SELECT userId FROM qa_accounts)',
            'SELECT COUNT(*) FROM payouts WHERE requestedById IN (SELECT userId FROM qa_accounts)'])) === 0, '');
        $add('No fake followers, content or messages for synthetic accounts', $cnt('SELECT COUNT(*) FROM follows WHERE followerId IN (SELECT userId FROM qa_accounts) OR creatorAccountId IN (SELECT id FROM creator_accounts WHERE userId IN (SELECT userId FROM qa_accounts))') === 0
            && $cnt('SELECT COUNT(*) FROM content WHERE creatorAccountId IN (SELECT id FROM creator_accounts WHERE userId IN (SELECT userId FROM qa_accounts))') === 0, '');
        $gates = $cnt('SELECT COUNT(*) FROM subscriber_profiles WHERE userId IN (SELECT userId FROM qa_accounts) AND ageAssuredAt IS NOT NULL')
            + $cnt('SELECT COUNT(*) FROM consent_records WHERE subjectUserId IN (SELECT userId FROM qa_accounts)') + $cnt('SELECT COUNT(*) FROM private_identities WHERE userId IN (SELECT userId FROM qa_accounts)')
            + $cnt('SELECT COUNT(*) FROM verification_records WHERE userId IN (SELECT userId FROM qa_accounts)') + $cnt("SELECT COUNT(*) FROM creator_accounts WHERE userId IN (SELECT userId FROM qa_accounts) AND status <> 'DRAFT'")
            + $cnt("SELECT COUNT(*) FROM users WHERE id IN (SELECT userId FROM qa_accounts) AND roles <> '[\"SUBSCRIBER\"]'")
            + $cnt('SELECT COUNT(*) FROM creator_profiles WHERE (isListed = 1 OR seoIndexable = 1) AND creatorAccountId IN (SELECT id FROM creator_accounts WHERE userId IN (SELECT userId FROM qa_accounts))');
        $add('No activation gate, age assurance, consent, identity verification or creator approval was bypassed (no age/consent/identity records, creators still DRAFT, unlisted, no extra roles)', $gates === 0, "$gates violations");
        $add('Synthetic accounts are excluded from genuine-user counts', self::genuineUserCount() === $cnt('SELECT COUNT(*) FROM users') - $cnt('SELECT COUNT(*) FROM users WHERE isSynthetic = 1') && self::genuineUserCount() === $cnt('SELECT COUNT(*) FROM users WHERE isSynthetic = 0'), 'genuine users: ' . self::genuineUserCount());
        $add('No existing real account carries a synthetic marker or a QA number (only the owner may hold number 1)', $cnt('SELECT COUNT(*) FROM users WHERE isSynthetic = 0 AND (accountEnvironment <> ? OR (publicNumber IS NOT NULL AND publicNumber <> 1))', ['PRODUCTION']) === 0, '');
        return $out;
    }

    /** Assign the reserved number 1 to the real owner account. Only ever sets a NULL column on a non-synthetic SUPER_ADMIN; never changes anything else. @return array<string,mixed> */
    public static function assignOwnerNumber(string $email): array
    {
        $db = Db::get();
        $u = $db->one('SELECT id, roles, isSynthetic, publicNumber FROM users WHERE email = ?', [Auth::normaliseEmail($email)]) ?? throw new \RuntimeException('No user with that email.');
        if ((int) $u['isSynthetic'] === 1) throw new \RuntimeException('Refusing: that is a synthetic account.');
        if (!in_array('SUPER_ADMIN', (array) json_decode((string) $u['roles'], true), true)) throw new \RuntimeException('Refusing: only the owner (SUPER_ADMIN) can hold number 1.');
        if ($u['publicNumber'] !== null) return ['status' => 'unchanged', 'publicNumber' => (int) $u['publicNumber']];
        if ($db->one('SELECT id FROM users WHERE publicNumber = 1')) throw new \RuntimeException('Number 1 is already assigned.');
        $db->exec('UPDATE users SET publicNumber = 1 WHERE id = ? AND publicNumber IS NULL AND isSynthetic = 0', [$u['id']]);
        Audit::safe(['action' => 'qa.owner_number_assigned', 'resourceType' => 'user', 'resourceId' => $u['id'], 'metadata' => ['publicNumber' => 1]]);
        return ['status' => 'assigned', 'publicNumber' => 1];
    }
}
