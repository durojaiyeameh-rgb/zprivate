import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthContext, CurrentAuth, Public, RequirePermission } from '../auth/guards';
import { BillingService } from './billing.service';
import { ConfirmPaymentDto, DestinationDto, PayoutPaidDto, PayoutRequestDto, PurchaseDto, ReasonDto, RefundDto, RejectDto, SubscribeDto, TierDto, UpdateTierDto, VerifyDestinationDto } from './dto';
import { PayoutsService } from './payouts.service';
import { TiersService } from './tiers.service';

const uuid = () => new ParseUUIDPipe();

@ApiTags('billing')
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService, private readonly payouts: PayoutsService, private readonly tiers: TiersService) {}

  // ── tiers ──
  @Public() @Get('creators/:username/tiers') publicTiers(@Param('username') u: string) { return this.tiers.publicForCreator(u); }
  @RequirePermission('tiers:write:own') @Get('studio/tiers') myTiers(@CurrentAuth() a: AuthContext) { return this.tiers.mine(a); }
  @RequirePermission('tiers:write:own') @Post('studio/tiers') @HttpCode(200) createTier(@CurrentAuth() a: AuthContext, @Body() d: TierDto) { return this.tiers.create(a, d); }
  @RequirePermission('tiers:write:own') @Put('studio/tiers/:id') updateTier(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: UpdateTierDto) { return this.tiers.update(a, id, d); }

  // ── subscriber ──
  @RequirePermission('subscription:manage:own') @Throttle({ default: { limit: 20, ttl: 3_600_000 } }) @Post('billing/subscriptions') @HttpCode(200)
  subscribe(@CurrentAuth() a: AuthContext, @Body() d: SubscribeDto) { return this.billing.subscribe(a, d); }
  @RequirePermission('subscription:manage:own') @Get('billing/subscriptions') subs(@CurrentAuth() a: AuthContext) { return this.billing.mySubscriptions(a); }
  @RequirePermission('subscription:manage:own') @Post('billing/subscriptions/:id/renew') @HttpCode(200)
  renew(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.billing.renew(a, id); }
  @RequirePermission('subscription:manage:own') @Post('billing/subscriptions/:id/cancel') @HttpCode(200)
  cancel(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.billing.cancel(a, id); }
  @RequirePermission('purchase:create:own') @Throttle({ default: { limit: 30, ttl: 3_600_000 } }) @Post('billing/purchases') @HttpCode(200)
  purchase(@CurrentAuth() a: AuthContext, @Body() d: PurchaseDto) { return this.billing.purchase(a, d.contentId); }
  @RequirePermission('purchase:create:own') @Get('billing/payments') payments(@CurrentAuth() a: AuthContext) { return this.billing.myPayments(a); }
  @RequirePermission('purchase:create:own') @Post('billing/payments/:id/sent') @HttpCode(200)
  sent(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.billing.markSent(a, id); }

  // ── creator earnings & payouts ──
  @RequirePermission('earnings:read:own') @Get('studio/earnings') async earnings(@CurrentAuth() a: AuthContext) { return this.payouts.earnings(await this.payouts.creatorOwner(a.userId)); }
  @RequirePermission('payout:request:own') @Get('studio/payout-destinations') async dests(@CurrentAuth() a: AuthContext) { return this.payouts.destinations(await this.payouts.creatorOwner(a.userId)); }
  @RequirePermission('payout:request:own') @Post('studio/payout-destinations') @HttpCode(200)
  async addDest(@CurrentAuth() a: AuthContext, @Body() d: DestinationDto) { return this.payouts.addDestination(a, await this.payouts.creatorOwner(a.userId), d); }
  @RequirePermission('payout:request:own') @Post('studio/payout-destinations/:id/remove') @HttpCode(200)
  async rmDest(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.payouts.removeDestination(a, await this.payouts.creatorOwner(a.userId), id); }
  @RequirePermission('payout:request:own') @Get('studio/payouts') async myPayouts(@CurrentAuth() a: AuthContext) { return this.payouts.mine(await this.payouts.creatorOwner(a.userId)); }
  @RequirePermission('payout:request:own') @Throttle({ default: { limit: 10, ttl: 3_600_000 } }) @Post('studio/payouts') @HttpCode(200)
  async requestPayout(@CurrentAuth() a: AuthContext, @Body() d: PayoutRequestDto) { return this.payouts.request(a, await this.payouts.creatorOwner(a.userId), d); }
  @RequirePermission('payout:request:own') @Post('studio/payouts/:id/cancel') @HttpCode(200)
  async cancelPayout(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.payouts.cancel(a, await this.payouts.creatorOwner(a.userId), id); }

  // ── studio-business earnings (owner only) ──
  @RequirePermission('studio:manage:own') @Get('studios/:studioId/earnings') async studioEarnings(@CurrentAuth() a: AuthContext, @Param('studioId', uuid()) s: string) { return this.payouts.earnings(await this.payouts.studioOwner(a.userId, s)); }
  @RequirePermission('studio:manage:own') @Get('studios/:studioId/payout-destinations') async studioDests(@CurrentAuth() a: AuthContext, @Param('studioId', uuid()) s: string) { return this.payouts.destinations(await this.payouts.studioOwner(a.userId, s)); }
  @RequirePermission('studio:manage:own') @Post('studios/:studioId/payout-destinations') @HttpCode(200)
  async studioAddDest(@CurrentAuth() a: AuthContext, @Param('studioId', uuid()) s: string, @Body() d: DestinationDto) { return this.payouts.addDestination(a, await this.payouts.studioOwner(a.userId, s), d); }
  @RequirePermission('studio:manage:own') @Get('studios/:studioId/payouts') async studioPayouts(@CurrentAuth() a: AuthContext, @Param('studioId', uuid()) s: string) { return this.payouts.mine(await this.payouts.studioOwner(a.userId, s)); }
  @RequirePermission('studio:manage:own') @Post('studios/:studioId/payouts') @HttpCode(200)
  async studioRequest(@CurrentAuth() a: AuthContext, @Param('studioId', uuid()) s: string, @Body() d: PayoutRequestDto) { return this.payouts.request(a, await this.payouts.studioOwner(a.userId, s), d); }

  // ── finance console ──
  @RequirePermission('finance:payments:read') @Get('admin/finance/payments/pending') pending() { return this.billing.pending(); }
  @RequirePermission('finance:payment:confirm') @Post('admin/finance/payments/:id/confirm') @HttpCode(200)
  confirm(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: ConfirmPaymentDto) { return this.billing.confirm(a, id, d); }
  @RequirePermission('finance:payment:confirm') @Post('admin/finance/payments/:id/reject') @HttpCode(200)
  reject(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: RejectDto) { return this.billing.reject(a, id, d.reason); }
  @RequirePermission('finance:refund:approve') @Post('admin/finance/payments/:id/refund') @HttpCode(200)
  refund(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: RefundDto) { return this.billing.refund(a, id, d); }
  @RequirePermission('finance:ledger:read') @Get('admin/finance/ledger') ledger() { return this.billing.ledgerSummary(); }

  @RequirePermission('finance:payout:approve') @Get('admin/finance/payout-destinations/unverified') unverified() { return this.payouts.unverifiedDestinations(); }
  @RequirePermission('finance:payout:approve') @Post('admin/finance/payout-destinations/:id/verify') @HttpCode(200)
  verify(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() _d: VerifyDestinationDto) { return this.payouts.verifyDestination(a, id); }
  @RequirePermission('finance:payout:approve') @Get('admin/finance/payouts') queue() { return this.payouts.queue(); }
  @RequirePermission('finance:payout:approve') @Get('admin/finance/payouts/:id/transfer-details') details(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.payouts.detailForPayment(a, id); }
  @RequirePermission('finance:payout:approve') @Post('admin/finance/payouts/:id/approve') @HttpCode(200)
  approve(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) { return this.payouts.approve(a, id); }
  @RequirePermission('finance:payout:approve') @Post('admin/finance/payouts/:id/reject') @HttpCode(200)
  rejectPayout(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: ReasonDto) { return this.payouts.reject(a, id, d.reason); }
  @RequirePermission('finance:payout:approve') @Post('admin/finance/payouts/:id/paid') @HttpCode(200)
  paid(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: PayoutPaidDto) { return this.payouts.markPaid(a, id, d.bankReference); }
  @RequirePermission('finance:payout:approve') @Post('admin/finance/payouts/:id/failed') @HttpCode(200)
  failed(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string, @Body() d: ReasonDto) { return this.payouts.markFailed(a, id, d.reason); }
}
