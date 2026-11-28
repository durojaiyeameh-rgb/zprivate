import { Module, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { LedgerService } from '../payments/ledger.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PayoutsService } from './payouts.service';
import { TiersService } from './tiers.service';

@Module({
  controllers: [BillingController],
  providers: [BillingService, PayoutsService, TiersService, LedgerService],
  exports: [BillingService, LedgerService],
})
export class BillingModule implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  constructor(private readonly billing: BillingService) {}
  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.billing.sweepExpired().catch(() => undefined), 3_600_000);
    this.timer.unref();
  }
  onApplicationShutdown() { if (this.timer) clearInterval(this.timer); }
}
