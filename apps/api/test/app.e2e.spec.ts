import 'reflect-metadata';
import { randomBytes } from 'crypto';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/db';
process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.MEDIA_URL_SIGNING_SECRET = 'y'.repeat(40);
process.env.DATA_ENCRYPTION_KEYS = `1:${randomBytes(32).toString('base64')}`;
process.env.BLIND_INDEX_KEY = randomBytes(32).toString('base64');
process.env.PUBLIC_WEB_URL = 'http://localhost:3000';

import { Body, Controller, INestApplication, Post, Get } from '@nestjs/common';
import { Public } from '../src/modules/auth/guards';
import { Test } from '@nestjs/testing';
import { IsEmail, IsString, MinLength } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.factory';
import { APP_CONFIG } from '../src/config/config.module';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { REDIS } from '../src/modules/redis/redis.module';
import { ActivationGateClosedError } from '../src/modules/policy/activation-gate.service';
import { PaymentsDisabledError } from '../src/modules/payments/payment-provider';

class Dto {
  @IsEmail() email!: string;
  @IsString() @MinLength(10) password!: string;
}
@Public()
@Controller('probe')
class ProbeController {
  @Post('validate') validate(@Body() b: Dto) { return { ok: true, email: b.email }; }
  @Get('boom') boom() { throw new Error('select * from secrets -- internal detail'); }
  @Get('gate') gate() { throw new ActivationGateClosedError('explicit_content', 'no legal approval'); }
  @Get('pay') pay() { throw new PaymentsDisabledError('createCheckout'); }
}

describe('HTTP foundation', () => {
  let app: INestApplication;
  const dbUp = { ok: true };
  const prismaFake = {
    policySetting: { findMany: async () => [] },
    $queryRaw: async () => { if (!dbUp.ok) throw new Error('db down'); return [{ '?column?': 1 }]; },
    $connect: async () => undefined,
    $disconnect: async () => undefined,
  };
  const redisFake = { status: 'ready', ping: async () => 'PONG', connect: async () => undefined, disconnect: () => undefined };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule], controllers: [ProbeController] })
      .overrideProvider(PrismaService).useValue(prismaFake)
      .overrideProvider(REDIS).useValue(redisFake)
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app, app.get(APP_CONFIG));
    await app.init();
  });
  afterAll(async () => app.close());

  it('liveness and readiness', async () => {
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200).expect({ status: 'ok' });
    const ok = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(ok.body.checks).toEqual({ database: 'up', redis: 'up' });
    dbUp.ok = false;
    const bad = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(bad.body.error.code).toBe('NOT_READY');
    dbUp.ok = true;
  });

  it('platform status shows every restricted capability closed by default', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/platform/status').expect(200);
    expect(r.body).toEqual({ transactionsEnabled: false, restrictedContentEnabled: false, explicitContentEnabled: false, currency: 'NGN' });
  });

  it('sets hardened security headers and a request id; hides framework fingerprint', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/platform/status').expect(200);
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-request-id']).toMatch(/[0-9a-f-]{8,}/);
    const echoed = await request(app.getHttpServer()).get('/api/v1/health/live').set('x-request-id', 'trace-abc-12345678').expect(200);
    expect(echoed.headers['x-request-id']).toBe('trace-abc-12345678');
  });

  it('only reflects the configured web origin for CORS (credentialed)', async () => {
    const good = await request(app.getHttpServer()).get('/api/v1/health/live').set('Origin', 'http://localhost:3000');
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(good.headers['access-control-allow-credentials']).toBe('true');
    const evil = await request(app.getHttpServer()).get('/api/v1/health/live').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('validates input, strips nothing silently, and rejects unknown fields', async () => {
    const bad = await request(app.getHttpServer()).post('/api/v1/probe/validate').send({ email: 'nope', password: 'short', isAdmin: true }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(bad.body.error.details)).toMatch(/isAdmin should not exist/);
    await request(app.getHttpServer()).post('/api/v1/probe/validate').send({ email: 'a@b.test', password: 'long enough pw' }).expect(201);
  });

  it('never leaks internals on unexpected errors', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/probe/boom').expect(500);
    expect(r.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(r.body)).not.toMatch(/secrets|select/i);
    expect(r.body.error.requestId).toBeDefined();
  });

  it('maps closed activation gates and disabled payments to explicit, safe errors', async () => {
    const g = await request(app.getHttpServer()).get('/api/v1/probe/gate').expect(403);
    expect(g.body.error).toMatchObject({ code: 'ACTIVATION_GATE_CLOSED', details: { gate: 'explicit_content' } });
    const p = await request(app.getHttpServer()).get('/api/v1/probe/pay').expect(503);
    expect(p.body.error.code).toBe('PAYMENTS_DISABLED');
  });

  it('serves OpenAPI in non-production', async () => {
    const r = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
    expect(r.body.info.title).toBe('ZEITGEIST PRIVATE API');
    expect(Object.keys(r.body.paths)).toEqual(expect.arrayContaining(['/api/v1/health/live', '/api/v1/platform/status']));
  });

  it('rate limits bursts', async () => {
    let limited = 0;
    for (let i = 0; i < 130; i++) {
      const r = await request(app.getHttpServer()).get('/api/v1/platform/status');
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
  });
});
