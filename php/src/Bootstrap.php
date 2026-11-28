<?php
declare(strict_types=1);

namespace Zg;

/**
 * First-staff bootstrap. When config has BOOTSTRAP_ADMIN_EMAIL and no SUPER_ADMIN exists yet, creates one (verified, ACTIVE, with an
 * unusable random password) and writes a one-time, 24-hour password-setup link to a 0600 file in the config directory — outside the
 * web root, never emailed, never logged. The owner reads it in File Manager, sets their own password, and must enrol MFA (mandatory
 * for staff). Safe to run on every deploy: does nothing once any SUPER_ADMIN exists.
 */
final class Bootstrap
{
    /** @return string|null the path of the link file written, or null when nothing was needed */
    public static function superAdmin(string $dir): ?string
    {
        $email = mb_strtolower(trim(Config::get()->str('BOOTSTRAP_ADMIN_EMAIL')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) return null;
        $db = Db::get();
        foreach ($db->all("SELECT roles FROM users WHERE status = 'ACTIVE'") as $u) if (in_array('SUPER_ADMIN', (array) json_decode($u['roles'], true), true)) return null;
        $existing = $db->one('SELECT * FROM users WHERE email = ?', [$email]);
        $now = Db::now();
        if ($existing) {
            $id = $existing['id'];
            $db->update('users', ['roles' => json_encode(['SUBSCRIBER', 'SUPER_ADMIN']), 'status' => 'ACTIVE', 'emailVerifiedAt' => $existing['emailVerifiedAt'] ?? $now, 'updatedAt' => $now], ['id' => $id]);
        } else {
            $id = Db::uuid();
            $db->insert('users', ['id' => $id, 'email' => $email, 'passwordHash' => Crypto::hashPassword(bin2hex(random_bytes(32))), 'roles' => json_encode(['SUBSCRIBER', 'SUPER_ADMIN']), 'status' => 'ACTIVE', 'emailVerifiedAt' => $now, 'settings' => '{}', 'createdAt' => $now, 'updatedAt' => $now]);
            $db->insert('subscriber_profiles', ['id' => Db::uuid(), 'userId' => $id, 'displayName' => 'Owner', 'ageAssuredAt' => $now, 'ageAssuranceMethod' => 'SELF_DECLARATION', 'createdAt' => $now, 'updatedAt' => $now]);
        }
        $token = Crypto::newToken();
        $db->exec('UPDATE auth_tokens SET consumedAt = ? WHERE userId = ? AND purpose = ? AND consumedAt IS NULL', [$now, $id, 'PASSWORD_RESET']);
        $db->insert('auth_tokens', ['id' => Db::uuid(), 'userId' => $id, 'purpose' => 'PASSWORD_RESET', 'tokenHash' => Crypto::hashToken($token), 'attempts' => 0, 'expiresAt' => Db::now((int) (microtime(true) * 1000) + 24 * 3_600_000), 'createdAt' => $now]);
        Audit::safe(['action' => 'staff.bootstrap_super_admin', 'resourceType' => 'user', 'resourceId' => $id, 'outcome' => 'SUCCESS']);
        $path = $dir . '/admin-setup-link.txt';
        $url = rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/reset-password/?token=' . $token;
        file_put_contents($path, "Open this link within 24 hours to set the owner password for $email, then sign in and enrol multi-factor authentication.\nDelete this file afterwards.\n$url\n");
        @chmod($path, 0600);
        return $path;
    }

    /**
     * Owner lost or never used the setup link: when `reissue-admin-link.flag` exists in the config directory (created via File Manager),
     * issue a fresh 24-hour link for the configured owner account, write it to `admin-setup-link.txt` (0600), and delete the flag.
     * Only ever applies to BOOTSTRAP_ADMIN_EMAIL and only if that account is a SUPER_ADMIN.
     */
    public static function reissue(string $dir): ?string
    {
        $flag = $dir . '/reissue-admin-link.flag';
        if (!is_file($flag)) return null;
        @unlink($flag);
        $email = mb_strtolower(trim(Config::get()->str('BOOTSTRAP_ADMIN_EMAIL')));
        $db = Db::get();
        $u = $email === '' ? null : $db->one("SELECT * FROM users WHERE email = ? AND status = 'ACTIVE'", [$email]);
        if (!$u || !in_array('SUPER_ADMIN', (array) json_decode($u['roles'], true), true)) return null;
        $token = Crypto::newToken();
        $db->exec('UPDATE auth_tokens SET consumedAt = ? WHERE userId = ? AND purpose = ? AND consumedAt IS NULL', [Db::now(), $u['id'], 'PASSWORD_RESET']);
        $db->insert('auth_tokens', ['id' => Db::uuid(), 'userId' => $u['id'], 'purpose' => 'PASSWORD_RESET', 'tokenHash' => Crypto::hashToken($token), 'attempts' => 0, 'expiresAt' => Db::now((int) (microtime(true) * 1000) + 24 * 3_600_000), 'createdAt' => Db::now()]);
        Audit::safe(['actorUserId' => $u['id'], 'action' => 'staff.setup_link_reissued', 'resourceType' => 'user', 'resourceId' => $u['id'], 'outcome' => 'SUCCESS']);
        $path = $dir . '/admin-setup-link.txt';
        file_put_contents($path, "Open this link within 24 hours to set the owner password for $email. It signs out existing sessions when used. Delete this file afterwards.\n" . rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/reset-password/?token=' . $token . "\n");
        @chmod($path, 0600);
        return $path;
    }
}
