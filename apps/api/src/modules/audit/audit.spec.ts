import { canonicalJson, chainHash, sanitiseAuditMetadata } from './audit';

describe('audit helpers', () => {
  it('redacts identity, secret and message-body fields at any depth', () => {
    const out = sanitiseAuditMetadata({
      reason: 'kyc review',
      legalName: 'Jane Doe',
      nested: { dateOfBirth: '1990-01-01', idNumber: '123', ok: 1 },
      list: [{ password: 'x', keep: 'y' }],
      body: 'private message text',
    }) as Record<string, any>;
    expect(out.reason).toBe('kyc review');
    expect(out.legalName).toBe('[redacted]');
    expect(out.nested.dateOfBirth).toBe('[redacted]');
    expect(out.nested.idNumber).toBe('[redacted]');
    expect(out.nested.ok).toBe(1);
    expect(out.list[0].password).toBe('[redacted]');
    expect(out.list[0].keep).toBe('y');
    expect(out.body).toBe('[redacted]');
  });

  it('serialises bigint and truncates long strings', () => {
    const out = sanitiseAuditMetadata({ amount: 10n, note: 'a'.repeat(900) }) as Record<string, string>;
    expect(out.amount).toBe('10');
    expect(out.note.length).toBeLessThan(510);
  });

  it('canonical json is key-order independent', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it('hash chain detects tampering with any link', () => {
    const t = '2026-11-28T10:00:00.000Z';
    const r1 = { action: 'a', resourceType: 'x' };
    const h1 = chainHash(null, r1, t);
    const h2 = chainHash(h1, { action: 'b', resourceType: 'x' }, t);
    expect(chainHash(null, { ...r1, action: 'tampered' }, t)).not.toBe(h1);
    expect(chainHash('forged', { action: 'b', resourceType: 'x' }, t)).not.toBe(h2);
    expect(chainHash(h1, { action: 'b', resourceType: 'x' }, t)).toBe(h2);
  });
});
