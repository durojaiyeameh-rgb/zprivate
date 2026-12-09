<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{Auth, Creators, Identity, Leads, Listings, Request, Router, Studios};

/** Creators, identity verification and studios. */
final class PeopleRoutes
{
    public static function register(Router $r): void
    {
        // creators
        $r->post('/creators/me/application', fn (Request $q) => Creators::start($q->auth, $q), ['perm' => 'creator:apply']);
        $r->get('/creators/me/application', fn (Request $q) => Creators::myApplication($q->auth->userId), ['perm' => 'creator:apply']);
        $r->put('/creators/me/profile', fn (Request $q) => Creators::upsertProfile($q->auth, $q), ['perm' => 'creator:apply']);
        $r->post('/creators/me/application/submit', fn (Request $q) => Creators::submit($q->auth), ['perm' => 'creator:apply']);
        $r->get('/creators/username-available', fn (Request $q) => Creators::usernameAvailable((string) ($q->query['username'] ?? ''), $q->auth->userId), ['perm' => 'creator:apply', 'throttle' => [30, 1]]);
        $r->put('/creators/me/listing', fn (Request $q) => Creators::setListing($q->auth, $q), ['perm' => 'creator:apply']);
        $r->get('/creators/featured', fn (Request $q) => Creators::featured((int) ($q->query['n'] ?? 6)), ['public' => true, 'throttle' => [60, 1]]);
        $r->get('/creators/invited', fn () => Listings::counts(), ['public' => true, 'throttle' => [60, 1]]);
        $r->get('/creators/directory', fn () => Creators::directory(), ['public' => true, 'throttle' => [60, 1]]);
        $r->get('/creators/:username', fn (Request $q) => Creators::publicProfile($q->params['username'], $q->auth), ['public' => true, 'throttle' => [120, 1]]);
        $r->get('/admin/creator-applications', fn () => Creators::reviewQueue(), ['perm' => 'creators:applications:review']);
        $r->post('/admin/creator-applications/:id/review', fn (Request $q) => Creators::review($q->auth, $q->uuidParam('id'), $q), ['perm' => 'creators:applications:review']);

        // creator lead capture (public landing page) and staff follow-up
        $r->post('/leads/creators', fn (Request $q) => Leads::submit($q), ['public' => true, 'throttle' => [5, 60]]);
        $r->get('/admin/leads', fn () => Leads::queue(), ['perm' => 'creators:applications:review']);
        $r->post('/admin/leads/:id/status', fn (Request $q) => Leads::setStatus($q->auth, $q->uuidParam('id'), $q), ['perm' => 'creators:applications:review']);

        // creator page listings: list with an email, claim by verifying it
        $r->post('/listings/request', fn (Request $q) => Listings::request($q), ['public' => true, 'throttle' => [5, 60]]);
        $r->post('/listings/claim', fn (Request $q) => Listings::claim($q), ['public' => true, 'throttle' => [10, 60]]);
        $r->get('/listings/unclaimed', fn () => Listings::unclaimed(), ['public' => true, 'throttle' => [60, 1]]);
        $r->post('/listings/claim-request', fn (Request $q) => Listings::claimByUsername($q), ['public' => true, 'throttle' => [5, 60]]);
        $r->post('/admin/listings/:id/remove', fn (Request $q) => Listings::remove($q->auth, $q->uuidParam('id'), $q), ['perm' => 'creators:applications:review', 'throttle' => [30, 60]]);
        $r->get('/admin/listings', fn () => Listings::queue(), ['perm' => 'creators:applications:review']);
        $r->post('/admin/listings/bulk', fn (Request $q) => Listings::bulkInvite($q->auth, $q), ['perm' => 'creators:applications:review', 'throttle' => [6, 60]]);
        $r->post('/admin/listings', fn (Request $q) => Listings::staffInvite($q->auth, $q), ['perm' => 'creators:applications:review', 'throttle' => [30, 60]]);

        // identity
        $r->post('/identity/submit', fn (Request $q) => Identity::submitOwn($q->auth, $q), ['throttle' => [5, 60]]);
        $r->get('/identity/verifications', fn (Request $q) => Identity::myVerifications($q->auth->userId));
        $r->get('/admin/verifications', fn (Request $q) => Identity::queue(in_array($q->query['kind'] ?? '', ['CREATOR_IDENTITY', 'STUDIO_BUSINESS'], true) ? $q->query['kind'] : null), ['perm' => 'identity:verification:review']);
        $r->post('/admin/verifications/:id/review', fn (Request $q) => Identity::review($q->auth, $q->uuidParam('id'), $q), ['perm' => 'identity:verification:review']);
        $r->post('/admin/identity/:userId/read', fn (Request $q) => Identity::readForStaff($q->auth, $q->uuidParam('userId'), $q), ['perm' => 'identity:read']);

        // studios
        $r->post('/studios', fn (Request $q) => Studios::create($q->auth, $q), ['perm' => 'studio:create']);
        $r->get('/studios/mine', fn (Request $q) => Studios::mine($q->auth->userId), ['perm' => 'studio:manage:own']);
        $r->post('/studios/:id/business-verification', fn (Request $q) => Studios::submitBusiness($q->auth, $q->uuidParam('id'), $q), ['perm' => 'studio:manage:own']);
        $r->post('/studios/:id/invitations', fn (Request $q) => Studios::inviteCreator($q->auth, $q->uuidParam('id'), $q), ['perm' => 'studio:creator:invite']);
        $r->get('/studio-invitations', fn (Request $q) => Studios::myInvitations($q->auth->userId), ['perm' => 'creator:apply']);
        $r->post('/studio-invitations/:id/respond', fn (Request $q) => Studios::respond($q->auth, $q->uuidParam('id'), $q), ['perm' => 'creator:apply']);
        $r->post('/studio-relationships/:id/revoke', fn (Request $q) => Studios::revoke($q->auth, $q->uuidParam('id')), ['perm' => 'creator:apply']);
    }
}
