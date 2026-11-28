import { ForbiddenException, Injectable } from '@nestjs/common';
import { StudioGrant, canStudioActForCreator } from '../../common/permissions/permissions';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Single choke-point for "may this user act for that creator?". Later stages (content, tiers, analytics, payouts)
 * call this instead of re-implementing delegation. Creators always act for themselves; studios only within what the
 * creator granted, only while the relationship is ACTIVE.
 */
@Injectable()
export class StudioAuthorisationService {
  constructor(private readonly prisma: PrismaService) {}

  async assertCanActFor(userId: string, creatorAccountId: string, grant: StudioGrant): Promise<void> {
    const own = await this.prisma.creatorAccount.findUnique({ where: { id: creatorAccountId } });
    if (!own) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this.' });
    if (own.userId === userId) return;
    const memberships = await this.prisma.studioMember.findMany({ where: { userId, revokedAt: null } });
    for (const m of memberships) {
      const rel = await this.prisma.creatorStudioRelationship.findFirst({ where: { studioId: m.studioId, creatorAccountId, status: 'ACTIVE' } });
      if (rel && canStudioActForCreator(m, rel, grant)) return;
    }
    throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this.' });
  }
}
