import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { Public } from '../auth/guards';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { ActivationGateService } from '../policy/activation-gate.service';

@ApiTags('platform')
@Public()
@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly gates: ActivationGateService,
  ) {}

  @SkipThrottle()
  @Get('health/live')
  @ApiOperation({ summary: 'Liveness probe (process is up)' })
  live() {
    return { status: 'ok' };
  }

  @SkipThrottle()
  @Get('health/ready')
  @ApiOperation({ summary: 'Readiness probe (database and Redis reachable)' })
  async ready() {
    const checks: Record<string, 'up' | 'down'> = { database: 'down', redis: 'down' };
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.database = 'up';
    } catch {
      /* reported below */
    }
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      await this.redis.ping();
      checks.redis = 'up';
    } catch {
      /* reported below */
    }
    if (Object.values(checks).some((v) => v !== 'up')) throw new ServiceUnavailableException({ code: 'NOT_READY', message: 'Dependencies unavailable', checks });
    return { status: 'ready', checks };
  }

  @Get('platform/status')
  @ApiOperation({ summary: 'Public capability flags so clients can render safe disabled states' })
  async status() {
    const g = await this.gates.state();
    return {
      transactionsEnabled: g.liveTransactions,
      restrictedContentEnabled: g.restrictedContent,
      explicitContentEnabled: g.explicitContent,
      currency: 'NGN',
    };
  }
}
