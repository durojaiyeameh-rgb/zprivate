import { Inject, Injectable } from '@nestjs/common';
import type { CookieOptions } from 'express';
import { createHmac } from 'crypto';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken, newToken, safeEqual } from './tokens';

export const SESSION_COOKIE_BASE = 'zg_session';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const SESSION_LIMITS = {
  consumer: { idleMs: 14 * DAY, absoluteMs: 30 * DAY },
  staff: { idleMs: 30 * MIN, absoluteMs: 12 * 60 * MIN },
} as const;
const STAFF = new Set(['MODERATOR', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'SUPER_ADMIN']);
const TOUCH_INTERVAL_MS = MIN;

export interface SessionRow {
  id: string;
  userId: string;
  mfaPassedAt: Date | null;
  expiresAt: Date;
  lastSeenAt: Date;
  createdAt: Date;
  revokedAt: Date | null;
}
export interface SessionUser {
  id: string;
  email: string;
  roles: string[];
  status: string;
  mfaEnabled: boolean;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `__Host-` prefix in production: forces Secure, Path=/, and no Domain attribute. */
  get cookieName(): string {
    return this.config.isProd ? `__Host-${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE;
  }

  private limitsFor(roles: readonly string[]) {
    return roles.some((r) => STAFF.has(r)) ? SESSION_LIMITS.staff : SESSION_LIMITS.consumer;
  }

  /** CSRF token is bound to the session token; a cross-site page can neither read nor derive it. */
  csrfFor(sessionToken: string): string {
    return createHmac('sha256', this.config.SESSION_SECRET).update(`csrf:${sessionToken}`).digest('base64url');
  }
  verifyCsrf(sessionToken: string, presented: string): boolean {
    return safeEqual(this.csrfFor(sessionToken), presented);
  }

  cookieOptions(expiresAt: Date): CookieOptions {
    return { httpOnly: true, secure: this.config.isProd, sameSite: 'lax', path: '/', expires: expiresAt };
  }

  async create(user: { id: string; roles: string[] }, meta: { ip?: string; userAgent?: string; mfaPassed: boolean }) {
    const token = newToken();
    const limits = this.limitsFor(user.roles);
    const now = Date.now();
    const expiresAt = new Date(now + limits.absoluteMs);
    const csrf = this.csrfFor(token);
    const session: SessionRow = await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token, this.config.SESSION_SECRET),
        csrfHash: hashToken(csrf, this.config.SESSION_SECRET),
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        ipHash: meta.ip ? hashToken(meta.ip, this.config.SESSION_SECRET) : null,
        mfaPassedAt: meta.mfaPassed ? new Date(now) : null,
        expiresAt,
      },
    });
    return { token, csrf, session, expiresAt };
  }

  /** Returns null for unknown, revoked, expired (absolute or idle) sessions and inactive users. */
  async validate(token: string): Promise<{ session: SessionRow; user: SessionUser } | null> {
    if (token.length < 20 || token.length > 200) return null;
    const session: SessionRow | null = await this.prisma.session.findUnique({ where: { tokenHash: hashToken(token, this.config.SESSION_SECRET) } });
    if (!session || session.revokedAt) return null;
    const now = Date.now();
    if (session.expiresAt.getTime() <= now) return null;
    const user: SessionUser | null = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user || user.status !== 'ACTIVE') return null;
    const limits = this.limitsFor(user.roles);
    if (now - session.lastSeenAt.getTime() > limits.idleMs) return null;
    if (now - session.createdAt.getTime() > limits.absoluteMs) return null;
    if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });
    }
    return { session, user };
  }

  async markMfaPassed(sessionId: string): Promise<void> {
    await this.prisma.session.update({ where: { id: sessionId }, data: { mfaPassedAt: new Date() } });
  }

  async revoke(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllForUser(userId: string, exceptSessionId?: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
      data: { revokedAt: new Date() },
    });
  }
}
