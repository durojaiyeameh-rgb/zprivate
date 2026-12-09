<?php
declare(strict_types=1);
namespace Zg;

/**
 * Sessions + guards + account flows. Opaque HMAC-hashed session tokens in an HttpOnly SameSite=Lax cookie, CSRF HMAC bound to the
 * session, TOTP MFA with replay protection, step-up (15 min) for privileged permissions, lockout, anti-enumeration.
 */
final class Auth
{
    public const COOKIE = 'zg_session';
    private const MIN = 60_000;
    private const DAY = 86_400_000;
    private const STEP_UP_MS = 15 * 60_000;
    private const MAX_FAILED = 5;
    private const LOCK_MS = 15 * 60_000;

    /** @param array<int,string> $roles */
    public function __construct(
        public string $userId, public string $email, public array $roles, public string $sessionId,
        public bool $mfaEnabled, public ?int $mfaPassedAt, public string $token,
    ) {}

    public static function cookieName(): string { return Config::get()->isProd() ? '__Host-' . self::COOKIE : self::COOKIE; }
    public static function normaliseEmail(string $e): string
    {
        $n = \Normalizer::normalize($e, \Normalizer::FORM_KC);
        return mb_strtolower(trim($n === false ? $e : $n));
    }

    /** @return array{idle:int,abs:int} */
    private static function limits(array $roles): array
    {
        return Permissions::isStaff($roles) ? ['idle' => 30 * self::MIN, 'abs' => 12 * 60 * self::MIN] : ['idle' => 14 * self::DAY, 'abs' => 30 * self::DAY];
    }

    public static function csrfFor(string $token): string { return Crypto::b64u(hash_hmac('sha256', "csrf:$token", Config::get()->secret(), true)); }

    private static function nowMs(): int { return (int) floor(microtime(true) * 1000); }

    /** @return array{token:string,csrf:string,sessionId:string,expiresAt:int} */
    public static function createSession(array $user, Request $req, bool $mfaPassed): array
    {
        $roles = (array) json_decode((string) $user['roles'], true);
        $token = Crypto::newToken();
        $now = self::nowMs();
        $exp = $now + self::limits($roles)['abs'];
        $id = Db::uuid();
        Db::get()->insert('sessions', [
            'id' => $id, 'userId' => $user['id'], 'tokenHash' => Crypto::hashToken($token), 'csrfHash' => Crypto::hashToken(self::csrfFor($token)),
            'userAgent' => $req->userAgent() ? mb_substr($req->userAgent(), 0, 300) : null, 'ipHash' => $req->ipHash(),
            'mfaPassedAt' => $mfaPassed ? Db::now($now) : null, 'createdAt' => Db::now($now), 'lastSeenAt' => Db::now($now), 'expiresAt' => Db::now($exp),
        ]);
        return ['token' => $token, 'csrf' => self::csrfFor($token), 'sessionId' => $id, 'expiresAt' => $exp];
    }

    /** Unknown, revoked, expired (absolute or idle) sessions and inactive users all return null. */
    private static function validate(string $token): ?Auth
    {
        if (strlen($token) < 20 || strlen($token) > 200) return null;
        $db = Db::get();
        $s = $db->one('SELECT * FROM sessions WHERE tokenHash = ?', [Crypto::hashToken($token)]);
        if (!$s || $s['revokedAt'] !== null) return null;
        $now = self::nowMs();
        if (Db::ts($s['expiresAt']) <= $now) return null;
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$s['userId']]);
        if (!$u || $u['status'] !== 'ACTIVE') return null;
        $roles = (array) json_decode((string) $u['roles'], true);
        $lim = self::limits($roles);
        if ($now - Db::ts($s['lastSeenAt']) > $lim['idle'] || $now - Db::ts($s['createdAt']) > $lim['abs']) return null;
        if ($now - Db::ts($s['lastSeenAt']) > self::MIN) $db->update('sessions', ['lastSeenAt' => Db::now($now)], ['id' => $s['id']]);
        return new Auth($u['id'], $u['email'], $roles, $s['id'], (bool) $u['mfaEnabled'], Db::ts($s['mfaPassedAt']), $token);
    }

    public static function optional(Request $req): ?Auth
    {
        $t = $req->cookies[self::cookieName()] ?? null;
        if (!$t || !Config::get()->hasSecrets()) return null;
        return self::validate((string) $t);
    }

    public static function fromRequest(Request $req, bool $partialOk): Auth
    {
        $token = $req->cookies[self::cookieName()] ?? null;
        if (!$token) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in required.');
        $a = self::validate((string) $token);
        if (!$a) throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
        if (!in_array($req->method, ['GET', 'HEAD', 'OPTIONS'], true)) {
            $c = $req->header('x-csrf-token');
            if (!is_string($c) || !hash_equals(self::csrfFor((string) $token), $c)) throw new ApiError(403, 'CSRF_FAILED', 'Security check failed. Reload and try again.');
        }
        if ($a->mfaEnabled && $a->mfaPassedAt === null && !$partialOk) throw new ApiError(401, 'MFA_REQUIRED', 'Enter your authentication code to continue.');
        return $a;
    }

    public static function requirePermission(Auth $a, string $perm): void
    {
        if (!Permissions::can($a->roles, $perm)) throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this.');
        if (Permissions::isStaff($a->roles) && !$a->mfaEnabled) throw new ApiError(403, 'MFA_ENROLMENT_REQUIRED', 'Staff accounts must enable multi-factor authentication.');
        if (Permissions::requiresStepUp($perm) && ($a->mfaPassedAt === null || self::nowMs() - $a->mfaPassedAt > self::STEP_UP_MS))
            throw new ApiError(403, 'STEP_UP_REQUIRED', 'Confirm your authentication code to continue.');
    }

    public function has(string $perm): bool { return Permissions::can($this->roles, $perm); }

    // ───────────────────────── password policy ─────────────────────────
    private const COMMON = ['password', 'password1', 'password123', '1234567890', '12345678910', 'qwertyuiop', 'qwerty12345', 'iloveyou12', 'letmein1234', 'welcome1234', 'admin12345', 'zeitgeist', 'zeitgeist1', 'zeitgeistprivate', 'abcdefghij', '0123456789'];
    private const COMMON_BASES = ['password', 'passw0rd', 'welcome', 'letmein', 'iloveyou', 'qwerty', 'qwertyuiop', 'admin', 'administrator', 'zeitgeist', 'zeitgeistprivate', 'nigeria', 'naija', 'lagos', 'abcdefghij', 'changeme', 'football', 'monkey', 'dragon'];

    /** @return array<int,string> */
    public static function checkPassword(string $pw, ?string $email = null, ?string $displayName = null): array
    {
        $p = [];
        $len = mb_strlen($pw);
        if ($len < Crypto::PW_MIN) $p[] = 'Use at least ' . Crypto::PW_MIN . ' characters.';
        if ($len > Crypto::PW_MAX) $p[] = 'Use at most ' . Crypto::PW_MAX . ' characters.';
        $lower = mb_strtolower($pw);
        $base = preg_replace('/[\d\W_]+$/u', '', $lower);
        if (in_array($lower, self::COMMON, true) || in_array($base, self::COMMON_BASES, true)) $p[] = 'That password is too common.';
        if (preg_match('/^(.)\1+$/us', $pw)) $p[] = 'Avoid repeating a single character.';
        $local = $email ? mb_strtolower(explode('@', $email)[0]) : '';
        if (mb_strlen($local) >= 4 && str_contains($lower, $local)) $p[] = 'Do not include your email name.';
        $dn = $displayName ? preg_replace('/\s+/u', '', mb_strtolower($displayName)) : '';
        if (mb_strlen((string) $dn) >= 4 && str_contains(preg_replace('/\s+/u', '', $lower), (string) $dn)) $p[] = 'Do not include your display name.';
        return $p;
    }

    // ───────────────────────── account flows (called by routes) ─────────────────────────

    private static function audit(?string $actor, string $action, string $rtype, ?string $rid, Request $req, string $outcome = 'SUCCESS', array $meta = [], array $roles = []): void
    {
        Audit::safe(['actorUserId' => $actor, 'actorRoles' => $roles, 'action' => $action, 'resourceType' => $rtype, 'resourceId' => $rid, 'outcome' => $outcome, 'requestId' => $req->id, 'ipHash' => $req->ipHash(), 'userAgent' => $req->userAgent(), 'metadata' => $meta]);
    }

    public static function assertLegalPublished(): void
    {
        $c = Config::get();
        if ($c->isProd() && ($c->str('TERMS_VERSION') === '0-unpublished' || $c->str('PRIVACY_VERSION') === '0-unpublished'))
            throw new ApiError(503, 'REGISTRATION_CLOSED', 'Sign-up is not open yet.');
    }

    /** @return array{status:string} */
    public static function register(Request $req): array
    {
        $c = Config::get();
        self::assertLegalPublished();
        if (!Mailer::configured()) throw new ApiError(503, 'EMAIL_NOT_CONFIGURED', 'Registration is not available yet.');
        $email = $req->email();
        $pw = (string) $req->str('password', 1, 1000);
        $dn = trim((string) $req->str('displayName', 2, 60));
        if (mb_strlen($dn) < 2) throw new ApiError(400, 'VALIDATION_FAILED', 'displayName must be between 2 and 60 characters.', ['field' => 'displayName']);
        if (!$req->bool('ageConfirmed')) throw new ApiError(400, 'AGE_CONFIRMATION_REQUIRED', 'You must be at least ' . $c->int('MIN_AGE_YEARS') . ' to join.');
        if (!$req->bool('acceptTerms')) throw new ApiError(400, 'TERMS_REQUIRED', 'Please accept the Terms and Privacy Policy.');
        $problems = self::checkPassword($pw, $email, $dn);
        if ($problems) throw new ApiError(400, 'WEAK_PASSWORD', implode(' ', $problems));

        $neutral = ['status' => 'verification_sent'];
        $db = Db::get();
        if ($db->one('SELECT id FROM users WHERE email = ?', [$email])) {
            Mailer::send($email, 'already-registered', ['signInUrl' => $c->str('PUBLIC_WEB_URL') . '/login/']); // same response either way
            return $neutral;
        }
        $id = Db::uuid();
        $now = Db::now();
        try {
            $db->tx(function () use ($db, $id, $email, $pw, $dn, $now, $req, $c): void {
                $db->insert('users', ['id' => $id, 'email' => $email, 'passwordHash' => Crypto::hashPassword($pw), 'roles' => '["SUBSCRIBER"]', 'status' => 'PENDING_VERIFICATION', 'settings' => '{}', 'createdAt' => $now, 'updatedAt' => $now]);
                $db->insert('subscriber_profiles', ['id' => Db::uuid(), 'userId' => $id, 'displayName' => mb_substr($dn, 0, 60), 'ageAssuredAt' => $now, 'ageAssuranceMethod' => 'SELF_DECLARATION', 'createdAt' => $now, 'updatedAt' => $now]);
                Referrals::attribute($id, $req->body['referralCode'] ?? null);
                foreach ([['TERMS_OF_SERVICE', $c->str('TERMS_VERSION')], ['PRIVACY_POLICY', $c->str('PRIVACY_VERSION')], ['AGE_DECLARATION', 'min-age-' . $c->int('MIN_AGE_YEARS')]] as [$kind, $ver])
                    $db->insert('consent_records', ['id' => Db::uuid(), 'subjectUserId' => $id, 'kind' => $kind, 'documentVersion' => $ver, 'version' => 1, 'grantedAt' => $now, 'ipHash' => $req->ipHash()]);
            });
        } catch (\PDOException $e) {
            if ($db->isDuplicate($e)) return $neutral; // lost a registration race
            throw $e;
        }
        Lifecycle::onRegistered($id);
        self::sendEmailVerification($id, $email);
        self::audit($id, 'auth.register', 'user', $id, $req);
        return $neutral;
    }

    private static function sendEmailVerification(string $userId, string $email): void
    {
        $db = Db::get();
        $token = Crypto::newToken();
        $db->exec('UPDATE auth_tokens SET consumedAt = ? WHERE userId = ? AND purpose = ? AND consumedAt IS NULL', [Db::now(), $userId, 'EMAIL_VERIFY']);
        $db->insert('auth_tokens', ['id' => Db::uuid(), 'userId' => $userId, 'purpose' => 'EMAIL_VERIFY', 'tokenHash' => Crypto::hashToken($token), 'attempts' => 0, 'expiresAt' => Db::now(self::nowMs() + 24 * 3_600_000), 'createdAt' => Db::now()]);
        Mailer::send($email, 'verify-email', ['url' => Config::get()->str('PUBLIC_WEB_URL') . '/verify-email/?token=' . $token]);
    }

    /** @return array{status:string} */
    public static function resendVerification(Request $req): array
    {
        $u = Db::get()->one('SELECT * FROM users WHERE email = ?', [$req->email()]);
        if ($u && $u['emailVerifiedAt'] === null && $u['status'] === 'PENDING_VERIFICATION') { try { self::sendEmailVerification($u['id'], $u['email']); } catch (\Throwable $e) { error_log($e->getMessage()); } }
        return ['status' => 'ok'];
    }

    private static function invalidToken(): ApiError { return new ApiError(400, 'INVALID_OR_EXPIRED_TOKEN', 'This link is invalid or has expired. Request a new one.'); }

    /** Atomically (single UPDATE) consumes a valid, unexpired token. @return array{id:string,userId:string} */
    private static function consumeToken(string $purpose, string $token): array
    {
        $db = Db::get();
        $row = $db->one('SELECT * FROM auth_tokens WHERE tokenHash = ?', [Crypto::hashToken($token)]);
        if (!$row || $row['purpose'] !== $purpose || $row['consumedAt'] !== null || Db::ts($row['expiresAt']) <= self::nowMs()) throw self::invalidToken();
        if ($db->exec('UPDATE auth_tokens SET consumedAt = ? WHERE id = ? AND consumedAt IS NULL', [Db::now(), $row['id']]) !== 1) throw self::invalidToken();
        return ['id' => $row['id'], 'userId' => $row['userId']];
    }

    /** @return array{status:string} */
    public static function verifyEmail(Request $req): array
    {
        $row = self::consumeToken('EMAIL_VERIFY', (string) $req->str('token', 20, 200));
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$row['userId']]) ?? throw self::invalidToken();
        $db->update('users', ['emailVerifiedAt' => Db::now(), 'status' => $u['status'] === 'PENDING_VERIFICATION' ? 'ACTIVE' : $u['status'], 'updatedAt' => Db::now()], ['id' => $u['id']]);
        self::audit($u['id'], 'auth.email_verified', 'user', $u['id'], $req);
        return ['status' => 'verified'];
    }

    /** @return array<string,mixed> */
    public static function login(Request $req): array
    {
        $db = Db::get();
        $email = $req->email();
        $pw = (string) $req->str('password', 1, 128);
        $u = $db->one('SELECT * FROM users WHERE email = ?', [$email]);
        $invalid = fn () => new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
        if (!$u) { Crypto::verifyPassword($pw, self::dummyHash()); throw $invalid(); } // equalise timing
        if ($u['lockedUntil'] !== null && Db::ts($u['lockedUntil']) > self::nowMs()) throw new ApiError(429, 'ACCOUNT_LOCKED', 'Too many attempts. Try again later.');
        if (!Crypto::verifyPassword($pw, $u['passwordHash'])) {
            $failed = (int) $u['failedLoginCount'] + 1;
            $lock = $failed >= self::MAX_FAILED;
            $db->update('users', ['failedLoginCount' => $lock ? 0 : $failed, 'lockedUntil' => $lock ? Db::now(self::nowMs() + self::LOCK_MS) : null], ['id' => $u['id']]);
            self::audit($u['id'], 'auth.login_failed', 'user', $u['id'], $req, 'DENIED', ['locked' => $lock]);
            if ($lock) Mailer::send($u['email'], 'security-alert', ['event' => 'Repeated failed sign-ins locked your account for 15 minutes.']);
            throw $invalid();
        }
        if (in_array($u['status'], ['SUSPENDED', 'DELETED', 'DELETION_REQUESTED'], true)) throw $invalid();
        if ((int) ($u['isSynthetic'] ?? 0) === 1 && !Config::get()->bool('QA_LOGIN_ENABLED')) throw $invalid(); // QA personas are locked out unless QA login is deliberately opened
        if ($u['emailVerifiedAt'] === null) throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address to sign in.');
        $set = ['failedLoginCount' => 0, 'lockedUntil' => null, 'lastLoginAt' => Db::now()];
        if (Crypto::needsRehash($u['passwordHash'])) $set['passwordHash'] = Crypto::hashPassword($pw);
        $db->update('users', $set, ['id' => $u['id']]);
        $mfa = (bool) $u['mfaEnabled'];
        $s = self::createSession($u, $req, !$mfa);
        self::audit($u['id'], 'auth.login', 'session', $s['sessionId'], $req, 'SUCCESS', [], (array) json_decode((string) $u['roles'], true));
        return $s + ['mfaRequired' => $mfa];
    }

    private static ?string $dummy = null;
    private static function dummyHash(): string { return self::$dummy ??= Crypto::hashPassword(Crypto::b64u(random_bytes(12))); }

    public static function revokeAll(string $userId, ?string $exceptSessionId = null): void
    {
        $db = Db::get();
        if ($exceptSessionId) $db->exec('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL AND id <> ?', [Db::now(), $userId, $exceptSessionId]);
        else $db->exec('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL', [Db::now(), $userId]);
    }

    /** @return array{status:string} */
    public static function logout(Auth $a, Request $req): array
    {
        Db::get()->exec('UPDATE sessions SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL', [Db::now(), $a->sessionId]);
        self::audit($a->userId, 'auth.logout', 'session', $a->sessionId, $req);
        return ['status' => 'ok'];
    }

    /** @return array{status:string} */
    public static function requestPasswordReset(Request $req): array
    {
        if (!Mailer::configured()) throw new ApiError(503, 'EMAIL_NOT_CONFIGURED', 'Password reset is not available yet.');
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE email = ?', [$req->email()]);
        if ($u && $u['emailVerifiedAt'] !== null && $u['status'] === 'ACTIVE') {
            $token = Crypto::newToken();
            $db->exec('UPDATE auth_tokens SET consumedAt = ? WHERE userId = ? AND purpose = ? AND consumedAt IS NULL', [Db::now(), $u['id'], 'PASSWORD_RESET']);
            $db->insert('auth_tokens', ['id' => Db::uuid(), 'userId' => $u['id'], 'purpose' => 'PASSWORD_RESET', 'tokenHash' => Crypto::hashToken($token), 'attempts' => 0, 'expiresAt' => Db::now(self::nowMs() + 30 * 60_000), 'createdAt' => Db::now()]);
            Mailer::send($u['email'], 'password-reset', ['url' => Config::get()->str('PUBLIC_WEB_URL') . '/reset-password/?token=' . $token]);
        }
        return ['status' => 'ok']; // identical whether or not the account exists
    }

    /** @return array{status:string} */
    public static function resetPassword(Request $req): array
    {
        $row = self::consumeToken('PASSWORD_RESET', (string) $req->str('token', 20, 200));
        $new = (string) $req->str('password', 1, 1000);
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$row['userId']]) ?? throw self::invalidToken();
        $p = self::checkPassword($new, $u['email']);
        if ($p) throw new ApiError(400, 'WEAK_PASSWORD', implode(' ', $p));
        $db->update('users', ['passwordHash' => Crypto::hashPassword($new), 'failedLoginCount' => 0, 'lockedUntil' => null, 'updatedAt' => Db::now()], ['id' => $u['id']]);
        self::revokeAll($u['id']);
        Mailer::send($u['email'], 'password-changed', []);
        self::audit($u['id'], 'auth.password_reset', 'user', $u['id'], $req);
        return ['status' => 'ok'];
    }

    /** @return array{status:string} */
    public static function changePassword(Auth $a, Request $req): array
    {
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$a->userId]);
        if (!$u || !Crypto::verifyPassword((string) $req->str('currentPassword', 1, 128), $u['passwordHash'])) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
        $new = (string) $req->str('newPassword', 1, 1000);
        $p = self::checkPassword($new, $u['email']);
        if ($p) throw new ApiError(400, 'WEAK_PASSWORD', implode(' ', $p));
        $db->update('users', ['passwordHash' => Crypto::hashPassword($new), 'updatedAt' => Db::now()], ['id' => $u['id']]);
        self::revokeAll($u['id'], $a->sessionId);
        Mailer::send($u['email'], 'password-changed', []);
        self::audit($u['id'], 'auth.password_changed', 'user', $u['id'], $req);
        return ['status' => 'ok'];
    }

    // ── MFA ──
    private static function mfaCtx(string $userId): string { return "users.mfaSecretEnc:$userId"; }
    /** @return array<string,mixed> */
    private static function settings(array $u): array { return (array) json_decode((string) ($u['settings'] ?? '{}'), true); }

    /** @return array{secret:string,otpauthUri:string} */
    public static function beginMfaSetup(Auth $a): array
    {
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$a->userId]) ?? throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in required.');
        if ($u['mfaEnabled']) throw new ApiError(409, 'MFA_ALREADY_ENABLED', 'Multi-factor authentication is already on.');
        $secret = Crypto::newTotpSecret();
        $db->update('users', ['mfaSecretEnc' => Crypto::encrypt($secret, self::mfaCtx($u['id'])), 'updatedAt' => Db::now()], ['id' => $u['id']]);
        return ['secret' => $secret, 'otpauthUri' => Crypto::otpauthUri($secret, $u['email'])];
    }

    /** @return array{recoveryCodes:array<int,string>} */
    public static function confirmMfaSetup(Auth $a, Request $req): array
    {
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$a->userId]);
        if (!$u || !$u['mfaSecretEnc'] || $u['mfaEnabled']) throw new ApiError(400, 'MFA_SETUP_NOT_STARTED', 'Start multi-factor setup first.');
        $step = Crypto::verifyTotp(Crypto::decrypt($u['mfaSecretEnc'], self::mfaCtx($u['id'])), (string) $req->str('code', 6, 20));
        if ($step === null) throw new ApiError(400, 'INVALID_MFA_CODE', 'That code is incorrect.');
        $codes = [];
        for ($i = 0; $i < 8; $i++) $codes[] = bin2hex(random_bytes(3)) . '-' . bin2hex(random_bytes(3));
        $st = self::settings($u);
        $st['mfaLastStep'] = $step;
        $st['mfaRecovery'] = array_map(fn ($c) => Crypto::hashToken($c), $codes);
        $db->update('users', ['mfaEnabled' => 1, 'settings' => json_encode($st), 'updatedAt' => Db::now()], ['id' => $u['id']]);
        $db->update('sessions', ['mfaPassedAt' => Db::now()], ['id' => $a->sessionId]);
        self::revokeAll($u['id'], $a->sessionId);
        self::audit($u['id'], 'auth.mfa_enabled', 'user', $u['id'], $req);
        return ['recoveryCodes' => $codes]; // shown exactly once
    }

    /** Completes the MFA challenge for the current (partial) session using a TOTP or a recovery code. @return array{status:string} */
    public static function verifyMfa(Auth $a, Request $req): array
    {
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$a->userId]);
        if (!$u || !$u['mfaEnabled'] || !$u['mfaSecretEnc']) throw new ApiError(400, 'MFA_NOT_ENABLED', 'Multi-factor authentication is not enabled.');
        if ($u['lockedUntil'] !== null && Db::ts($u['lockedUntil']) > self::nowMs()) throw new ApiError(429, 'ACCOUNT_LOCKED', 'Too many attempts. Try again later.');
        $st = self::settings($u);
        $clean = preg_replace('/\s+/', '', (string) $req->str('code', 6, 20));
        $ok = false;
        if (preg_match('/^\d{6}$/', $clean)) {
            $step = Crypto::verifyTotp(Crypto::decrypt($u['mfaSecretEnc'], self::mfaCtx($u['id'])), $clean);
            if ($step !== null && $step > (int) ($st['mfaLastStep'] ?? 0)) { $ok = true; $st['mfaLastStep'] = $step; } // a code may be used once
        } else {
            $h = Crypto::hashToken(strtolower($clean));
            foreach ((array) ($st['mfaRecovery'] ?? []) as $i => $r) if (hash_equals($r, $h)) { $ok = true; unset($st['mfaRecovery'][$i]); $st['mfaRecovery'] = array_values($st['mfaRecovery']); break; } // single-use
        }
        if (!$ok) {
            $failed = (int) $u['failedLoginCount'] + 1;
            $lock = $failed >= self::MAX_FAILED;
            $db->update('users', ['failedLoginCount' => $lock ? 0 : $failed, 'lockedUntil' => $lock ? Db::now(self::nowMs() + self::LOCK_MS) : null], ['id' => $u['id']]);
            self::audit($u['id'], 'auth.mfa_failed', 'session', $a->sessionId, $req, 'DENIED');
            throw new ApiError(401, 'INVALID_MFA_CODE', 'That code is incorrect.');
        }
        $db->update('users', ['settings' => json_encode($st), 'failedLoginCount' => 0], ['id' => $u['id']]);
        $db->update('sessions', ['mfaPassedAt' => Db::now()], ['id' => $a->sessionId]);
        return ['status' => 'ok'];
    }

    /** @return array{status:string} */
    public static function disableMfa(Auth $a, Request $req): array
    {
        if (Permissions::isStaff($a->roles)) throw new ApiError(403, 'MFA_REQUIRED_FOR_STAFF', 'Staff accounts must keep multi-factor authentication on.');
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$a->userId]);
        if (!$u || !$u['mfaEnabled'] || !$u['mfaSecretEnc']) throw new ApiError(400, 'MFA_NOT_ENABLED', 'Multi-factor authentication is not enabled.');
        $code = preg_replace('/\s+/', '', (string) $req->str('code', 6, 12));
        if (!Crypto::verifyPassword((string) $req->str('password', 1, 128), $u['passwordHash']) || Crypto::verifyTotp(Crypto::decrypt($u['mfaSecretEnc'], self::mfaCtx($u['id'])), $code) === null)
            throw new ApiError(401, 'INVALID_CREDENTIALS', 'Password or code is incorrect.');
        $st = self::settings($u); $st['mfaRecovery'] = []; $st['mfaLastStep'] = 0;
        $db->update('users', ['mfaEnabled' => 0, 'mfaSecretEnc' => null, 'settings' => json_encode($st), 'updatedAt' => Db::now()], ['id' => $u['id']]);
        Mailer::send($u['email'], 'security-alert', ['event' => 'Multi-factor authentication was turned off.']);
        self::audit($u['id'], 'auth.mfa_disabled', 'user', $u['id'], $req);
        return ['status' => 'ok'];
    }

    /** @return array<string,mixed> */
    public static function me(Auth $a): array
    {
        $db = Db::get();
        $u = $db->one('SELECT * FROM users WHERE id = ?', [$a->userId]) ?? throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in required.');
        $p = $db->one('SELECT displayName FROM subscriber_profiles WHERE userId = ?', [$a->userId]);
        $c = $db->one('SELECT status FROM creator_accounts WHERE userId = ?', [$a->userId]);
        return [
            'id' => $u['id'], 'email' => $u['email'], 'roles' => $a->roles, 'emailVerified' => $u['emailVerifiedAt'] !== null,
            'phoneVerified' => $u['phoneVerifiedAt'] !== null, 'mfaEnabled' => (bool) $u['mfaEnabled'],
            'displayName' => $p['displayName'] ?? null, 'creatorStatus' => $c['status'] ?? null,
        ];
    }

    /** @return array{displayName:string} */
    public static function updateProfile(Auth $a, Request $req): array
    {
        $name = trim((string) preg_replace('/\s+/u', ' ', (string) $req->str('displayName', 1, 60)));
        if ($name === '' || preg_match('/[<>\x00-\x1f]/u', $name)) throw new ApiError(400, 'VALIDATION_FAILED', 'Use a name of 1–60 characters without special symbols.');
        $db = Db::get();
        if (!$db->update('subscriber_profiles', ['displayName' => $name, 'updatedAt' => Db::now()], ['userId' => $a->userId]))
            $db->insert('subscriber_profiles', ['id' => Db::uuid(), 'userId' => $a->userId, 'displayName' => $name, 'ageAssuredAt' => Db::now(), 'ageAssuranceMethod' => 'SELF_DECLARATION', 'createdAt' => Db::now(), 'updatedAt' => Db::now()]);
        self::audit($a->userId, 'account.profile_updated', 'user', $a->userId, $req);
        return ['displayName' => $name];
    }
}
