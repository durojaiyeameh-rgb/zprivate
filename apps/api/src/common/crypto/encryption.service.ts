import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'crypto';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/env.schema';

/**
 * Application-level field encryption (AES-256-GCM) with a versioned key ring.
 *
 * Envelope:  v<keyVersion>.<iv b64url>.<tag b64url>.<ciphertext b64url>
 *
 * `context` is bound as AAD, so a ciphertext copied to a different row/column (e.g. moving one person's
 * legal name into another's record) fails authentication. Use  "<table>.<column>:<rowId>".
 *
 * Rotation: add a new key version to DATA_ENCRYPTION_KEYS; new writes use the highest version, old
 * ciphertexts remain readable until re-encrypted by a background job.
 */
@Injectable()
export class EncryptionService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  encrypt(plaintext: string, context: string): string {
    const version = this.config.activeEncryptionKeyVersion;
    const key = this.config.encryptionKeys.get(version)!;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v${version}.${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
  }

  decrypt(envelope: string, context: string): string {
    const m = /^v(\d+)\.([\w-]+)\.([\w-]+)\.([\w-]*)$/.exec(envelope);
    if (!m) throw new Error('Malformed encrypted value');
    const key = this.config.encryptionKeys.get(Number(m[1]));
    if (!key) throw new Error(`No encryption key for version ${m[1]}`);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(m[2], 'base64url'));
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(m[3], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(m[4], 'base64url')), decipher.final()]).toString('utf8');
  }

  /** True when the envelope was written with a key older than the active one. */
  needsRotation(envelope: string): boolean {
    const m = /^v(\d+)\./.exec(envelope);
    return !m || Number(m[1]) !== this.config.activeEncryptionKeyVersion;
  }

  /**
   * Deterministic keyed hash for equality lookups on encrypted data (e.g. "has this ID document been
   * registered before?") without decrypting. Normalises input first.
   */
  blindIndex(value: string, namespace: string): string {
    const normalised = value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
    return createHmac('sha256', this.config.blindIndexKey).update(`${namespace}:${normalised}`).digest('base64url');
  }
}
