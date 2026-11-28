import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { AuthContext, STEP_UP_WINDOW_MS } from '../auth/guards';
import { hashToken } from '../auth/tokens';
import { PrismaService } from '../prisma/prisma.service';
import { VERIFICATION_PROVIDER, VerificationProvider } from './verification-provider';

export interface IdentitySubmission {
  legalName: string;
  /** ISO date YYYY-MM-DD */
  dateOfBirth: string;
  address?: string;
  idDocumentType?: string;
  idDocumentNumber?: string;
}

export const ageOn = (dob: Date, on: Date): number => {
  let age = on.getUTCFullYear() - dob.getUTCFullYear();
  const m = on.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
};

const ctx = (field: string, userId: string) => `identity.private_identities.${field}:${userId}`;
const normaliseDocNo = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
    private readonly audit: AuditService,
    @Inject(VERIFICATION_PROVIDER) private readonly provider: VerificationProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private ip(auth: { ip?: string }) {
    return auth.ip ? hashToken(auth.ip, this.config.SESSION_SECRET) : undefined;
  }

  /** The person submits their own legal identity. Encrypted at field level; a reviewer then decides. */
  async submitOwn(auth: AuthContext, dto: IdentitySubmission, meta: { ip?: string; requestId?: string }) {
    if (!this.provider.configured) throw new ServiceUnavailableException({ code: 'VERIFICATION_NOT_CONFIGURED', message: 'Identity verification is not available yet.' });
    const dob = new Date(`${dto.dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(dob.getTime()) || dob.getTime() > Date.now()) throw new BadRequestException({ code: 'INVALID_DATE_OF_BIRTH', message: 'Enter a valid date of birth.' });
    if (ageOn(dob, new Date()) < this.config.MIN_AGE_YEARS) {
      // Nothing about the person is stored when they are under age.
      await this.audit.record({ actorUserId: auth.userId, action: 'identity.underage_rejected', resourceType: 'user', resourceId: auth.userId, outcome: 'DENIED', requestId: meta.requestId });
      throw new ForbiddenException({ code: 'UNDERAGE', message: `You must be at least ${this.config.MIN_AGE_YEARS} to use this part of the service.` });
    }

    let blind: string | null = null;
    let duplicateSuspected = false;
    if (dto.idDocumentNumber) {
      blind = this.crypto.blindIndex(normaliseDocNo(dto.idDocumentNumber), 'id-document');
      const other = await this.prisma.privateIdentity.findUnique({ where: { idDocumentBlindIndex: blind } });
      if (other && other.userId !== auth.userId) {
        duplicateSuspected = true; // flagged for the reviewer; never revealed to the submitter
        blind = null;
      }
    }

    const enc = (field: string, v: string | undefined) => (v ? this.crypto.encrypt(v, ctx(field, auth.userId)) : null);
    const data = {
      legalNameEnc: this.crypto.encrypt(dto.legalName.trim(), ctx('legalNameEnc', auth.userId)),
      dateOfBirthEnc: this.crypto.encrypt(dto.dateOfBirth, ctx('dateOfBirthEnc', auth.userId)),
      addressEnc: enc('addressEnc', dto.address?.trim()),
      idDocumentTypeEnc: enc('idDocumentTypeEnc', dto.idDocumentType?.trim()),
      idDocumentNumberEnc: enc('idDocumentNumberEnc', dto.idDocumentNumber ? normaliseDocNo(dto.idDocumentNumber) : undefined),
      idDocumentBlindIndex: blind,
      erasedAt: null,
    };
    const existing = await this.prisma.privateIdentity.findUnique({ where: { userId: auth.userId } });
    if (existing) await this.prisma.privateIdentity.update({ where: { userId: auth.userId }, data });
    else await this.prisma.privateIdentity.create({ data: { userId: auth.userId, ...data } });

    // A new submission supersedes any earlier open one.
    await this.prisma.verificationRecord.updateMany({
      where: { userId: auth.userId, kind: 'CREATOR_IDENTITY', status: { in: ['PENDING', 'NEEDS_REVIEW'] } },
      data: { status: 'EXPIRED' },
    });
    const record = await this.prisma.verificationRecord.create({
      data: { userId: auth.userId, kind: 'CREATOR_IDENTITY', provider: this.provider.name, status: 'NEEDS_REVIEW', outcome: { duplicateSuspected } },
    });
    await this.audit.record({ actorUserId: auth.userId, action: 'identity.submitted', resourceType: 'verification', resourceId: record.id, requestId: meta.requestId, ipHash: this.ip(meta) });
    return { verificationId: record.id, status: 'NEEDS_REVIEW' as const };
  }

  async myVerifications(userId: string) {
    const rows = await this.prisma.verificationRecord.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
    return rows.map((r: { id: string; kind: string; status: string; createdAt: Date; rejectionReason: string | null }) => ({
      id: r.id, kind: r.kind, status: r.status, submittedAt: r.createdAt, rejectionReason: r.status === 'REJECTED' ? r.rejectionReason : null,
    }));
  }

  /** Reviewer queue — no identity data, only the record metadata and the duplicate flag. */
  async queue(kind?: 'CREATOR_IDENTITY' | 'STUDIO_BUSINESS') {
    const rows = await this.prisma.verificationRecord.findMany({ where: { status: 'NEEDS_REVIEW', ...(kind ? { kind } : {}) }, orderBy: { createdAt: 'asc' }, take: 100 });
    return rows.map((r: { id: string; userId: string; studioId: string | null; kind: string; createdAt: Date; outcome: unknown }) => ({
      id: r.id, userId: r.userId, studioId: r.studioId, kind: r.kind, submittedAt: r.createdAt, flags: r.outcome,
    }));
  }

  async review(auth: AuthContext, recordId: string, decision: 'APPROVED' | 'REJECTED', reason: string | undefined, meta: { requestId?: string }) {
    if (decision === 'REJECTED' && !reason?.trim()) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'A reason is required when rejecting.' });
    const rec = await this.prisma.verificationRecord.findUnique({ where: { id: recordId } });
    if (!rec) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Verification record not found.' });
    if (rec.status !== 'NEEDS_REVIEW') throw new ConflictException({ code: 'ALREADY_DECIDED', message: 'This record has already been decided.' });
    if (rec.userId === auth.userId) throw new ForbiddenException({ code: 'SELF_REVIEW', message: 'You cannot review your own verification.' });
    if (decision === 'APPROVED' && (rec.outcome as { duplicateSuspected?: boolean })?.duplicateSuspected)
      throw new ConflictException({ code: 'DUPLICATE_SUSPECTED', message: 'Possible duplicate identity: resolve it before approving (reject, or escalate).' });
    const res = await this.prisma.verificationRecord.updateMany({
      where: { id: recordId, status: 'NEEDS_REVIEW' },
      data: { status: decision, reviewedById: auth.userId, reviewedAt: new Date(), rejectionReason: decision === 'REJECTED' ? reason!.trim() : null,
        expiresAt: decision === 'APPROVED' && rec.kind === 'CREATOR_IDENTITY' ? new Date(Date.now() + 2 * 365 * 86_400_000) : null },
    });
    if (res.count !== 1) throw new ConflictException({ code: 'ALREADY_DECIDED', message: 'This record has already been decided.' });
    if (decision === 'APPROVED' && rec.kind === 'STUDIO_BUSINESS' && rec.studioId)
      await this.prisma.studio.update({ where: { id: rec.studioId }, data: { status: 'ACTIVE' } });
    await this.audit.record({ actorUserId: auth.userId, action: `verification.${decision.toLowerCase()}`, resourceType: 'verification', resourceId: recordId, requestId: meta.requestId, metadata: { kind: rec.kind } });
    return { status: decision };
  }

  /** True when the user holds a current approved CREATOR_IDENTITY verification. */
  async hasApprovedCreatorIdentity(userId: string): Promise<boolean> {
    const rec = await this.prisma.verificationRecord.findFirst({ where: { userId, kind: 'CREATOR_IDENTITY', status: 'APPROVED' }, orderBy: { createdAt: 'desc' } });
    return !!rec && (!rec.expiresAt || rec.expiresAt.getTime() > Date.now());
  }
  async hasSubmittedCreatorIdentity(userId: string): Promise<boolean> {
    const rec = await this.prisma.verificationRecord.findFirst({ where: { userId, kind: 'CREATOR_IDENTITY', status: { in: ['NEEDS_REVIEW', 'APPROVED'] } } });
    return !!rec;
  }

  /**
   * Privileged read of legal identity. Requires identity:read (SUPER_ADMIN only), a recent MFA step-up, a stated reason,
   * and the audit record is written FIRST — if auditing fails nothing is returned.
   */
  async readForStaff(auth: AuthContext, subjectUserId: string, reason: string, meta: { requestId?: string }) {
    if (!reason || reason.trim().length < 10) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason (at least 10 characters).' });
    if (!auth.mfaPassedAt || Date.now() - auth.mfaPassedAt.getTime() > STEP_UP_WINDOW_MS)
      throw new ForbiddenException({ code: 'STEP_UP_REQUIRED', message: 'Confirm your authenticator code again to continue.' });
    const row = await this.prisma.privateIdentity.findUnique({ where: { userId: subjectUserId } });
    if (!row || row.erasedAt) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No identity record.' });
    await this.audit.record({ actorUserId: auth.userId, actorRoles: auth.roles, action: 'identity.read', resourceType: 'private_identity', resourceId: subjectUserId, requestId: meta.requestId, metadata: { reason: reason.trim() } });
    const dec = (field: string, v: string | null) => (v ? this.crypto.decrypt(v, ctx(field, subjectUserId)) : null);
    return {
      userId: subjectUserId,
      legalName: dec('legalNameEnc', row.legalNameEnc),
      dateOfBirth: dec('dateOfBirthEnc', row.dateOfBirthEnc),
      address: dec('addressEnc', row.addressEnc),
      idDocumentType: dec('idDocumentTypeEnc', row.idDocumentTypeEnc),
      idDocumentNumber: dec('idDocumentNumberEnc', row.idDocumentNumberEnc),
    };
  }

  /** Right-to-erasure: overwrite ciphertext, drop the blind index, keep a tombstone. Audit retained. */
  async erase(userId: string, actorUserId: string, meta: { requestId?: string }) {
    const row = await this.prisma.privateIdentity.findUnique({ where: { userId } });
    if (!row) return { status: 'nothing_to_erase' as const };
    await this.prisma.privateIdentity.update({
      where: { userId },
      data: {
        legalNameEnc: this.crypto.encrypt('', ctx('legalNameEnc', userId)),
        dateOfBirthEnc: this.crypto.encrypt('', ctx('dateOfBirthEnc', userId)),
        addressEnc: null, idDocumentTypeEnc: null, idDocumentNumberEnc: null, idDocumentBlindIndex: null, erasedAt: new Date(),
      },
    });
    await this.audit.record({ actorUserId, action: 'identity.erased', resourceType: 'private_identity', resourceId: userId, requestId: meta.requestId });
    return { status: 'erased' as const };
  }
}
