import { evaluateGates, isClassificationAllowed } from './activation-gate';

const closed = {
  LIVE_TRANSACTIONS_ENABLED: false,
  RESTRICTED_CONTENT_ENABLED: false,
  EXPLICIT_CONTENT_ENABLED: false,
  PAYMENT_PROVIDER: 'disabled',
  PAYMENT_PROVIDER_APPROVAL_REF: undefined,
  LEGAL_APPROVAL_REF: undefined,
};
const open = {
  LIVE_TRANSACTIONS_ENABLED: true,
  RESTRICTED_CONTENT_ENABLED: true,
  EXPLICIT_CONTENT_ENABLED: true,
  PAYMENT_PROVIDER: 'acme',
  PAYMENT_PROVIDER_APPROVAL_REF: 'ACME-1',
  LEGAL_APPROVAL_REF: 'LEGAL-1',
};

describe('activation gates', () => {
  it('default deployment: everything restricted is closed, general content is open', () => {
    const s = evaluateGates(closed);
    expect(s.liveTransactions).toBe(false);
    expect(s.restrictedContent).toBe(false);
    expect(s.explicitContent).toBe(false);
    expect(isClassificationAllowed(s, 'GENERAL')).toBe(true);
    expect(isClassificationAllowed(s, 'SUGGESTIVE')).toBe(false);
    expect(isClassificationAllowed(s, 'SENSUAL')).toBe(false);
    expect(isClassificationAllowed(s, 'EXPLICIT')).toBe(false);
    expect(s.reasons.length).toBeGreaterThan(0);
  });

  it('fully approved deployment opens every gate', () => {
    const s = evaluateGates(open);
    expect(s).toMatchObject({ liveTransactions: true, restrictedContent: true, explicitContent: true });
    expect(isClassificationAllowed(s, 'EXPLICIT')).toBe(true);
  });

  it('missing approval references keep gates closed even if toggles are on (defence in depth)', () => {
    expect(evaluateGates({ ...open, PAYMENT_PROVIDER_APPROVAL_REF: '' }).liveTransactions).toBe(false);
    expect(evaluateGates({ ...open, PAYMENT_PROVIDER: 'disabled' }).liveTransactions).toBe(false);
    const noLegal = evaluateGates({ ...open, LEGAL_APPROVAL_REF: '  ' });
    expect(noLegal.liveTransactions).toBe(false);
    expect(noLegal.restrictedContent).toBe(false);
    expect(noLegal.explicitContent).toBe(false);
  });

  it('explicit requires restricted', () => {
    const s = evaluateGates({ ...open, RESTRICTED_CONTENT_ENABLED: false });
    expect(s.explicitContent).toBe(false);
  });

  it('runtime policy can pause gates but can never open them', () => {
    expect(evaluateGates(open, { liveTransactions: false }).liveTransactions).toBe(false);
    expect(evaluateGates(open, { restrictedContent: false })).toMatchObject({ restrictedContent: false, explicitContent: false });
    expect(evaluateGates(open, { explicitContent: false })).toMatchObject({ restrictedContent: true, explicitContent: false });
    expect(evaluateGates(closed, { liveTransactions: true, restrictedContent: true, explicitContent: true })).toMatchObject({
      liveTransactions: false, restrictedContent: false, explicitContent: false,
    });
  });
});
