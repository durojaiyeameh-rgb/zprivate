import { assertLegalTextsPublished } from '../../common/legal';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { IdentityService } from '../identity/identity.service';
import { PrismaService } from '../prisma/prisma.service';
import { checkUsername, containsContactDetails } from './usernames';

const EMERGING_DAYS = 90;
const USERNAME_MESSAGES = {
  FORMAT: 'Use 3–30 lowercase letters, numbers or underscores.',
  EDGE_UNDERSCORE: 'A username cannot start or end with an underscore.',
  RESERVED: 'That username is not available.',
} as const;

@Injectable()
export class CreatorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async usernameAvailable(raw: string): Promise<{ available: boolean; reason?: string }> {
    const problem = checkUsername(raw);
    if (problem) return { available: false, reason: USERNAME_MESSAGES[problem] };
    const taken = await this.prisma.creatorProfile.findUnique({ where: { username: raw.trim().toLowerCase() } });
    return taken ? { available: false, reason: USERNAME_MESSAGES.RESERVED } : { available: true };
  }

  async startApplication(auth: AuthContext, dto: { acceptCreatorAgreement: boolean; confirmAllParticipantsAdult: boolean }) {
    assertLegalTextsPublished(this.config);
    if (!dto.acceptCreatorAgreement) throw new BadRequestException({ code: 'AGREEMENT_REQUIRED', message: 'Please accept the Creator Agreement.' });
    if (!dto.confirmAllParticipantsAdult) throw new BadRequestException({ code: 'ADULT_PARTICIPANTS_REQUIRED', message: `Everyone who appears in your content must be at least ${this.config.MIN_AGE_YEARS}.` });
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user?.emailVerifiedAt || user.status !== 'ACTIVE') throw new ForbiddenException({ code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email first.' });
    const existing = await this.prisma.creatorAccount.findUnique({ where: { userId: auth.userId } });
    if (existing) return { creatorStatus: existing.status };
    const acct = await this.prisma.creatorAccount.create({ data: { userId: auth.userId, type: 'INDIVIDUAL', status: 'DRAFT' } });
    for (const [kind, documentVersion] of [['CREATOR_AGREEMENT', this.config.TERMS_VERSION], ['AGE_DECLARATION', `participants-min-age-${this.config.MIN_AGE_YEARS}`]] as const)
      await this.prisma.consentRecord.create({ data: { subjectUserId: auth.userId, kind, documentVersion, version: 1, contentId: null } });
    await this.audit.record({ actorUserId: auth.userId, action: 'creator.application_started', resourceType: 'creator_account', resourceId: acct.id });
    return { creatorStatus: acct.status };
  }

  private async mine(userId: string) {
    const acct = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!acct) throw new NotFoundException({ code: 'NO_APPLICATION', message: 'Start a creator application first.' });
    return acct;
  }

  async upsertProfile(auth: AuthContext, dto: { username: string; displayName: string; bio?: string; tags?: string[] }) {
    const acct = await this.mine(auth.userId);
    if (acct.status === 'SUSPENDED' || acct.status === 'UNDER_REVIEW') throw new ConflictException({ code: 'LOCKED', message: 'Your profile cannot be edited right now.' });
    const username = dto.username.trim().toLowerCase();
    const problem = checkUsername(username);
    if (problem) throw new BadRequestException({ code: 'INVALID_USERNAME', message: USERNAME_MESSAGES[problem] });
    const bio = (dto.bio ?? '').trim();
    if (containsContactDetails(`${dto.displayName} ${bio}`)) throw new BadRequestException({ code: 'CONTACT_DETAILS_NOT_ALLOWED', message: 'Keep emails and phone numbers out of your public profile.' });
    const tags = [...new Set((dto.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
    const existing = await this.prisma.creatorProfile.findUnique({ where: { creatorAccountId: acct.id } });
    // Handles are stable once an application is approved (links, search and audit rely on them).
    if (existing && acct.status === 'APPROVED' && existing.username !== username) throw new ConflictException({ code: 'USERNAME_LOCKED', message: 'Your username cannot be changed after approval. Contact support.' });
    try {
      if (existing) await this.prisma.creatorProfile.update({ where: { id: existing.id }, data: { username, displayName: dto.displayName.trim(), bio, tags } });
      else await this.prisma.creatorProfile.create({ data: { creatorAccountId: acct.id, username, displayName: dto.displayName.trim(), bio, tags } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'USERNAME_TAKEN', message: 'That username is not available.' });
      throw e;
    }
    return { username, displayName: dto.displayName.trim(), bio, tags };
  }

  async submit(auth: AuthContext) {
    const acct = await this.mine(auth.userId);
    if (acct.status !== 'DRAFT' && acct.status !== 'REJECTED') throw new ConflictException({ code: 'INVALID_STATE', message: 'This application has already been submitted.' });
    const profile = await this.prisma.creatorProfile.findUnique({ where: { creatorAccountId: acct.id } });
    if (!profile) throw new BadRequestException({ code: 'PROFILE_REQUIRED', message: 'Complete your public profile first.' });
    if (!(await this.identity.hasSubmittedCreatorIdentity(auth.userId))) throw new BadRequestException({ code: 'IDENTITY_REQUIRED', message: 'Submit your identity details for verification first.' });
    await this.prisma.creatorAccount.update({ where: { id: acct.id }, data: { status: 'SUBMITTED', submittedAt: new Date(), reviewNote: null } });
    await this.audit.record({ actorUserId: auth.userId, action: 'creator.application_submitted', resourceType: 'creator_account', resourceId: acct.id });
    return { creatorStatus: 'SUBMITTED' as const };
  }

  async myApplication(userId: string) {
    const acct = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!acct) return { creatorStatus: null };
    const profile = await this.prisma.creatorProfile.findUnique({ where: { creatorAccountId: acct.id } });
    return {
      creatorStatus: acct.status,
      reviewNote: acct.status === 'REJECTED' ? acct.reviewNote : null,
      profile: profile ? { username: profile.username, displayName: profile.displayName, bio: profile.bio, tags: profile.tags } : null,
    };
  }

  // ── staff ──
  async reviewQueue() {
    const rows = await this.prisma.creatorAccount.findMany({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } }, orderBy: { submittedAt: 'asc' }, take: 100, include: { profile: true } });
    return rows.map((r: { id: string; userId: string; status: string; submittedAt: Date | null; profile: { username: string; displayName: string } | null }) => ({
      id: r.id, userId: r.userId, status: r.status, submittedAt: r.submittedAt, username: r.profile?.username ?? null, displayName: r.profile?.displayName ?? null,
    }));
  }

  async review(auth: AuthContext, creatorAccountId: string, decision: 'APPROVED' | 'REJECTED', note: string | undefined) {
    if (decision === 'REJECTED' && !note?.trim()) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'A note is required when rejecting.' });
    const acct = await this.prisma.creatorAccount.findUnique({ where: { id: creatorAccountId } });
    if (!acct) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Application not found.' });
    if (acct.status !== 'SUBMITTED' && acct.status !== 'UNDER_REVIEW') throw new ConflictException({ code: 'INVALID_STATE', message: 'This application is not awaiting review.' });
    if (acct.userId === auth.userId) throw new ForbiddenException({ code: 'SELF_REVIEW', message: 'You cannot review your own application.' });
    if (decision === 'APPROVED') {
      // Fail closed: approval is impossible without a current, human-approved identity verification.
      if (!(await this.identity.hasApprovedCreatorIdentity(acct.userId))) throw new ConflictException({ code: 'IDENTITY_NOT_APPROVED', message: 'Identity verification must be approved first.' });
      const user = await this.prisma.user.findUnique({ where: { id: acct.userId } });
      const roles: string[] = user?.roles ?? [];
      await this.prisma.creatorAccount.update({ where: { id: acct.id }, data: { status: 'APPROVED', approvedAt: new Date(), reviewedById: auth.userId, reviewedAt: new Date(), reviewNote: note?.trim() ?? null } });
      if (!roles.includes('INDIVIDUAL_CREATOR')) await this.prisma.user.update({ where: { id: acct.userId }, data: { roles: [...roles, 'INDIVIDUAL_CREATOR'] } });
      await this.prisma.creatorProfile.updateMany({ where: { creatorAccountId: acct.id }, data: { emergingUntil: new Date(Date.now() + EMERGING_DAYS * 86_400_000) } });
    } else {
      await this.prisma.creatorAccount.update({ where: { id: acct.id }, data: { status: 'REJECTED', reviewedById: auth.userId, reviewedAt: new Date(), reviewNote: note!.trim() } });
    }
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: `creator.application_${decision.toLowerCase()}`, resourceType: 'creator_account', resourceId: acct.id });
    return { status: decision };
  }

  /** Public, unauthenticated. Strict whitelist: nothing internal (ids, user links, status, SEO flags) ever leaves here. */
  async publicProfile(username: string) {
    const u = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(u)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Creator not found.' });
    const profile = await this.prisma.creatorProfile.findUnique({ where: { username: u }, include: { creatorAccount: true } });
    if (!profile || profile.creatorAccount.status !== 'APPROVED') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Creator not found.' });
    return {
      username: profile.username,
      displayName: profile.displayName,
      bio: profile.bio,
      tags: profile.tags,
      followerCount: profile.followerCount,
      accentTheme: profile.accentTheme,
      emerging: !!profile.emergingUntil && profile.emergingUntil.getTime() > Date.now(),
    };
  }
}
