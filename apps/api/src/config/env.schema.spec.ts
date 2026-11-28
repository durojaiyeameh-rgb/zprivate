import { randomBytes } from 'crypto';
import { loadConfig } from './env.schema';

const b64 = () => randomBytes(32).toString('base64');
const base = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  SESSION_SECRET: 'x'.repeat(40),
  MEDIA_URL_SIGNING_SECRET: 'y'.repeat(40),
  DATA_ENCRYPTION_KEYS: `1:${b64()}`,
  BLIND_INDEX_KEY: b64(),
});

describe('config', () => {
  it('loads a minimal valid environment with every gate closed', () => {
    const c = loadConfig(base());
    expect(c.LIVE_TRANSACTIONS_ENABLED).toBe(false);
    expect(c.RESTRICTED_CONTENT_ENABLED).toBe(false);
    expect(c.EXPLICIT_CONTENT_ENABLED).toBe(false);
    expect(c.PAYMENT_PROVIDER).toBe('disabled');
    expect(c.PLATFORM_COMMISSION_BPS).toBe(1500);
  });

  it('rejects short secrets and bad keys', () => {
    expect(() => loadConfig({ ...base(), SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ ...base(), DATA_ENCRYPTION_KEYS: '1:abc' })).toThrow(/DATA_ENCRYPTION_KEYS/);
    expect(() => loadConfig({ ...base(), BLIND_INDEX_KEY: 'abc' })).toThrow(/BLIND_INDEX_KEY/);
  });

  it('refuses to open live transactions without provider and legal approval references', () => {
    expect(() => loadConfig({ ...base(), LIVE_TRANSACTIONS_ENABLED: 'true' })).toThrow(/PAYMENT_PROVIDER/);
    expect(() =>
      loadConfig({ ...base(), LIVE_TRANSACTIONS_ENABLED: 'true', PAYMENT_PROVIDER: 'acme' }),
    ).toThrow(/approval reference/);
    expect(() =>
      loadConfig({
        ...base(),
        LIVE_TRANSACTIONS_ENABLED: 'true',
        PAYMENT_PROVIDER: 'acme',
        PAYMENT_PROVIDER_APPROVAL_REF: 'ACME-2026-001',
      }),
    ).toThrow(/LEGAL_APPROVAL_REF/);
  });

  it('refuses restricted/explicit content without legal approval', () => {
    expect(() => loadConfig({ ...base(), RESTRICTED_CONTENT_ENABLED: 'true' })).toThrow(/LEGAL_APPROVAL_REF/);
    expect(() => loadConfig({ ...base(), EXPLICIT_CONTENT_ENABLED: 'true', LEGAL_APPROVAL_REF: 'L-1' })).toThrow(/RESTRICTED_CONTENT_ENABLED/);
  });

  it('rejects placeholder secrets and non-HTTPS URLs in production', () => {
    const prod = { ...base(), NODE_ENV: 'production', PUBLIC_WEB_URL: 'https://a.example', PUBLIC_API_URL: 'https://api.a.example' };
    expect(() => loadConfig({ ...prod, SESSION_SECRET: 'change-me-' + 'x'.repeat(40) })).toThrow(/placeholder/);
    expect(() => loadConfig({ ...prod, PUBLIC_API_URL: 'http://api.a.example' })).toThrow(/HTTPS/);
    expect(() => loadConfig(prod)).not.toThrow();
  });

  it('uses the highest key version for new writes', () => {
    const c = loadConfig({ ...base(), DATA_ENCRYPTION_KEYS: `1:${b64()},3:${b64()},2:${b64()}` });
    expect(c.activeEncryptionKeyVersion).toBe(3);
  });
});

describe('bank transfer configuration', () => {
  const bank = { PAYMENT_PROVIDER: 'bank_transfer', BANK_TRANSFER_BANK_NAME: 'B', BANK_TRANSFER_ACCOUNT_NAME: 'N', BANK_TRANSFER_ACCOUNT_NUMBER: '1234567890' };
  it('refuses bank_transfer without the receiving account, a malformed account number, and unknown providers', () => {
    expect(() => loadConfig({ ...base(), PAYMENT_PROVIDER: 'bank_transfer' })).toThrow();
    expect(() => loadConfig({ ...base(), PAYMENT_PROVIDER: 'stripe' })).toThrow();
    expect(() => loadConfig({ ...base(), ...bank, BANK_TRANSFER_ACCOUNT_NUMBER: '12345' })).toThrow();
    expect(() => loadConfig({ ...base(), ...bank })).not.toThrow();
  });
});
