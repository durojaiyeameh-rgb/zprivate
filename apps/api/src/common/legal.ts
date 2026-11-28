import { ServiceUnavailableException } from '@nestjs/common';
import type { AppConfig } from '../config/env.schema';

export const UNPUBLISHED = '0-unpublished';

/**
 * Fail-closed: in production nobody can accept legal terms that have not been published. Consent records store the
 * version accepted, so accepting "0-unpublished" would be meaningless. Non-production environments are unaffected.
 */
export function assertLegalTextsPublished(config: Pick<AppConfig, 'isProd' | 'TERMS_VERSION' | 'PRIVACY_VERSION'>): void {
  if (config.isProd && (config.TERMS_VERSION === UNPUBLISHED || config.PRIVACY_VERSION === UNPUBLISHED))
    throw new ServiceUnavailableException({ code: 'REGISTRATION_CLOSED', message: 'Sign-up is not open yet.' });
}
