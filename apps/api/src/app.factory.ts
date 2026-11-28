import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { raw } from 'express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { APP_CONFIG } from './config/config.module';
import type { AppConfig } from './config/env.schema';

export const API_PREFIX = 'api/v1';

export function configureApp(app: INestApplication, cfg: AppConfig): void {
  const server = app.getHttpAdapter().getInstance();
  if (cfg.TRUST_PROXY) server.set('trust proxy', 1);
  server.disable('x-powered-by');

  // JSON API: lock the CSP down completely. Swagger UI (non-prod only) needs a relaxed policy on its own path.
  const apiHelmet = helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: cfg.isProd ? { maxAge: 63_072_000, includeSubDomains: true, preload: true } : false,
  });
  const docsHelmet = helmet({ contentSecurityPolicy: false });
  app.use((req: Request, res: Response, next: NextFunction) => (req.path.startsWith('/api/docs') ? docsHelmet(req, res, next) : apiHelmet(req, res, next)));

  app.use(cookieParser());
  // Binary upload bodies (PUT only), capped at the configured maximum. Everything else is JSON.
  app.use('/api/v1/media/uploads', (req: Request, res: Response, next: NextFunction) => (req.method === 'PUT' ? raw({ type: () => true, limit: cfg.MAX_UPLOAD_BYTES })(req, res, next) : next()));
  app.enableCors({
    origin: [cfg.PUBLIC_WEB_URL],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'x-csrf-token', 'x-request-id', 'idempotency-key'],
    exposedHeaders: ['x-request-id'],
    maxAge: 600,
  });

  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (!cfg.isProd || cfg.ENABLE_SWAGGER) {
    const doc = new DocumentBuilder()
      .setTitle('ZEITGEIST PRIVATE API')
      .setDescription('Creator membership marketplace — REST API. All money values are integer kobo (NGN).')
      .setVersion('0.1.0')
      .addCookieAuth('zg_session')
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: 'api/docs/openapi.json' });
  }
}

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));
  configureApp(app, app.get<AppConfig>(APP_CONFIG));
  return app;
}
