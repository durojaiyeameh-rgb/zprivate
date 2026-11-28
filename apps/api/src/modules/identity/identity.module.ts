import { Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';
import { DisabledVerificationProvider, ManualReviewProvider, VERIFICATION_PROVIDER } from './verification-provider';

@Module({
  controllers: [IdentityController],
  providers: [
    IdentityService,
    { provide: VERIFICATION_PROVIDER, inject: [APP_CONFIG], useFactory: (c: AppConfig) => (c.VERIFICATION_PROVIDER === 'manual' ? new ManualReviewProvider() : new DisabledVerificationProvider()) },
  ],
  exports: [IdentityService, VERIFICATION_PROVIDER],
})
export class IdentityModule {}
