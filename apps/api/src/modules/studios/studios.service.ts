import { assertLegalTextsPublished } from '../../common/legal';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { STUDIO_GRANTABLE } from '../../common/permissions/permissions';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { MAILER, Mailer } from '../auth/mailer';
import { PrismaService } from '../prisma/prisma.service';

const RESERVED_SLUGS = new Set(['admin', 'api', 'studio', 'studios', 'support', 'zeitgeist', 'help', 'login', 'new']);

@Injectable()
export class StudiosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async create(auth: AuthContext, dto: { name: string; slug: string; acceptStudioAgreement: boolean }) {
    assertLegalTextsPublished(this.config);
    if (!dto.acceptStudioAgreement) throw new BadRequestException({ code: 'AGREEMENT_REQUIRED', message: 'Please accept the Studio Agreement.' });
    if (RESERVED_SLUGS.has(dto.slug)) throw new BadRequestException({ code: 'SLUG_UNAVAILABLE', message: 'That studio address is not available.' });
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user?.emailVerifiedAt || user.status !== 'ACTIVE') throw new ForbiddenException({ code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email first.' });
    let studio: { id: string };
    try {
      studio = await this.prisma.studio.create({ data: { name: dto.name.trim(), slug: dto.slug, status: 'PENDING_VERIFICATION' } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'SLUG_UNAVAILABLE', message: 'That studio address is not available.' });
      throw e;
    }
    await this.prisma.studioMember.create({ data: { studioId: studio.id, userId: auth.userId, role: 'OWNER', permissions: [...STUDIO_GRANTABLE] } });
    const roles: string[] = user.roles;
    if (!roles.includes('STUDIO')) await this.prisma.user.update({ where: { id: auth.userId }, data: { roles: [...roles, 'STUDIO'] } });
    await this.prisma.consentRecord.create({ data: { subjectUserId: auth.userId, kind: 'STUDIO_AGREEMENT', documentVersion: this.config.TERMS_VERSION, version: 1, contentId: null } });
    await this.audit.record({ actorUserId: auth.userId, action: 'studio.created', resourceType: 'studio', resourceId: studio.id });
    return { studioId: studio.id, status: 'PENDING_VERIFICATION' as const };
  }

  private async requireOwner(userId: string, studioId: string) {
    const m = await this.prisma.studioMember.findUnique({ where: { studioId_userId: { studioId, userId } } });
    // Same response for "no such studio" and "not yours": no studio enumeration.
    if (!m || m.revokedAt || m.role !== 'OWNER') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Studio not found.' });
    const studio = await this.prisma.studio.findUnique({ where: { id: studioId } });
    if (!studio) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Studio not found.' });
    return studio;
  }

  async mine(userId: string) {
    const ms = await this.prisma.studioMember.findMany({ where: { userId, revokedAt: null }, include: { studio: true } });
    return ms.map((m: { role: string; studio: { id: string; name: string; slug: string; status: string } }) => ({ id: m.studio.id, name: m.studio.name, slug: m.studio.slug, status: m.studio.status, role: m.role }));
  }

  /** Business details go to a reviewer; the studio becomes ACTIVE only when staff approve (see IdentityService.review). */
  async submitBusinessVerification(auth: AuthContext, studioId: string, dto: { registeredName: string; registrationNumber: string }) {
    const studio = await this.requireOwner(auth.userId, studioId);
    if (studio.status === 'ACTIVE') return { status: 'ALREADY_ACTIVE' as const };
    await this.prisma.verificationRecord.updateMany({ where: { studioId, kind: 'STUDIO_BUSINESS', status: { in: ['PENDING', 'NEEDS_REVIEW'] } }, data: { status: 'EXPIRED' } });
    const rec = await this.prisma.verificationRecord.create({
      data: { userId: auth.userId, studioId, kind: 'STUDIO_BUSINESS', provider: 'manual', status: 'NEEDS_REVIEW', outcome: { registeredName: dto.registeredName.trim(), registrationNumber: dto.registrationNumber.trim() } },
    });
    await this.audit.record({ actorUserId: auth.userId, action: 'studio.business_submitted', resourceType: 'verification', resourceId: rec.id });
    return { status: 'NEEDS_REVIEW' as const };
  }

  async inviteCreator(auth: AuthContext, studioId: string, dto: { creatorUsername: string; studioShareBps: number }) {
    const studio = await this.requireOwner(auth.userId, studioId);
    if (studio.status !== 'ACTIVE') throw new ConflictException({ code: 'STUDIO_NOT_ACTIVE', message: 'Your studio must be verified before you can invite creators.' });
    if (dto.studioShareBps > this.config.STUDIO_MAX_SHARE_BPS)
      throw new BadRequestException({ code: 'SHARE_TOO_HIGH', message: `A studio's share cannot exceed ${(this.config.STUDIO_MAX_SHARE_BPS / 100).toFixed(0)}% of the creator's net revenue.` });
    const profile = await this.prisma.creatorProfile.findUnique({ where: { username: dto.creatorUsername.trim().toLowerCase() }, include: { creatorAccount: true } });
    // Public handles are not secret, but unapproved creators are not discoverable here.
    if (!profile || profile.creatorAccount.status !== 'APPROVED') throw new NotFoundException({ code: 'CREATOR_NOT_FOUND', message: 'No approved creator with that username.' });
    const open = await this.prisma.creatorStudioRelationship.findFirst({ where: { studioId, creatorAccountId: profile.creatorAccountId, status: { in: ['INVITED', 'ACTIVE'] } } });
    if (open) throw new ConflictException({ code: 'ALREADY_INVITED', message: 'This creator already has an open invitation or relationship with your studio.' });
    const rel = await this.prisma.creatorStudioRelationship.create({
      data: { creatorAccountId: profile.creatorAccountId, studioId, status: 'INVITED', studioShareBps: dto.studioShareBps, grantedPermissions: [] },
    });
    const creatorUser = await this.prisma.user.findUnique({ where: { id: profile.creatorAccount.userId } });
    if (creatorUser && this.mailer.configured)
      await this.mailer.send({ to: creatorUser.email, template: 'studio-invitation', data: { studioName: studio.name, url: `${this.config.PUBLIC_WEB_URL}/studio-invitations` } }).catch(() => undefined);
    await this.audit.record({ actorUserId: auth.userId, action: 'studio.creator_invited', resourceType: 'studio_relationship', resourceId: rel.id, metadata: { studioShareBps: dto.studioShareBps } });
    return { invitationId: rel.id };
  }

  // ── creator side ──
  private async myCreatorAccount(userId: string) {
    const acct = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!acct) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return acct;
  }

  async myInvitations(userId: string) {
    const acct = await this.myCreatorAccount(userId);
    const rels = await this.prisma.creatorStudioRelationship.findMany({ where: { creatorAccountId: acct.id }, include: { studio: true }, orderBy: { invitedAt: 'desc' } });
    return rels.map((r: { id: string; status: string; studioShareBps: number; grantedPermissions: string[]; invitedAt: Date; studio: { name: string; slug: string } }) => ({
      id: r.id, studioName: r.studio.name, studioSlug: r.studio.slug, status: r.status, studioShareBps: r.studioShareBps, grantedPermissions: r.grantedPermissions, invitedAt: r.invitedAt,
    }));
  }

  async respond(auth: AuthContext, invitationId: string, dto: { accept: boolean; grantedPermissions?: string[] }) {
    const acct = await this.myCreatorAccount(auth.userId);
    const rel = await this.prisma.creatorStudioRelationship.findUnique({ where: { id: invitationId } });
    if (!rel || rel.creatorAccountId !== acct.id) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Invitation not found.' });
    if (rel.status !== 'INVITED') throw new ConflictException({ code: 'INVALID_STATE', message: 'This invitation has already been answered.' });
    if (!dto.accept) {
      await this.prisma.creatorStudioRelationship.update({ where: { id: rel.id }, data: { status: 'DECLINED', respondedAt: new Date() } });
      await this.audit.record({ actorUserId: auth.userId, action: 'studio.invitation_declined', resourceType: 'studio_relationship', resourceId: rel.id });
      return { status: 'DECLINED' as const };
    }
    const grants = [...new Set(dto.grantedPermissions ?? [])];
    const allowed = new Set<string>(STUDIO_GRANTABLE);
    const bad = grants.filter((g) => !allowed.has(g));
    if (bad.length) throw new BadRequestException({ code: 'INVALID_GRANT', message: `These permissions cannot be granted: ${bad.join(', ')}.` });
    await this.prisma.creatorStudioRelationship.update({
      where: { id: rel.id },
      data: { status: 'ACTIVE', respondedAt: new Date(), grantedPermissions: grants, agreementVersion: this.config.TERMS_VERSION },
    });
    await this.prisma.consentRecord.create({ data: { subjectUserId: auth.userId, kind: 'REVENUE_SHARE_AGREEMENT', documentVersion: `${this.config.TERMS_VERSION}:${rel.studioShareBps}bps`, version: 1, contentId: rel.id } });
    await this.audit.record({ actorUserId: auth.userId, action: 'studio.invitation_accepted', resourceType: 'studio_relationship', resourceId: rel.id, metadata: { grants, studioShareBps: rel.studioShareBps } });
    return { status: 'ACTIVE' as const };
  }

  /** Either party can end the relationship at any time; grants are wiped immediately. */
  async revoke(auth: AuthContext, relationshipId: string) {
    const rel = await this.prisma.creatorStudioRelationship.findUnique({ where: { id: relationshipId }, include: { creatorAccount: true } });
    const isCreator = rel?.creatorAccount.userId === auth.userId;
    const isOwner = rel ? !!(await this.prisma.studioMember.findUnique({ where: { studioId_userId: { studioId: rel.studioId, userId: auth.userId } } }).then((m: { role: string; revokedAt: Date | null } | null) => m && !m.revokedAt && m.role === 'OWNER')) : false;
    if (!rel || (!isCreator && !isOwner)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    if (rel.status !== 'ACTIVE' && rel.status !== 'INVITED') throw new ConflictException({ code: 'INVALID_STATE', message: 'This relationship has already ended.' });
    await this.prisma.creatorStudioRelationship.update({ where: { id: rel.id }, data: { status: 'REVOKED', revokedAt: new Date(), revokedByUserId: auth.userId, grantedPermissions: [] } });
    await this.audit.record({ actorUserId: auth.userId, action: 'studio.relationship_revoked', resourceType: 'studio_relationship', resourceId: rel.id, metadata: { by: isCreator ? 'creator' : 'studio' } });
    return { status: 'REVOKED' as const };
  }
}
