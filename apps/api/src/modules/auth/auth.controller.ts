import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService, RequestMeta } from './auth.service';
import { ChangePasswordDto, CodeDto, DisableMfaDto, EmailDto, LoginDto, PhoneDto, RegisterDto, ResetPasswordDto, TokenDto } from './dto';
import { AllowPartialSession, AuthContext, CurrentAuth, Public } from './guards';
import { SessionService } from './session.service';

const metaOf = (req: Request): RequestMeta => ({ ip: req.ip, userAgent: req.headers['user-agent'], requestId: (req as Request & { id?: string }).id });
const strict = (limit: number, ttlMin: number) => Throttle({ default: { limit, ttl: ttlMin * 60_000 } });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService) {}

  @Public() @strict(5, 60) @Post('register')
  @ApiOperation({ summary: 'Create a subscriber account (sends a verification email). Response is identical whether or not the email is already registered.' })
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.auth.register(dto, metaOf(req));
  }

  @Public() @strict(10, 60) @Post('verify-email') @HttpCode(200)
  verifyEmail(@Body() dto: TokenDto, @Req() req: Request) {
    return this.auth.verifyEmail(dto.token, metaOf(req));
  }

  @Public() @strict(5, 60) @Post('resend-verification') @HttpCode(200)
  resend(@Body() dto: EmailDto) {
    return this.auth.resendVerification(dto.email);
  }

  @Public() @strict(10, 15) @Post('login') @HttpCode(200)
  @ApiOperation({ summary: 'Sign in. Sets an HttpOnly session cookie; returns the CSRF token to send as x-csrf-token on unsafe requests.' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.email, dto.password, metaOf(req));
    res.cookie(this.sessions.cookieName, r.token, this.sessions.cookieOptions(r.expiresAt));
    return { csrfToken: r.csrf, mfaRequired: r.mfaRequired };
  }

  @Post('logout') @HttpCode(200)
  async logout(@CurrentAuth() a: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(a, metaOf(req));
    res.clearCookie(this.sessions.cookieName, { path: '/' });
    return { status: 'ok' };
  }

  @AllowPartialSession() @Get('session')
  @ApiOperation({ summary: 'Current session: user summary and a fresh copy of the CSRF token (for page reloads).' })
  async session(@CurrentAuth() a: AuthContext, @Req() req: Request) {
    const token = req.cookies[this.sessions.cookieName] as string;
    return { csrfToken: this.sessions.csrfFor(token), mfaRequired: a.mfaEnabled && !a.mfaPassedAt, user: await this.auth.me(a) };
  }

  @Post('sessions/revoke-others') @HttpCode(200)
  async revokeOthers(@CurrentAuth() a: AuthContext) {
    await this.auth.revokeOtherSessions(a);
    return { status: 'ok' };
  }

  @Public() @strict(5, 60) @Post('forgot-password') @HttpCode(200)
  forgot(@Body() dto: EmailDto) {
    return this.auth.requestPasswordReset(dto.email);
  }

  @Public() @strict(10, 60) @Post('reset-password') @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.auth.resetPassword(dto.token, dto.password, metaOf(req));
  }

  @strict(5, 60) @Post('change-password') @HttpCode(200)
  change(@CurrentAuth() a: AuthContext, @Body() dto: ChangePasswordDto, @Req() req: Request) {
    return this.auth.changePassword(a, dto.currentPassword, dto.newPassword, metaOf(req));
  }

  @Post('mfa/setup') @HttpCode(200)
  mfaSetup(@CurrentAuth() a: AuthContext) {
    return this.auth.beginMfaSetup(a);
  }

  @strict(10, 15) @Post('mfa/confirm') @HttpCode(200)
  mfaConfirm(@CurrentAuth() a: AuthContext, @Body() dto: CodeDto, @Req() req: Request) {
    return this.auth.confirmMfaSetup(a, dto.code, metaOf(req));
  }

  @AllowPartialSession() @strict(10, 15) @Post('mfa/verify') @HttpCode(200)
  mfaVerify(@CurrentAuth() a: AuthContext, @Body() dto: CodeDto, @Req() req: Request) {
    return this.auth.verifyMfa(a, dto.code, metaOf(req));
  }

  @strict(5, 15) @Post('mfa/disable') @HttpCode(200)
  mfaDisable(@CurrentAuth() a: AuthContext, @Body() dto: DisableMfaDto, @Req() req: Request) {
    return this.auth.disableMfa(a, dto.password, dto.code, metaOf(req));
  }

  @strict(5, 60) @Post('phone/request') @HttpCode(200)
  phoneRequest(@CurrentAuth() a: AuthContext, @Body() dto: PhoneDto) {
    return this.auth.requestPhoneVerification(a, dto.phone);
  }

  @strict(10, 15) @Post('phone/confirm') @HttpCode(200)
  phoneConfirm(@CurrentAuth() a: AuthContext, @Body() dto: CodeDto) {
    return this.auth.confirmPhone(a, dto.code);
  }
}
