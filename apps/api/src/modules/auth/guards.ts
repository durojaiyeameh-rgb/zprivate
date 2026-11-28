import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Permission, Role, can, requiresStepUp } from '../../common/permissions/permissions';
import { SessionService, SESSION_COOKIE_BASE } from './session.service';
import { Inject } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';

export interface AuthContext {
  userId: string;
  email: string;
  roles: Role[];
  sessionId: string;
  mfaEnabled: boolean;
  mfaPassedAt: Date | null;
}
export type AuthedRequest = Request & { auth: AuthContext };

export const IS_PUBLIC = 'zg:public';
export const ALLOW_PARTIAL = 'zg:allow-partial-session';
export const PERMISSION = 'zg:permission';

/** Route needs no session (default is deny). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route may be called with a session that has not completed MFA yet (the MFA challenge itself). */
export const AllowPartialSession = () => SetMetadata(ALLOW_PARTIAL, true);
export const RequirePermission = (p: Permission) => SetMetadata(PERMISSION, p);
export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => ctx.switchToHttp().getRequest<AuthedRequest>().auth);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const STEP_UP_WINDOW_MS = 15 * 60_000;
const STAFF: ReadonlySet<Role> = new Set<Role>(['MODERATOR', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'SUPER_ADMIN']);
export const isStaff = (roles: readonly Role[]) => roles.some((r) => STAFF.has(r));

/**
 * Global, default-deny authentication. Validates the opaque session cookie, enforces CSRF on unsafe
 * methods, and requires a completed MFA challenge when the account has MFA enabled.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = req.cookies?.[this.sessions.cookieName] as string | undefined;
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sign in required.' });

    const found = await this.sessions.validate(token);
    if (!found) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Your session has expired. Please sign in again.' });

    if (!SAFE_METHODS.has(req.method)) {
      const csrf = req.headers['x-csrf-token'];
      if (typeof csrf !== 'string' || !this.sessions.verifyCsrf(token, csrf))
        throw new ForbiddenException({ code: 'CSRF_FAILED', message: 'Security check failed. Reload and try again.' });
    }

    const partialOk = this.reflector.getAllAndOverride<boolean>(ALLOW_PARTIAL, [ctx.getHandler(), ctx.getClass()]);
    if (found.user.mfaEnabled && !found.session.mfaPassedAt && !partialOk)
      throw new UnauthorizedException({ code: 'MFA_REQUIRED', message: 'Enter your authentication code to continue.' });

    (req as AuthedRequest).auth = {
      userId: found.user.id,
      email: found.user.email,
      roles: found.user.roles as Role[],
      sessionId: found.session.id,
      mfaEnabled: found.user.mfaEnabled,
      mfaPassedAt: found.session.mfaPassedAt,
    };
    return true;
  }
}

/** Enforces @RequirePermission, staff MFA enrolment, and step-up (recent MFA) for privileged permissions. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const perm = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION, [ctx.getHandler(), ctx.getClass()]);
    if (!perm) return true;
    const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth || !can(auth.roles, perm)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this.' });
    if (isStaff(auth.roles) && !auth.mfaEnabled)
      throw new ForbiddenException({ code: 'MFA_ENROLMENT_REQUIRED', message: 'Staff accounts must enable multi-factor authentication.' });
    if (requiresStepUp(perm)) {
      const fresh = auth.mfaPassedAt && Date.now() - auth.mfaPassedAt.getTime() <= STEP_UP_WINDOW_MS;
      if (!fresh) throw new ForbiddenException({ code: 'STEP_UP_REQUIRED', message: 'Confirm your authentication code to continue.' });
    }
    return true;
  }
}

export { SESSION_COOKIE_BASE };
