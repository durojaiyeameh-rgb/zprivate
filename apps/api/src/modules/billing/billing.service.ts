import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { ManualBankTransferProvider } from '../payments/bank-transfer.provider';
import { LedgerService } from '../payments/ledger.service';
import { PAYMENT_PROVIDER, PaymentProvider } from '../payments/payment-provider';
import { ActivationGateService } from '../policy/activation-gate.service';
import { PrismaService } from '../prisma/prisma.service';

type Row = Record<string, any>;
const OPEN = ['INITIATED', 'PENDING'];

export function addMonths(d: Date, n: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + n);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last)); // 31 Jan + 1 month = 28/29 Feb, not 3 Mar
  return out;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly gates: ActivationGateService,
    private readonly ledger: LedgerService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Serialises concurrent work on one business object. No-op on the in-memory test double. */
  private async lock(tx: any, key: string) {
    if (typeof tx.$executeRaw === 'function') await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
  private bank() {
    if (!(this.provider instanceof ManualBankTransferProvider)) throw new ServiceUnavailableException({ code: 'PAYMENTS_NOT_CONFIGURED', message: 'Payments are not available yet.' });
    return this.provider.bank;
  }
  private instructions(p: Row) {
    return {
      paymentId: p.id, reference: p.providerRef, amountKobo: Number(p.amountKobo), status: p.status, bank: this.bank(),
      note: 'Transfer exactly this amount and put the reference in the narration. Access starts when our finance team confirms the credit — usually within one business day.',
    };
  }

  private async payer(auth: AuthContext) {
    const profile = await this.prisma.subscriberProfile.findUnique({ where: { userId: auth.userId } });
    if (!profile?.ageAssuredAt) throw new ForbiddenException({ code: 'AGE_ASSURANCE_REQUIRED', message: 'Confirm you are 18 or over before paying.' });
  }

  private async newPayment(args: { userId: string; creatorAccountId: string; purpose: 'SUBSCRIPTION_CHARGE' | 'PURCHASE'; amountKobo: bigint; subscriptionId?: string; purchaseId?: string; seq: string }) {
    const checkout = await this.provider.createCheckout({
      idempotencyKey: `${args.purpose}:${args.subscriptionId ?? args.purchaseId}:${args.seq}`, amountKobo: args.amountKobo, currency: 'NGN', customerRef: args.userId, purpose: args.purpose,
      returnUrl: `${this.config.PUBLIC_WEB_URL}/billing`, metadata: {},
    });
    return this.prisma.payment.create({
      data: {
        userId: args.userId, creatorAccountId: args.creatorAccountId, purpose: args.purpose, subscriptionId: args.subscriptionId ?? null, purchaseId: args.purchaseId ?? null,
        provider: this.provider.name, providerRef: checkout.providerRef, idempotencyKey: `${args.purpose}:${args.subscriptionId ?? args.purchaseId}:${args.seq}`,
        amountKobo: args.amountKobo, commissionBps: this.config.PLATFORM_COMMISSION_BPS,
      },
    });
  }

  // ───────────── subscriber: start / renew / cancel ─────────────
  async subscribe(auth: AuthContext, dto: { tierId: string; interval: 'MONTHLY' | 'ANNUAL' }) {
    await this.gates.assertTransactionsEnabled();
    this.bank();
    await this.payer(auth);
    const tier = await this.prisma.membershipTier.findUnique({ where: { id: dto.tierId } });
    const acct = tier && (await this.prisma.creatorAccount.findUnique({ where: { id: tier.creatorAccountId } }));
    if (!tier || !tier.isActive || acct?.status !== 'APPROVED') throw new NotFoundException({ code: 'NOT_FOUND', message: 'That membership is not available.' });
    if (acct.userId === auth.userId) throw new BadRequestException({ code: 'OWN_TIER', message: 'You cannot subscribe to yourself.' });
    const price = dto.interval === 'ANNUAL' ? tier.annualPriceKobo : tier.monthlyPriceKobo;
    if (!price) throw new BadRequestException({ code: 'INTERVAL_UNAVAILABLE', message: 'Annual billing is not offered for this tier.' });

    const existing = await this.prisma.subscription.findMany({ where: { subscriberId: auth.userId, creatorAccountId: acct.id } });
    const live = existing.find((s: Row) => s.status === 'ACTIVE' || s.status === 'PAST_DUE');
    if (live) throw new ConflictException({ code: 'ALREADY_SUBSCRIBED', message: 'You already have a membership with this creator. Renew or change it from your billing page.' });
    const pending = existing.find((s: Row) => s.status === 'INCOMPLETE' && s.tierId === tier.id && s.interval === dto.interval);
    if (pending) {
      const open = (await this.prisma.payment.findMany({ where: { subscriptionId: pending.id } })).find((p: Row) => OPEN.includes(p.status));
      if (open) return this.instructions(open); // idempotent: same request returns the same reference
    }
    const sub = pending ?? (await this.prisma.subscription.create({ data: { subscriberId: auth.userId, creatorAccountId: acct.id, tierId: tier.id, interval: dto.interval, priceKobo: price } }));
    const n = (await this.prisma.payment.findMany({ where: { subscriptionId: sub.id } })).length;
    const payment = await this.newPayment({ userId: auth.userId, creatorAccountId: acct.id, purpose: 'SUBSCRIPTION_CHARGE', amountKobo: price, subscriptionId: sub.id, seq: String(n + 1) });
    await this.audit.record({ actorUserId: auth.userId, action: 'payment.initiated', resourceType: 'payment', resourceId: payment.id, metadata: { purpose: 'SUBSCRIPTION_CHARGE', amountKobo: Number(price) } });
    return this.instructions(payment);
  }

  async renew(auth: AuthContext, subscriptionId: string) {
    await this.gates.assertTransactionsEnabled();
    this.bank();
    const sub = await this.ownSub(auth.userId, subscriptionId);
    if (!['ACTIVE', 'EXPIRED', 'PAST_DUE'].includes(sub.status)) throw new ConflictException({ code: 'INVALID_STATE', message: 'This membership cannot be renewed.' });
    const tier = await this.prisma.membershipTier.findUnique({ where: { id: sub.tierId } });
    if (!tier?.isActive) throw new ConflictException({ code: 'TIER_INACTIVE', message: 'This tier is no longer offered.' });
    const price = sub.interval === 'ANNUAL' ? tier.annualPriceKobo : tier.monthlyPriceKobo;
    if (!price) throw new ConflictException({ code: 'INTERVAL_UNAVAILABLE', message: 'This billing interval is no longer offered.' });
    const all = await this.prisma.payment.findMany({ where: { subscriptionId: sub.id } });
    const open = all.find((p: Row) => OPEN.includes(p.status));
    if (open) return this.instructions(open);
    const payment = await this.newPayment({ userId: auth.userId, creatorAccountId: sub.creatorAccountId, purpose: 'SUBSCRIPTION_CHARGE', amountKobo: price, subscriptionId: sub.id, seq: String(all.length + 1) });
    return this.instructions(payment);
  }

  private async ownSub(userId: string, id: string) {
    const s = await this.prisma.subscription.findUnique({ where: { id } });
    if (!s || s.subscriberId !== userId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Membership not found.' });
    return s;
  }

  async cancel(auth: AuthContext, id: string, reason?: string) {
    const s = await this.ownSub(auth.userId, id);
    if (s.status === 'INCOMPLETE') {
      await this.prisma.subscription.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      const open = (await this.prisma.payment.findMany({ where: { subscriptionId: id } })).filter((p: Row) => OPEN.includes(p.status));
      for (const p of open) await this.prisma.payment.updateMany({ where: { id: p.id, status: { in: OPEN } }, data: { status: 'FAILED', failureCode: 'CANCELLED_BY_USER' } });
      return { status: 'CANCELLED' as const, accessUntil: null };
    }
    if (s.status !== 'ACTIVE') throw new ConflictException({ code: 'INVALID_STATE', message: 'This membership is not active.' });
    await this.prisma.subscription.update({ where: { id }, data: { cancelAtPeriodEnd: true, cancelledAt: new Date(), cancellationReason: reason ?? null } });
    await this.audit.record({ actorUserId: auth.userId, action: 'subscription.cancel_requested', resourceType: 'subscription', resourceId: id });
    return { status: 'ACTIVE' as const, cancelAtPeriodEnd: true, accessUntil: s.currentPeriodEnd };
  }

  async purchase(auth: AuthContext, contentId: string) {
    await this.gates.assertTransactionsEnabled();
    this.bank();
    await this.payer(auth);
    const c = await this.prisma.content.findUnique({ where: { id: contentId } });
    const rules = c ? await this.prisma.contentAccessRule.findMany({ where: { contentId } }) : [];
    if (!c || c.status !== 'PUBLISHED' || !c.priceKobo || !rules.some((r: Row) => r.kind === 'PURCHASE')) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This item is not for sale.' });
    if (c.classification !== 'GENERAL') await this.gates.assertClassificationAllowed(c.classification);
    const acct = await this.prisma.creatorAccount.findUnique({ where: { id: c.creatorAccountId } });
    if (acct?.status !== 'APPROVED') throw new NotFoundException({ code: 'NOT_FOUND', message: 'This item is not for sale.' });
    if (acct.userId === auth.userId) throw new BadRequestException({ code: 'OWN_CONTENT', message: 'You cannot buy your own content.' });
    const owned = (await this.prisma.entitlement.findMany({ where: { userId: auth.userId, resourceType: 'CONTENT', contentId } })).some((e: Row) => !e.revokedAt && (!e.validUntil || e.validUntil > new Date()));
    if (owned) throw new ConflictException({ code: 'ALREADY_OWNED', message: 'You already own this.' });
    const mine = await this.prisma.purchase.findMany({ where: { buyerId: auth.userId, contentId, status: 'PENDING' } });
    for (const pu of mine) {
      const open = (await this.prisma.payment.findMany({ where: { purchaseId: pu.id } })).find((p: Row) => OPEN.includes(p.status));
      if (open) return this.instructions(open);
    }
    const pu = await this.prisma.purchase.create({ data: { buyerId: auth.userId, product: 'CONTENT', contentId, creatorAccountId: acct.id, priceKobo: c.priceKobo } });
    const payment = await this.newPayment({ userId: auth.userId, creatorAccountId: acct.id, purpose: 'PURCHASE', amountKobo: c.priceKobo, purchaseId: pu.id, seq: '1' });
    await this.audit.record({ actorUserId: auth.userId, action: 'payment.initiated', resourceType: 'payment', resourceId: payment.id, metadata: { purpose: 'PURCHASE', amountKobo: Number(c.priceKobo) } });
    return this.instructions(payment);
  }

  async markSent(auth: AuthContext, paymentId: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p || p.userId !== auth.userId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
    const r = await this.prisma.payment.updateMany({ where: { id: paymentId, status: 'INITIATED' }, data: { status: 'PENDING' } });
    if (r.count === 0 && p.status !== 'PENDING') throw new ConflictException({ code: 'INVALID_STATE', message: 'This payment is already settled or closed.' });
    return { status: 'PENDING' as const };
  }

  async myPayments(auth: AuthContext) {
    const rows = await this.prisma.payment.findMany({ where: { userId: auth.userId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((p: Row) => ({ id: p.id, reference: p.providerRef, amountKobo: Number(p.amountKobo), purpose: p.purpose, status: p.status, createdAt: p.createdAt, settledAt: p.settledAt, refundedKobo: Number(p.refundedKobo), failureReason: p.status === 'FAILED' ? p.rejectionReason ?? p.failureCode : null }));
  }

  async mySubscriptions(auth: AuthContext) {
    const rows = await this.prisma.subscription.findMany({ where: { subscriberId: auth.userId }, orderBy: { createdAt: 'desc' }, take: 50 });
    const now = Date.now();
    return Promise.all(rows.map(async (s: Row) => {
      const tier = await this.prisma.membershipTier.findUnique({ where: { id: s.tierId } });
      const prof = await this.prisma.creatorProfile.findUnique({ where: { creatorAccountId: s.creatorAccountId } });
      // Status is derived from the period so it is right even before the background sweep has run.
      const expired = s.status === 'ACTIVE' && s.currentPeriodEnd && s.currentPeriodEnd.getTime() <= now;
      return { id: s.id, tier: tier?.name, creator: prof?.username, interval: s.interval, priceKobo: Number(s.priceKobo), status: expired ? 'EXPIRED' : s.status, currentPeriodEnd: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd };
    }));
  }

  /** Background sweep (hourly in prod): closes lapsed memberships. Entitlements are already time-bound, so access never outlives the period. */
  async sweepExpired(): Promise<number> {
    const now = new Date();
    const due = await this.prisma.subscription.findMany({ where: { status: 'ACTIVE' } });
    let n = 0;
    for (const s of due) {
      if (!s.currentPeriodEnd || s.currentPeriodEnd > now) continue;
      await this.prisma.subscription.update({ where: { id: s.id }, data: { status: s.cancelAtPeriodEnd ? 'CANCELLED' : 'EXPIRED' } });
      n++;
    }
    return n;
  }

  // ───────────── finance staff ─────────────
  async pending() {
    const rows = [...(await this.prisma.payment.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200 })), ...(await this.prisma.payment.findMany({ where: { status: 'INITIATED' }, orderBy: { createdAt: 'asc' }, take: 200 }))];
    return rows.map((p: Row) => ({ id: p.id, reference: p.providerRef, amountKobo: Number(p.amountKobo), purpose: p.purpose, status: p.status, createdAt: p.createdAt, claimedSent: p.status === 'PENDING' }));
  }

  private async assertNotSelfDealing(staffId: string, p: Row) {
    const acct = await this.prisma.creatorAccount.findUnique({ where: { id: p.creatorAccountId } });
    if (p.userId === staffId || acct?.userId === staffId) throw new ForbiddenException({ code: 'SELF_DEALING', message: 'You cannot act on a payment you are party to.' });
  }

  async confirm(auth: AuthContext, paymentId: string, dto: { bankReference: string; receivedKobo: number }) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
    if (!OPEN.includes(p.status)) throw new ConflictException({ code: 'INVALID_STATE', message: 'This payment is already settled or closed.' });
    await this.assertNotSelfDealing(auth.userId, p);
    if (BigInt(dto.receivedKobo) !== p.amountKobo)
      throw new ConflictException({ code: 'AMOUNT_MISMATCH', message: 'The amount received does not match the amount due. Do not confirm; reject it or contact the payer.', details: { dueKobo: Number(p.amountKobo), receivedKobo: dto.receivedKobo } });
    try {
      // Confirming money that has really arrived is deliberately NOT blocked by the activation gate: a closed gate stops new charges, not recording funds already received.
      await this.prisma.$transaction(async (tx: any) => {
        await this.lock(tx, `payment:${p.id}`);
        const claim = await tx.payment.updateMany({ where: { id: p.id, status: { in: OPEN } }, data: { status: 'SUCCEEDED', settledAt: new Date(), bankReference: dto.bankReference.trim(), confirmedById: auth.userId } });
        if (claim.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'This payment was just settled by someone else.' });
        await this.postCharge(tx, p, dto.bankReference.trim());
        await this.activate(tx, p);
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'BANK_REFERENCE_USED', message: 'That bank reference has already been used to confirm another payment.' });
      throw e;
    }
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payment.confirmed', resourceType: 'payment', resourceId: p.id, metadata: { bankReference: dto.bankReference.trim(), amountKobo: Number(p.amountKobo) } });
    return { status: 'SUCCEEDED' as const };
  }

  async reject(auth: AuthContext, paymentId: string, reason: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
    await this.assertNotSelfDealing(auth.userId, p);
    const r = await this.prisma.payment.updateMany({ where: { id: paymentId, status: { in: OPEN } }, data: { status: 'FAILED', failureCode: 'REJECTED_BY_FINANCE', rejectionReason: reason.trim(), confirmedById: auth.userId } });
    if (r.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'This payment is already settled or closed.' });
    if (p.purchaseId) await this.prisma.purchase.updateMany({ where: { id: p.purchaseId, status: 'PENDING' }, data: { status: 'FAILED' } });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payment.rejected', resourceType: 'payment', resourceId: paymentId, metadata: { reason: reason.trim() } });
    return { status: 'FAILED' as const };
  }

  private async splits(tx: any, p: Row) {
    const commission = (p.amountKobo * BigInt(p.commissionBps)) / 10_000n;
    const net = p.amountKobo - commission;
    let studioId: string | null = null;
    let studioShare = 0n;
    const rel = await tx.creatorStudioRelationship.findFirst({ where: { creatorAccountId: p.creatorAccountId, status: 'ACTIVE' } });
    if (rel && rel.studioShareBps > 0) {
      const studio = await tx.studio.findUnique({ where: { id: rel.studioId } });
      if (studio?.status === 'ACTIVE') { studioId = studio.id; studioShare = (net * BigInt(rel.studioShareBps)) / 10_000n; }
    }
    return { commission, creatorShare: net - studioShare, studioShare, studioId };
  }

  private async postCharge(tx: any, p: Row, bankRef: string) {
    const s = await this.splits(tx, p);
    await this.ledger.ensureAccount(tx, 'PLATFORM_BANK');
    await this.ledger.ensureAccount(tx, 'PLATFORM_COMMISSION_REVENUE');
    await this.ledger.ensurePayable(tx, 'CREATOR', p.creatorAccountId);
    const legs: any[] = [
      { code: 'PLATFORM_BANK', direction: 'DEBIT', amountKobo: p.amountKobo },
      { code: 'PLATFORM_COMMISSION_REVENUE', direction: 'CREDIT', amountKobo: s.commission },
      { code: this.ledger.payableCode('CREATOR', p.creatorAccountId), direction: 'CREDIT', amountKobo: s.creatorShare },
    ];
    if (s.studioId && s.studioShare > 0n) {
      await this.ledger.ensurePayable(tx, 'STUDIO', s.studioId);
      legs.push({ code: this.ledger.payableCode('STUDIO', s.studioId), direction: 'CREDIT', amountKobo: s.studioShare });
    }
    await this.ledger.post(tx, { kind: 'CHARGE_SETTLED', idempotencyKey: `charge:${p.id}`, paymentId: p.id, description: `Bank transfer ${p.providerRef} (bank ref ${bankRef})`, legs });
  }

  private async activate(tx: any, p: Row) {
    const now = new Date();
    if (p.subscriptionId) {
      const sub = await tx.subscription.findUnique({ where: { id: p.subscriptionId } });
      const months = sub.interval === 'ANNUAL' ? 12 : 1;
      const stillRunning = sub.status === 'ACTIVE' && sub.currentPeriodEnd && sub.currentPeriodEnd > now;
      const start = stillRunning ? sub.currentPeriodEnd : now; // paying early never wastes time already paid for
      const end = addMonths(start, months);
      await tx.subscription.update({ where: { id: sub.id }, data: { status: 'ACTIVE', priceKobo: p.amountKobo, currentPeriodStart: sub.currentPeriodStart && stillRunning ? sub.currentPeriodStart : now, currentPeriodEnd: end, cancelAtPeriodEnd: false, cancelledAt: null, failedPaymentCount: 0 } });
      const ents = await tx.entitlement.findMany({ where: { subscriptionId: sub.id } });
      if (ents[0]) await tx.entitlement.update({ where: { id: ents[0].id }, data: { validUntil: end, revokedAt: null, revokedReason: null } });
      else await tx.entitlement.create({ data: { userId: sub.subscriberId, resourceType: 'CREATOR_TIER', source: 'SUBSCRIPTION', creatorAccountId: sub.creatorAccountId, tierId: sub.tierId, subscriptionId: sub.id, validUntil: end } });
      const f = await tx.follow.findUnique({ where: { followerId_creatorAccountId: { followerId: sub.subscriberId, creatorAccountId: sub.creatorAccountId } } });
      if (!f) await tx.follow.create({ data: { followerId: sub.subscriberId, creatorAccountId: sub.creatorAccountId } });
    }
    if (p.purchaseId) {
      const pu = await tx.purchase.findUnique({ where: { id: p.purchaseId } });
      await tx.purchase.update({ where: { id: pu.id }, data: { status: 'COMPLETED', completedAt: now } });
      await tx.entitlement.create({ data: { userId: pu.buyerId, resourceType: 'CONTENT', source: 'PURCHASE', creatorAccountId: pu.creatorAccountId, contentId: pu.contentId, purchaseId: pu.id } });
    }
  }

  async refund(auth: AuthContext, paymentId: string, dto: { amountKobo: number; reason: string; bankReference: string }) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
    if (!['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(p.status)) throw new ConflictException({ code: 'INVALID_STATE', message: 'Only settled payments can be refunded.' });
    await this.assertNotSelfDealing(auth.userId, p);
    const amount = BigInt(dto.amountKobo);
    if (amount > p.amountKobo - p.refundedKobo) throw new BadRequestException({ code: 'REFUND_TOO_LARGE', message: 'That is more than is left to refund.', details: { refundableKobo: Number(p.amountKobo - p.refundedKobo) } });
    const full = p.refundedKobo + amount === p.amountKobo;
    const refundId = await this.prisma.$transaction(async (tx: any) => {
      await this.lock(tx, `payment:${p.id}`);
      // Optimistic claim on the refunded total: two concurrent refunds cannot both pass the limit check.
      const claim = await tx.payment.updateMany({ where: { id: p.id, refundedKobo: p.refundedKobo, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } }, data: { refundedKobo: p.refundedKobo + amount, status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
      if (claim.count !== 1) throw new ConflictException({ code: 'CONFLICT', message: 'This payment changed while you were refunding it. Reload and try again.' });
      const r = await tx.refund.create({ data: { paymentId: p.id, amountKobo: amount, reason: dto.reason.trim(), status: 'COMPLETED', requestedById: auth.userId, approvedById: auth.userId, providerRef: dto.bankReference.trim(), completedAt: new Date() } });
      await this.postRefund(tx, p, amount, r.id);
      if (full) await this.revokeAccess(tx, p, dto.reason.trim());
      return r.id as string;
    });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payment.refunded', resourceType: 'payment', resourceId: p.id, metadata: { refundId, amountKobo: dto.amountKobo, reason: dto.reason.trim(), full } });
    return { refundId, status: full ? ('REFUNDED' as const) : ('PARTIALLY_REFUNDED' as const) };
  }

  /** Reverses the original split pro rata, so commission and earnings shrink in proportion. Rounding remainder goes to the largest credit. */
  private async postRefund(tx: any, p: Row, amount: bigint, refundId: string) {
    const orig = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: `charge:${p.id}` } });
    const entries: Row[] = await tx.ledgerEntry.findMany({ where: { transactionId: orig.id, direction: 'CREDIT' } });
    const parts = entries.map((e) => ({ accountId: e.accountId, share: (e.amountKobo * amount) / p.amountKobo, orig: e.amountKobo }));
    const total = parts.reduce((a, x) => a + x.share, 0n);
    if (total < amount) parts.sort((a, b) => (a.orig > b.orig ? -1 : 1))[0].share += amount - total;
    await this.ledger.ensureAccount(tx, 'PLATFORM_BANK');
    const legs: any[] = [{ code: 'PLATFORM_BANK', direction: 'CREDIT', amountKobo: amount }];
    for (const x of parts) {
      const acct = await tx.ledgerAccount.findUnique({ where: { id: x.accountId } });
      legs.push({ code: acct.code, direction: 'DEBIT', amountKobo: x.share });
    }
    await this.ledger.post(tx, { kind: 'REFUND', idempotencyKey: `refund:${refundId}`, paymentId: p.id, refundId, description: `Refund of ${p.providerRef}`, legs });
  }

  private async revokeAccess(tx: any, p: Row, reason: string) {
    const now = new Date();
    if (p.subscriptionId) {
      await tx.entitlement.updateMany({ where: { subscriptionId: p.subscriptionId, revokedAt: null }, data: { revokedAt: now, revokedReason: `refund: ${reason}` } });
      await tx.subscription.update({ where: { id: p.subscriptionId }, data: { status: 'CANCELLED', cancelledAt: now, cancellationReason: 'refunded' } });
    }
    if (p.purchaseId) {
      await tx.entitlement.updateMany({ where: { purchaseId: p.purchaseId, revokedAt: null }, data: { revokedAt: now, revokedReason: `refund: ${reason}` } });
      await tx.purchase.update({ where: { id: p.purchaseId }, data: { status: 'REFUNDED' } });
    }
  }

  /** Read-only trial balance for the finance console: debits must equal credits across the whole ledger. */
  async ledgerSummary() {
    const accounts: Row[] = await this.prisma.ledgerAccount.findMany({});
    const rows = [];
    let dr = 0n, cr = 0n;
    for (const a of accounts) {
      const d: bigint = (await this.prisma.ledgerEntry.aggregate({ where: { accountId: a.id, direction: 'DEBIT' }, _sum: { amountKobo: true } }))._sum.amountKobo ?? 0n;
      const c: bigint = (await this.prisma.ledgerEntry.aggregate({ where: { accountId: a.id, direction: 'CREDIT' }, _sum: { amountKobo: true } }))._sum.amountKobo ?? 0n;
      dr += d; cr += c;
      rows.push({ code: a.code, type: a.type, debitKobo: Number(d), creditKobo: Number(c), balanceKobo: Number(['ASSET', 'EXPENSE'].includes(a.type) ? d - c : c - d) });
    }
    return { accounts: rows, totalDebitKobo: Number(dr), totalCreditKobo: Number(cr), balanced: dr === cr };
  }
}
