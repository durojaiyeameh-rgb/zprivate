<?php
declare(strict_types=1);
namespace Zg;

final class Crypto
{
    public static function b64u(string $b): string { return rtrim(strtr(base64_encode($b), '+/', '-_'), '='); }
    public static function unb64u(string $s): string { return (string) base64_decode(strtr($s, '-_', '+/'), false); }

    /** 256-bit opaque URL-safe token. */
    public static function newToken(): string { return self::b64u(random_bytes(32)); }

    /** Keyed hash so a database leak alone cannot be used to forge or look up tokens. */
    public static function hashToken(string $token, ?string $secret = null): string
    {
        return self::b64u(hash_hmac('sha256', $token, $secret ?? Config::get()->secret(), true));
    }

    public static function otp(int $digits = 6): string { return str_pad((string) random_int(0, 10 ** $digits - 1), $digits, '0', STR_PAD_LEFT); }
    public static function safeEqual(string $a, string $b): bool { return hash_equals($a, $b); }

    /** Envelope: v<keyVersion>.<iv>.<tag>.<ciphertext>; $context is bound as AAD (table.column:rowId). */
    public static function encrypt(string $plain, string $context): string
    {
        $c = Config::get();
        $key = $c->encryptionKeys[$c->activeKeyVersion] ?? throw new \RuntimeException('No encryption key configured');
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, $context, 16);
        if ($ct === false) throw new \RuntimeException('Encryption failed');
        return 'v' . $c->activeKeyVersion . '.' . self::b64u($iv) . '.' . self::b64u($tag) . '.' . self::b64u($ct);
    }

    public static function decrypt(string $env, string $context): string
    {
        if (!preg_match('/^v(\d+)\.([\w-]+)\.([\w-]+)\.([\w-]*)$/', $env, $m)) throw new \RuntimeException('Malformed encrypted value');
        $key = Config::get()->encryptionKeys[(int) $m[1]] ?? throw new \RuntimeException("No encryption key for version {$m[1]}");
        $pt = openssl_decrypt(self::unb64u($m[4]), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, self::unb64u($m[2]), self::unb64u($m[3]), $context);
        if ($pt === false) throw new \RuntimeException('Decryption failed');
        return $pt;
    }

    /** Deterministic keyed hash for equality lookups on encrypted data. */
    public static function blindIndex(string $value, string $namespace): string
    {
        $n = preg_replace('/\s+/u', '', mb_strtolower(trim(\Normalizer::normalize($value, \Normalizer::FORM_KC) ?: $value)));
        return self::b64u(hash_hmac('sha256', $namespace . ':' . $n, Config::get()->str('BLIND_INDEX_KEY'), true));
    }

    // ── passwords (Argon2id; bcrypt fallback if the build lacks it) ──
    public const PW_MIN = 10;
    public const PW_MAX = 128;

    private static function pwAlgo(): string|int { return defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_BCRYPT; }
    /** @return array<string,int> */
    private static function pwOpts(): array
    {
        return defined('PASSWORD_ARGON2ID') ? ['memory_cost' => 19456, 'time_cost' => 2, 'threads' => 1] : ['cost' => 12];
    }
    public static function hashPassword(string $pw): string { return password_hash($pw, self::pwAlgo(), self::pwOpts()); }
    public static function verifyPassword(string $pw, string $hash): bool { return password_verify($pw, $hash); }
    public static function needsRehash(string $hash): bool { return password_needs_rehash($hash, self::pwAlgo(), self::pwOpts()); }

    // ── TOTP (RFC 6238, HMAC-SHA1, 30 s, 6 digits) ──
    private const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    public static function base32Encode(string $bin): string
    {
        $bits = '';
        foreach (str_split($bin) as $ch) $bits .= str_pad(decbin(ord($ch)), 8, '0', STR_PAD_LEFT);
        $out = '';
        foreach (str_split($bits, 5) as $chunk) $out .= self::B32[bindec(str_pad($chunk, 5, '0'))];
        return $out;
    }
    public static function base32Decode(string $s): string
    {
        $bits = '';
        foreach (str_split(strtoupper(rtrim($s, '='))) as $ch) {
            $i = strpos(self::B32, $ch);
            if ($i === false) throw new \InvalidArgumentException('Invalid base32');
            $bits .= str_pad(decbin($i), 5, '0', STR_PAD_LEFT);
        }
        $out = '';
        foreach (str_split($bits, 8) as $byte) if (strlen($byte) === 8) $out .= chr(bindec($byte));
        return $out;
    }
    public static function newTotpSecret(): string { return self::base32Encode(random_bytes(20)); }
    public static function totp(string $secretB32, int $atSec, int $step = 30): string
    {
        $counter = intdiv($atSec, $step);
        $h = hash_hmac('sha1', pack('J', $counter), self::base32Decode($secretB32), true);
        $o = ord($h[19]) & 0x0f;
        $n = ((ord($h[$o]) & 0x7f) << 24) | (ord($h[$o + 1]) << 16) | (ord($h[$o + 2]) << 8) | ord($h[$o + 3]);
        return str_pad((string) ($n % 1000000), 6, '0', STR_PAD_LEFT);
    }
    /** Accepts previous/current/next step. Returns the matched step counter or null. */
    public static function verifyTotp(string $secretB32, string $code, ?int $atSec = null, int $window = 1): ?int
    {
        if (!preg_match('/^\d{6}$/', $code)) return null;
        $atSec ??= time();
        for ($w = -$window; $w <= $window; $w++) {
            $t = $atSec + $w * 30;
            if (hash_equals(self::totp($secretB32, $t), $code)) return intdiv($t, 30);
        }
        return null;
    }
    public static function otpauthUri(string $secret, string $account, string $issuer = 'ZEITGEIST PRIVATE'): string
    {
        return 'otpauth://totp/' . rawurlencode($issuer) . ':' . rawurlencode($account) . "?secret=$secret&issuer=" . rawurlencode($issuer) . '&algorithm=SHA1&digits=6&period=30';
    }
}
