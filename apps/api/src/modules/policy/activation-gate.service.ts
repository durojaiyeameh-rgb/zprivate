import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';
import { Classification, GateOverrides, GateState, evaluateGates, isClassificationAllowed } from './activation-gate';

export class ActivationGateClosedError extends Error {
  constructor(public readonly gate: 'transactions' | 'restricted_content' | 'explicit_content', detail: string) {
    super(`Activation gate closed: ${gate} — ${detail}`);
  }
}

const POLICY_KEYS = {
  liveTransactions: 'gates.live_transactions',
  restrictedContent: 'gates.restricted_content',
  explicitContent: 'gates.explicit_content',
} as const;

@Injectable()
export class ActivationGateService {
  private readonly log = new Logger(ActivationGateService.name);
  private cache: { state: GateState; at: number } | null = null;
  private static readonly TTL_MS = 5_000;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  async state(): Promise<GateState> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < ActivationGateService.TTL_MS) return this.cache.state;
    let overrides: GateOverrides = {};
    try {
      const rows: Array<{ key: string; value: unknown }> = await this.prisma.policySetting.findMany({
        where: { key: { in: Object.values(POLICY_KEYS) } },
      });
      for (const [name, key] of Object.entries(POLICY_KEYS)) {
        const row = rows.find((r) => r.key === key);
        if (row && row.value === false) overrides[name as keyof GateOverrides] = false;
      }
    } catch (err) {
      // Fail closed if policy cannot be read.
      this.log.error(`Could not read policy settings; closing all gates: ${(err as Error).message}`);
      overrides = { liveTransactions: false, restrictedContent: false, explicitContent: false };
    }
    const state = evaluateGates(this.config, overrides);
    this.cache = { state, at: now };
    return state;
  }

  invalidate(): void {
    this.cache = null;
  }

  async assertTransactionsEnabled(): Promise<void> {
    const s = await this.state();
    if (!s.liveTransactions) throw new ActivationGateClosedError('transactions', s.reasons.join('; '));
  }

  async assertClassificationAllowed(c: Classification): Promise<void> {
    const s = await this.state();
    if (!isClassificationAllowed(s, c))
      throw new ActivationGateClosedError(c === 'EXPLICIT' ? 'explicit_content' : 'restricted_content', s.reasons.join('; '));
  }
}
