/**
 * Provider-independent payment adapter contract.
 *
 * No concrete live provider ships with this codebase. A provider implementation may only be registered
 * once the provider has expressly approved this exact business model, its content categories and the
 * Nigerian operation (see docs/DECISIONS.md D-03). Until then the DisabledPaymentProvider is bound and every
 * operation fails closed — there is no simulated "success" path.
 */
export interface CheckoutRequest {
  idempotencyKey: string;
  amountKobo: bigint;
  currency: 'NGN';
  customerRef: string; // opaque internal id; never email/name
  purpose: 'SUBSCRIPTION_CHARGE' | 'PURCHASE';
  returnUrl: string;
  metadata: Record<string, string>;
}

export interface CheckoutSession {
  providerRef: string;
  redirectUrl: string;
  expiresAt: Date;
}

export type NormalisedEventType =
  | 'payment.succeeded'
  | 'payment.failed'
  | 'refund.completed'
  | 'dispute.opened'
  | 'dispute.resolved'
  | 'subscription.charge_due'
  | 'payout.paid'
  | 'payout.failed';

export interface NormalisedEvent {
  provider: string;
  eventId: string; // unique per provider → webhook idempotency
  type: NormalisedEventType;
  providerRef: string;
  amountKobo?: bigint;
  occurredAt: Date;
  raw: unknown;
}

export interface PaymentProvider {
  readonly name: string;
  createCheckout(req: CheckoutRequest): Promise<CheckoutSession>;
  /** MUST verify the provider signature over the RAW body (constant-time) and throw if invalid. */
  verifyAndParseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): NormalisedEvent;
  getPaymentStatus(providerRef: string): Promise<'PENDING' | 'SUCCEEDED' | 'FAILED'>;
  refund(providerRef: string, amountKobo: bigint, idempotencyKey: string): Promise<{ providerRef: string }>;
  initiatePayout(req: { idempotencyKey: string; amountKobo: bigint; destinationRef: string }): Promise<{ providerRef: string }>;
}

export class PaymentsDisabledError extends Error {
  readonly code = 'PAYMENTS_DISABLED';
  constructor(op: string) {
    super(`Payments are disabled: ${op} is unavailable until an approved provider is configured.`);
  }
}

export class DisabledPaymentProvider implements PaymentProvider {
  readonly name = 'disabled';
  private fail(op: string): never {
    throw new PaymentsDisabledError(op);
  }
  async createCheckout(): Promise<CheckoutSession> {
    return this.fail('createCheckout');
  }
  verifyAndParseWebhook(): NormalisedEvent {
    return this.fail('verifyAndParseWebhook');
  }
  async getPaymentStatus(): Promise<'PENDING' | 'SUCCEEDED' | 'FAILED'> {
    return this.fail('getPaymentStatus');
  }
  async refund(): Promise<{ providerRef: string }> {
    return this.fail('refund');
  }
  async initiatePayout(): Promise<{ providerRef: string }> {
    return this.fail('initiatePayout');
  }
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
