import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { MediaService } from '../media/media.service';
import { ActivationGateService } from '../policy/activation-gate.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccessService, AccessRuleLike } from './access.service';

type Row = Record<string, any>;
const EDITABLE = new Set(['DRAFT', 'CHANGES_REQUESTED']);
const MEDIA_FOR: Record<string, string[]> = { PHOTO: ['IMAGE'], GALLERY: ['IMAGE'], VIDEO: ['VIDEO'], AUDIO: ['AUDIO'], TEXT: [] };

@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly gates: ActivationGateService,
    private readonly access: AccessService,
    private readonly media: MediaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async creator(userId: string) {
    const a = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!a || a.status !== 'APPROVED') throw new ForbiddenException({ code: 'CREATOR_NOT_APPROVED', message: 'Only approved creators can publish.' });
    return a;
  }
  private async own(userId: string, id: string): Promise<{ acct: Row; c: Row }> {
    const acct = await this.creator(userId);
    const c = await this.prisma.content.findUnique({ where: { id } });
    if (!c || c.creatorAccountId !== acct.id) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Content not found.' });
    return { acct, c };
  }
  private shape(c: Row) {
    return { id: c.id, type: c.type, title: c.title, body: c.body, classification: c.classification, status: c.status, tags: c.tags, priceKobo: c.priceKobo == null ? null : Number(c.priceKobo), rightsComplete: c.rightsComplete, publishedAt: c.publishedAt, takedownReason: c.status === 'TAKEN_DOWN' ? c.takedownReason : null };
  }
  private async assertClassAllowed(cls: string) {
    if (cls !== 'GENERAL') await this.gates.assertClassificationAllowed(cls as 'SUGGESTIVE' | 'SENSUAL' | 'EXPLICIT'); // fail-closed gate
  }

  async create(auth: AuthContext, dto: { type: string; title: string; body?: string; classification: string; tags?: string[] }) {
    const acct = await this.creator(auth.userId);
    await this.assertClassAllowed(dto.classification);
    const c = await this.prisma.content.create({
      data: { creatorAccountId: acct.id, authoredByUserId: auth.userId, type: dto.type, title: dto.title.trim(), body: dto.body ?? null, classification: dto.classification, tags: [...new Set((dto.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))] },
    });
    await this.audit.record({ actorUserId: auth.userId, action: 'content.created', resourceType: 'content', resourceId: c.id, metadata: { classification: c.classification } });
    return this.shape(c);
  }

  async update(auth: AuthContext, id: string, dto: { title?: string; body?: string; classification?: string; tags?: string[] }) {
    const { c } = await this.own(auth.userId, id);
    if (!EDITABLE.has(c.status)) throw new ConflictException({ code: 'NOT_EDITABLE', message: 'This content can no longer be edited.' });
    if (dto.classification && dto.classification !== c.classification) {
      await this.assertClassAllowed(dto.classification);
      // Changing the classification invalidates the rights declaration made for the old one.
      await this.prisma.content.update({ where: { id }, data: { rightsComplete: false } });
    }
    const data: Row = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.body !== undefined) data.body = dto.body;
    if (dto.classification) data.classification = dto.classification;
    if (dto.tags) data.tags = [...new Set(dto.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
    return this.shape(await this.prisma.content.update({ where: { id }, data }));
  }

  async setAccess(auth: AuthContext, id: string, dto: { rules: Array<{ kind: string; tierId?: string }>; priceKobo?: number }) {
    const { acct, c } = await this.own(auth.userId, id);
    if (!EDITABLE.has(c.status)) throw new ConflictException({ code: 'NOT_EDITABLE', message: 'This content can no longer be edited.' });
    if (dto.rules.length === 0) throw new BadRequestException({ code: 'RULES_REQUIRED', message: 'Choose who can view this.' });
    const hasPurchase = dto.rules.some((r) => r.kind === 'PURCHASE');
    if (hasPurchase && !dto.priceKobo) throw new BadRequestException({ code: 'PRICE_REQUIRED', message: 'Set a price for one-off purchase.' });
    if (!hasPurchase && dto.priceKobo) throw new BadRequestException({ code: 'PRICE_NOT_ALLOWED', message: 'A price only applies to one-off purchase.' });
    if (c.classification !== 'GENERAL' && dto.rules.some((r) => r.kind === 'PUBLIC_PREVIEW'))
      throw new BadRequestException({ code: 'NO_PUBLIC_PREVIEW', message: 'Restricted content cannot have a public preview.' });
    for (const r of dto.rules) {
      if (r.kind === 'TIER') {
        const tier = r.tierId ? await this.prisma.membershipTier.findUnique({ where: { id: r.tierId } }) : null;
        if (!tier || tier.creatorAccountId !== acct.id) throw new BadRequestException({ code: 'INVALID_TIER', message: 'Choose one of your own tiers.' });
      }
    }
    await this.prisma.contentAccessRule.deleteMany({ where: { contentId: id } });
    for (const r of dto.rules) await this.prisma.contentAccessRule.create({ data: { contentId: id, kind: r.kind, tierId: r.kind === 'TIER' ? r.tierId! : null } });
    await this.prisma.content.update({ where: { id }, data: { priceKobo: hasPurchase ? BigInt(dto.priceKobo!) : null } });
    return { rules: dto.rules.length };
  }

  async declareRights(auth: AuthContext, id: string, dto: { ownsRights: boolean; allParticipantsAdultAndConsented: boolean }) {
    const { c } = await this.own(auth.userId, id);
    if (!EDITABLE.has(c.status)) throw new ConflictException({ code: 'NOT_EDITABLE', message: 'This content can no longer be edited.' });
    if (!dto.ownsRights || !dto.allParticipantsAdultAndConsented)
      throw new BadRequestException({ code: 'DECLARATION_REQUIRED', message: 'You must confirm you own the rights and that everyone shown is an adult who consented.' });
    const prior = await this.prisma.consentRecord.findMany({ where: { subjectUserId: auth.userId, kind: 'CONTENT_RIGHTS_DECLARATION', contentId: id } });
    await this.prisma.consentRecord.create({ data: { subjectUserId: auth.userId, kind: 'CONTENT_RIGHTS_DECLARATION', documentVersion: this.config.TERMS_VERSION, version: prior.length + 1, contentId: id } });
    await this.prisma.content.update({ where: { id }, data: { rightsComplete: true } });
    await this.audit.record({ actorUserId: auth.userId, action: 'content.rights_declared', resourceType: 'content', resourceId: id });
    return { rightsComplete: true };
  }

  async attachMedia(auth: AuthContext, id: string, assetId: string) {
    const { acct, c } = await this.own(auth.userId, id);
    if (!EDITABLE.has(c.status)) throw new ConflictException({ code: 'NOT_EDITABLE', message: 'This content can no longer be edited.' });
    const a = await this.prisma.mediaAsset.findUnique({ where: { id: assetId } });
    if (!a || a.creatorAccountId !== acct.id) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Media not found.' });
    if (!MEDIA_FOR[c.type].includes(a.kind)) throw new BadRequestException({ code: 'WRONG_MEDIA', message: `A ${c.type.toLowerCase()} post cannot use that file.` });
    const existing = await this.prisma.mediaAsset.findMany({ where: { contentId: id } });
    if (c.type !== 'GALLERY' && existing.length >= 1 && a.contentId !== id) throw new ConflictException({ code: 'MEDIA_LIMIT', message: 'This post already has its media.' });
    await this.prisma.mediaAsset.update({ where: { id: assetId }, data: { contentId: id, position: existing.length } });
    return { attached: true };
  }

  async submit(auth: AuthContext, id: string) {
    const { c } = await this.own(auth.userId, id);
    if (!EDITABLE.has(c.status)) throw new ConflictException({ code: 'NOT_EDITABLE', message: 'This content has already been submitted.' });
    await this.assertClassAllowed(c.classification);
    if (!c.rightsComplete) throw new BadRequestException({ code: 'RIGHTS_REQUIRED', message: 'Complete the rights and consent declaration first.' });
    const rules = await this.prisma.contentAccessRule.findMany({ where: { contentId: id } });
    if (rules.length === 0) throw new BadRequestException({ code: 'RULES_REQUIRED', message: 'Choose who can view this.' });
    const media = await this.prisma.mediaAsset.findMany({ where: { contentId: id } });
    if (c.type === 'TEXT' ? !c.body : media.length === 0) throw new BadRequestException({ code: 'CONTENT_EMPTY', message: c.type === 'TEXT' ? 'Add some text.' : 'Attach your media.' });
    if (media.some((m: Row) => m.processingStatus !== 'READY')) throw new ConflictException({ code: 'MEDIA_NOT_READY', message: 'Your media is still being checked. Try again shortly.' });
    await this.prisma.content.update({ where: { id }, data: { status: 'PENDING_MODERATION' } });
    await this.audit.record({ actorUserId: auth.userId, action: 'content.submitted', resourceType: 'content', resourceId: id });
    return { status: 'PENDING_MODERATION' as const };
  }

  async archive(auth: AuthContext, id: string) {
    const { c } = await this.own(auth.userId, id);
    if (c.status === 'TAKEN_DOWN') throw new ConflictException({ code: 'TAKEN_DOWN', message: 'This content was removed by moderation.' });
    await this.prisma.content.update({ where: { id }, data: { status: 'ARCHIVED', archivedAt: new Date() } });
    return { status: 'ARCHIVED' as const };
  }

  async mine(auth: AuthContext) {
    const acct = await this.creator(auth.userId);
    const rows = await this.prisma.content.findMany({ where: { creatorAccountId: acct.id }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map((r: Row) => this.shape(r));
  }

  // ── moderation ──
  async moderationQueue() {
    const rows = await this.prisma.content.findMany({ where: { status: 'PENDING_MODERATION' }, orderBy: { updatedAt: 'asc' }, take: 100 });
    return rows.map((r: Row) => ({ ...this.shape(r), creatorAccountId: r.creatorAccountId }));
  }

  async decide(auth: AuthContext, id: string, dto: { decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES'; reason?: string }) {
    const c = await this.prisma.content.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Content not found.' });
    if (c.status !== 'PENDING_MODERATION') throw new ConflictException({ code: 'INVALID_STATE', message: 'This content is not awaiting review.' });
    const owner = await this.prisma.creatorAccount.findUnique({ where: { id: c.creatorAccountId } });
    if (owner?.userId === auth.userId) throw new ForbiddenException({ code: 'SELF_REVIEW', message: 'You cannot review your own content.' });
    if (dto.decision !== 'APPROVE' && !dto.reason?.trim()) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'A reason is required.' });
    let status: string;
    const data: Row = {};
    if (dto.decision === 'APPROVE') {
      await this.assertClassAllowed(c.classification); // re-check at publish time: gates may have closed since submission
      if (!c.rightsComplete) throw new ConflictException({ code: 'RIGHTS_REQUIRED', message: 'Rights declaration missing.' });
      const scheduled = c.scheduledAt && c.scheduledAt.getTime() > Date.now();
      status = scheduled ? 'SCHEDULED' : 'PUBLISHED';
      if (!scheduled) data.publishedAt = new Date();
    } else status = dto.decision === 'REJECT' ? 'REJECTED' : 'CHANGES_REQUESTED';
    await this.prisma.content.update({ where: { id }, data: { ...data, status } });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: `content.${dto.decision.toLowerCase()}`, resourceType: 'content', resourceId: id, metadata: { reason: dto.reason?.trim() } });
    return { status };
  }

  async takedown(auth: AuthContext, id: string, reason: string) {
    const c = await this.prisma.content.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Content not found.' });
    await this.prisma.content.update({ where: { id }, data: { status: 'TAKEN_DOWN', takenDownAt: new Date(), takedownReason: reason.trim() } });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'content.taken_down', resourceType: 'content', resourceId: id, metadata: { reason: reason.trim() } });
    return { status: 'TAKEN_DOWN' as const };
  }

  // ── consumption ──
  /** Unauthenticated feed: published GENERAL items that the creator chose to preview publicly. Metadata only, no media. */
  async publicFeed() {
    const rows = await this.prisma.content.findMany({ where: { status: 'PUBLISHED', classification: 'GENERAL' }, orderBy: { publishedAt: 'desc' }, take: 50 });
    const out: Row[] = [];
    for (const c of rows) {
      const rules = await this.prisma.contentAccessRule.findMany({ where: { contentId: c.id } });
      if (!rules.some((r: Row) => r.kind === 'PUBLIC_PREVIEW')) continue;
      const acct = await this.prisma.creatorAccount.findUnique({ where: { id: c.creatorAccountId } });
      const prof = acct && (await this.prisma.creatorProfile.findUnique({ where: { creatorAccountId: acct.id } }));
      if (acct?.status !== 'APPROVED' || !prof) continue;
      out.push({ id: c.id, type: c.type, title: c.title, publishedAt: c.publishedAt, creator: { username: prof.username, displayName: prof.displayName } });
    }
    return out;
  }

  async view(userId: string | null, id: string) {
    const c = await this.prisma.content.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Content not found.' });
    const rules: AccessRuleLike[] = await this.prisma.contentAccessRule.findMany({ where: { contentId: id } });
    const decision = await this.access.decide(userId, c, rules);
    if (decision === 'UNAVAILABLE') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Content not found.' }); // no existence leak
    const acct = await this.prisma.creatorAccount.findUnique({ where: { id: c.creatorAccountId } });
    const prof = acct && (await this.prisma.creatorProfile.findUnique({ where: { creatorAccountId: acct.id } }));
    const base = {
      id: c.id, type: c.type, title: c.title, classification: c.classification, publishedAt: c.publishedAt,
      creator: prof ? { username: prof.username, displayName: prof.displayName } : null,
      access: decision, unlock: decision === 'LOCKED' ? { kinds: rules.map((r) => r.kind), priceKobo: c.priceKobo == null ? null : Number(c.priceKobo) } : null,
    };
    if (decision === 'LOCKED' || decision === 'AGE_REQUIRED') return base;
    const media = (await this.prisma.mediaAsset.findMany({ where: { contentId: id }, orderBy: { position: 'asc' } })).filter((m: Row) => m.processingStatus === 'READY');
    if (decision !== 'OWNER' && userId) await this.prisma.content.update({ where: { id }, data: { viewCount: c.viewCount + 1 } });
    return {
      ...base, body: c.body,
      media: media.map((m: Row) => ({ id: m.id, kind: m.kind, mimeType: m.mimeType, url: userId ? this.media.signUrl(m.id, userId) : null })),
    };
  }

  /** Called by the delivery endpoint: re-verifies access at the moment bytes are requested. */
  async authoriseMedia(userId: string, assetId: string): Promise<boolean> {
    const a = await this.prisma.mediaAsset.findUnique({ where: { id: assetId } });
    if (!a?.contentId) return false;
    const c = await this.prisma.content.findUnique({ where: { id: a.contentId } });
    if (!c) return false;
    const rules: AccessRuleLike[] = await this.prisma.contentAccessRule.findMany({ where: { contentId: c.id } });
    const d = await this.access.decide(userId, c, rules);
    return d === 'OWNER' || d === 'GRANTED';
  }
}
