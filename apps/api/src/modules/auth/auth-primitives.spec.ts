import { base32Decode, base32Encode, newTotpSecret, totp, verifyTotp } from './totp';
import { hashToken, newOtp, newToken, safeEqual } from './tokens';
import { checkPassword } from './password-policy';
import { checkUsername, containsContactDetails } from '../creators/usernames';
import { ageOn } from '../identity/identity.service';

describe('TOTP (RFC 6238 / RFC 4226 vectors)', () => {
  // RFC 6238 Appendix B, SHA-1 secret "12345678901234567890", 8-digit codes → last 6 digits are the 6-digit code.
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  const vectors: Array<[number, string]> = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']];
  it.each(vectors)('code at t=%i is %s', (t, code) => expect(totp(secret, t * 1000)).toBe(code));
  it('base32 round-trips', () => { const b = Buffer.from('hello zeitgeist'); expect(base32Decode(base32Encode(b)).equals(b)).toBe(true); });
  it('accepts ±1 step, rejects further drift and returns the step counter', () => {
    const s = newTotpSecret();
    const t = 1_700_000_000_000;
    expect(verifyTotp(s, totp(s, t), t)).toBe(Math.floor(t / 30000));
    expect(verifyTotp(s, totp(s, t - 30000), t)).not.toBeNull();
    expect(verifyTotp(s, totp(s, t - 90000), t)).toBeNull();
    expect(verifyTotp(s, '000000x', t)).toBeNull();
  });
});

describe('tokens', () => {
  it('generates unique high-entropy tokens and stable keyed hashes', () => {
    const a = newToken(), b = newToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashToken(a, 's'.repeat(32))).toBe(hashToken(a, 's'.repeat(32)));
    expect(hashToken(a, 's'.repeat(32))).not.toBe(hashToken(a, 't'.repeat(32)));
    expect(hashToken(a, 's'.repeat(32))).not.toContain(a);
  });
  it('otp is numeric with leading zeros preserved; safeEqual handles length mismatch', () => {
    for (let i = 0; i < 50; i++) expect(newOtp()).toMatch(/^\d{6}$/);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('password policy', () => {
  it('rejects short, common, repetitive and personal passwords', () => {
    expect(checkPassword('short1', { email: 'a@b.co' }).length).toBeGreaterThan(0);
    expect(checkPassword('password1234', { email: 'a@b.co' }).length).toBeGreaterThan(0);
    expect(checkPassword('aaaaaaaaaaaa', { email: 'a@b.co' }).length).toBeGreaterThan(0);
    expect(checkPassword('ada.obi-secret-77', { email: 'ada.obi@example.com' }).length).toBeGreaterThan(0);
  });
  it('accepts a long unique passphrase', () => {
    expect(checkPassword('copper-lantern-harmattan-42', { email: 'a@b.co', displayName: 'Ada' })).toEqual([]);
  });
});

describe('usernames and profile hygiene', () => {
  it('enforces format, edges and reserved names', () => {
    expect(checkUsername('ada_o')).toBeNull();
    expect(checkUsername('Ab')).toBe('FORMAT');
    expect(checkUsername('has space')).toBe('FORMAT');
    expect(checkUsername('_ada')).toBe('EDGE_UNDERSCORE');
    expect(checkUsername('admin')).toBe('RESERVED');
    expect(checkUsername('zeitgeist_private')).toBe('RESERVED');
  });
  it('detects emails and Nigerian phone numbers in public text', () => {
    expect(containsContactDetails('reach me ada@mail.com')).toBe(true);
    expect(containsContactDetails('call 0803 123 4567')).toBe(true);
    expect(containsContactDetails('+2348031234567')).toBe(true);
    expect(containsContactDetails('Lagos-based storyteller')).toBe(false);
  });
});

describe('age calculation', () => {
  const on = new Date('2026-11-28T00:00:00Z');
  it('is exact around birthdays', () => {
    expect(ageOn(new Date('2008-11-28T00:00:00Z'), on)).toBe(18);
    expect(ageOn(new Date('2008-11-29T00:00:00Z'), on)).toBe(17);
    expect(ageOn(new Date('1990-01-01T00:00:00Z'), on)).toBe(36);
  });
});
