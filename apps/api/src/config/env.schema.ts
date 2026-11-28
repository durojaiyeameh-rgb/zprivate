import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/** "1:<base64 32-byte key>,2:<...>" → Map<version, Buffer> */
function parseKeyRing(raw: string): Map<number, Buffer> {
  const ring = new Map<number, Buffer>();
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [v, b64] = part.split(':');
    const version = Number(v);
    const key = Buffer.from(b64 ?? '', 'base64');
    if (!Number.isInteger(version) || version < 1 || key.length !== 32) {
      throw new Error('DATA_ENCRYPTION_KEYS must be "<version>:<base64 of 32 random bytes>" entries, comma separated');
    }
    ring.set(version, key);
  }
  if (ring.size === 0) throw new Error('DATA_ENCRYPTION_KEYS must contain at least one key');
  return ring;
}

const key32 = (name: string) =>
  z.string().refine((v) => Buffer.from(v, 'base64').length === 32, `${name} must be base64 of exactly 32 bytes`);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    PUBLIC_WEB_URL: z.string().url().default('http://localhost:3000'),
    PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
    ENABLE_SWAGGER: bool,
    TRUST_PROXY: bool,

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

    // Secrets
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    MEDIA_URL_SIGNING_SECRET: z.string().min(32),
    DATA_ENCRYPTION_KEYS: z.string().min(1),
    BLIND_INDEX_KEY: key32('BLIND_INDEX_KEY'),

    // Private S3-compatible storage (Stage 3 wires the client; config is validated from day one)
    S3_ENDPOINT: z.string().url().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET_PRIVATE_MEDIA: z.string().default('zeitgeist-private-media'),
    S3_BUCKET_IDENTITY_EVIDENCE: z.string().default('zeitgeist-identity-evidence'),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: bool,

    // Commercial
    PLATFORM_COMMISSION_BPS: z.coerce.number().int().min(0).max(10_000).default(1500),
    MIN_AGE_YEARS: z.coerce.number().int().min(18).default(18),
    // Versions of the legal documents users accept. '0-unpublished' until counsel-approved texts are published (D-08).
    TERMS_VERSION: z.string().default('0-unpublished'),
    PRIVACY_VERSION: z.string().default('0-unpublished'),
    // 'dev' logs one-time links/codes to the server log (refused in production). 'none' = no provider configured.
    // Identity/age verification: 'none' = disabled (fail-closed). 'manual' = staff review of submitted details (no third-party vendor).
    VERIFICATION_PROVIDER: z.enum(['none', 'manual']).default('none'),
    // Upper bound on a studio's revenue share in basis points. Business to confirm (DECISIONS D-12).
    STUDIO_MAX_SHARE_BPS: z.coerce.number().int().min(0).max(10_000).default(3000),
    // Private media storage. none = uploads refused. local = dev disk (refused in production). s3 = S3-compatible private bucket.
    STORAGE_PROVIDER: z.enum(['none', 'local', 's3']).default('none'),
    LOCAL_STORAGE_DIR: z.string().default('./.storage'),
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).default(25 * 1024 * 1024),
    // required = assets stay UPLOADED (unpublishable) until a malware scanner adapter marks them clean. skip = dev only.
    MEDIA_SCAN_MODE: z.enum(['required', 'skip']).default('required'),
    MAIL_PROVIDER: z.enum(['none', 'dev']).default('none'),
    SMS_PROVIDER: z.enum(['none', 'dev']).default('none'),

    // Activation gates — fail closed
    LIVE_TRANSACTIONS_ENABLED: bool,
    RESTRICTED_CONTENT_ENABLED: bool,
    EXPLICIT_CONTENT_ENABLED: bool,
    PAYMENT_PROVIDER: z.string().default('disabled'),
    PAYMENT_PROVIDER_APPROVAL_REF: z.string().optional(),
    // Manual bank-transfer receiving account (PAYMENT_PROVIDER=bank_transfer). Never defaulted: the operator must supply real details.
    BANK_TRANSFER_BANK_NAME: z.string().optional(),
    BANK_TRANSFER_ACCOUNT_NAME: z.string().optional(),
    BANK_TRANSFER_ACCOUNT_NUMBER: z.string().regex(/^\d{10}$/, 'must be a 10-digit NUBAN').optional(),
    LEGAL_APPROVAL_REF: z.string().optional(),
  })
  .superRefine((e, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });

    try {
      parseKeyRing(e.DATA_ENCRYPTION_KEYS);
    } catch (err) {
      add('DATA_ENCRYPTION_KEYS', (err as Error).message);
    }

    if (e.PAYMENT_PROVIDER === 'bank_transfer') {
      for (const k of ['BANK_TRANSFER_BANK_NAME', 'BANK_TRANSFER_ACCOUNT_NAME', 'BANK_TRANSFER_ACCOUNT_NUMBER'] as const)
        if (!e[k]?.trim()) add(k, 'PAYMENT_PROVIDER=bank_transfer requires the receiving bank account details');
    } else if (e.PAYMENT_PROVIDER !== 'disabled') add('PAYMENT_PROVIDER', `unknown payment provider "${e.PAYMENT_PROVIDER}"`);

    if (e.LIVE_TRANSACTIONS_ENABLED) {
      if (e.PAYMENT_PROVIDER === 'disabled') add('PAYMENT_PROVIDER', 'LIVE_TRANSACTIONS_ENABLED requires a configured provider');
      if (!e.PAYMENT_PROVIDER_APPROVAL_REF?.trim())
        add('PAYMENT_PROVIDER_APPROVAL_REF', 'live transactions require the provider’s written approval reference for this business model');
      if (!e.LEGAL_APPROVAL_REF?.trim()) add('LEGAL_APPROVAL_REF', 'live transactions require a legal approval reference');
    }
    if (e.RESTRICTED_CONTENT_ENABLED && !e.LEGAL_APPROVAL_REF?.trim())
      add('LEGAL_APPROVAL_REF', 'restricted content requires a legal approval reference');
    if (e.EXPLICIT_CONTENT_ENABLED && !e.RESTRICTED_CONTENT_ENABLED)
      add('EXPLICIT_CONTENT_ENABLED', 'explicit content requires RESTRICTED_CONTENT_ENABLED');

    if (e.NODE_ENV === 'production') {
      if (e.STORAGE_PROVIDER === 'local') add('STORAGE_PROVIDER', 'local disk storage is not allowed in production');
      if (e.MEDIA_SCAN_MODE === 'skip') add('MEDIA_SCAN_MODE', 'skipping malware scanning is not allowed in production');
      if (e.MAIL_PROVIDER === 'dev' || e.SMS_PROVIDER === 'dev') add('MAIL_PROVIDER', 'the dev mail/SMS logger is not allowed in production');
      for (const k of ['SESSION_SECRET', 'MEDIA_URL_SIGNING_SECRET'] as const)
        if (/change-?me|example|dev-only/i.test(e[k])) add(k, `${k} still has a placeholder value`);
      if (/dev-only|change-?me/i.test(e.DATA_ENCRYPTION_KEYS)) add('DATA_ENCRYPTION_KEYS', 'placeholder key in production');
      if (!e.PUBLIC_WEB_URL.startsWith('https://')) add('PUBLIC_WEB_URL', 'production requires HTTPS');
      if (!e.PUBLIC_API_URL.startsWith('https://')) add('PUBLIC_API_URL', 'production requires HTTPS');
    }
  });

export type Env = z.infer<typeof envSchema>;

export interface AppConfig extends Env {
  encryptionKeys: Map<number, Buffer>;
  activeEncryptionKeyVersion: number;
  blindIndexKey: Buffer;
  isProd: boolean;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  • ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  const encryptionKeys = parseKeyRing(env.DATA_ENCRYPTION_KEYS);
  return {
    ...env,
    encryptionKeys,
    activeEncryptionKeyVersion: Math.max(...encryptionKeys.keys()),
    blindIndexKey: Buffer.from(env.BLIND_INDEX_KEY, 'base64'),
    isProd: env.NODE_ENV === 'production',
  };
}
