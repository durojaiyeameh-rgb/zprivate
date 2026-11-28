import { randomBytes } from 'crypto';
import { loadConfig } from '../../config/env.schema';
import { EncryptionService } from './encryption.service';
import { hashPassword, needsRehash, verifyPassword } from './password';

const b64 = () => randomBytes(32).toString('base64');
const env = (keys: string): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://u:p@localhost/db',
  SESSION_SECRET: 'x'.repeat(40),
  MEDIA_URL_SIGNING_SECRET: 'y'.repeat(40),
  DATA_ENCRYPTION_KEYS: keys,
  BLIND_INDEX_KEY: b64(),
});

describe('EncryptionService', () => {
  const k1 = b64();
  const svc = new EncryptionService(loadConfig(env(`1:${k1}`)));

  it('round-trips unicode and empty strings', () => {
    for (const v of ['Adébáyọ̀ Ọlá', '', 'x'.repeat(10_000)]) {
      expect(svc.decrypt(svc.encrypt(v, 'identity.legalName:u1'), 'identity.legalName:u1')).toBe(v);
    }
  });

  it('is non-deterministic and never contains the plaintext', () => {
    const a = svc.encrypt('Jane Doe', 'ctx');
    const b = svc.encrypt('Jane Doe', 'ctx');
    expect(a).not.toBe(b);
    expect(a).not.toContain('Jane');
    expect(a).toMatch(/^v1\./);
  });

  it('binds ciphertext to its context (cannot be moved to another row/column)', () => {
    const ct = svc.encrypt('secret', 'private_identities.legalNameEnc:user-A');
    expect(() => svc.decrypt(ct, 'private_identities.legalNameEnc:user-B')).toThrow();
    expect(() => svc.decrypt(ct, 'private_identities.addressEnc:user-A')).toThrow();
  });

  it('detects tampering', () => {
    const ct = svc.encrypt('secret', 'ctx');
    const parts = ct.split('.');
    const flipped = Buffer.from(parts[3], 'base64url');
    flipped[0] ^= 1;
    expect(() => svc.decrypt([parts[0], parts[1], parts[2], flipped.toString('base64url')].join('.'), 'ctx')).toThrow();
    expect(() => svc.decrypt('garbage', 'ctx')).toThrow(/Malformed/);
  });

  it('supports key rotation: old data stays readable, new writes use the new key', () => {
    const old = svc.encrypt('legacy', 'ctx');
    const rotated = new EncryptionService(loadConfig(env(`1:${k1},2:${b64()}`)));
    expect(rotated.decrypt(old, 'ctx')).toBe('legacy');
    expect(rotated.needsRotation(old)).toBe(true);
    const fresh = rotated.encrypt('new', 'ctx');
    expect(fresh).toMatch(/^v2\./);
    expect(rotated.needsRotation(fresh)).toBe(false);
  });

  it('blind index is deterministic, normalised, namespaced and keyed', () => {
    expect(svc.blindIndex(' AB 123 456 ', 'nin')).toBe(svc.blindIndex('ab123456', 'nin'));
    expect(svc.blindIndex('ab123456', 'nin')).not.toBe(svc.blindIndex('ab123456', 'passport'));
    const other = new EncryptionService(loadConfig(env(`1:${k1}`)));
    expect(other.blindIndex('ab123456', 'nin')).not.toBe(svc.blindIndex('ab123456', 'nin')); // different BLIND_INDEX_KEY
  });
});

describe('password hashing', () => {
  it('verifies correct passwords and rejects wrong ones', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse battery', h)).toBe(true);
    expect(await verifyPassword('correct horse batterz', h)).toBe(false);
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(needsRehash(h)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password here')).not.toBe(await hashPassword('same password here'));
  });

  it('enforces length bounds', async () => {
    await expect(hashPassword('short')).rejects.toThrow();
    await expect(hashPassword('x'.repeat(200))).rejects.toThrow();
  });
});
