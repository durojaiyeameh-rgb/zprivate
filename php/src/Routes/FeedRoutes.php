<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{Circle, Feed, Follows, Lifecycle, Payouts, Referrals, Request, Router};

/** Community feed, Zeitgeist Circle section, and the admin content/distribution controls. Default-deny like every other route file. */
final class FeedRoutes
{
    public static function register(Router $r): void
    {
        // ── members ──
        $r->get('/feed', fn (Request $q) => Feed::timeline($q->auth->userId, (int) ($q->query['page'] ?? 1), (int) ($q->query['limit'] ?? 12)), ['throttle' => [90, 1]]);
        $r->get('/feed/public', fn (Request $q) => Feed::publicPreview((int) ($q->query['n'] ?? 6)), ['public' => true, 'throttle' => [60, 1]]);
        $r->get('/feed/prefs', fn (Request $q) => Feed::prefs($q->auth->userId));
        $r->put('/feed/prefs', fn (Request $q) => Feed::setPrefs($q->auth->userId, $q), ['throttle' => [20, 60]]);
        $r->get('/feed/posts/:id', fn (Request $q) => Feed::post($q->uuidParam('id'), $q->auth?->userId), ['public' => true, 'throttle' => [120, 1]]);
        $r->post('/feed/posts/:id/react', fn (Request $q) => Feed::react($q->auth->userId, $q->uuidParam('id'), (string) $q->str('kind', 3, 10)), ['throttle' => [60, 1]]);
        $r->post('/feed/posts/:id/vote', fn (Request $q) => Feed::vote($q->auth->userId, $q->uuidParam('id'), $q->uuidFrom('optionId')), ['throttle' => [30, 1]]);
        $r->post('/feed/posts/:id/share', fn (Request $q) => Feed::share($q->auth?->userId, $q->uuidParam('id')), ['public' => true, 'throttle' => [30, 1]]);
        $r->get('/feed/posts/:id/comments', fn (Request $q) => Feed::comments($q->uuidParam('id'), (int) ($q->query['page'] ?? 1)), ['throttle' => [90, 1]]);
        $r->post('/feed/posts/:id/comments', fn (Request $q) => Feed::comment($q->auth->userId, $q->uuidParam('id'), (string) $q->str('body', 1, 1000)), ['throttle' => [10, 1]]);
        $r->delete('/feed/comments/:id', fn (Request $q) => Feed::deleteComment($q->auth, $q->uuidParam('id'), false), ['throttle' => [30, 1]]);

        // ── Zeitgeist Circle (browse is public; adults-only series are locked for visitors) ──
        $r->get('/circle/series', fn (Request $q) => Circle::seriesList($q->auth?->userId), ['public' => true, 'throttle' => [60, 1]]);
        $r->get('/circle/issues', fn (Request $q) => Circle::issues($q->auth?->userId, isset($q->query['series']) && is_string($q->query['series']) ? $q->query['series'] : null, (int) ($q->query['page'] ?? 1)), ['public' => true, 'throttle' => [60, 1]]);
        $r->post('/circle/series/:slug/follow', fn (Request $q) => Circle::follow($q->auth->userId, (string) $q->params['slug'], true), ['throttle' => [30, 1]]);
        $r->delete('/circle/series/:slug/follow', fn (Request $q) => Circle::follow($q->auth->userId, (string) $q->params['slug'], false), ['throttle' => [30, 1]]);
        $r->post('/circle/click', function (Request $q) {
            $kind = (string) $q->enum('kind', ['READ', 'SUBSCRIBE']);
            $issue = isset($q->body['issueId']) ? $q->uuidFrom('issueId') : null;
            $series = isset($q->body['seriesSlug']) ? (string) $q->str('seriesSlug', 1, 60) : null;
            return Circle::click($q->auth?->userId, $issue, $series, $kind);
        }, ['public' => true, 'throttle' => [60, 1]]);

        // ── invites, follows, lifecycle email ──
        $r->get('/referrals/mine', fn (Request $q) => Referrals::memberView($q->auth));
        // member cash-out: any signed-in member with referral earnings, minimum N3,000, paid by bank transfer after finance approval
        $mine = fn (Request $q) => Payouts::memberOwner($q->auth->userId);
        $r->get('/me/earnings', fn (Request $q) => Payouts::earnings($mine($q)));
        $r->get('/me/payout-destinations', fn (Request $q) => Payouts::destinations($mine($q)));
        $r->post('/me/payout-destinations', fn (Request $q) => Payouts::addDestination($q->auth, $mine($q), $q), ['throttle' => [10, 60]]);
        $r->post('/me/payout-destinations/:id/remove', fn (Request $q) => Payouts::removeDestination($q->auth, $mine($q), $q->uuidParam('id')));
        $r->get('/me/payouts', fn (Request $q) => Payouts::mine($mine($q)));
        $r->post('/me/payouts', fn (Request $q) => Payouts::request($q->auth, $mine($q), $q), ['throttle' => [10, 60]]);
        $r->post('/me/payouts/:id/cancel', fn (Request $q) => Payouts::cancel($q->auth, $mine($q), $q->uuidParam('id')));
        $r->get('/me/following', fn (Request $q) => Follows::mine($q->auth->userId));
        $r->post('/creators/:username/follow', fn (Request $q) => Follows::follow($q->auth, (string) $q->params['username']), ['throttle' => [30, 1]]);
        $r->delete('/creators/:username/follow', fn (Request $q) => Follows::unfollow($q->auth, (string) $q->params['username']), ['throttle' => [30, 1]]);
        $r->post('/email/unsubscribe', fn (Request $q) => Lifecycle::unsubscribe((string) $q->str('u', 1, 64), (string) $q->str('t', 1, 200)), ['public' => true, 'throttle' => [20, 1]]);
        // ── admin ──
        $r->get('/admin/referrals/summary', fn () => Referrals::bonusSummary(), ['perm' => 'feed:manage']);
        $r->get('/admin/feed/overview', fn () => Feed::overview(), ['perm' => 'feed:manage']);
        $r->get('/admin/feed/posts', fn (Request $q) => Feed::adminPosts(is_string($q->query['status'] ?? null) ? $q->query['status'] : '', (int) ($q->query['page'] ?? 1)), ['perm' => 'feed:manage']);
        $r->post('/admin/feed/posts', fn (Request $q) => Feed::createPost($q->auth, $q->body, 'adm:' . bin2hex(random_bytes(8))), ['perm' => 'feed:manage', 'throttle' => [60, 60]]);
        $r->put('/admin/feed/posts/:id', fn (Request $q) => Feed::updatePost($q->auth, $q->uuidParam('id'), $q->body), ['perm' => 'feed:manage']);
        $r->post('/admin/feed/posts/:id/:action', fn (Request $q) => Feed::transition($q->auth, $q->uuidParam('id'), (string) $q->params['action']), ['perm' => 'feed:manage']);
        $r->post('/admin/feed/automation', function (Request $q) {
            $paused = (bool) $q->bool('paused');
            Feed::setSetting('feed.automation_paused', $paused, $q->auth->userId);
            \Zg\Audit::record(['actorUserId' => $q->auth->userId, 'actorRoles' => $q->auth->roles, 'action' => $paused ? 'feed.automation_paused' : 'feed.automation_resumed', 'resourceType' => 'feed']);
            return ['automationPaused' => $paused];
        }, ['perm' => 'feed:manage', 'throttle' => [20, 60]]);
        $r->post('/admin/feed/calendar/import', function (Request $q) {
            $file = dirname(__DIR__, 2) . '/content/calendar.json';
            $cal = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
            if (!is_array($cal)) throw new \Zg\ApiError(404, 'NOT_FOUND', 'No content calendar is installed on the server.');
            return Feed::importCalendar($q->auth, $cal);
        }, ['perm' => 'feed:manage', 'throttle' => [5, 60]]);
        $r->delete('/admin/feed/comments/:id', fn (Request $q) => Feed::deleteComment($q->auth, $q->uuidParam('id'), true), ['perm' => 'moderation:decide']);

        $r->get('/admin/circle/overview', fn () => Circle::adminOverview(), ['perm' => 'feed:manage']);
        $r->post('/admin/circle/sync', fn (Request $q) => Circle::sync('admin', $q->auth), ['perm' => 'feed:manage', 'throttle' => [6, 10]]);
        $r->post('/admin/circle/settings', function (Request $q) {
            foreach (['autoAnnounce' => 'circle.auto_announce', 'requireApproval' => 'circle.require_approval'] as $k => $key)
                if (array_key_exists($k, $q->body)) Feed::setSetting($key, (bool) $q->bool($k), $q->auth->userId);
            \Zg\Audit::record(['actorUserId' => $q->auth->userId, 'actorRoles' => $q->auth->roles, 'action' => 'circle.settings_changed', 'resourceType' => 'circle', 'metadata' => array_intersect_key($q->body, ['autoAnnounce' => 1, 'requireApproval' => 1])]);
            return ['autoAnnounce' => (bool) Feed::setting('circle.auto_announce', true), 'requireApproval' => (bool) Feed::setting('circle.require_approval', false)];
        }, ['perm' => 'feed:manage', 'throttle' => [20, 60]]);
        $r->get('/admin/circle/issues/:id/preview', fn (Request $q) => Circle::preview($q->uuidParam('id')), ['perm' => 'feed:manage']);
        $r->post('/admin/circle/issues/:id/:action', fn (Request $q) => Circle::adminAct($q->auth, $q->uuidParam('id'), (string) $q->params['action'], $q->body), ['perm' => 'feed:manage', 'throttle' => [60, 10]]);
    }
}
