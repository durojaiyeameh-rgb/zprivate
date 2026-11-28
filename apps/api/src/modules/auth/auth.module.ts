import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PermissionsGuard, SessionGuard } from './guards';
import { DevLogMailer, DevLogSms, DisabledMailer, DisabledSms, MAILER, SMS_SENDER } from './mailer';
import { SessionService } from './session.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionService,
    { provide: MAILER, inject: [APP_CONFIG], useFactory: (c: AppConfig) => (c.MAIL_PROVIDER === 'dev' ? new DevLogMailer() : new DisabledMailer()) },
    { provide: SMS_SENDER, inject: [APP_CONFIG], useFactory: (c: AppConfig) => (c.SMS_PROVIDER === 'dev' ? new DevLogSms() : new DisabledSms()) },
    // Order matters: authenticate first, then authorise.
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [AuthService, SessionService, MAILER, SMS_SENDER],
})
export class AuthModule {}
