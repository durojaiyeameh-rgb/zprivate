import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';

type Row = Record<string, any>;
const MAX_ACTIVE_TIERS = 5;

@Injectable()
export class TiersService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private shape(t: Row) {
    return { id: t.id, name: t.name, description: t.description, benefits: t.benefits, rank: t.rank, monthlyPriceKobo: Number(t.monthlyPriceKobo), annualPriceKobo: t.annualPriceKobo == null ? null : Number(t.annualPriceKobo), isActive: t.isActive };
  }
  private async creator(userId: string) {
    const a = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!a || a.status !== 'APPROVED') throw new ForbiddenException({ code: 'CREATOR_NOT_APPROVED', message: 'Only approved creators can offer memberships.' });
    return a;
  }

  async create(auth: AuthContext, d: { name: string; description?: string; benefits?: string[]; rank: number; monthlyPriceKobo: number; annualPriceKobo?: number }) {
    const acct = await this.creator(auth.userId);
    const active = await this.prisma.membershipTier.findMany({ where: { creatorAccountId: acct.id, isActive: true } });
    if (active.length >= MAX_ACTIVE_TIERS) throw new ConflictException({ code: 'TIER_LIMIT', message: `You can have at most ${MAX_ACTIVE_TIERS} active tiers.` });
    try {
      const t = await this.prisma.membershipTier.create({
        data: { creatorAccountId: acct.id, name: d.name.trim(), description: d.description ?? '', benefits: d.benefits ?? [], rank: d.rank, monthlyPriceKobo: BigInt(d.monthlyPriceKobo), annualPriceKobo: d.annualPriceKobo ? BigInt(d.annualPriceKobo) : null },
      });
      await this.audit.record({ actorUserId: auth.userId, action: 'tier.created', resourceType: 'membership_tier', resourceId: t.id });
      return this.shape(t);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'TIER_NAME_TAKEN', message: 'You already have a tier with that name.' });
      throw e;
    }
  }

  async update(auth: AuthContext, id: string, d: Row) {
    const acct = await this.creator(auth.userId);
    const t = await this.prisma.membershipTier.findUnique({ where: { id } });
    if (!t || t.creatorAccountId !== acct.id) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Tier not found.' });
    const data: Row = {};
    for (const k of ['name', 'description', 'benefits', 'rank', 'isActive']) if (d[k] !== undefined) data[k] = k === 'name' ? String(d[k]).trim() : d[k];
    if (d.monthlyPriceKobo !== undefined) data.monthlyPriceKobo = BigInt(d.monthlyPriceKobo);
    if (d.annualPriceKobo !== undefined) data.annualPriceKobo = BigInt(d.annualPriceKobo);
    if (data.isActive === true && !t.isActive) {
      const active = await this.prisma.membershipTier.findMany({ where: { creatorAccountId: acct.id, isActive: true } });
      if (active.length >= MAX_ACTIVE_TIERS) throw new ConflictException({ code: 'TIER_LIMIT', message: `You can have at most ${MAX_ACTIVE_TIERS} active tiers.` });
    }
    if (Object.keys(data).length === 0) throw new BadRequestException({ code: 'NOTHING_TO_UPDATE', message: 'Nothing to change.' });
    try {
      const u = await this.prisma.membershipTier.update({ where: { id }, data });
      // Existing subscriptions keep the price they signed up at (Subscription.priceKobo is a snapshot); a change shows at renewal.
      await this.audit.record({ actorUserId: auth.userId, action: 'tier.updated', resourceType: 'membership_tier', resourceId: id, metadata: { fields: Object.keys(data) } });
      return this.shape(u);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'TIER_NAME_TAKEN', message: 'You already have a tier with that name.' });
      throw e;
    }
  }

  async mine(auth: AuthContext) {
    const acct = await this.creator(auth.userId);
    return (await this.prisma.membershipTier.findMany({ where: { creatorAccountId: acct.id }, orderBy: { rank: 'asc' } })).map((t: Row) => this.shape(t));
  }

  async publicForCreator(username: string) {
    const prof = await this.prisma.creatorProfile.findUnique({ where: { username: username.toLowerCase() } });
    const acct = prof && (await this.prisma.creatorAccount.findUnique({ where: { id: prof.creatorAccountId } }));
    if (!acct || acct.status !== 'APPROVED') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Creator not found.' });
    return (await this.prisma.membershipTier.findMany({ where: { creatorAccountId: acct.id, isActive: true }, orderBy: { rank: 'asc' } })).map((t: Row) => this.shape(t));
  }
}
