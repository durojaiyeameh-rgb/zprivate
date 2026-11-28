import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuthContext, CurrentAuth, RequirePermission } from '../auth/guards';
import { ReadIdentityDto, ReviewDto, SubmitIdentityDto } from './dto';
import { IdentityService } from './identity.service';

const meta = (req: Request) => ({ ip: req.ip, requestId: (req as Request & { id?: string }).id });

@ApiTags('identity')
@Controller()
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Throttle({ default: { limit: 5, ttl: 3_600_000 } }) @Post('identity/submit') @HttpCode(200)
  submit(@CurrentAuth() a: AuthContext, @Body() dto: SubmitIdentityDto, @Req() req: Request) {
    return this.identity.submitOwn(a, dto, meta(req));
  }

  @Get('identity/verifications')
  mine(@CurrentAuth() a: AuthContext) {
    return this.identity.myVerifications(a.userId);
  }

  // ── staff ──
  @RequirePermission('identity:verification:review') @Get('admin/verifications')
  queue(@Query('kind') kind?: 'CREATOR_IDENTITY' | 'STUDIO_BUSINESS') {
    return this.identity.queue(kind === 'CREATOR_IDENTITY' || kind === 'STUDIO_BUSINESS' ? kind : undefined);
  }

  @RequirePermission('identity:verification:review') @Post('admin/verifications/:id/review') @HttpCode(200)
  review(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto, @Req() req: Request) {
    return this.identity.review(a, id, dto.decision, dto.reason, meta(req));
  }

  @RequirePermission('identity:read') @Post('admin/identity/:userId/read') @HttpCode(200)
  read(@CurrentAuth() a: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: ReadIdentityDto, @Req() req: Request) {
    return this.identity.readForStaff(a, userId, dto.reason, meta(req));
  }
}
