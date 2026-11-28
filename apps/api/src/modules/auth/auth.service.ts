import { assertLegalTextsPublished } from '../../common/legal';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { hashPassword, needsRehash, verifyPassword } from '../../common/crypto/password';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { MAILER, Mailer, SMS_SENDER, SmsSender } from './mailer';
import { checkPassword } from './password-policy';
import { SessionService } from './session.service';
import { hashToken, newOtp, newToken, safeEqual } from './tokens';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp';
import { AuthContext, isStaff } from './guards';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

const HOUR = 3_600_000;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

export const normaliseEmail = (e: string): string => e.normalize('NFKC').trim().toLowerCase();

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly crypto: EncryptionService,
    private readonly audit: AuditService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ───────────────────────── registration & verification ─────────────────────────

  async register(dto: { email: string; password: string; displayName: string; ageConfirmed: boolean; acceptTerms: boolean }, meta: RequestMeta) {
    assertLegalTextsPublished(this.config);
    if (!this.mailer.configured) throw new ServiceUnavailableException({ code: 'EMAIL_NOT_CONFIGURED', message: 'Registration is not available yet.' });
    const email = normaliseEmail(dto.email);
    if (!EMAIL_RE.test(email)) throw new BadRequestException({ code: 'INVALID_EMAIL', message: 'Enter a valid email address.' });
    if (!dto.ageConfirmed) throw new BadRequestException({ code: 'AGE_CONFIRMATION_REQUIRED', message: `You must be at least ${this.config.MIN_AGE_YEARS} to join.` });
    if (!dto.acceptTerms) throw new BadRequestException({ code: 'TERMS_REQUIRED', message: 'Please accept the Terms and Privacy Policy.' });
    const problems = checkPassword(dto.password, { email, displayName: dto.displayName });
    if (problems.length) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problems.join(' ') });

    const neutral = { status: 'verification_sent' as const };
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      // Same response either way: registration must not reveal which emails have accounts.
      await this.mailer.send({ to: email, template: 'already-registered', data: { signInUrl: `${this.config.PUBLIC_WEB_URL}/login` } }).catch((e) => this.log.warn(e.message));
      return neutral;
    }

    const passwordHash = await hashPassword(dto.password);
    let userId: string;
    try {
      const user = await this.prisma.user.create({ data: { email, passwordHash, roles: ['SUBSCRIBER'], status: 'PENDING_VERIFICATION' } });
      userId = user.id;
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return neutral; // lost a registration race
      throw e;
    }
    const now = new Date();
    await this.prisma.subscriberProfile.create({
      data: { userId, displayName: dto.displayName.trim().slice(0, 60), ageAssuredAt: now, ageAssuranceMethod: 'SELF_DECLARATION' },
    });
    // Versioned, append-only consent records (identity schema).
    for (const [kind, documentVersion] of [
      ['TERMS_OF_SERVICE', this.config.TERMS_VERSION],
      ['PRIVACY_POLICY', this.config.PRIVACY_VERSION],
      ['AGE_DECLARATION', `min-age-${this.config.MIN_AGE_YEARS}`],
    ] as const) {
      await this.prisma.consentRecord.create({
        data: { subjectUserId: userId, kind, documentVersion, version: 1, ipHash: meta.ip ? hashToken(meta.ip, this.config.SESSION_SECRET) : null },
      });
    }
    await this.sendEmailVerification(userId, email);
    await this.auditSafe({ actorUserId: userId, action: 'auth.register', resourceType: 'user', resourceId: userId, meta });
    return neutral;
  }

  private async sendEmailVerification(userId: string, email: string): Promise<void> {
    const token = newToken();
    await this.prisma.authToken.updateMany({ where: { userId, purpose: 'EMAIL_VERIFY', consumedAt: null }, data: { consumedAt: new Date() } });
    await this.prisma.authToken.create({
      data: { userId, purpose: 'EMAIL_VERIFY', tokenHash: hashToken(token, this.config.SESSION_SECRET), expiresAt: new Date(Date.now() + 24 * HOUR) },
    });
    await this.mailer.send({ to: email, template: 'verify-email', data: { url: `${this.config.PUBLIC_WEB_URL}/verify-email?token=${token}` } });
  }

  async resendVerification(emailRaw: string): Promise<{ status: 'ok' }> {
    const user = await this.prisma.user.findUnique({ where: { email: normaliseEmail(emailRaw) } });
    if (user && !user.emailVerifiedAt && user.status === 'PENDING_VERIFICATION') await this.sendEmailVerification(user.id, user.email).catch((e) => this.log.warn(e.message));
    return { status: 'ok' };
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<{ status: 'verified' }> {
    const row = await this.consumeToken('EMAIL_VERIFY', token);
    const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
    if (!user) throw this.invalidToken();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date(), status: user.status === 'PENDING_VERIFICATION' ? 'ACTIVE' : user.status },
    });
    await this.auditSafe({ actorUserId: user.id, action: 'auth.email_verified', resourceType: 'user', resourceId: user.id, meta });
    return { status: 'verified' };
  }

  private invalidToken() {
    return new BadRequestException({ code: 'INVALID_OR_EXPIRED_TOKEN', message: 'This link is invalid or has expired. Request a new one.' });
  }

  /** Atomically (single UPDATE) consumes a valid, unexpired token. */
  private async consumeToken(purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET', token: string): Promise<{ id: string; userId: string }> {
    const tokenHash = hashToken(token, this.config.SESSION_SECRET);
    const row = await this.prisma.authToken.findUnique({ where: { tokenHash } });
    if (!row || row.purpose !== purpose || row.consumedAt || row.expiresAt.getTime() <= Date.now()) throw this.invalidToken();
    const res = await this.prisma.authToken.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (res.count !== 1) throw this.invalidToken(); // lost a race with another consumer
    return { id: row.id, userId: row.userId };
  }

  // ───────────────────────── login / logout ─────────────────────────

  private getDummyHash(): Promise<string> {
    return (this.dummyHash ??= hashPassword(randomBytes(12).toString('base64url')));
  }

  async login(emailRaw: string, password: string, meta: RequestMeta) {
    const email = normaliseEmail(emailRaw);
    const user = await this.prisma.user.findUnique({ where: { email } });
    const invalid = () => new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' });

    if (!user) {
      await verifyPassword(password, await this.getDummyHash()); // equalise timing
      throw invalid();
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now())
      throw new HttpException({ code: 'ACCOUNT_LOCKED', message: 'Too many attempts. Try again later.' }, HttpStatus.TOO_MANY_REQUESTS);

    if (!(await verifyPassword(password, user.passwordHash))) {
      const failed = (user.failedLoginCount ?? 0) + 1;
      const lock = failed >= MAX_FAILED;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MS) : null } });
      await this.auditSafe({ actorUserId: user.id, action: 'auth.login_failed', resourceType: 'user', resourceId: user.id, outcome: 'DENIED', meta, extra: { locked: lock } });
      if (lock) await this.mailer.send({ to: user.email, template: 'security-alert', data: { event: 'Repeated failed sign-ins locked your account for 15 minutes.' } }).catch(() => undefined);
      throw invalid();
    }
    if (user.status === 'SUSPENDED' || user.status === 'DELETED' || user.status === 'DELETION_REQUESTED') throw invalid();
    if (!user.emailVerifiedAt) throw new ForbiddenException({ code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email address to sign in.' });

    const data: Record<string, unknown> = { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() };
    if (needsRehash(user.passwordHash)) data.passwordHash = await hashPassword(password);
    await this.prisma.user.update({ where: { id: user.id }, data });

    const created = await this.sessions.create(user, { ip: meta.ip, userAgent: meta.userAgent, mfaPassed: !user.mfaEnabled });
    await this.auditSafe({ actorUserId: user.id, actorRoles: user.roles, action: 'auth.login', resourceType: 'session', resourceId: created.session.id, meta });
    return { ...created, mfaRequired: user.mfaEnabled, user };
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.sessions.revoke(auth.sessionId);
    await this.auditSafe({ actorUserId: auth.userId, action: 'auth.logout', resourceType: 'session', resourceId: auth.sessionId, meta });
  }

  async revokeOtherSessions(auth: AuthContext): Promise<void> {
    await this.sessions.revokeAllForUser(auth.userId, auth.sessionId);
  }

  // ───────────────────────── password ─────────────────────────

  async requestPasswordReset(emailRaw: string): Promise<{ status: 'ok' }> {
    if (!this.mailer.configured) throw new ServiceUnavailableException({ code: 'EMAIL_NOT_CONFIGURED', message: 'Password reset is not available yet.' });
    const user = await this.prisma.user.findUnique({ where: { email: normaliseEmail(emailRaw) } });
    if (user && user.emailVerifiedAt && user.status === 'ACTIVE') {
      const token = newToken();
      await this.prisma.authToken.updateMany({ where: { userId: user.id, purpose: 'PASSWORD_RESET', consumedAt: null }, data: { consumedAt: new Date() } });
      await this.prisma.authToken.create({
        data: { userId: user.id, purpose: 'PASSWORD_RESET', tokenHash: hashToken(token, this.config.SESSION_SECRET), expiresAt: new Date(Date.now() + 30 * 60_000) },
      });
      await this.mailer.send({ to: user.email, template: 'password-reset', data: { url: `${this.config.PUBLIC_WEB_URL}/reset-password?token=${token}` } }).catch((e) => this.log.warn(e.message));
    }
    return { status: 'ok' }; // identical whether or not the account exists
  }

  async resetPassword(token: string, newPassword: string, meta: RequestMeta): Promise<{ status: 'ok' }> {
    const row = await this.consumeToken('PASSWORD_RESET', token);
    const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
    if (!user) throw this.invalidToken();
    const problems = checkPassword(newPassword, { email: user.email });
    if (problems.length) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problems.join(' ') });
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(newPassword), failedLoginCount: 0, lockedUntil: null } });
    await this.sessions.revokeAllForUser(user.id);
    await this.mailer.send({ to: user.email, template: 'password-changed', data: {} }).catch(() => undefined);
    await this.auditSafe({ actorUserId: user.id, action: 'auth.password_reset', resourceType: 'user', resourceId: user.id, meta });
    return { status: 'ok' };
  }

  async changePassword(auth: AuthContext, current: string, next: string, meta: RequestMeta): Promise<{ status: 'ok' }> {
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user || !(await verifyPassword(current, user.passwordHash))) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Current password is incorrect.' });
    const problems = checkPassword(next, { email: user.email });
    if (problems.length) throw new BadRequestException({ code: 'WEAK_PASSWORD', message: problems.join(' ') });
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
    await this.sessions.revokeAllForUser(user.id, auth.sessionId);
    await this.mailer.send({ to: user.email, template: 'password-changed', data: {} }).catch(() => undefined);
    await this.auditSafe({ actorUserId: user.id, action: 'auth.password_changed', resourceType: 'user', resourceId: user.id, meta });
    return { status: 'ok' };
  }

  // ───────────────────────── MFA (TOTP + recovery codes) ─────────────────────────

  private mfaCtx = (userId: string) => `users.mfaSecretEnc:${userId}`;

  async beginMfaSetup(auth: AuthContext) {
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user) throw new UnauthorizedException();
    if (user.mfaEnabled) throw new ConflictException({ code: 'MFA_ALREADY_ENABLED', message: 'Multi-factor authentication is already on.' });
    const secret = newTotpSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaSecretEnc: this.crypto.encrypt(secret, this.mfaCtx(user.id)) } });
    return { secret, otpauthUri: otpauthUri(secret, user.email) };
  }

  async confirmMfaSetup(auth: AuthContext, code: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user?.mfaSecretEnc || user.mfaEnabled) throw new BadRequestException({ code: 'MFA_SETUP_NOT_STARTED', message: 'Start multi-factor setup first.' });
    const secret = this.crypto.decrypt(user.mfaSecretEnc, this.mfaCtx(user.id));
    const step = verifyTotp(secret, code);
    if (step === null) throw new BadRequestException({ code: 'INVALID_MFA_CODE', message: 'That code is incorrect.' });
    const recoveryCodes = Array.from({ length: 8 }, () => `${randomBytes(3).toString('hex')}-${randomBytes(3).toString('hex')}`);
    const settings = { ...(user.settings as object), mfaLastStep: step, mfaRecovery: recoveryCodes.map((c) => hashToken(c, this.config.SESSION_SECRET)) };
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true, settings } });
    await this.sessions.markMfaPassed(auth.sessionId);
    await this.sessions.revokeAllForUser(user.id, auth.sessionId);
    await this.auditSafe({ actorUserId: user.id, action: 'auth.mfa_enabled', resourceType: 'user', resourceId: user.id, meta });
    return { recoveryCodes }; // shown exactly once
  }

  /** Completes the MFA challenge for the current (partial) session using a TOTP or a recovery code. */
  async verifyMfa(auth: AuthContext, code: string, meta: RequestMeta): Promise<{ status: 'ok' }> {
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user?.mfaEnabled || !user.mfaSecretEnc) throw new BadRequestException({ code: 'MFA_NOT_ENABLED', message: 'Multi-factor authentication is not enabled.' });
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now())
      throw new HttpException({ code: 'ACCOUNT_LOCKED', message: 'Too many attempts. Try again later.' }, HttpStatus.TOO_MANY_REQUESTS);

    const settings = (user.settings ?? {}) as { mfaLastStep?: number; mfaRecovery?: string[] };
    let ok = false;
    const clean = code.replace(/\s+/g, '');
    if (/^\d{6}$/.test(clean)) {
      const step = verifyTotp(this.crypto.decrypt(user.mfaSecretEnc, this.mfaCtx(user.id)), clean);
      if (step !== null && step > (settings.mfaLastStep ?? 0)) { // a code may be used once (replay protection)
        ok = true;
        settings.mfaLastStep = step;
      }
    } else {
      const h = hashToken(clean.toLowerCase(), this.config.SESSION_SECRET);
      const idx = (settings.mfaRecovery ?? []).findIndex((r) => safeEqual(r, h));
      if (idx >= 0) {
        ok = true;
        settings.mfaRecovery = settings.mfaRecovery!.filter((_, i) => i !== idx); // single-use
      }
    }
    if (!ok) {
      const failed = (user.failedLoginCount ?? 0) + 1;
      const lock = failed >= MAX_FAILED;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MS) : null } });
      await this.auditSafe({ actorUserId: user.id, action: 'auth.mfa_failed', resourceType: 'session', resourceId: auth.sessionId, outcome: 'DENIED', meta });
      throw new UnauthorizedException({ code: 'INVALID_MFA_CODE', message: 'That code is incorrect.' });
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { settings: settings as object, failedLoginCount: 0 } });
    await this.sessions.markMfaPassed(auth.sessionId);
    return { status: 'ok' };
  }

  async disableMfa(auth: AuthContext, password: string, code: string, meta: RequestMeta): Promise<{ status: 'ok' }> {
    if (isStaff(auth.roles)) throw new ForbiddenException({ code: 'MFA_REQUIRED_FOR_STAFF', message: 'Staff accounts must keep multi-factor authentication on.' });
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user?.mfaEnabled || !user.mfaSecretEnc) throw new BadRequestException({ code: 'MFA_NOT_ENABLED', message: 'Multi-factor authentication is not enabled.' });
    if (!(await verifyPassword(password, user.passwordHash)) || verifyTotp(this.crypto.decrypt(user.mfaSecretEnc, this.mfaCtx(user.id)), code.replace(/\s+/g, '')) === null)
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Password or code is incorrect.' });
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecretEnc: null, settings: { ...(user.settings as object), mfaRecovery: [], mfaLastStep: 0 } } });
    await this.mailer.send({ to: user.email, template: 'security-alert', data: { event: 'Multi-factor authentication was turned off.' } }).catch(() => undefined);
    await this.auditSafe({ actorUserId: user.id, action: 'auth.mfa_disabled', resourceType: 'user', resourceId: user.id, meta });
    return { status: 'ok' };
  }

  // ───────────────────────── phone verification (OTP) ─────────────────────────

  async requestPhoneVerification(auth: AuthContext, phone: string): Promise<{ status: 'ok' }> {
    if (!this.sms.configured) throw new ServiceUnavailableException({ code: 'SMS_NOT_CONFIGURED', message: 'Phone verification is not available yet.' });
    if (!PHONE_RE.test(phone)) throw new BadRequestException({ code: 'INVALID_PHONE', message: 'Use international format, e.g. +2348012345678.' });
    const taken = await this.prisma.user.findUnique({ where: { phone } });
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user) throw new UnauthorizedException();
    // Pending number lives in settings until proven, so nobody can squat a number they don't control.
    await this.prisma.user.update({ where: { id: user.id }, data: { settings: { ...(user.settings as object), pendingPhone: phone } } });
    await this.prisma.authToken.updateMany({ where: { userId: user.id, purpose: 'PHONE_VERIFY', consumedAt: null }, data: { consumedAt: new Date() } });
    if (taken && taken.id !== user.id) return { status: 'ok' }; // neutral: don't reveal the number is registered
    const code = newOtp();
    await this.prisma.authToken.create({ data: { userId: user.id, purpose: 'PHONE_VERIFY', tokenHash: hashToken(`${user.id}:${code}`, this.config.SESSION_SECRET), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    await this.sms.send({ to: phone, text: `Your ZEITGEIST verification code is ${code}. It expires in 10 minutes.` });
    return { status: 'ok' };
  }

  async confirmPhone(auth: AuthContext, code: string): Promise<{ status: 'verified' }> {
    const bad = new BadRequestException({ code: 'INVALID_OR_EXPIRED_CODE', message: 'That code is incorrect or has expired.' });
    const rows: Array<{ id: string; tokenHash: string; attempts: number; expiresAt: Date }> = await this.prisma.authToken.findMany({
      where: { userId: auth.userId, purpose: 'PHONE_VERIFY', consumedAt: null },
    });
    const row = rows.sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())[0];
    if (!row || row.expiresAt.getTime() <= Date.now() || row.attempts >= 5) throw bad;
    await this.prisma.authToken.update({ where: { id: row.id }, data: { attempts: row.attempts + 1 } });
    if (!safeEqual(row.tokenHash, hashToken(`${auth.userId}:${code}`, this.config.SESSION_SECRET))) throw bad;
    const user = await this.prisma.user.findUnique({ where: { id: auth.userId } });
    const phone = (user?.settings as { pendingPhone?: string } | undefined)?.pendingPhone;
    if (!user || !phone) throw bad;
    try {
      await this.prisma.user.update({ where: { id: user.id }, data: { phone, phoneVerifiedAt: new Date(), settings: { ...(user.settings as object), pendingPhone: null } } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw bad;
      throw e;
    }
    await this.prisma.authToken.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
    return { status: 'verified' };
  }

  // ───────────────────────── session info ─────────────────────────

  async me(auth: AuthContext) {
    const [user, profile, creator] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: auth.userId } }),
      this.prisma.subscriberProfile.findUnique({ where: { userId: auth.userId } }),
      this.prisma.creatorAccount.findUnique({ where: { userId: auth.userId } }),
    ]);
    if (!user) throw new UnauthorizedException();
    return {
      id: user.id,
      email: user.email,
      roles: user.roles,
      emailVerified: !!user.emailVerifiedAt,
      phoneVerified: !!user.phoneVerifiedAt,
      mfaEnabled: user.mfaEnabled,
      displayName: profile?.displayName ?? null,
      creatorStatus: creator?.status ?? null,
    };
  }

  // ───────────────────────── internals ─────────────────────────

  private async auditSafe(a: { actorUserId?: string; actorRoles?: string[]; action: string; resourceType: string; resourceId?: string; outcome?: 'SUCCESS' | 'DENIED' | 'FAILURE'; meta: RequestMeta; extra?: Record<string, unknown> }) {
    try {
      await this.audit.record({
        actorUserId: a.actorUserId,
        actorRoles: a.actorRoles,
        action: a.action,
        resourceType: a.resourceType,
        resourceId: a.resourceId,
        outcome: a.outcome,
        requestId: a.meta.requestId,
        ipHash: a.meta.ip ? hashToken(a.meta.ip, this.config.SESSION_SECRET) : undefined,
        userAgent: a.meta.userAgent?.slice(0, 200),
        metadata: a.extra,
      });
    } catch (e) {
      // Authentication events are best-effort audited; privileged actions elsewhere fail closed.
      this.log.error(`audit write failed for ${a.action}: ${(e as Error).message}`);
    }
  }
}
