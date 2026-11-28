<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{Auth, Config, Request, Response, Router};

final class AuthRoutes
{
    public static function register(Router $r): void
    {
        $r->post('/auth/register', fn (Request $q) => Auth::register($q), ['public' => true, 'throttle' => [5, 60]]);
        $r->post('/auth/verify-email', fn (Request $q) => Auth::verifyEmail($q), ['public' => true, 'throttle' => [10, 60]]);
        $r->post('/auth/resend-verification', fn (Request $q) => Auth::resendVerification($q), ['public' => true, 'throttle' => [5, 60]]);

        $r->post('/auth/login', function (Request $q) {
            $s = Auth::login($q);
            Response::setSessionCookie(Auth::cookieName(), $s['token'], intdiv($s['expiresAt'], 1000));
            return ['csrfToken' => $s['csrf'], 'mfaRequired' => $s['mfaRequired']];
        }, ['public' => true, 'throttle' => [10, 15]]);

        $r->post('/auth/logout', function (Request $q) {
            $out = Auth::logout($q->auth, $q);
            Response::clearSessionCookie(Auth::cookieName());
            return $out;
        }, ['partial' => true]);

        $r->get('/auth/session', fn (Request $q) => [
            'csrfToken' => Auth::csrfFor($q->auth->token),
            'mfaRequired' => $q->auth->mfaEnabled && $q->auth->mfaPassedAt === null,
            'user' => Auth::me($q->auth),
        ], ['partial' => true]);

        $r->post('/auth/sessions/revoke-others', function (Request $q) { Auth::revokeAll($q->auth->userId, $q->auth->sessionId); return ['status' => 'ok']; });
        $r->post('/auth/forgot-password', fn (Request $q) => Auth::requestPasswordReset($q), ['public' => true, 'throttle' => [5, 60]]);
        $r->post('/auth/reset-password', fn (Request $q) => Auth::resetPassword($q), ['public' => true, 'throttle' => [10, 60]]);
        $r->post('/auth/change-password', fn (Request $q) => Auth::changePassword($q->auth, $q), ['throttle' => [5, 60]]);
        $r->post('/account/profile', fn (Request $q) => Auth::updateProfile($q->auth, $q), ['throttle' => [20, 60]]);
        $r->post('/auth/mfa/setup', fn (Request $q) => Auth::beginMfaSetup($q->auth));
        $r->post('/auth/mfa/confirm', fn (Request $q) => Auth::confirmMfaSetup($q->auth, $q), ['throttle' => [10, 15]]);
        $r->post('/auth/mfa/verify', fn (Request $q) => Auth::verifyMfa($q->auth, $q), ['partial' => true, 'throttle' => [10, 15]]);
        $r->post('/auth/mfa/disable', fn (Request $q) => Auth::disableMfa($q->auth, $q), ['throttle' => [5, 15]]);
        // Phone/SMS verification is intentionally not offered: there is no SMS provider on this host (no fake endpoint).
    }
}
