import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthContext, CurrentAuth, RequirePermission } from '../auth/guards';
import { CreateStudioDto, InviteCreatorDto, RespondInvitationDto, StudioBusinessDto } from './dto';
import { StudiosService } from './studios.service';

@ApiTags('studios')
@Controller()
export class StudiosController {
  constructor(private readonly studios: StudiosService) {}

  @RequirePermission('studio:create') @Post('studios') @HttpCode(200)
  create(@CurrentAuth() a: AuthContext, @Body() dto: CreateStudioDto) { return this.studios.create(a, dto); }

  @RequirePermission('studio:manage:own') @Get('studios/mine')
  mine(@CurrentAuth() a: AuthContext) { return this.studios.mine(a.userId); }

  @RequirePermission('studio:manage:own') @Post('studios/:id/business-verification') @HttpCode(200)
  business(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StudioBusinessDto) { return this.studios.submitBusinessVerification(a, id, dto); }

  @RequirePermission('studio:creator:invite') @Post('studios/:id/invitations') @HttpCode(200)
  invite(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InviteCreatorDto) { return this.studios.inviteCreator(a, id, dto); }

  @RequirePermission('creator:apply') @Get('studio-invitations')
  invitations(@CurrentAuth() a: AuthContext) { return this.studios.myInvitations(a.userId); }

  @RequirePermission('creator:apply') @Post('studio-invitations/:id/respond') @HttpCode(200)
  respond(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RespondInvitationDto) { return this.studios.respond(a, id, dto); }

  @RequirePermission('creator:apply') @Post('studio-relationships/:id/revoke') @HttpCode(200)
  revoke(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) { return this.studios.revoke(a, id); }
}
