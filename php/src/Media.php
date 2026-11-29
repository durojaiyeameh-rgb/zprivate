<?php
declare(strict_types=1);
namespace Zg;

/**
 * Private media: bytes live OUTSIDE the web root (STORAGE_DIR) under unguessable creator-scoped keys and only leave through
 * Content::authoriseMedia + a signed, user-bound, 300 s URL that is re-checked on use. There is no public bucket.
 */
final class Media
{
    private const SESSION_TTL_MS = 30 * 60_000;
    private const URL_TTL_S = 300;
    public const ALLOWED = [
        'image/jpeg' => ['IMAGE', 'jpg'], 'image/png' => ['IMAGE', 'png'], 'image/webp' => ['IMAGE', 'webp'],
        'audio/mpeg' => ['AUDIO', 'mp3'], 'audio/mp4' => ['AUDIO', 'm4a'], 'video/mp4' => ['VIDEO', 'mp4'],
    ];

    public static function sniffMatches(string $mime, string $b): bool
    {
        if (strlen($b) < 12) return false;
        return match ($mime) {
            'image/jpeg' => str_starts_with($b, "\xFF\xD8\xFF"),
            'image/png' => str_starts_with($b, "\x89PNG\r\n\x1A\n"),
            'image/webp' => substr($b, 0, 4) === 'RIFF' && substr($b, 8, 4) === 'WEBP',
            'audio/mpeg' => str_starts_with($b, 'ID3') || (ord($b[0]) === 0xFF && (ord($b[1]) & 0xE0) === 0xE0),
            'audio/mp4', 'video/mp4' => substr($b, 4, 4) === 'ftyp',
            default => false,
        };
    }

    private static function root(): string
    {
        $d = Config::get()->str('STORAGE_DIR');
        if ($d === '') throw new ApiError(503, 'STORAGE_NOT_CONFIGURED', 'Uploads are not available yet.');
        return rtrim($d, '/');
    }
    private static function path(string $key): string
    {
        if (!preg_match('#^u/[0-9a-f-]{36}/[0-9a-f]{36}\.[a-z0-9]{2,4}$#', $key)) throw new \LogicException('Unsafe storage key');
        return self::root() . '/' . $key;
    }

    /** @return array<string,mixed> */
    public static function startUpload(Auth $a, Request $q): array
    {
        $acct = Tiers::approvedCreator($a->userId, 'Only approved creators can upload.');
        $c = Config::get();
        self::root();
        $mime = (string) $q->str('mimeType', 3, 40);
        if (!isset(self::ALLOWED[$mime])) throw new ApiError(400, 'UNSUPPORTED_TYPE', 'That file type is not supported.');
        $size = $q->int('sizeBytes', 1, PHP_INT_MAX);
        if ($size > $c->int('MAX_UPLOAD_BYTES')) throw new ApiError(413, 'TOO_LARGE', 'Files can be up to ' . intdiv($c->int('MAX_UPLOAD_BYTES'), 1_048_576) . ' MB.');
        $contentId = $q->str('contentId', 36, 36, false);
        $db = Db::get();
        if ($contentId) { $ct = $db->one('SELECT creatorAccountId FROM content WHERE id = ?', [$contentId]); if (!$ct || $ct['creatorAccountId'] !== $acct['id']) throw new ApiError(404, 'NOT_FOUND', 'Content not found.'); }
        $key = "u/{$acct['id']}/" . bin2hex(random_bytes(18)) . '.' . self::ALLOWED[$mime][1]; // the client never chooses any part of it
        $id = Db::uuid(); $exp = Db::now((int) (microtime(true) * 1000) + self::SESSION_TTL_MS);
        $db->insert('upload_sessions', ['id' => $id, 'creatorAccountId' => $acct['id'], 'contentId' => $contentId, 'status' => 'OPEN', 'declaredMime' => $mime, 'declaredSize' => $size, 'storageKey' => $key, 'expiresAt' => $exp, 'createdAt' => Db::now()]);
        return ['uploadId' => $id, 'expiresAt' => $exp];
    }

    /** @return array<string,string> */
    public static function completeUpload(Auth $a, string $uploadId, string $body): array
    {
        $acct = Tiers::approvedCreator($a->userId, 'Only approved creators can upload.');
        $c = Config::get(); $db = Db::get();
        $s = $db->one('SELECT * FROM upload_sessions WHERE id = ?', [$uploadId]);
        if (!$s || $s['creatorAccountId'] !== $acct['id']) throw new ApiError(404, 'NOT_FOUND', 'Upload not found.');
        if ($s['status'] !== 'OPEN' || Db::ts($s['expiresAt']) <= (int) (microtime(true) * 1000)) throw new ApiError(409, 'UPLOAD_CLOSED', 'This upload has expired. Start again.');
        if ($body === '') throw new ApiError(400, 'EMPTY_UPLOAD', 'No file received.');
        if (strlen($body) > (int) $s['declaredSize']) throw new ApiError(413, 'TOO_LARGE', 'The file is larger than declared.');
        if (!self::sniffMatches($s['declaredMime'], $body)) throw new ApiError(400, 'CONTENT_MISMATCH', 'The file does not match its declared type.');
        $claim = $db->exec("UPDATE upload_sessions SET status = 'COMPLETED', completedAt = ? WHERE id = ? AND status = 'OPEN'", [Db::now(), $s['id']]);
        if ($claim !== 1) throw new ApiError(409, 'UPLOAD_CLOSED', 'This upload was already completed.');
        $p = self::path($s['storageKey']);
        if (!is_dir(dirname($p)) && !@mkdir(dirname($p), 0700, true) && !is_dir(dirname($p))) throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Storage is unavailable.');
        if (@file_put_contents($p, $body, LOCK_EX) === false) throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Storage is unavailable.');
        @chmod($p, 0600);
        $skip = $c->str('MEDIA_SCAN_MODE') === 'skip' && !$c->isProd();
        $id = Db::uuid(); $now = Db::now();
        // Fail closed: without a scanner marking it clean, an asset stays UPLOADED and cannot be published.
        $db->insert('media_assets', ['id' => $id, 'creatorAccountId' => $acct['id'], 'contentId' => $s['contentId'], 'kind' => self::ALLOWED[$s['declaredMime']][0], 'storageKey' => $s['storageKey'], 'mimeType' => $s['declaredMime'],
            'sizeBytes' => strlen($body), 'sha256' => hash('sha256', $body), 'sortOrder' => 0, 'processingStatus' => $skip ? 'READY' : 'UPLOADED', 'malwareScanStatus' => $skip ? 'SKIPPED_DEV' : 'PENDING', 'isPublicPreview' => 0, 'createdAt' => $now, 'updatedAt' => $now]);
        Audit::record(['actorUserId' => $a->userId, 'action' => 'media.uploaded', 'resourceType' => 'media_asset', 'resourceId' => $id, 'metadata' => ['kind' => self::ALLOWED[$s['declaredMime']][0], 'size' => strlen($body)]]);
        $status = $skip ? 'READY' : 'UPLOADED';
        if (!$skip && Scanner::status()['available']) { self::scanAsset($id); $status = (string) $db->val('SELECT processingStatus FROM media_assets WHERE id = ?', [$id]); }
        return ['assetId' => $id, 'status' => $status];
    }

    /** Kept for callers that only need to know whether a scanner binary exists. */
    public static function scannerBin(): string { return Scanner::binPath(); }

    private const MAX_SCAN_ATTEMPTS = 5;

    /**
     * Scan one quarantined asset. CLEAN → validate/re-encode → READY. INFECTED → QUARANTINED and the bytes are securely deleted.
     * Anything else (scanner down, stale signatures, unknown answer) leaves it UPLOADED, and after repeated failures SCAN_FAILED. Never public in any of those.
     * @return string CLEAN|INFECTED|ERROR
     */
    public static function scanAsset(string $assetId): string
    {
        $db = Db::get();
        $m = $db->one("SELECT id, storageKey, mimeType, sha256, scanAttempts FROM media_assets WHERE id = ? AND processingStatus IN ('UPLOADED','SCAN_FAILED')", [$assetId]);
        if (!$m) return Scanner::ERROR;
        $path = self::path($m['storageKey']);
        $r = Scanner::scanFile($path);
        Scanner::log($assetId, $r, $m['sha256']);
        $now = Db::now();
        if ($r['result'] === Scanner::CLEAN) {
            $fail = self::reencodeImage($path, (string) $m['mimeType']);
            if ($fail !== null) { $db->update('media_assets', ['processingStatus' => 'QUARANTINED', 'malwareScanStatus' => 'CLEAN', 'failureReason' => $fail, 'updatedAt' => $now], ['id' => $assetId]); return Scanner::ERROR; }
            $hash = is_file($path) ? hash_file('sha256', $path) : $m['sha256'];
            $db->update('media_assets', ['processingStatus' => 'READY', 'malwareScanStatus' => 'CLEAN', 'sha256' => $hash, 'sizeBytes' => (int) @filesize($path), 'updatedAt' => $now], ['id' => $assetId]);
        } elseif ($r['result'] === Scanner::INFECTED) {
            $db->update('media_assets', ['processingStatus' => 'QUARANTINED', 'malwareScanStatus' => 'INFECTED', 'scanSignature' => $r['signature'], 'failureReason' => 'Malware detected', 'updatedAt' => $now], ['id' => $assetId]);
            Scanner::secureDelete($path);
            Audit::safe(['action' => 'media.quarantined_malware', 'resourceType' => 'media_asset', 'resourceId' => $assetId, 'metadata' => ['signature' => $r['signature']]]);
        } else {
            $attempts = (int) $m['scanAttempts'] + 1;
            $db->update('media_assets', ['scanAttempts' => $attempts, 'processingStatus' => $attempts >= self::MAX_SCAN_ATTEMPTS ? 'SCAN_FAILED' : 'UPLOADED', 'updatedAt' => $now], ['id' => $assetId]);
        }
        return $r['result'];
    }

    /** Re-encode images (drops EXIF/GPS and any appended payload). Returns a failure reason, or null on success / not an image. Needs GD; without it the file is kept as scanned. */
    private static function reencodeImage(string $path, string $mime): ?string
    {
        if (!str_starts_with($mime, 'image/') || !function_exists('imagecreatefromstring')) return null;
        $raw = @file_get_contents($path);
        $img = $raw === false ? false : @imagecreatefromstring($raw);
        if ($img === false) return 'Image could not be decoded';
        ob_start();
        $ok = match ($mime) { 'image/jpeg' => imagejpeg($img, null, 90), 'image/png' => imagepng($img), 'image/webp' => function_exists('imagewebp') ? imagewebp($img, null, 90) : false, default => false };
        $bytes = (string) ob_get_clean(); imagedestroy($img);
        if (!$ok || $bytes === '') return $mime === 'image/webp' ? null : 'Image could not be re-encoded';
        return @file_put_contents($path, $bytes, LOCK_EX) === false ? 'Could not write re-encoded image' : null;
    }

    /** Cron: scans quarantined assets. Returns [clean, infected, skipped]. @return array<int,int> */
    public static function scanPending(): array
    {
        $clean = 0; $bad = 0; $skipped = 0;
        foreach (Db::get()->all("SELECT id FROM media_assets WHERE processingStatus = 'UPLOADED' ORDER BY createdAt LIMIT 50") as $m) {
            match (self::scanAsset($m['id'])) { Scanner::CLEAN => $clean++, Scanner::INFECTED => $bad++, default => $skipped++ };
        }
        return [$clean, $bad, $skipped];
    }

    // ── signed, user-bound, short-lived delivery ──
    private static function mac(string $assetId, string $uid, int $exp): string
    {
        return Crypto::b64u(hash_hmac('sha256', "$assetId.$uid.$exp", hash_hmac('sha256', 'media-url', Config::get()->str('SESSION_SECRET'), true), true));
    }
    public static function signUrl(string $assetId, string $uid): string
    {
        $exp = time() + self::URL_TTL_S;
        return "/api/v1/media/$assetId?uid=$uid&exp=$exp&sig=" . self::mac($assetId, $uid, $exp);
    }
    public static function verifySignature(string $assetId, string $uid, int $exp, string $sig): bool
    {
        return $exp >= time() && hash_equals(self::mac($assetId, $uid, $exp), $sig);
    }

    /** @return array{0:string,1:string} [bytes, mime] */
    public static function readBytes(string $assetId): array
    {
        $a = Db::get()->one('SELECT * FROM media_assets WHERE id = ?', [$assetId]);
        if (!$a || $a['processingStatus'] !== 'READY') throw new ApiError(404, 'NOT_FOUND', 'Not found.');
        $data = @file_get_contents(self::path($a['storageKey']));
        if ($data === false) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
        return [$data, $a['mimeType']];
    }

    /** GET /media/:id — signature, identity binding and live access check, then bytes. */
    public static function deliver(Auth $a, Request $q): never
    {
        $id = $q->uuidParam('id');
        $uid = (string) ($q->query['uid'] ?? ''); $exp = (int) ($q->query['exp'] ?? 0); $sig = (string) ($q->query['sig'] ?? '');
        if (!hash_equals($a->userId, $uid) || !self::verifySignature($id, $uid, $exp, $sig)) throw new ApiError(403, 'LINK_INVALID', 'This link has expired.');
        if (!Content::authoriseMedia($a->userId, $id)) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
        [$data, $mime] = self::readBytes($id);
        Response::binary($data, $mime);
    }
}
