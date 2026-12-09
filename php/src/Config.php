<?php
declare(strict_types=1);
namespace Zg;

/**
 * Configuration. Two files live OUTSIDE the web root:
 *   <home>/zprivate-app-config/config.php   — written by the owner (database credentials, gate approvals, mail).
 *   <home>/zprivate-app-config/secrets.php  — generated once by bin/migrate.php (session/encryption/blind-index keys, 0600).
 * Every gate defaults to CLOSED. Nothing here is ever sent to the browser.
 */
final class Config
{
    /** @var array<string,mixed> */
    private array $v;
    /** @var array<int,string> */
    public array $encryptionKeys = [];
    public int $activeKeyVersion = 1;

    private static ?Config $inst = null;

    public static function dir(): string
    {
        return getenv('ZG_CONFIG_DIR') ?: (dirname(__DIR__, 2) . '/zprivate-app-config');
    }

    public static function get(): Config
    {
        return self::$inst ??= new Config(self::load());
    }

    public static function set(Config $c): void { self::$inst = $c; }

    /** @return array<string,mixed> */
    private static function load(): array
    {
        $dir = self::dir();
        $cfg = is_file("$dir/config.php") ? (array) require "$dir/config.php" : [];
        $sec = is_file("$dir/secrets.php") ? (array) require "$dir/secrets.php" : [];
        return array_merge(self::defaults(), $cfg, $sec);
    }

    /** @return array<string,mixed> */
    public static function defaults(): array
    {
        return [
            'APP_ENV' => 'production',
            'PUBLIC_WEB_URL' => 'https://private.zeitgeist.ng',
            'CIRCLE_BASE_URL' => 'https://zeitgeist.ng',
            'DB_DSN' => '', 'DB_USER' => '', 'DB_PASS' => '',
            'SESSION_SECRET' => '', 'BLIND_INDEX_KEY' => '', 'DATA_ENCRYPTION_KEYS' => '',
            'STORAGE_DIR' => dirname(__DIR__, 2) . '/zprivate-data',
            'MAX_UPLOAD_BYTES' => 52428800,
            'MIN_AGE_YEARS' => 18,
            'TERMS_VERSION' => '0-unpublished',
            'PRIVACY_VERSION' => '0-unpublished',
            // Activation gates — fail closed.
            'LIVE_TRANSACTIONS_ENABLED' => false,
            'RESTRICTED_CONTENT_ENABLED' => false,
            'EXPLICIT_CONTENT_ENABLED' => false,
            'PAYMENT_PROVIDER' => 'disabled', // disabled | bank_transfer
            'PAYMENT_PROVIDER_APPROVAL_REF' => '',
            'LEGAL_APPROVAL_REF' => '',
            'BANK_TRANSFER_BANK_NAME' => '', 'BANK_TRANSFER_ACCOUNT_NAME' => '', 'BANK_TRANSFER_ACCOUNT_NUMBER' => '',
            'MAX_UPLOAD_BYTES' => 25 * 1024 * 1024,
            'PAYOUT_ALERT_EMAIL' => '', // finance inbox for member cash-out requests; falls back to circle@zeitgeist.ng
            'BOOTSTRAP_ADMIN_EMAIL' => '', // first SUPER_ADMIN, created by bin/migrate.php with a one-time setup link file
            'MEDIA_CLAMD_SOCKET' => '', 'MEDIA_SCANNER_MAX_AGE_HOURS' => 96, // local unix socket only; signatures older than this block publication
            'MEDIA_SCANNER_BIN' => '', // e.g. /usr/bin/clamscan — without a scanner, uploads stay UPLOADED and cannot be published (fail closed)
            'MEDIA_SCAN_MODE' => 'required', // required | skip (skip refused in production)
            'VERIFICATION_PROVIDER' => 'manual', // manual (staff review) | none (identity submission refused)
            'PLATFORM_COMMISSION_BPS' => 500,
            'STUDIO_MAX_SHARE_BPS' => 3000,
            'QA_LOGIN_ENABLED' => false,     // synthetic QA accounts may sign in only while this is true (fail closed)
            'MAIL_MODE' => 'disabled',       // disabled | php_mail | smtp
            'MAIL_FROM' => '',
            'MAIL_SMTP_HOST' => '',          // mode smtp only; default 127.0.0.1
            'MAIL_SMTP_PORT' => 25,
            'MAIL_SMTP_USER' => '',
            'MAIL_SMTP_PASS' => '',
        ];
    }

    /** @param array<string,mixed> $v */
    public function __construct(array $v)
    {
        $this->v = array_merge(self::defaults(), $v);
        $raw = (string) $this->v['DATA_ENCRYPTION_KEYS']; // "1:<base64>,2:<base64>"
        foreach (array_filter(explode(',', $raw)) as $pair) {
            [$ver, $b64] = array_pad(explode(':', trim($pair), 2), 2, '');
            $key = base64_decode($b64, true);
            if ($key !== false && strlen($key) === 32) {
                $this->encryptionKeys[(int) $ver] = $key;
                $this->activeKeyVersion = max($this->activeKeyVersion, (int) $ver);
            }
        }
    }

    public function __get(string $k): mixed { return $this->v[$k] ?? null; }
    public function bool(string $k): bool { return filter_var($this->v[$k] ?? false, FILTER_VALIDATE_BOOLEAN); }
    public function str(string $k): string { return (string) ($this->v[$k] ?? ''); }
    public function int(string $k): int { return (int) ($this->v[$k] ?? 0); }
    public function isProd(): bool { return $this->v['APP_ENV'] === 'production'; }
    public function hasSecrets(): bool { return $this->str('SESSION_SECRET') !== '' && $this->str('BLIND_INDEX_KEY') !== '' && $this->encryptionKeys !== []; }
    public function secret(): string { return $this->str('SESSION_SECRET'); }
}
