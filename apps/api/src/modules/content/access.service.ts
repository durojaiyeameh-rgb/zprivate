import { Injectable } from '@nestjs/common';
import { ActivationGateService } from '../policy/activation-gate.service';
import { PrismaService } from '../prisma/prisma.service';

export interface ContentLike { id: string; creatorAccountId: string; status: string; classification: string }
export interface AccessRuleLike { kind: 'PUBLIC_PREVIEW' | 'FOLLOWERS' | 'TIER' | 'PURCHASE'; tierId: string | null }
export type AccessDecision = 'OWNER' | 'GRANTED' | 'LOCKED' | 'AGE_REQUIRED' | 'UNAVAILABLE';

/**
 * Single decision point for "may this person see the paid media of this content?". Every delivery path calls it —
 * signed URLs are minted only after it says yes, and are re-checked when used.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService, private readonly gates: ActivationGateService) {}

  async decide(userId: string | null, c: ContentLike, rules: AccessRuleLike[]): Promise<AccessDecision> {
    if (userId) {
      const acct = await this.prisma.creatorAccount.findUnique({ where: { id: c.creatorAccountId } });
      if (acct?.userId === userId) return 'OWNER';
    }
    if (c.status !== 'PUBLISHED') return 'UNAVAILABLE';
    if (c.classification !== 'GENERAL') {
      try { await this.gates.assertClassificationAllowed(c.classification as 'SUGGESTIVE' | 'SENSUAL' | 'EXPLICIT'); } catch { return 'UNAVAILABLE'; }
      if (!userId) return 'AGE_REQUIRED';
      const p = await this.prisma.subscriberProfile.findUnique({ where: { userId } });
      if (!p?.ageAssuredAt) return 'AGE_REQUIRED';
    }
    if (!userId) return rules.some((r) => r.kind === 'PUBLIC_PREVIEW') && c.classification === 'GENERAL' ? 'GRANTED' : 'LOCKED';
    const now = Date.now();
    const live = (e: { revokedAt: Date | null; validUntil: Date | null; validFrom: Date }) => !e.revokedAt && e.validFrom.getTime() <= now && (!e.validUntil || e.validUntil.getTime() > now);
    for (const r of rules) {
      if (r.kind === 'PUBLIC_PREVIEW' && c.classification === 'GENERAL') return 'GRANTED';
      if (r.kind === 'FOLLOWERS' && (await this.prisma.follow.findUnique({ where: { followerId_creatorAccountId: { followerId: userId, creatorAccountId: c.creatorAccountId } } }))) return 'GRANTED';
      if (r.kind === 'TIER' && r.tierId) {
        // A higher-ranked tier of the same creator includes everything in lower-ranked tiers.
        const need = await this.prisma.membershipTier.findUnique({ where: { id: r.tierId } });
        const es = (await this.prisma.entitlement.findMany({ where: { userId, resourceType: 'CREATOR_TIER' } })).filter(live);
        for (const e of es) {
          if (e.tierId === r.tierId) return 'GRANTED';
          const held = e.tierId ? await this.prisma.membershipTier.findUnique({ where: { id: e.tierId } }) : null;
          if (held && need && held.creatorAccountId === need.creatorAccountId && held.rank >= need.rank) return 'GRANTED';
        }
      }
      if (r.kind === 'PURCHASE') {
        const es = await this.prisma.entitlement.findMany({ where: { userId, resourceType: 'CONTENT', contentId: c.id } });
        if (es.some(live)) return 'GRANTED';
      }
    }
    return 'LOCKED';
  }
}
