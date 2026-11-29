<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{AdminOps, Analytics, Compliance, Messaging, Notify, Referrals, Request, Router, Safety};

/** Notifications, messaging, reports, appeals, and the admin overview / users / settings operations. */
final class SafetyRoutes
{
    public static function register(Router $r): void
    {
        $r->get('/notifications', fn (Request $q) => Notify::list($q->auth->userId));
        $r->post('/notifications/read', fn (Request $q) => Notify::markRead($q->auth->userId, $q), ['throttle' => [60, 60]]);

        $r->get('/messages/threads', fn (Request $q) => Messaging::threads($q->auth));
        $r->get('/messages/unread', fn (Request $q) => ['unread' => Messaging::unreadTotal($q->auth->userId)]);
        $r->post('/messages', fn (Request $q) => Messaging::start($q->auth, $q), ['throttle' => [20, 60]]);
        $r->get('/messages/threads/:id', fn (Request $q) => Messaging::read($q->auth, $q->uuidParam('id')));
        $r->post('/messages/threads/:id', fn (Request $q) => Messaging::reply($q->auth, $q->uuidParam('id'), $q), ['throttle' => [30, 60]]);
        $r->post('/messages/threads/:id/block', fn (Request $q) => Messaging::block($q->auth, $q->uuidParam('id')), ['throttle' => [20, 60]]);

        $r->post('/reports', fn (Request $q) => Safety::report($q->auth, $q), ['perm' => 'report:create', 'throttle' => [10, 60]]);
        $r->get('/admin/reports', fn () => Safety::reportQueue(), ['perm' => 'moderation:queue:read']);
        $r->post('/admin/reports/:id/decide', fn (Request $q) => Safety::decideReport($q->auth, $q->uuidParam('id'), $q), ['perm' => 'moderation:decide']);
        $r->get('/admin/reports/:id/message', fn (Request $q) => Safety::reportedMessage($q->auth, $q->uuidParam('id')), ['perm' => 'messages:read:reported-only']);

        $r->post('/appeals', fn (Request $q) => Safety::appeal($q->auth, $q), ['perm' => 'content:write:own', 'throttle' => [10, 60]]);
        $r->get('/appeals/mine', fn (Request $q) => Safety::myAppeals($q->auth), ['perm' => 'content:write:own']);
        $r->get('/admin/appeals', fn () => Safety::appealQueue(), ['perm' => 'moderation:appeals:decide']);
        $r->post('/admin/appeals/:id/decide', fn (Request $q) => Safety::decideAppeal($q->auth, $q->uuidParam('id'), $q), ['perm' => 'moderation:appeals:decide']);

        $r->get('/studio/analytics', fn (Request $q) => Analytics::creator($q->auth, (int) ($q->query['days'] ?? 30)), ['perm' => 'earnings:read:own']);
        $r->get('/studio/referrals', fn (Request $q) => Referrals::mine($q->auth), ['perm' => 'earnings:read:own']);

        $r->get('/admin/security/malware', fn () => \Zg\Scanner::dashboard(), ['perm' => 'audit:read']);

        $r->get('/admin/compliance', fn () => Compliance::overview(), ['perm' => 'audit:read']);
        $r->get('/admin/compliance/docs/:slug', fn (Request $q) => Compliance::document((string) ($q->params['slug'] ?? '')), ['perm' => 'audit:read']);
        $r->put('/admin/compliance/items/:ref', fn (Request $q) => Compliance::updateItem($q->auth, (string) ($q->params['ref'] ?? ''), $q), ['perm' => 'policy:write']);
        $r->post('/admin/compliance/docs/:slug/approve', fn (Request $q) => Compliance::approveDocument($q->auth, (string) ($q->params['slug'] ?? ''), $q), ['perm' => 'policy:write', 'throttle' => [10, 60]]);

        $r->get('/admin/overview', fn (Request $q) => AdminOps::overview($q->auth), ['perm' => 'users:read:limited']);
        $r->get('/admin/users', fn (Request $q) => AdminOps::users($q), ['perm' => 'users:read:limited', 'throttle' => [60, 60]]);
        $r->post('/admin/users/:id/suspend', fn (Request $q) => AdminOps::setSuspended($q->auth, $q->uuidParam('id'), $q, true), ['perm' => 'users:suspend']);
        $r->post('/admin/users/:id/reinstate', fn (Request $q) => AdminOps::setSuspended($q->auth, $q->uuidParam('id'), $q, false), ['perm' => 'users:suspend']);
        $r->get('/admin/settings', fn () => AdminOps::settings(), ['perm' => 'audit:read']);
        $r->post('/admin/settings/gate', fn (Request $q) => AdminOps::setGate($q->auth, $q), ['perm' => 'policy:write']);
    }
}
