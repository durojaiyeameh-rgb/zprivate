import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/** 256-bit opaque token, URL-safe. */
export const newToken = (): string => randomBytes(32).toString('base64url');

/** Keyed hash so a database leak alone cannot be used to forge or look up tokens. */
export const hashToken = (token: string, secret: string): string => createHmac('sha256', secret).update(token).digest('base64url');

/** Numeric one-time code (default 6 digits), uniformly random. */
export const newOtp = (digits = 6): string => String(randomInt(0, 10 ** digits)).padStart(digits, '0');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');
