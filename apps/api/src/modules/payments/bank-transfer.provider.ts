import { randomBytes } from 'crypto';
import { CheckoutRequest, CheckoutSession, NormalisedEvent, PaymentProvider } from './payment-provider';

export class ManualOperationError extends Error {
  readonly code = 'MANUAL_OPERATION';
  constructor(op: string) { super(`${op} is performed by finance staff and recorded in the admin console; it is not automated.`); }
}

export interface BankDetails { bankName: string; accountName: string; accountNumber: string }

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L — references are read out and typed by people

/**
 * Manual bank transfer. The subscriber pays from their own bank app to the business account, quoting a unique reference.
 * Nothing here observes the bank: a payment only becomes SUCCEEDED when an authorised finance officer confirms a matching
 * credit (BillingService.confirm). There are no webhooks, no auto-debit and no simulated success.
 */
export class ManualBankTransferProvider implements PaymentProvider {
  readonly name = 'bank_transfer';
  constructor(private readonly publicWebUrl: string, readonly bank: BankDetails) {}

  static newReference(): string {
    const b = randomBytes(8);
    let out = '';
    for (let i = 0; i < 8; i++) out += ALPHABET[b[i] % ALPHABET.length];
    return `ZG-${out}`;
  }

  async createCheckout(_req: CheckoutRequest): Promise<CheckoutSession> {
    const providerRef = ManualBankTransferProvider.newReference();
    return { providerRef, redirectUrl: `${this.publicWebUrl}/billing/pay/${providerRef}`, expiresAt: new Date(Date.now() + 7 * 86_400_000) };
  }
  verifyAndParseWebhook(): NormalisedEvent { throw new ManualOperationError('Bank transfers have no webhooks; confirmation'); }
  async getPaymentStatus(): Promise<'PENDING'> { return 'PENDING'; }
  async refund(): Promise<{ providerRef: string }> { throw new ManualOperationError('Refund'); }
  async initiatePayout(): Promise<{ providerRef: string }> { throw new ManualOperationError('Payout'); }
}
