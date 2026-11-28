import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { LedgerService } from '../payments/ledger.service';
import { PrismaService } from '../prisma/prisma.service';

type Row = Record<string, any>;
type Owner = { type: 'CREATOR' | 'STUDIO'; id: string };
export const DEFAULT_MIN_PAYOUT_KOBO = 10_000_000n; // ₦100,000 — owner-approved 2026-11-28 (DECISIONS D-05); policy `payout.minimum_kobo` overrides
const OPEN_PAYOUT = ['REQUESTED', 'APPROVED', 'PROCESSING'];

@Injectable()
export class PayoutsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly ledger: LedgerService, private readonly enc: EncryptionService) {}

  // ── ownership ──
  async creatorOwner(userId: string): Promise<Owner> {
    const a = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!a || a.status !== 'APPROVED') throw new ForbiddenException({ code: 'CREATOR_NOT_APPROVED', message: 'Only approved creators have earnings.' });
    return { type: 'CREATOR', id: a.id };
  }
  async studioOwner(userId: string, studioId: string): Promise<Owner> {
    const m = await this.prisma.studioMember.findUnique({ where: { studioId_userId: { studioId, userId } } });
    const s = m && !m.revokedAt && m.role === 'OWNER' ? await this.prisma.studio.findUnique({ where: { id: studioId } }) : null;
    if (!s) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Studio not found.' });
    if (s.status !== 'ACTIVE') throw new ForbiddenException({ code: 'STUDIO_NOT_ACTIVE', message: 'Your studio must be verified first.' });
    return { type: 'STUDIO', id: s.id };
  }
  /** The platform user who is the beneficiary — used to stop staff paying themselves. */
  private async beneficiaryUserIds(o: Owner): Promise<string[]> {
    if (o.type === 'CREATOR') { const a = await this.prisma.creatorAccount.findUnique({ where: { id: o.id } }); return a ? [a.userId] : []; }
    return (await this.prisma.studioMember.findMany({ where: { studioId: o.id, revokedAt: null } })).map((m: Row) => m.userId);
  }

  private async minimum(): Promise<bigint> {
    const rows: Row[] = await this.prisma.policySetting.findMany({ where: { key: { in: ['payout.minimum_kobo'] } } });
    const v = rows[0]?.value;
    return typeof v === 'number' && v > 0 ? BigInt(v) : DEFAULT_MIN_PAYOUT_KOBO;
  }
  private async reserved(tx: any, o: Owner): Promise<bigint> {
    const open: Row[] = await tx.payout.findMany({ where: { ownerType: o.type, ownerId: o.id, status: { in: OPEN_PAYOUT } } });
    return open.reduce((a, p) => a + p.amountKobo, 0n);
  }

  async earnings(o: Owner) {
    const payable = await this.ledger.payableBalance(this.prisma, o.type, o.id);
    const reserved = await this.reserved(this.prisma, o);
    const min = await this.minimum();
    const available = payable - reserved;
    return { payableKobo: Number(payable), reservedKobo: Number(reserved), availableKobo: Number(available > 0n ? available : 0n), minimumPayoutKobo: Number(min), canRequest: available >= min };
  }

  // ── destinations ──
  private ctx = (ownerId: string) => `payout_destinations.accountNumberEnc:${ownerId}`;
  private nameCtx = (ownerId: string) => `payout_destinations.accountNameEnc:${ownerId}`;
  private mask(d: Row, o: Owner) {
    const n = this.enc.decrypt(d.accountNumberEnc, this.ctx(o.id));
    return { id: d.id, bankCode: d.bankCode, accountNumberMasked: `******${n.slice(-4)}`, isVerified: d.isVerified, createdAt: d.createdAt };
  }
  async addDestination(auth: AuthContext, o: Owner, dto: { bankCode: string; accountNumber: string; accountName: string }) {
    const live = await this.prisma.payoutDestination.findMany({ where: { ownerType: o.type, ownerId: o.id, revokedAt: null } });
    if (live.length >= 5) throw new ConflictException({ code: 'DESTINATION_LIMIT', message: 'Remove an old bank account before adding another.' });
    const d = await this.prisma.payoutDestination.create({
      data: { ownerType: o.type, ownerId: o.id, bankCode: dto.bankCode, accountNumberEnc: this.enc.encrypt(dto.accountNumber, this.ctx(o.id)), accountNameEnc: this.enc.encrypt(dto.accountName.trim(), this.nameCtx(o.id)) },
    });
    await this.audit.record({ actorUserId: auth.userId, action: 'payout_destination.added', resourceType: 'payout_destination', resourceId: d.id });
    return this.mask(d, o); // new accounts are unverified until finance checks the name with the bank
  }
  async destinations(o: Owner) {
    return (await this.prisma.payoutDestination.findMany({ where: { ownerType: o.type, ownerId: o.id, revokedAt: null } })).map((d: Row) => this.mask(d, o));
  }
  async removeDestination(auth: AuthContext, o: Owner, id: string) {
    const d = await this.prisma.payoutDestination.findUnique({ where: { id } });
    if (!d || d.ownerId !== o.id || d.ownerType !== o.type || d.revokedAt) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Bank account not found.' });
    if ((await this.prisma.payout.findMany({ where: { destinationId: id, status: { in: OPEN_PAYOUT } } })).length) throw new ConflictException({ code: 'IN_USE', message: 'A payout to this account is in progress.' });
    await this.prisma.payoutDestination.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.record({ actorUserId: auth.userId, action: 'payout_destination.removed', resourceType: 'payout_destination', resourceId: id });
    return { removed: true };
  }
  async verifyDestination(auth: AuthContext, id: string) {
    const d = await this.prisma.payoutDestination.findUnique({ where: { id } });
    if (!d || d.revokedAt) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Bank account not found.' });
    const owner: Owner = { type: d.ownerType, id: d.ownerId };
    if ((await this.beneficiaryUserIds(owner)).includes(auth.userId)) throw new ForbiddenException({ code: 'SELF_DEALING', message: 'You cannot verify your own bank account.' });
    await this.prisma.payoutDestination.update({ where: { id }, data: { isVerified: true } });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payout_destination.verified', resourceType: 'payout_destination', resourceId: id });
    return { isVerified: true };
  }
  async unverifiedDestinations() {
    return (await this.prisma.payoutDestination.findMany({ where: { isVerified: false, revokedAt: null } })).map((d: Row) => ({ id: d.id, ownerType: d.ownerType, ownerId: d.ownerId, bankCode: d.bankCode, createdAt: d.createdAt }));
  }

  // ── payout lifecycle ──
  private shape(p: Row) {
    return { id: p.id, amountKobo: Number(p.amountKobo), status: p.status, requestedAt: p.requestedAt, paidAt: p.paidAt, failureReason: p.failureReason };
  }
  async request(auth: AuthContext, o: Owner, dto: { destinationId: string; amountKobo: number; idempotencyKey?: string }) {
    const amount = BigInt(dto.amountKobo);
    const min = await this.minimum();
    if (amount < min) throw new BadRequestException({ code: 'BELOW_MINIMUM', message: `The minimum payout is ₦${(Number(min) / 100).toLocaleString('en-NG')}.`, details: { minimumKobo: Number(min) } });
    const dest = await this.prisma.payoutDestination.findUnique({ where: { id: dto.destinationId } });
    if (!dest || dest.ownerId !== o.id || dest.ownerType !== o.type || dest.revokedAt) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Bank account not found.' });
    if (!dest.isVerified) throw new ConflictException({ code: 'DESTINATION_UNVERIFIED', message: 'This bank account is awaiting verification by our finance team.' });
    const key = `payout:${o.type}:${o.id}:${dto.idempotencyKey ?? randomUUID()}`;
    const payout = await this.prisma.$transaction(async (tx: any) => {
      if (typeof tx.$executeRaw === 'function') await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${o.type}:${o.id}`}))`;
      const again = await tx.payout.findUnique({ where: { idempotencyKey: key } });
      if (again) return again; // replayed request → same payout, never two
      const available = (await this.ledger.payableBalance(tx, o.type, o.id)) - (await this.reserved(tx, o));
      if (amount > available) throw new ConflictException({ code: 'INSUFFICIENT_BALANCE', message: 'That is more than your available balance.', details: { availableKobo: Number(available > 0n ? available : 0n) } });
      return tx.payout.create({ data: { ownerType: o.type, ownerId: o.id, destinationId: dest.id, amountKobo: amount, idempotencyKey: key, requestedById: auth.userId } });
    });
    await this.audit.record({ actorUserId: auth.userId, action: 'payout.requested', resourceType: 'payout', resourceId: payout.id, metadata: { amountKobo: dto.amountKobo } });
    return this.shape(payout);
  }
  async mine(o: Owner) {
    return (await this.prisma.payout.findMany({ where: { ownerType: o.type, ownerId: o.id }, orderBy: { requestedAt: 'desc' }, take: 50 })).map((p: Row) => this.shape(p));
  }
  async cancel(auth: AuthContext, o: Owner, id: string) {
    const r = await this.prisma.payout.updateMany({ where: { id, ownerType: o.type, ownerId: o.id, status: 'REQUESTED' }, data: { status: 'CANCELLED' } });
    if (r.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'Only a payout that has not been approved can be cancelled.' });
    await this.audit.record({ actorUserId: auth.userId, action: 'payout.cancelled', resourceType: 'payout', resourceId: id });
    return { status: 'CANCELLED' as const };
  }

  // ── finance staff ──
  async queue() {
    const rows = [...(await this.prisma.payout.findMany({ where: { status: 'REQUESTED' }, orderBy: { requestedAt: 'asc' } })), ...(await this.prisma.payout.findMany({ where: { status: 'APPROVED' }, orderBy: { requestedAt: 'asc' } }))];
    return rows.map((p: Row) => ({ ...this.shape(p), ownerType: p.ownerType, destinationId: p.destinationId }));
  }
  /** Full bank details, for the officer who is about to make the transfer. Every view is audited. */
  async detailForPayment(auth: AuthContext, id: string) {
    const p = await this.prisma.payout.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payout not found.' });
    if (p.status !== 'APPROVED') throw new ConflictException({ code: 'INVALID_STATE', message: 'Bank details are shown only for approved payouts.' });
    const d = await this.prisma.payoutDestination.findUnique({ where: { id: p.destinationId } });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payout.destination_viewed', resourceType: 'payout', resourceId: id });
    return { ...this.shape(p), bankCode: d.bankCode, accountNumber: this.enc.decrypt(d.accountNumberEnc, this.ctx(d.ownerId)), accountName: this.enc.decrypt(d.accountNameEnc, this.nameCtx(d.ownerId)) };
  }
  private async assertNotBeneficiary(staffId: string, p: Row) {
    if (staffId === p.requestedById || (await this.beneficiaryUserIds({ type: p.ownerType, id: p.ownerId })).includes(staffId)) throw new ForbiddenException({ code: 'SELF_DEALING', message: 'You cannot act on your own payout.' });
  }
  async approve(auth: AuthContext, id: string) {
    const p = await this.prisma.payout.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payout not found.' });
    await this.assertNotBeneficiary(auth.userId, p);
    const dest = await this.prisma.payoutDestination.findUnique({ where: { id: p.destinationId } });
    if (!dest?.isVerified || dest.revokedAt) throw new ConflictException({ code: 'DESTINATION_UNVERIFIED', message: 'The bank account is no longer verified.' });
    const r = await this.prisma.payout.updateMany({ where: { id, status: 'REQUESTED' }, data: { status: 'APPROVED', approvedById: auth.userId, approvedAt: new Date() } });
    if (r.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'This payout is not awaiting approval.' });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payout.approved', resourceType: 'payout', resourceId: id });
    return { status: 'APPROVED' as const };
  }
  async reject(auth: AuthContext, id: string, reason: string) {
    const p = await this.prisma.payout.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payout not found.' });
    await this.assertNotBeneficiary(auth.userId, p);
    const r = await this.prisma.payout.updateMany({ where: { id, status: { in: ['REQUESTED', 'APPROVED'] } }, data: { status: 'REJECTED', failureReason: reason.trim() } });
    if (r.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'This payout can no longer be rejected.' });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payout.rejected', resourceType: 'payout', resourceId: id, metadata: { reason: reason.trim() } });
    return { status: 'REJECTED' as const };
  }
  /** Finance made the bank transfer by hand and records it. Only now does money leave the ledger. */
  async markPaid(auth: AuthContext, id: string, bankReference: string) {
    const p = await this.prisma.payout.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payout not found.' });
    await this.assertNotBeneficiary(auth.userId, p);
    await this.prisma.$transaction(async (tx: any) => {
      if (typeof tx.$executeRaw === 'function') await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${p.ownerType}:${p.ownerId}`}))`;
      const claim = await tx.payout.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PAID', paidAt: new Date(), providerRef: bankReference.trim() } });
      if (claim.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'This payout is not approved, or was already paid.' });
      await this.ledger.ensureAccount(tx, 'PLATFORM_BANK');
      await this.ledger.post(tx, {
        kind: 'PAYOUT', idempotencyKey: `payout:${id}`, payoutId: id, description: `Payout to ${p.ownerType.toLowerCase()} (bank ref ${bankReference.trim()})`,
        legs: [{ code: this.ledger.payableCode(p.ownerType, p.ownerId), direction: 'DEBIT', amountKobo: p.amountKobo }, { code: 'PLATFORM_BANK', direction: 'CREDIT', amountKobo: p.amountKobo }],
      });
    });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payout.paid', resourceType: 'payout', resourceId: id, metadata: { bankReference: bankReference.trim() } });
    return { status: 'PAID' as const };
  }
  async markFailed(auth: AuthContext, id: string, reason: string) {
    const r = await this.prisma.payout.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'FAILED', failureReason: reason.trim() } });
    if (r.count !== 1) throw new ConflictException({ code: 'INVALID_STATE', message: 'Only an approved, unpaid payout can be marked failed.' });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'payout.failed', resourceType: 'payout', resourceId: id, metadata: { reason: reason.trim() } });
    return { status: 'FAILED' as const }; // nothing was ledgered, so the balance is untouched and the reservation is released
  }
}
