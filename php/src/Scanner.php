<?php
declare(strict_types=1);
namespace Zg;

/**
 * Malware scanning front-end for ClamAV. Prefers the clamd daemon over a LOCAL UNIX SOCKET (never a public TCP port);
 * falls back to the clamscan binary. Every failure mode returns ERROR, and callers treat ERROR as "not clean": fail closed.
 * No scanner is ever assumed present: status() reports what is really installed. This does not make the platform "malware-proof".
 */
final class Scanner
{
    public const CLEAN = 'CLEAN', INFECTED = 'INFECTED', ERROR = 'ERROR';
    private const SOCKETS = ['/var/run/clamd.scan/clamd.sock', '/run/clamav/clamd.ctl', '/var/run/clamav/clamd.ctl', '/var/clamd', '/tmp/clamd.socket'];
    private const BINS = ['/usr/local/cpanel/3rdparty/bin/clamscan', '/usr/bin/clamscan', '/usr/local/bin/clamscan'];

    public static function socketPath(): string
    {
        $cfg = Config::get()->str('MEDIA_CLAMD_SOCKET');
        if ($cfg !== '') return $cfg;
        foreach (self::SOCKETS as $p) if (@file_exists($p)) return $p;
        return '';
    }

    public static function binPath(): string
    {
        $cfg = Config::get()->str('MEDIA_SCANNER_BIN');
        if ($cfg !== '') return @is_executable($cfg) ? $cfg : '';
        foreach (self::BINS as $p) if (@is_executable($p)) return $p;
        return '';
    }

    private static function clamd(string $command, ?string $payload = null, ?string $file = null): string|false
    {
        $sock = self::socketPath();
        if ($sock === '') return false;
        $fp = @stream_socket_client('unix://' . $sock, $errno, $err, 3);
        if (!$fp) return false;
        stream_set_timeout($fp, 30);
        fwrite($fp, "z$command\0");
        if ($file !== null) { // INSTREAM: <len><bytes>... 0
            $h = @fopen($file, 'rb'); if (!$h) { fclose($fp); return false; }
            while (!feof($h)) { $chunk = fread($h, 65536); if ($chunk === '' || $chunk === false) break; fwrite($fp, pack('N', strlen($chunk)) . $chunk); }
            fclose($h); fwrite($fp, pack('N', 0));
        }
        $resp = stream_get_contents($fp); fclose($fp);
        return $resp === false ? false : trim($resp, "\0\n ");
    }

    /** @return array{installed:bool,engine:string,available:bool,version:string,signatureDate:?string,signatureAgeHours:?int,stale:bool,error:?string} */
    public static function status(): array
    {
        $max = max(1, Config::get()->int('MEDIA_SCANNER_MAX_AGE_HOURS') ?: 96);
        $st = ['installed' => false, 'engine' => 'none', 'available' => false, 'version' => '', 'signatureDate' => null, 'signatureAgeHours' => null, 'stale' => false, 'error' => null];
        $line = '';
        if (self::socketPath() !== '') {
            $ping = self::clamd('PING');
            $st['installed'] = true; $st['engine'] = 'clamd';
            if ($ping === 'PONG') { $st['available'] = true; $line = (string) self::clamd('VERSION'); } else $st['error'] = 'clamd socket present but not answering';
        }
        if (!$st['available'] && self::binPath() !== '') {
            $out = []; @exec(escapeshellarg(self::binPath()) . ' --version 2>&1', $out, $rc);
            $st['installed'] = true; $st['engine'] = 'clamscan';
            if ($rc === 0 && $out) { $st['available'] = true; $line = $out[0]; $st['error'] = null; } elseif ($st['error'] === null) $st['error'] = 'clamscan did not run';
        }
        if ($line !== '') {
            $st['version'] = $line;
            if (preg_match('#^ClamAV [^/]+/\d+/(.+)$#', $line, $m) && ($ts = strtotime($m[1])) !== false) {
                $st['signatureDate'] = gmdate('Y-m-d\TH:i:s\Z', $ts); $st['signatureAgeHours'] = (int) floor((time() - $ts) / 3600);
                $st['stale'] = $st['signatureAgeHours'] > $max;
            }
        }
        if ($st['available'] && $st['signatureAgeHours'] === null) { $st['stale'] = true; $st['error'] = 'signature date unknown'; } // cannot prove freshness → treat as stale
        if ($st['stale'] && $st['error'] === null) $st['error'] = "signatures older than {$max} h";
        return $st;
    }

    /** @return array{result:string,signature:?string,engine:string,detail:?string,ms:int} */
    public static function scanFile(string $path): array
    {
        $t0 = microtime(true); $ms = fn () => (int) round((microtime(true) - $t0) * 1000);
        if (!is_file($path)) return ['result' => self::ERROR, 'signature' => null, 'engine' => 'none', 'detail' => 'file missing', 'ms' => 0];
        $st = self::status();
        if (!$st['available']) return ['result' => self::ERROR, 'signature' => null, 'engine' => 'none', 'detail' => 'scanner unavailable', 'ms' => $ms()];
        if ($st['stale']) return ['result' => self::ERROR, 'signature' => null, 'engine' => $st['engine'], 'detail' => $st['error'], 'ms' => $ms()];
        if ($st['engine'] === 'clamd') {
            $r = self::clamd('INSTREAM', null, $path);
            if ($r === false || $r === '') return ['result' => self::ERROR, 'signature' => null, 'engine' => 'clamd', 'detail' => 'no answer from clamd', 'ms' => $ms()];
            if (preg_match('/^stream: (.+) FOUND$/', $r, $m)) return ['result' => self::INFECTED, 'signature' => mb_substr($m[1], 0, 120), 'engine' => 'clamd', 'detail' => null, 'ms' => $ms()];
            if ($r === 'stream: OK') return ['result' => self::CLEAN, 'signature' => null, 'engine' => 'clamd', 'detail' => null, 'ms' => $ms()];
            return ['result' => self::ERROR, 'signature' => null, 'engine' => 'clamd', 'detail' => mb_substr($r, 0, 200), 'ms' => $ms()];
        }
        $out = []; $rc = 99;
        @exec(escapeshellarg(self::binPath()) . ' --no-summary --max-filesize=500M ' . escapeshellarg($path) . ' 2>&1', $out, $rc);
        $text = implode("\n", $out);
        if ($rc === 0) return ['result' => self::CLEAN, 'signature' => null, 'engine' => 'clamscan', 'detail' => null, 'ms' => $ms()];
        if ($rc === 1) { preg_match('/: (.+) FOUND/', $text, $m); return ['result' => self::INFECTED, 'signature' => mb_substr($m[1] ?? 'unknown', 0, 120), 'engine' => 'clamscan', 'detail' => null, 'ms' => $ms()]; }
        return ['result' => self::ERROR, 'signature' => null, 'engine' => 'clamscan', 'detail' => mb_substr($text, 0, 200), 'ms' => $ms()];
    }

    /** Overwrite then delete, so an infected file does not linger on disk. */
    public static function secureDelete(string $path): void
    {
        if (!is_file($path)) return;
        $size = (int) @filesize($path); $h = @fopen($path, 'r+b');
        if ($h) { for ($w = 0; $w < $size; $w += 65536) fwrite($h, str_repeat("\0", min(65536, $size - $w))); fflush($h); fclose($h); }
        @unlink($path);
    }

    public static function log(?string $assetId, array $r, ?string $sha): void
    {
        Db::get()->insert('scan_events', ['id' => Db::uuid(), 'assetId' => $assetId, 'engine' => $r['engine'], 'result' => $r['result'], 'signature' => $r['signature'], 'detail' => $r['detail'], 'sha256' => $sha, 'durationMs' => $r['ms'], 'createdAt' => Db::now()]);
    }

    /** @return array<string,mixed> for the admin Malware Security screen */
    public static function dashboard(): array
    {
        $db = Db::get(); $n = fn (string $q, array $p = []) => (int) $db->val($q, $p);
        $since = Db::now((int) (microtime(true) * 1000) - 86_400_000);
        $st = self::status();
        return ['scanner' => $st + ['socketConfigured' => self::socketPath() !== '', 'maxSignatureAgeHours' => max(1, Config::get()->int('MEDIA_SCANNER_MAX_AGE_HOURS') ?: 96)],
            'counts' => ['scanned' => $n("SELECT COUNT(*) FROM scan_events WHERE result IN ('CLEAN','INFECTED')"), 'infected' => $n("SELECT COUNT(*) FROM scan_events WHERE result = 'INFECTED'"),
                'quarantined' => $n("SELECT COUNT(*) FROM media_assets WHERE processingStatus = 'QUARANTINED'"), 'awaitingScan' => $n("SELECT COUNT(*) FROM media_assets WHERE processingStatus = 'UPLOADED'"),
                'failedScans' => $n("SELECT COUNT(*) FROM scan_events WHERE result = 'ERROR'"), 'stuckAfterRetries' => $n("SELECT COUNT(*) FROM media_assets WHERE processingStatus = 'SCAN_FAILED'"), 'last24h' => $n('SELECT COUNT(*) FROM scan_events WHERE createdAt >= ?', [$since])],
            'lastSuccessfulScanAt' => $db->val("SELECT MAX(createdAt) FROM scan_events WHERE result = 'CLEAN'"),
            'recentEvents' => array_map(fn ($e) => ['at' => $e['createdAt'], 'engine' => $e['engine'], 'result' => $e['result'], 'signature' => $e['signature'], 'detail' => $e['detail']], $db->all('SELECT createdAt, engine, result, signature, detail FROM scan_events ORDER BY createdAt DESC LIMIT 25')),
            'publishPolicy' => 'Fail closed: a file becomes available only after the scanner returns CLEAN with current signatures. Scanning reduces risk; it does not guarantee a file is safe.'];
    }
}
