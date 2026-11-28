import { Global, Module } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { ManualBankTransferProvider } from './bank-transfer.provider';
import { DisabledPaymentProvider, PAYMENT_PROVIDER, PaymentProvider } from './payment-provider';

/**
 * Binds the payment provider: "disabled" (default) or "bank_transfer" (manual, finance-confirmed). Charging still
 * requires the activation gate (LIVE_TRANSACTIONS_ENABLED + approval references) regardless of which is bound.
 */
@Global()
@Module({
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      inject: [APP_CONFIG],
      useFactory: (cfg: AppConfig): PaymentProvider => {
        if (cfg.PAYMENT_PROVIDER === 'bank_transfer')
          return new ManualBankTransferProvider(cfg.PUBLIC_WEB_URL, { bankName: cfg.BANK_TRANSFER_BANK_NAME!, accountName: cfg.BANK_TRANSFER_ACCOUNT_NAME!, accountNumber: cfg.BANK_TRANSFER_ACCOUNT_NUMBER! });
        if (cfg.PAYMENT_PROVIDER !== 'disabled') {
          throw new Error(`Unknown PAYMENT_PROVIDER "${cfg.PAYMENT_PROVIDER}": no adapter is registered. Refusing to start.`);
        }
        return new DisabledPaymentProvider();
      },
    },
  ],
  exports: [PAYMENT_PROVIDER],
})
export class PaymentsModule {}
