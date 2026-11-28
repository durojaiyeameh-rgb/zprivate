import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOWED, sniffMatches } from './sniff';
import { OBJECT_STORAGE, ObjectStorage } from './storage';

const SESSION_TTL_MS = 30 * 60_000;
const URL_TTL_S = 300;

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async approvedCreator(userId: string) {
    const acct = await this.prisma.creatorAccount.findUnique({ where: { userId } });
    if (!acct || acct.status !== 'APPROVED') throw new ForbiddenException({ code: 'CREATOR_NOT_APPROVED', message: 'Only approved creators can upload.' });
    return acct;
  }

  async startUpload(auth: AuthContext, dto: { mimeType: string; sizeBytes: number; contentId?: string }) {
    if (!this.storage.configured) throw new ForbiddenException({ code: 'STORAGE_NOT_CONFIGURED', message: 'Uploads are not available yet.' });
    const acct = await this.approvedCreator(auth.userId);
    if (!ALLOWED[dto.mimeType]) throw new BadRequestException({ code: 'UNSUPPORTED_TYPE', message: 'That file type is not supported.' });
    if (dto.sizeBytes < 1 || dto.sizeBytes > this.config.MAX_UPLOAD_BYTES) throw new PayloadTooLargeException({ code: 'TOO_LARGE', message: `Files can be up to ${Math.floor(this.config.MAX_UPLOAD_BYTES / 1_048_576)} MB.` });
    if (dto.contentId) {
      const c = await this.prisma.content.findUnique({ where: { id: dto.contentId } });
      if (!c || c.creatorAccountId !== acct.id) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Content not found.' });
    }
    // Unguessable, creator-scoped key; the client never chooses any part of it.
    const storageKey = `u/${acct.id}/${randomBytes(18).toString('hex')}.${ALLOWED[dto.mimeType].ext}`;
    const s = await this.prisma.uploadSession.create({
      data: { creatorAccountId: acct.id, contentId: dto.contentId ?? null, declaredMime: dto.mimeType, declaredSize: BigInt(dto.sizeBytes), storageKey, expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
    });
    return { uploadId: s.id, expiresAt: s.expiresAt };
  }

  async completeUpload(auth: AuthContext, uploadId: string, body: Buffer) {
    const acct = await this.approvedCreator(auth.userId);
    const s = await this.prisma.uploadSession.findUnique({ where: { id: uploadId } });
    if (!s || s.creatorAccountId !== acct.id) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Upload not found.' });
    if (s.status !== 'OPEN' || s.expiresAt.getTime() <= Date.now()) throw new ConflictException({ code: 'UPLOAD_CLOSED', message: 'This upload has expired. Start again.' });
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException({ code: 'EMPTY_UPLOAD', message: 'No file received.' });
    if (BigInt(body.length) > BigInt(s.declaredSize)) throw new PayloadTooLargeException({ code: 'TOO_LARGE', message: 'The file is larger than declared.' });
    if (!sniffMatches(s.declaredMime, body)) throw new BadRequestException({ code: 'CONTENT_MISMATCH', message: 'The file does not match its declared type.' });

    const claim = await this.prisma.uploadSession.updateMany({ where: { id: s.id, status: 'OPEN' }, data: { status: 'COMPLETED', completedAt: new Date() } });
    if (claim.count !== 1) throw new ConflictException({ code: 'UPLOAD_CLOSED', message: 'This upload was already completed.' });
    await this.storage.put(s.storageKey, body, s.declaredMime);

    const skip = this.config.MEDIA_SCAN_MODE === 'skip' && !this.config.isProd;
    const asset = await this.prisma.mediaAsset.create({
      data: {
        creatorAccountId: acct.id, contentId: s.contentId, kind: ALLOWED[s.declaredMime].kind, storageKey: s.storageKey, mimeType: s.declaredMime,
        sizeBytes: BigInt(body.length), sha256: createHash('sha256').update(body).digest('hex'),
        // Fail closed: without a scanner adapter marking it clean, an asset stays UPLOADED and cannot be published.
        processingStatus: skip ? 'READY' : 'UPLOADED', malwareScanStatus: skip ? 'SKIPPED_DEV' : 'PENDING',
      },
    });
    await this.audit.record({ actorUserId: auth.userId, action: 'media.uploaded', resourceType: 'media_asset', resourceId: asset.id, metadata: { kind: asset.kind, size: body.length } });
    return { assetId: asset.id, status: asset.processingStatus };
  }

  // ── signed, user-bound, short-lived delivery ──
  private mac(assetId: string, uid: string, exp: number) { return createHmac('sha256', this.config.MEDIA_URL_SIGNING_SECRET).update(`${assetId}.${uid}.${exp}`).digest('base64url'); }
  signUrl(assetId: string, uid: string): string {
    const exp = Math.floor(Date.now() / 1000) + URL_TTL_S;
    return `/api/v1/media/${assetId}?uid=${uid}&exp=${exp}&sig=${this.mac(assetId, uid, exp)}`;
  }
  verifySignature(assetId: string, uid: string, exp: number, sig: string): boolean {
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
    const a = Buffer.from(this.mac(assetId, uid, exp)); const b = Buffer.from(sig ?? '');
    return a.length === b.length && timingSafeEqual(a, b);
  }
  async readBytes(assetId: string): Promise<{ data: Buffer; mime: string }> {
    const a = await this.prisma.mediaAsset.findUnique({ where: { id: assetId } });
    if (!a || a.processingStatus !== 'READY') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    return { data: await this.storage.get(a.storageKey), mime: a.mimeType };
  }
}
