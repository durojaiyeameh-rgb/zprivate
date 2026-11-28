import { randomUUID } from 'crypto';
import snapshot from './schema-snapshot.json';

// Regenerate after any schema change: node /tmp/schema-check/snapshot.js (DMMF → JSON). Keeps the fake honest about the real schema.
const SCHEMA = snapshot as unknown as { models: Record<string, Record<string, { kind: string; required: boolean; list: boolean; hasDefault: boolean; updatedAt: boolean }>>; enums: Record<string, string[]> };

/**
 * Minimal in-memory stand-in for PrismaClient, used because the Prisma query engine cannot be downloaded in this
 * sandbox. It implements ONLY the subset of the API the Stage 2 services use, with the same semantics for:
 * unique constraints (P2002), defaults, `where` equality / `in` / `not`, composite unique keys, and simple includes.
 * It is not a substitute for running the real migrations + integration tests (see TEST_REPORT).
 */
type Row = Record<string, any>;

const now = () => new Date();
const DEFAULTS: Record<string, () => Row> = {
  user: () => ({ status: 'PENDING_VERIFICATION', mfaEnabled: false, failedLoginCount: 0, settings: {}, roles: [], emailVerifiedAt: null, phone: null, phoneVerifiedAt: null, mfaSecretEnc: null, lockedUntil: null, lastLoginAt: null, createdAt: now() }),
  session: () => ({ revokedAt: null, mfaPassedAt: null, lastSeenAt: now(), createdAt: now() }),
  authToken: () => ({ consumedAt: null, attempts: 0, createdAt: now() }),
  subscriberProfile: () => ({}),
  consentRecord: () => ({ grantedAt: now(), revokedAt: null }),
  creatorAccount: () => ({ type: 'INDIVIDUAL', status: 'DRAFT', submittedAt: null, approvedAt: null, reviewNote: null, reviewedById: null, reviewedAt: null }),
  creatorProfile: () => ({ bio: '', tags: [], followerCount: 0, accentTheme: null, emergingUntil: null, isListed: false }),
  studio: () => ({ status: 'PENDING_VERIFICATION' }),
  studioMember: () => ({ revokedAt: null, permissions: [], createdAt: now() }),
  creatorStudioRelationship: () => ({ status: 'INVITED', grantedPermissions: [], studioShareBps: 0, revokedAt: null, revokedByUserId: null, respondedAt: null, agreementVersion: null, invitedAt: now() }),
  privateIdentity: () => ({ erasedAt: null, addressEnc: null, idDocumentTypeEnc: null, idDocumentNumberEnc: null, idDocumentBlindIndex: null }),
  content: () => ({ status: 'DRAFT', classification: 'GENERAL', tags: [], rightsComplete: false, viewCount: 0, body: null, priceKobo: null, scheduledAt: null, publishedAt: null, takenDownAt: null, takedownReason: null, createdAt: now() }),
  mediaAsset: () => ({ processingStatus: 'PENDING_UPLOAD', malwareScanStatus: 'PENDING', variants: {}, isPublicPreview: false, position: 0, contentId: null, sha256: null, createdAt: now() }),
  uploadSession: () => ({ status: 'OPEN', completedAt: null, contentId: null, createdAt: now() }),
  contentAccessRule: () => ({ tierId: null }),
  entitlement: () => ({ revokedAt: null, validUntil: null, validFrom: now(), tierId: null, contentId: null, creatorAccountId: null }),
  follow: () => ({ createdAt: now() }),
  membershipTier: () => ({ description: '', benefits: [], rank: 1, isActive: true }),
  subscription: () => ({ status: 'INCOMPLETE', currency: 'NGN', currentPeriodStart: null, currentPeriodEnd: null, nextBillingAt: null, cancelAtPeriodEnd: false, cancelledAt: null, cancellationReason: null, failedPaymentCount: 0, graceUntil: null, providerSubscriptionRef: null, referralId: null, createdAt: now() }),
  purchase: () => ({ status: 'PENDING', currency: 'NGN', contentId: null, collectionId: null, experienceId: null, completedAt: null, createdAt: now() }),
  payment: () => ({ status: 'INITIATED', currency: 'NGN', subscriptionId: null, purchaseId: null, failureCode: null, refundedKobo: 0n, settledAt: null, bankReference: null, confirmedById: null, rejectionReason: null, createdAt: now() }),
  ledgerAccount: () => ({ currency: 'NGN', ownerId: null, createdAt: now() }),
  ledgerTransaction: () => ({ paymentId: null, refundId: null, payoutId: null, disputeId: null, reversesId: null, postedAt: now() }),
  ledgerEntry: () => ({ currency: 'NGN', createdAt: now() }),
  payout: () => ({ status: 'REQUESTED', currency: 'NGN', approvedById: null, approvedAt: null, paidAt: null, providerRef: null, failureReason: null, settlementId: null, requestedAt: now() }),
  payoutDestination: () => ({ isVerified: false, isDefault: false, revokedAt: null, createdAt: now() }),
  refund: () => ({ status: 'REQUESTED', requestedById: null, approvedById: null, providerRef: null, completedAt: null, createdAt: now() }),
  verificationRecord: () => ({ status: 'PENDING', outcome: {}, rejectionReason: null, expiresAt: null, reviewedById: null, reviewedAt: null, studioId: null, createdAt: now() }),
};
const UNIQUE: Record<string, string[]> = {
  user: ['email', 'phone'],
  session: ['tokenHash'],
  authToken: ['tokenHash'],
  subscriberProfile: ['userId'],
  creatorAccount: ['userId'],
  creatorProfile: ['username', 'creatorAccountId'],
  studio: ['slug'],
  payment: ['idempotencyKey'],
  ledgerAccount: ['code'],
  ledgerTransaction: ['idempotencyKey'],
  payout: ['idempotencyKey'],
  mediaAsset: ['storageKey'],
  uploadSession: ['storageKey'],
  privateIdentity: ['userId', 'idDocumentBlindIndex'],
};
const COMPOSITE: Record<string, string[][]> = { studioMember: [['studioId', 'userId']], follow: [['followerId', 'creatorAccountId']], membershipTier: [['creatorAccountId', 'name']], payment: [['provider', 'providerRef'], ['provider', 'bankReference']] };
const RELATIONS: Record<string, Record<string, [model: string, localKey: string, foreignKey: string]>> = {
  creatorProfile: { creatorAccount: ['creatorAccount', 'creatorAccountId', 'id'] },
  creatorAccount: { profile: ['creatorProfile', 'id', 'creatorAccountId'] },
  creatorStudioRelationship: { studio: ['studio', 'studioId', 'id'], creatorAccount: ['creatorAccount', 'creatorAccountId', 'id'] },
  studioMember: { studio: ['studio', 'studioId', 'id'] },
};

const eq = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

class Delegate {
  rows: Row[] = [];
  constructor(private readonly name: string, private readonly db: FakePrisma) {}

  private expand(where: Row): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(where ?? {})) {
      if (COMPOSITE[this.name]?.some((c) => c.join('_') === k)) Object.assign(out, v);
      else out[k] = v;
    }
    return out;
  }
  private match(row: Row, where: Row): boolean {
    return Object.entries(this.expand(where)).every(([k, cond]) => {
      if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
        if ('in' in cond) return cond.in.includes(row[k]);
        if ('not' in cond) return !eq(row[k], cond.not);
        throw new Error(`FakePrisma: unsupported where operator on ${this.name}.${k}`);
      }
      return eq(row[k], cond ?? null) || (cond === null && row[k] === undefined);
    });
  }
  private withInclude(row: Row | null, include?: Row): Row | null {
    if (!row || !include) return row ? { ...row } : null;
    const out = { ...row };
    for (const rel of Object.keys(include)) {
      const def = RELATIONS[this.name]?.[rel];
      if (!def) throw new Error(`FakePrisma: unsupported include ${this.name}.${rel}`);
      const [model, local, foreign] = def;
      out[rel] = this.db.model(model).rows.find((r) => r[foreign] === row[local]) ?? null;
    }
    return out;
  }
  /** Rejects unknown columns, invalid enum values and (on create) missing required columns — what Prisma's types would catch. */
  private validate(data: Row, mode: 'create' | 'update') {
    const fields = SCHEMA.models[this.name];
    if (!fields) throw new Error(`FakePrisma: model ${this.name} is not in the schema snapshot`);
    for (const [k, v] of Object.entries(data)) {
      const f = fields[k];
      if (!f || f.kind === 'object') throw new Error(`Schema mismatch: ${this.name}.${k} is not a scalar column`);
      if (f.kind === 'enum' && v != null && !(f.list ? (v as string[]) : [v as string]).every((x) => (SCHEMA.enums as any)[(f as any).type]?.includes(x)))
        throw new Error(`Schema mismatch: ${this.name}.${k} has invalid enum value ${JSON.stringify(v)}`);
      if (v == null && f.required && !f.list) throw new Error(`Schema mismatch: ${this.name}.${k} is required and cannot be null`);
    }
    if (mode === 'create')
      for (const [k, f] of Object.entries(fields))
        if (f.kind !== 'object' && f.required && !f.hasDefault && !f.updatedAt && !f.list && data[k] === undefined) throw new Error(`Schema mismatch: ${this.name}.${k} is required on create`);
  }
  private checkWhere(where: Row) {
    const fields = SCHEMA.models[this.name];
    for (const k of Object.keys(this.expand(where ?? {}))) if (!fields?.[k] || fields[k].kind === 'object') throw new Error(`Schema mismatch: where ${this.name}.${k} is not a scalar column`);
  }
  private conflict(candidate: Row, ignore?: Row) {
    for (const f of UNIQUE[this.name] ?? []) {
      if (candidate[f] == null) continue;
      if (this.rows.some((r) => r !== ignore && r[f] === candidate[f])) throw Object.assign(new Error(`Unique constraint failed on ${this.name}.${f}`), { code: 'P2002' });
    }
    for (const combo of COMPOSITE[this.name] ?? [])
      if (combo.every((f) => candidate[f] != null) && this.rows.some((r) => r !== ignore && combo.every((f) => r[f] === candidate[f]))) throw Object.assign(new Error(`Unique constraint failed on ${this.name}`), { code: 'P2002' });
  }

  async create({ data }: { data: Row }) {
    this.validate(data, 'create');
    const row = { id: randomUUID(), updatedAt: now(), ...DEFAULTS[this.name]?.(), ...data };
    this.conflict(row);
    this.rows.push(row);
    return { ...row };
  }
  async findUnique({ where, include }: { where: Row; include?: Row }) {
    this.checkWhere(where);
    return this.withInclude(this.rows.find((r) => this.match(r, where)) ?? null, include);
  }
  async findFirst({ where, orderBy, include }: { where?: Row; orderBy?: Row; include?: Row } = {}) {
    this.checkWhere(where ?? {});
    return this.withInclude(this.sorted(this.rows.filter((r) => this.match(r, where ?? {})), orderBy)[0] ?? null, include);
  }
  private sorted(rows: Row[], orderBy?: Row) {
    if (!orderBy) return rows;
    const [[k, dir]] = Object.entries(orderBy);
    return [...rows].sort((a, b) => ((a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir === 'desc' ? -1 : 1)));
  }
  async findMany({ where, orderBy, take, include }: { where?: Row; orderBy?: Row; take?: number; include?: Row } = {}) {
    this.checkWhere(where ?? {});
    const rows = this.sorted(this.rows.filter((r) => this.match(r, where ?? {})), orderBy).slice(0, take ?? undefined);
    return rows.map((r) => this.withInclude(r, include));
  }
  async update({ where, data }: { where: Row; data: Row }) {
    this.checkWhere(where);
    this.validate(data, 'update');
    const row = this.rows.find((r) => this.match(r, where));
    if (!row) throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
    const next = { ...row, ...data, updatedAt: now() };
    this.conflict(next, row);
    Object.assign(row, next);
    return { ...row };
  }
  async aggregate({ where, _sum }: { where?: Row; _sum: Record<string, true> }) {
    this.checkWhere(where ?? {});
    const hit = this.rows.filter((r) => this.match(r, where ?? {}));
    const out: Row = {};
    for (const k of Object.keys(_sum)) out[k] = hit.length ? hit.reduce((a, r) => a + r[k], typeof hit[0][k] === 'bigint' ? 0n : 0) : null;
    return { _sum: out };
  }
  async deleteMany({ where }: { where?: Row } = {}) {
    this.checkWhere(where ?? {});
    const keep = this.rows.filter((r) => !this.match(r, where ?? {}));
    const count = this.rows.length - keep.length;
    this.rows = keep;
    return { count };
  }
  async updateMany({ where, data }: { where?: Row; data: Row }) {
    this.checkWhere(where ?? {});
    this.validate(data, 'update');
    const hit = this.rows.filter((r) => this.match(r, where ?? {}));
    for (const r of hit) this.conflict({ ...r, ...data }, r); // unique constraints apply to updateMany too (P2002)
    hit.forEach((r) => Object.assign(r, data, { updatedAt: now() }));
    return { count: hit.length };
  }
}

export class FakePrisma {
  private readonly models = new Map<string, Delegate>();
  model(name: string): Delegate {
    if (!this.models.has(name)) this.models.set(name, new Delegate(name, this));
    return this.models.get(name)!;
  }
  user = this.model('user');
  session = this.model('session');
  authToken = this.model('authToken');
  subscriberProfile = this.model('subscriberProfile');
  consentRecord = this.model('consentRecord');
  creatorAccount = this.model('creatorAccount');
  creatorProfile = this.model('creatorProfile');
  studio = this.model('studio');
  studioMember = this.model('studioMember');
  creatorStudioRelationship = this.model('creatorStudioRelationship');
  privateIdentity = this.model('privateIdentity');
  verificationRecord = this.model('verificationRecord');
  content = this.model('content');
  mediaAsset = this.model('mediaAsset');
  uploadSession = this.model('uploadSession');
  contentAccessRule = this.model('contentAccessRule');
  entitlement = this.model('entitlement');
  follow = this.model('follow');
  membershipTier = this.model('membershipTier');
  subscription = this.model('subscription');
  purchase = this.model('purchase');
  payment = this.model('payment');
  ledgerAccount = this.model('ledgerAccount');
  ledgerTransaction = this.model('ledgerTransaction');
  ledgerEntry = this.model('ledgerEntry');
  payout = this.model('payout');
  payoutDestination = this.model('payoutDestination');
  refund = this.model('refund');
  policySetting: { findMany: (...a: any[]) => Promise<Row[]> } = { findMany: async () => [] as Row[] };
  $queryRaw = async () => [{ '?column?': 1 }];
  $executeRaw = async () => 0;
  /** Runs fn against this fake; if it throws, every row change is rolled back (like a real DB transaction). Not concurrent-safe, which the real DB handles with locks. */
  async $transaction<T>(fn: (tx: FakePrisma) => Promise<T>): Promise<T> {
    const snap = [...this.models.entries()].map(([k, d]) => [k, d.rows.map((r) => ({ ...r }))] as const);
    try {
      return await fn(this);
    } catch (e) {
      for (const [k, rows] of snap) this.models.get(k)!.rows = rows;
      throw e;
    }
  }
  $connect = async () => undefined;
  $disconnect = async () => undefined;
}
