<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{Auth, Billing, Content, Ledger, Media, Payouts, Request, Router, Tiers};

/** Content studio, media, moderation, memberships, payments, earnings, payouts and the finance console. */
final class CommerceRoutes
{
    public static function register(Router $r): void
    {
        // ── creator studio: content ──
        $r->post('/studio/content', fn (Request $q) => Content::create($q->auth, $q), ['perm' => 'content:write:own']);
        $r->get('/studio/content', fn (Request $q) => Content::mine($q->auth), ['perm' => 'content:write:own']);
        $r->put('/studio/content/:id', fn (Request $q) => Content::update($q->auth, $q->uuidParam('id'), $q), ['perm' => 'content:write:own']);
        $r->put('/studio/content/:id/access', fn (Request $q) => Content::setAccess($q->auth, $q->uuidParam('id'), $q), ['perm' => 'content:write:own']);
        $r->post('/studio/content/:id/rights', fn (Request $q) => Content::declareRights($q->auth, $q->uuidParam('id'), $q), ['perm' => 'content:write:own']);
        $r->post('/studio/content/:id/media/:assetId', fn (Request $q) => Content::attachMedia($q->auth, $q->uuidParam('id'), $q->uuidParam('assetId')), ['perm' => 'content:write:own']);
        $r->post('/studio/content/:id/submit', fn (Request $q) => Content::submit($q->auth, $q->uuidParam('id')), ['perm' => 'content:submit:own']);
        $r->post('/studio/content/:id/archive', fn (Request $q) => Content::archive($q->auth, $q->uuidParam('id')), ['perm' => 'content:write:own']);

        // ── uploads ──
        $r->post('/media/uploads', fn (Request $q) => Media::startUpload($q->auth, $q), ['perm' => 'content:write:own', 'throttle' => [60, 60]]);
        $r->put('/media/uploads/:id', fn (Request $q) => Media::completeUpload($q->auth, $q->uuidParam('id'), $q->readRaw(\Zg\Config::get()->int('MAX_UPLOAD_BYTES'))), ['perm' => 'content:write:own', 'throttle' => [60, 60]]);

        // ── moderation ──
        $r->get('/admin/moderation/content', fn () => Content::moderationQueue(), ['perm' => 'moderation:queue:read']);
        $r->post('/admin/moderation/content/:id/decide', fn (Request $q) => Content::decide($q->auth, $q->uuidParam('id'), $q), ['perm' => 'moderation:decide']);
        $r->post('/admin/moderation/content/:id/takedown', fn (Request $q) => Content::takedown($q->auth, $q->uuidParam('id'), $q), ['perm' => 'moderation:takedown']);

        // ── consumption ──
        $r->get('/content/public', fn () => Content::publicFeed(), ['public' => true, 'throttle' => [120, 1]]);
        $r->get('/content/:id', fn (Request $q) => Content::view($q->auth?->userId, $q->uuidParam('id')), ['public' => true, 'throttle' => [240, 1]]);
        $r->get('/media/:id', fn (Request $q) => Media::deliver($q->auth, $q), ['perm' => 'content:consume:entitled', 'nolimit' => true]);

        // ── tiers ──
        $r->get('/creators/:username/tiers', fn (Request $q) => Tiers::publicFor($q->params['username']), ['public' => true, 'throttle' => [120, 1]]);
        $r->get('/studio/tiers', fn (Request $q) => Tiers::mine($q->auth), ['perm' => 'tiers:write:own']);
        $r->post('/studio/tiers', fn (Request $q) => Tiers::create($q->auth, $q), ['perm' => 'tiers:write:own']);
        $r->put('/studio/tiers/:id', fn (Request $q) => Tiers::update($q->auth, $q->uuidParam('id'), $q), ['perm' => 'tiers:write:own']);

        // ── subscriber billing ──
        $r->post('/billing/subscriptions', fn (Request $q) => Billing::subscribe($q->auth, $q), ['perm' => 'subscription:manage:own', 'throttle' => [20, 60]]);
        $r->get('/billing/subscriptions', fn (Request $q) => Billing::mySubscriptions($q->auth), ['perm' => 'subscription:manage:own']);
        $r->post('/billing/subscriptions/:id/renew', fn (Request $q) => Billing::renew($q->auth, $q->uuidParam('id')), ['perm' => 'subscription:manage:own']);
        $r->post('/billing/subscriptions/:id/cancel', fn (Request $q) => Billing::cancel($q->auth, $q->uuidParam('id'), $q), ['perm' => 'subscription:manage:own']);
        $r->post('/billing/purchases', fn (Request $q) => Billing::purchase($q->auth, $q), ['perm' => 'purchase:create:own', 'throttle' => [30, 60]]);
        $r->get('/billing/payments', fn (Request $q) => Billing::myPayments($q->auth), ['perm' => 'purchase:create:own']);
        $r->post('/billing/payments/:id/sent', fn (Request $q) => Billing::markSent($q->auth, $q->uuidParam('id')), ['perm' => 'purchase:create:own']);

        // ── creator earnings & payouts ──
        $own = fn (Request $q) => Payouts::creatorOwner($q->auth->userId);
        $r->get('/studio/earnings', fn (Request $q) => Payouts::earnings($own($q)), ['perm' => 'earnings:read:own']);
        $r->get('/studio/payout-destinations', fn (Request $q) => Payouts::destinations($own($q)), ['perm' => 'payout:request:own']);
        $r->post('/studio/payout-destinations', fn (Request $q) => Payouts::addDestination($q->auth, $own($q), $q), ['perm' => 'payout:request:own']);
        $r->post('/studio/payout-destinations/:id/remove', fn (Request $q) => Payouts::removeDestination($q->auth, $own($q), $q->uuidParam('id')), ['perm' => 'payout:request:own']);
        $r->get('/studio/payouts', fn (Request $q) => Payouts::mine($own($q)), ['perm' => 'payout:request:own']);
        $r->post('/studio/payouts', fn (Request $q) => Payouts::request($q->auth, $own($q), $q), ['perm' => 'payout:request:own', 'throttle' => [10, 60]]);
        $r->post('/studio/payouts/:id/cancel', fn (Request $q) => Payouts::cancel($q->auth, $own($q), $q->uuidParam('id')), ['perm' => 'payout:request:own']);

        // ── studio-business earnings (owner only) ──
        $sown = fn (Request $q) => Payouts::studioOwner($q->auth->userId, $q->uuidParam('studioId'));
        $r->get('/studios/:studioId/earnings', fn (Request $q) => Payouts::earnings($sown($q)), ['perm' => 'studio:manage:own']);
        $r->get('/studios/:studioId/payout-destinations', fn (Request $q) => Payouts::destinations($sown($q)), ['perm' => 'studio:manage:own']);
        $r->post('/studios/:studioId/payout-destinations', fn (Request $q) => Payouts::addDestination($q->auth, $sown($q), $q), ['perm' => 'studio:manage:own']);
        $r->get('/studios/:studioId/payouts', fn (Request $q) => Payouts::mine($sown($q)), ['perm' => 'studio:manage:own']);
        $r->post('/studios/:studioId/payouts', fn (Request $q) => Payouts::request($q->auth, $sown($q), $q), ['perm' => 'studio:manage:own', 'throttle' => [10, 60]]);

        // ── finance console ──
        $r->get('/admin/finance/payments/pending', fn () => Billing::pending(), ['perm' => 'finance:payments:read']);
        $r->post('/admin/finance/payments/:id/confirm', fn (Request $q) => Billing::confirm($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:payment:confirm']);
        $r->post('/admin/finance/payments/:id/reject', fn (Request $q) => Billing::reject($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:payment:confirm']);
        $r->post('/admin/finance/payments/:id/refund', fn (Request $q) => Billing::refund($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:refund:approve']);
        $r->get('/admin/finance/ledger', fn () => Ledger::summary(), ['perm' => 'finance:ledger:read']);
        $r->get('/admin/finance/payout-destinations/unverified', fn () => Payouts::unverifiedDestinations(), ['perm' => 'finance:payout:approve']);
        $r->post('/admin/finance/payout-destinations/:id/verify', fn (Request $q) => Payouts::verifyDestination($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:payout:approve']);
        $r->get('/admin/finance/payouts', fn () => Payouts::queue(), ['perm' => 'finance:payout:approve']);
        $r->get('/admin/finance/payouts/:id/transfer-details', fn (Request $q) => Payouts::transferDetails($q->auth, $q->uuidParam('id')), ['perm' => 'finance:payout:approve']);
        $r->post('/admin/finance/payouts/:id/approve', fn (Request $q) => Payouts::approve($q->auth, $q->uuidParam('id')), ['perm' => 'finance:payout:approve']);
        $r->post('/admin/finance/payouts/:id/reject', fn (Request $q) => Payouts::reject($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:payout:approve']);
        $r->post('/admin/finance/payouts/:id/paid', fn (Request $q) => Payouts::markPaid($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:payout:approve']);
        $r->post('/admin/finance/payouts/:id/failed', fn (Request $q) => Payouts::markFailed($q->auth, $q->uuidParam('id'), $q), ['perm' => 'finance:payout:approve']);
    }
}
