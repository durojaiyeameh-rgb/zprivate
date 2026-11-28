import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Port for identity / age verification vendors (DECISIONS D-04).
 *
 * Stage 2 ships two implementations only:
 *  - DisabledVerificationProvider: default; every start() fails closed.
 *  - ManualReviewProvider: no third-party vendor. The person submits details to the encrypted vault and an
 *    authorised staff member approves or rejects. Nothing is auto-approved.
 *
 * A vendor adapter (e.g. Smile ID, Dojah, Prembly) implements the same interface later; it must be approved
 * for NDPA cross-border/processor terms first and its webhooks must be signature-verified.
 */
export interface VerificationProvider {
  readonly name: string;
  readonly configured: boolean;
  /** true → a human reviewer decides; false → the vendor decides via webhook. */
  readonly manualReview: boolean;
}
export const VERIFICATION_PROVIDER = Symbol('VERIFICATION_PROVIDER');

export class DisabledVerificationProvider implements VerificationProvider {
  readonly name = 'disabled';
  readonly configured = false;
  readonly manualReview = false;
  assertConfigured(): never {
    throw new ServiceUnavailableException({ code: 'VERIFICATION_NOT_CONFIGURED', message: 'Identity verification is not available yet.' });
  }
}

export class ManualReviewProvider implements VerificationProvider {
  readonly name = 'manual';
  readonly configured = true;
  readonly manualReview = true;
}
