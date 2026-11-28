import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthContext, CurrentAuth, Public, RequirePermission } from '../auth/guards';
import { CreatorsService } from './creators.service';
import { ReviewApplicationDto, StartApplicationDto, UpsertProfileDto, UsernameQueryDto } from './dto';

@ApiTags('creators')
@Controller()
export class CreatorsController {
  constructor(private readonly creators: CreatorsService) {}

  @RequirePermission('creator:apply') @Post('creators/me/application') @HttpCode(200)
  start(@CurrentAuth() a: AuthContext, @Body() dto: StartApplicationDto) { return this.creators.startApplication(a, dto); }

  @RequirePermission('creator:apply') @Get('creators/me/application')
  mine(@CurrentAuth() a: AuthContext) { return this.creators.myApplication(a.userId); }

  @RequirePermission('creator:apply') @Put('creators/me/profile')
  profile(@CurrentAuth() a: AuthContext, @Body() dto: UpsertProfileDto) { return this.creators.upsertProfile(a, dto); }

  @RequirePermission('creator:apply') @Post('creators/me/application/submit') @HttpCode(200)
  submit(@CurrentAuth() a: AuthContext) { return this.creators.submit(a); }

  @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequirePermission('creator:apply') @Get('creators/username-available')
  available(@Query() q: UsernameQueryDto) { return this.creators.usernameAvailable(q.username); }

  @Public() @Throttle({ default: { limit: 120, ttl: 60_000 } }) @Get('creators/:username')
  publicProfile(@Param('username') username: string) { return this.creators.publicProfile(username); }

  @RequirePermission('creators:applications:review') @Get('admin/creator-applications')
  queue() { return this.creators.reviewQueue(); }

  @RequirePermission('creators:applications:review') @Post('admin/creator-applications/:id/review') @HttpCode(200)
  review(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewApplicationDto) { return this.creators.review(a, id, dto.decision, dto.note); }
}
