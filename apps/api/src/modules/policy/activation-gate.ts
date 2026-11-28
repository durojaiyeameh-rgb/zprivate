import type { AppConfig } from '../../config/env.schema';

export type Classification = 'GENERAL' | 'SUGGESTIVE' | 'SENSUAL' | 'EXPLICIT';

export interface GateState {
  liveTransactions: boolean;
  restrictedContent: boolean;
  explicitContent: boolean;
  paymentProvider: string;
  reasons: string[];
}

export interface GateOverrides {
  /** Operators can tighten gates at runtime from the admin console. Overrides can NEVER loosen env gates. */
  liveTransactions?: boolean;
  restrictedContent?: boolean;
  explicitContent?: boolean;
}

/**
 * Pure function: effective gate state = deployment-level approval (env) AND runtime policy toggle.
 * Fail-closed: a missing approval reference, a disabled provider, or any override of `false` closes the gate.
 */
export function evaluateGates(
  cfg: Pick<
    AppConfig,
    | 'LIVE_TRANSACTIONS_ENABLED'
    | 'RESTRICTED_CONTENT_ENABLED'
    | 'EXPLICIT_CONTENT_ENABLED'
    | 'PAYMENT_PROVIDER'
    | 'PAYMENT_PROVIDER_APPROVAL_REF'
    | 'LEGAL_APPROVAL_REF'
  >,
  overrides: GateOverrides = {},
): GateState {
  const reasons: string[] = [];
  const legal = !!cfg.LEGAL_APPROVAL_REF?.trim();
  const providerApproved = !!cfg.PAYMENT_PROVIDER_APPROVAL_REF?.trim() && cfg.PAYMENT_PROVIDER !== 'disabled';

  let liveTransactions = cfg.LIVE_TRANSACTIONS_ENABLED && legal && providerApproved;
  if (!cfg.LIVE_TRANSACTIONS_ENABLED) reasons.push('live transactions are disabled at deployment level');
  else if (!providerApproved) reasons.push('no payment provider approval reference');
  else if (!legal) reasons.push('no legal approval reference');
  if (overrides.liveTransactions === false && liveTransactions) {
    liveTransactions = false;
    reasons.push('live transactions paused by policy setting');
  }

  let restrictedContent = cfg.RESTRICTED_CONTENT_ENABLED && legal;
  if (!restrictedContent) reasons.push('restricted content is disabled (no legal approval or deployment toggle off)');
  if (overrides.restrictedContent === false && restrictedContent) {
    restrictedContent = false;
    reasons.push('restricted content paused by policy setting');
  }

  let explicitContent = cfg.EXPLICIT_CONTENT_ENABLED && restrictedContent;
  if (!explicitContent) reasons.push('explicit content is disabled');
  if (overrides.explicitContent === false && explicitContent) {
    explicitContent = false;
    reasons.push('explicit content paused by policy setting');
  }

  return { liveTransactions, restrictedContent, explicitContent, paymentProvider: cfg.PAYMENT_PROVIDER, reasons };
}

export function isClassificationAllowed(state: GateState, c: Classification): boolean {
  if (c === 'GENERAL') return true;
  if (c === 'EXPLICIT') return state.explicitContent;
  return state.restrictedContent; // SUGGESTIVE, SENSUAL
}
