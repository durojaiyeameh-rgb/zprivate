import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthContext, CurrentAuth, Public, RequirePermission } from '../auth/guards';
import { SessionService } from '../auth/session.service';
import { MediaService } from '../media/media.service';
import { AccessDto, CreateContentDto, DecisionDto, RightsDto, StartUploadDto, TakedownDto, UpdateContentDto } from './dto';
import { ContentService } from './content.service';

@ApiTags('content')
@Controller()
export class ContentController {
  constructor(private readonly content: ContentService, private readonly media: MediaService, private readonly sessions: SessionService) {}

  // ── creator studio ──
  @RequirePermission('content:write:own') @Post('studio/content') @HttpCode(200)
  create(@CurrentAuth() a: AuthContext, @Body() d: CreateContentDto) { return this.content.create(a, d); }
  @RequirePermission('content:write:own') @Get('studio/content')
  mine(@CurrentAuth() a: AuthContext) { return this.content.mine(a); }
  @RequirePermission('content:write:own') @Put('studio/content/:id')
  update(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() d: UpdateContentDto) { return this.content.update(a, id, d); }
  @RequirePermission('content:write:own') @Put('studio/content/:id/access')
  access(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() d: AccessDto) { return this.content.setAccess(a, id, d); }
  @RequirePermission('content:write:own') @Post('studio/content/:id/rights') @HttpCode(200)
  rights(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() d: RightsDto) { return this.content.declareRights(a, id, d); }
  @RequirePermission('content:write:own') @Post('studio/content/:id/media/:assetId') @HttpCode(200)
  attach(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('assetId', ParseUUIDPipe) assetId: string) { return this.content.attachMedia(a, id, assetId); }
  @RequirePermission('content:submit:own') @Post('studio/content/:id/submit') @HttpCode(200)
  submit(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) { return this.content.submit(a, id); }
  @RequirePermission('content:write:own') @Post('studio/content/:id/archive') @HttpCode(200)
  archive(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) { return this.content.archive(a, id); }

  // ── uploads ──
  @RequirePermission('content:write:own') @Throttle({ default: { limit: 60, ttl: 3_600_000 } }) @Post('media/uploads') @HttpCode(200)
  startUpload(@CurrentAuth() a: AuthContext, @Body() d: StartUploadDto) { return this.media.startUpload(a, d); }
  @RequirePermission('content:write:own') @Put('media/uploads/:id') @HttpCode(200)
  finishUpload(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) { return this.media.completeUpload(a, id, req.body as Buffer); }

  // ── moderation ──
  @RequirePermission('moderation:queue:read') @Get('admin/moderation/content')
  queue() { return this.content.moderationQueue(); }
  @RequirePermission('moderation:decide') @Post('admin/moderation/content/:id/decide') @HttpCode(200)
  decide(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() d: DecisionDto) { return this.content.decide(a, id, d); }
  @RequirePermission('moderation:takedown') @Post('admin/moderation/content/:id/takedown') @HttpCode(200)
  takedown(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() d: TakedownDto) { return this.content.takedown(a, id, d.reason); }

  // ── consumption ──
  @Public() @Throttle({ default: { limit: 120, ttl: 60_000 } }) @Get('content/public')
  feed() { return this.content.publicFeed(); }

  /** Public so that logged-out visitors can see previews/locked state; identity is read from the session cookie if present. */
  @Public() @Throttle({ default: { limit: 240, ttl: 60_000 } }) @Get('content/:id')
  async view(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    const token = req.cookies?.[this.sessions.cookieName] as string | undefined;
    const found = token ? await this.sessions.validate(token) : null;
    const mfaOk = found && (!found.user.mfaEnabled || found.session.mfaPassedAt);
    return this.content.view(mfaOk ? found!.user.id : null, id);
  }

  /** Signed, user-bound, short-lived; access is re-checked here, not only when the link was minted. */
  @Get('media/:id')
  async deliver(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query('uid') uid: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    if (uid !== a.userId || !this.media.verifySignature(id, uid, Number(exp), sig)) throw new ForbiddenException({ code: 'LINK_INVALID', message: 'This link has expired.' });
    if (!(await this.content.authoriseMedia(a.userId, id))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    const { data, mime } = await this.media.readBytes(id);
    res.set({ 'Content-Type': mime, 'Content-Length': String(data.length), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cross-Origin-Resource-Policy': 'same-site' });
    res.end(data);
  }
}
