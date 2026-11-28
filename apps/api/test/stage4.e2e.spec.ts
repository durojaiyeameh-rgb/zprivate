import 'reflect-metadata';
import { randomBytes } from 'crypto';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/db';
process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.MEDIA_URL_SIGNING_SECRET = 'y'.repeat(40);
process.env.DATA_ENCRYPTION_KEYS = `1:${randomBytes(32).toString('base64')}`;
process.env.BLIND_INDEX_KEY = randomBytes(32).toString('base64');
process.env.PUBLIC_WEB_URL = 'http://localhost:3000';
process.env.TRUST_PROXY = 'true';
// Test-only gate and bank configuration. These are clearly fake values, not approvals and not a real account.
process.env.LIVE_TRANSACTIONS_ENABLED = 'true';
process.env.RESTRICTED_CONTENT_ENABLED = 'true';
process.env.PAYMENT_PROVIDER = 'bank_transfer';
process.env.PAYMENT_PROVIDER_APPROVAL_REF = 'TEST-ONLY-NOT-A-REAL-APPROVAL';
process.env.LEGAL_APPROVAL_REF = 'TEST-ONLY-NOT-A-REAL-APPROVAL';
process.env.BANK_TRANSFER_BANK_NAME = 'TEST BANK';
process.env.BANK_TRANSFER_ACCOUNT_NAME = 'TEST ACCOUNT NAME';
process.env.BANK_TRANSFER_ACCOUNT_NUMBER = '0000000000';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.factory';
import { AppModule } from '../src/app.module';
import { EncryptionService } from '../src/common/crypto/encryption.service';
import { hashPassword } from '../src/common/crypto/password';
import { APP_CONFIG } from '../src/config/config.module';
import { AuditService } from '../src/modules/audit/audit.service';
import { newTotpSecret, totp } from '../src/modules/auth/totp';
import { BillingService, addMonths } from '../src/modules/billing/billing.service';
import { MemoryStorage, OBJECT_STORAGE } from '../src/modules/media/storage';
import { ActivationGateService } from '../src/modules/policy/activation-gate.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { REDIS } from '../src/modules/redis/redis.module';
import { FakePrisma } from './support/fake-prisma';

const PW = 'copper-lantern-harmattan-42';
let ip = 10;
const nextIp = () => `10.4.${Math.floor(ip / 250)}.${ip++ % 250}`;
let ref = 0;
const bankRef = () => `BANKREF${String(++ref).padStart(6, '0')}`;
const NAIRA = (n: number) => n * 100;

describe('Stage 4 — tiers, manual bank-transfer billing, ledger, refunds, payouts', () => {
  let app: INestApplication;
  let db: FakePrisma;
  const audit: Array<Record<string, any>> = [];

  class Client {
    cookie = ''; csrf = ''; ip = nextIp(); userId = '';
    req(method: 'get' | 'post' | 'put', path: string) {
      let r = request(app.getHttpServer())[method](`/api/v1${path}`).set('x-forwarded-for', this.ip);
      if (this.cookie) r = r.set('Cookie', this.cookie);
      if (this.csrf && method !== 'get') r = r.set('x-csrf-token', this.csrf);
      return r;
    }
    get = (p: string) => this.req('get', p);
    post = (p: string, b: object = {}) => this.req('post', p).send(b);
    put = (p: string, b: object = {}) => this.req('put', p).send(b);
    async login(email: string) {
      const res = await this.post('/auth/login', { email, password: PW });
      this.cookie = (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
      this.csrf = res.body.csrfToken;
    }
  }

  async function makeUser(email: string, roles: string[], opts: { ageAssured?: boolean; mfa?: boolean } = {}): Promise<Client> {
    const u = await db.user.create({ data: { email, passwordHash: await hashPassword(PW), roles, status: 'ACTIVE', emailVerifiedAt: new Date(), ...(opts.mfa ? { mfaEnabled: true, settings: { mfaLastStep: 0 } } : {}) } });
    await db.subscriberProfile.create({ data: { userId: u.id, displayName: email.split('@')[0], ...(opts.ageAssured === false ? {} : { ageAssuredAt: new Date(), ageAssuranceMethod: 'SELF_DECLARATION' }) } });
    const c = new Client(); c.userId = u.id;
    if (opts.mfa) {
      const secret = newTotpSecret();
      await db.user.update({ where: { id: u.id }, data: { mfaSecretEnc: app.get(EncryptionService, { strict: false }).encrypt(secret, `users.mfaSecretEnc:${u.id}`) } });
      await c.login(email);
      await c.post('/auth/mfa/verify', { code: totp(secret, Date.now()) }).expect(200);
    } else await c.login(email);
    return c;
  }
  const finance = (email: string) => makeUser(email, ['FINANCE_ADMIN'], { mfa: true });
  async function makeCreator(email: string, username: string) {
    const c = await makeUser(email, ['SUBSCRIBER', 'INDIVIDUAL_CREATOR']);
    const acct = await db.creatorAccount.create({ data: { userId: c.userId, status: 'APPROVED', approvedAt: new Date() } });
    await db.creatorProfile.create({ data: { creatorAccountId: acct.id, username, displayName: username } });
    return { c, accountId: acct.id };
  }
  const tier = async (c: Client, body: Record<string, any>) => (await c.post('/studio/tiers', body).expect(200)).body;
  const textPost = async (accountId: string, authorId: string, rules: any[], price?: number) => {
    const c = await db.content.create({ data: { creatorAccountId: accountId, authoredByUserId: authorId, type: 'TEXT', title: 'Post', body: 'paid words', classification: 'GENERAL', status: 'PUBLISHED', publishedAt: new Date(), rightsComplete: true, ...(price ? { priceKobo: BigInt(price) } : {}) } });
    for (const r of rules) await db.contentAccessRule.create({ data: { contentId: c.id, ...r } });
    return c.id as string;
  };
  const sub = async (c: Client, tierId: string, interval = 'MONTHLY') => (await c.post('/billing/subscriptions', { tierId, interval }).expect(200)).body;
  const confirm = (f: Client, paymentId: string, amountKobo: number, reference = bankRef()) => f.post(`/admin/finance/payments/${paymentId}/confirm`, { bankReference: reference, receivedKobo: amountKobo });
  const balances = async (f: Client) => {
    const l = (await f.get('/admin/finance/ledger').expect(200)).body;
    const get = (code: string) => l.accounts.find((a: any) => a.code === code)?.balanceKobo ?? 0;
    return { ledger: l, get };
  };

  let fin1: Client, fin2: Client, ada: Client, adaAcct: string, basic: any, plus: any, bola: Client;

  beforeAll(async () => {
    db = new FakePrisma();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(REDIS).useValue({ status: 'ready', ping: async () => 'PONG', connect: async () => undefined, disconnect: () => undefined })
      .overrideProvider(OBJECT_STORAGE).useValue(new MemoryStorage())
      .overrideProvider(AuditService).useValue({ record: async (r: any) => { audit.push(r); } })
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app, app.get(APP_CONFIG));
    await app.init();
    fin1 = await finance('fin1@example.test');
    fin2 = await finance('fin2@example.test');
    ({ c: ada, accountId: adaAcct } = await makeCreator('ada4@example.test', 'ada_four'));
    ({ c: bola } = await makeCreator('bola4@example.test', 'bola_four'));
    basic = await tier(ada, { name: 'Basic', rank: 1, monthlyPriceKobo: NAIRA(5_000), annualPriceKobo: NAIRA(50_000) });
    plus = await tier(ada, { name: 'Plus', rank: 2, monthlyPriceKobo: NAIRA(12_000) });
  });
  afterAll(async () => app.close());

  describe('tiers', () => {
    it('only approved creators manage tiers; validation, duplicates and limits hold', async () => {
      const sub0 = await makeUser('plain4@example.test', ['SUBSCRIBER']);
      expect((await sub0.post('/studio/tiers', { name: 'X', rank: 1, monthlyPriceKobo: NAIRA(1000) })).status).toBe(403);
      expect((await ada.post('/studio/tiers', { name: 'Cheap', rank: 1, monthlyPriceKobo: 100 })).status).toBe(400); // below ₦500
      expect((await ada.post('/studio/tiers', { name: 'Basic', rank: 3, monthlyPriceKobo: NAIRA(1000) })).body.error.code).toBe('TIER_NAME_TAKEN');
      for (const n of ['T3', 'T4', 'T5']) await tier(ada, { name: n, rank: 3, monthlyPriceKobo: NAIRA(1000) });
      expect((await ada.post('/studio/tiers', { name: 'T6', rank: 4, monthlyPriceKobo: NAIRA(1000) })).body.error.code).toBe('TIER_LIMIT');
      for (const t of (await ada.get('/studio/tiers').expect(200)).body.filter((t: any) => ['T3', 'T4', 'T5'].includes(t.name))) await ada.put(`/studio/tiers/${t.id}`, { isActive: false }).expect(200);
      const pub = (await new Client().get('/creators/ada_four/tiers').expect(200)).body;
      expect(pub.map((t: any) => t.name)).toEqual(['Basic', 'Plus']);
    });
  });

  describe('subscribing and finance confirmation', () => {
    it('gives bank instructions, grants nothing until finance confirms, and is idempotent', async () => {
      const post = await textPost(adaAcct, ada.userId, [{ kind: 'TIER', tierId: basic.id }]);
      const chidi = await makeUser('chidi4@example.test', ['SUBSCRIBER']);
      const noAge = await makeUser('noage4@example.test', ['SUBSCRIBER'], { ageAssured: false });
      expect((await noAge.post('/billing/subscriptions', { tierId: basic.id, interval: 'MONTHLY' })).body.error.code).toBe('AGE_ASSURANCE_REQUIRED');
      expect((await ada.post('/billing/subscriptions', { tierId: basic.id, interval: 'MONTHLY' })).body.error.code).toBe('OWN_TIER');
      expect((await chidi.post('/billing/subscriptions', { tierId: plus.id, interval: 'ANNUAL' })).body.error.code).toBe('INTERVAL_UNAVAILABLE');

      const i1 = await sub(chidi, basic.id);
      expect(i1).toMatchObject({ amountKobo: NAIRA(5_000), status: 'INITIATED', bank: { accountNumber: '0000000000' } });
      expect(i1.reference).toMatch(/^ZG-[2-9A-HJKMNP-Z]{8}$/);
      expect((await sub(chidi, basic.id)).reference).toBe(i1.reference); // same request, same reference
      expect((await chidi.get(`/content/${post}`).expect(200)).body.access).toBe('LOCKED'); // paying is not the same as having paid

      expect((await chidi.post(`/admin/finance/payments/${i1.paymentId}/confirm`, { bankReference: 'SELFCONFIRM1', receivedKobo: i1.amountKobo })).status).toBe(403);
      expect((await ada.get('/admin/finance/payments/pending')).status).toBe(403);
      expect((await chidi.post(`/billing/payments/${i1.paymentId}/sent`).expect(200)).body.status).toBe('PENDING');
      expect((await fin1.get('/admin/finance/payments/pending').expect(200)).body.map((p: any) => p.reference)).toContain(i1.reference);
    });

    it('confirms only an exact amount, once, with a unique bank reference; then grants access and posts a balanced ledger', async () => {
      const post = await textPost(adaAcct, ada.userId, [{ kind: 'TIER', tierId: basic.id }]);
      const dayo = await makeUser('dayo4@example.test', ['SUBSCRIBER']);
      const i = await sub(dayo, basic.id);
      const m = await confirm(fin1, i.paymentId, i.amountKobo - 1);
      expect(m.status).toBe(409); expect(m.body.error.code).toBe('AMOUNT_MISMATCH');
      expect((await dayo.get(`/content/${post}`).expect(200)).body.access).toBe('LOCKED');

      const before = await balances(fin1);
      const ok = await confirm(fin1, i.paymentId, i.amountKobo, 'UNIQUEREF001').expect(200);
      expect(ok.body.status).toBe('SUCCEEDED');
      expect((await dayo.get(`/content/${post}`).expect(200)).body).toMatchObject({ access: 'GRANTED', body: 'paid words' });
      expect((await confirm(fin1, i.paymentId, i.amountKobo)).body.error.code).toBe('INVALID_STATE'); // not twice

      const after = await balances(fin1);
      expect(after.get('PLATFORM_BANK') - before.get('PLATFORM_BANK')).toBe(NAIRA(5_000));
      expect(after.get('PLATFORM_COMMISSION_REVENUE') - before.get('PLATFORM_COMMISSION_REVENUE')).toBe(NAIRA(750)); // 15%
      expect(after.get(`CREATOR:${adaAcct}:PAYABLE`) - before.get(`CREATOR:${adaAcct}:PAYABLE`)).toBe(NAIRA(4_250));
      expect(after.ledger.balanced).toBe(true);

      const subs = (await dayo.get('/billing/subscriptions').expect(200)).body;
      expect(subs[0]).toMatchObject({ status: 'ACTIVE', tier: 'Basic', priceKobo: NAIRA(5_000) });
      expect(db.follow.rows.some((f) => f.followerId === dayo.userId && f.creatorAccountId === adaAcct)).toBe(true);

      // one bank credit can never confirm two payments
      const ebere = await makeUser('ebere4@example.test', ['SUBSCRIBER']);
      const i2 = await sub(ebere, basic.id);
      expect((await confirm(fin1, i2.paymentId, i2.amountKobo, 'UNIQUEREF001')).body.error.code).toBe('BANK_REFERENCE_USED');
      expect((await ebere.get('/billing/subscriptions').expect(200)).body[0].status).toBe('INCOMPLETE'); // rolled back cleanly
      expect((await balances(fin1)).ledger.balanced).toBe(true);
      expect(audit.some((a) => a.action === 'payment.confirmed' && a.metadata?.bankReference === 'UNIQUEREF001')).toBe(true);
    });

    it('a finance officer cannot confirm or reject their own payment', async () => {
      const dual = await makeUser('dual4@example.test', ['SUBSCRIBER', 'FINANCE_ADMIN'], { mfa: true });
      const i = await sub(dual, basic.id);
      expect((await confirm(dual, i.paymentId, i.amountKobo)).body.error.code).toBe('SELF_DEALING');
      expect((await dual.post(`/admin/finance/payments/${i.paymentId}/reject`, { reason: 'cleaning up' })).body.error.code).toBe('SELF_DEALING');
    });

    it('finance can reject a payment that never arrived; the subscriber sees why and access is never granted', async () => {
      const post = await textPost(adaAcct, ada.userId, [{ kind: 'TIER', tierId: basic.id }]);
      const funmi = await makeUser('funmi4@example.test', ['SUBSCRIBER']);
      const i = await sub(funmi, basic.id);
      await fin2.post(`/admin/finance/payments/${i.paymentId}/reject`, { reason: 'No matching credit found' }).expect(200);
      expect((await funmi.get('/billing/payments').expect(200)).body[0]).toMatchObject({ status: 'FAILED', failureReason: 'No matching credit found' });
      expect((await confirm(fin1, i.paymentId, i.amountKobo)).body.error.code).toBe('INVALID_STATE');
      expect((await funmi.get(`/content/${post}`).expect(200)).body.access).toBe('LOCKED');
    });

    it('a closed activation gate stops new charges but not recording money already received', async () => {
      const gates = app.get(ActivationGateService);
      const tunde = await makeUser('tunde4@example.test', ['SUBSCRIBER']);
      const i = await sub(tunde, basic.id);
      db.policySetting.findMany = async () => [{ key: 'gates.live_transactions', value: false }];
      gates.invalidate();
      expect((await tunde.post('/billing/subscriptions', { tierId: plus.id, interval: 'MONTHLY' })).body.error.code).toBe('ACTIVATION_GATE_CLOSED');
      expect((await tunde.post('/billing/purchases', { contentId: '00000000-0000-4000-8000-000000000000' })).body.error.code).toBe('ACTIVATION_GATE_CLOSED');
      await confirm(fin1, i.paymentId, i.amountKobo).expect(200);
      db.policySetting.findMany = async () => [];
      gates.invalidate();
    });
  });

  describe('access, renewal, cancellation, expiry', () => {
    it('higher tiers include lower tiers of the same creator, not the reverse', async () => {
      const basicPost = await textPost(adaAcct, ada.userId, [{ kind: 'TIER', tierId: basic.id }]);
      const plusPost = await textPost(adaAcct, ada.userId, [{ kind: 'TIER', tierId: plus.id }]);
      const gift = await makeUser('gift4@example.test', ['SUBSCRIBER']);
      const i = await sub(gift, plus.id);
      await confirm(fin1, i.paymentId, i.amountKobo).expect(200);
      expect((await gift.get(`/content/${basicPost}`).expect(200)).body.access).toBe('GRANTED');
      expect((await gift.get(`/content/${plusPost}`).expect(200)).body.access).toBe('GRANTED');
      const lower = await makeUser('lower4@example.test', ['SUBSCRIBER']);
      const j = await sub(lower, basic.id);
      await confirm(fin1, j.paymentId, j.amountKobo).expect(200);
      expect((await lower.get(`/content/${plusPost}`).expect(200)).body.access).toBe('LOCKED');
      // another creator's tier rank does not leak across creators
      const { accountId: bolaAcct } = await makeCreator('bola4b@example.test', 'bola_four_b');
      const bolaTier = await db.membershipTier.create({ data: { creatorAccountId: bolaAcct, name: 'Low', rank: 1, monthlyPriceKobo: BigInt(NAIRA(1_000)) } });
      const bolaPost = await textPost(bolaAcct, ada.userId, [{ kind: 'TIER', tierId: bolaTier.id }]);
      expect((await gift.get(`/content/${bolaPost}`).expect(200)).body.access).toBe('LOCKED');
    });

    it('renews from the end of the paid period, honours cancel-at-period-end, and expires on time', async () => {
      const post = await textPost(adaAcct, ada.userId, [{ kind: 'TIER', tierId: basic.id }]);
      const hauwa = await makeUser('hauwa4@example.test', ['SUBSCRIBER']);
      const i = await sub(hauwa, basic.id);
      await confirm(fin1, i.paymentId, i.amountKobo).expect(200);
      const s1 = db.subscription.rows.find((s) => s.subscriberId === hauwa.userId)!;
      const firstEnd: Date = s1.currentPeriodEnd;
      expect(Math.abs(firstEnd.getTime() - addMonths(new Date(), 1).getTime())).toBeLessThan(5_000);

      const r = (await hauwa.post(`/billing/subscriptions/${s1.id}/renew`).expect(200)).body;
      expect((await hauwa.post(`/billing/subscriptions/${s1.id}/renew`).expect(200)).body.reference).toBe(r.reference);
      await confirm(fin1, r.paymentId, r.amountKobo).expect(200);
      expect(Math.abs(db.subscription.rows.find((s) => s.id === s1.id)!.currentPeriodEnd.getTime() - addMonths(firstEnd, 1).getTime())).toBeLessThan(1_000); // early renewal wastes nothing

      const c = (await hauwa.post(`/billing/subscriptions/${s1.id}/cancel`).expect(200)).body;
      expect(c).toMatchObject({ status: 'ACTIVE', cancelAtPeriodEnd: true });
      expect((await hauwa.get(`/content/${post}`).expect(200)).body.access).toBe('GRANTED'); // paid-for time is honoured

      const row = db.subscription.rows.find((s) => s.id === s1.id)!;
      row.currentPeriodEnd = new Date(Date.now() - 1000);
      db.entitlement.rows.filter((e) => e.subscriptionId === s1.id).forEach((e) => (e.validUntil = row.currentPeriodEnd));
      expect((await hauwa.get('/billing/subscriptions').expect(200)).body[0].status).toBe('EXPIRED'); // right even before the sweep
      expect((await hauwa.get(`/content/${post}`).expect(200)).body.access).toBe('LOCKED');
      expect(await app.get(BillingService).sweepExpired()).toBeGreaterThanOrEqual(1);
      expect(db.subscription.rows.find((s) => s.id === s1.id)!.status).toBe('CANCELLED');
    });

    it('addMonths clamps to month end', () => {
      expect(addMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
      expect(addMonths(new Date('2028-01-31T10:00:00Z'), 1).toISOString()).toBe('2028-02-29T10:00:00.000Z');
      expect(addMonths(new Date('2026-11-30T10:00:00Z'), 12).toISOString()).toBe('2027-11-30T10:00:00.000Z');
    });
  });

  describe('one-off purchases and refunds', () => {
    it('buys a priced item, rejects duplicates/own items, and a full refund revokes access and reverses the ledger exactly', async () => {
      const odd = 123_457; // ₦1,234.57 — forces rounding
      const item = await textPost(adaAcct, ada.userId, [{ kind: 'PURCHASE' }], odd);
      const kemi = await makeUser('kemi4@example.test', ['SUBSCRIBER']);
      expect((await ada.post('/billing/purchases', { contentId: item })).body.error.code).toBe('OWN_CONTENT');
      expect((await kemi.get(`/content/${item}`).expect(200)).body).toMatchObject({ access: 'LOCKED', unlock: { priceKobo: odd } });
      const i = (await kemi.post('/billing/purchases', { contentId: item }).expect(200)).body;
      expect(i.amountKobo).toBe(odd);
      const before = await balances(fin1);
      await confirm(fin1, i.paymentId, odd).expect(200);
      expect((await kemi.get(`/content/${item}`).expect(200)).body.access).toBe('GRANTED');
      expect((await kemi.post('/billing/purchases', { contentId: item })).body.error.code).toBe('ALREADY_OWNED');
      const mid = await balances(fin1);
      expect(mid.get('PLATFORM_COMMISSION_REVENUE') - before.get('PLATFORM_COMMISSION_REVENUE')).toBe(18_518); // floor(15%)
      expect(mid.get(`CREATOR:${adaAcct}:PAYABLE`) - before.get(`CREATOR:${adaAcct}:PAYABLE`)).toBe(odd - 18_518);

      expect((await fin1.post(`/admin/finance/payments/${i.paymentId}/refund`, { amountKobo: odd + 1, reason: 'too much', bankReference: bankRef() })).body.error.code).toBe('REFUND_TOO_LARGE');
      expect((await kemi.post(`/admin/finance/payments/${i.paymentId}/refund`, { amountKobo: 100, reason: 'give me money', bankReference: bankRef() })).status).toBe(403);
      await fin2.post(`/admin/finance/payments/${i.paymentId}/refund`, { amountKobo: odd, reason: 'Item not as described', bankReference: bankRef() }).expect(200);
      expect((await kemi.get(`/content/${item}`).expect(200)).body.access).toBe('LOCKED');
      const end = await balances(fin1);
      for (const code of ['PLATFORM_BANK', 'PLATFORM_COMMISSION_REVENUE', `CREATOR:${adaAcct}:PAYABLE`]) expect(end.get(code)).toBe(before.get(code)); // net zero
      expect(end.ledger.balanced).toBe(true);
      expect((await fin1.post(`/admin/finance/payments/${i.paymentId}/refund`, { amountKobo: 1, reason: 'again?', bankReference: bankRef() })).body.error.code).toBe('INVALID_STATE');
    });

    it('a partial refund reverses pro rata and keeps access', async () => {
      const item = await textPost(adaAcct, ada.userId, [{ kind: 'PURCHASE' }], NAIRA(2_000));
      const lola = await makeUser('lola4@example.test', ['SUBSCRIBER']);
      const i = (await lola.post('/billing/purchases', { contentId: item }).expect(200)).body;
      await confirm(fin1, i.paymentId, NAIRA(2_000)).expect(200);
      const before = await balances(fin1);
      const r = (await fin1.post(`/admin/finance/payments/${i.paymentId}/refund`, { amountKobo: NAIRA(500), reason: 'Goodwill', bankReference: bankRef() }).expect(200)).body;
      expect(r.status).toBe('PARTIALLY_REFUNDED');
      const after = await balances(fin1);
      expect(before.get('PLATFORM_BANK') - after.get('PLATFORM_BANK')).toBe(NAIRA(500));
      expect(before.get('PLATFORM_COMMISSION_REVENUE') - after.get('PLATFORM_COMMISSION_REVENUE')).toBe(NAIRA(75));
      expect(before.get(`CREATOR:${adaAcct}:PAYABLE`) - after.get(`CREATOR:${adaAcct}:PAYABLE`)).toBe(NAIRA(425));
      expect((await lola.get(`/content/${item}`).expect(200)).body.access).toBe('GRANTED');
      expect(after.ledger.balanced).toBe(true);
    });
  });

  describe('studio revenue share', () => {
    it('splits the creator share with an ACTIVE studio and leaves the platform commission untouched', async () => {
      const { c: zara, accountId: zaraAcct } = await makeCreator('zara4@example.test', 'zara_four');
      const owner = await makeUser('studio4@example.test', ['SUBSCRIBER', 'STUDIO']);
      const studio = await db.studio.create({ data: { name: 'Lagos Lights', slug: 'lagos-lights', status: 'ACTIVE' } });
      await db.studioMember.create({ data: { studioId: studio.id, userId: owner.userId, role: 'OWNER' } });
      await db.creatorStudioRelationship.create({ data: { studioId: studio.id, creatorAccountId: zaraAcct, status: 'ACTIVE', studioShareBps: 2000 } });
      const t = await tier(zara, { name: 'Gold', rank: 1, monthlyPriceKobo: NAIRA(10_000) });
      const buyer = await makeUser('buyer4@example.test', ['SUBSCRIBER']);
      const i = await sub(buyer, t.id);
      const before = await balances(fin1);
      await confirm(fin1, i.paymentId, i.amountKobo).expect(200);
      const after = await balances(fin1);
      expect(after.get('PLATFORM_COMMISSION_REVENUE') - before.get('PLATFORM_COMMISSION_REVENUE')).toBe(NAIRA(1_500));
      expect(after.get(`STUDIO:${studio.id}:PAYABLE`)).toBe(NAIRA(1_700)); // 20% of the ₦8,500 net
      expect(after.get(`CREATOR:${zaraAcct}:PAYABLE`)).toBe(NAIRA(6_800));
      expect((await owner.get(`/studios/${studio.id}/earnings`).expect(200)).body.payableKobo).toBe(NAIRA(1_700));
      expect((await zara.get(`/studios/${studio.id}/earnings`)).status).toBe(403);
      expect((await buyer.get(`/studios/${studio.id}/earnings`)).status).toBe(403);
      expect(after.ledger.balanced).toBe(true);
    });
  });

  describe('payouts', () => {
    let cora: Client, coraAcct: string, destId: string;
    beforeAll(async () => {
      ({ c: cora, accountId: coraAcct } = await makeCreator('cora4@example.test', 'cora_four'));
      const big = await tier(cora, { name: 'Elite', rank: 1, monthlyPriceKobo: NAIRA(200_000) });
      for (const e of ['p1', 'p2']) { const s = await makeUser(`${e}@example.test`, ['SUBSCRIBER']); const i = await sub(s, big.id); await confirm(fin1, i.paymentId, i.amountKobo).expect(200); }
    });

    it('reports earnings; enforces the ₦100,000 minimum; needs a verified account; never exceeds the available balance', async () => {
      const e = (await cora.get('/studio/earnings').expect(200)).body;
      expect(e).toMatchObject({ payableKobo: NAIRA(340_000), availableKobo: NAIRA(340_000), minimumPayoutKobo: NAIRA(100_000), canRequest: true });
      const d = (await cora.post('/studio/payout-destinations', { bankCode: '090267', accountNumber: '0123456789', accountName: 'Cora Test' }).expect(200)).body;
      destId = d.id;
      expect(d).toMatchObject({ accountNumberMasked: '******6789', isVerified: false });
      expect(JSON.stringify(db.payoutDestination.rows)).not.toContain('0123456789'); // encrypted at rest
      expect(JSON.stringify(db.payoutDestination.rows)).not.toContain('Cora Test');
      expect((await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(150_000) })).body.error.code).toBe('DESTINATION_UNVERIFIED');
      expect((await cora.post(`/admin/finance/payout-destinations/${destId}/verify`, { accountNameConfirmed: true })).status).toBe(403);
      await fin1.post(`/admin/finance/payout-destinations/${destId}/verify`, { accountNameConfirmed: true }).expect(200);
      expect((await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(99_999) })).body.error.code).toBe('BELOW_MINIMUM');
      expect((await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(340_001) })).body.error.code).toBe('INSUFFICIENT_BALANCE');
    });

    it('reserves funds on request, is idempotent, and a second request cannot double-spend the balance', async () => {
      const key = 'idem-key-0000000001';
      const p1 = (await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(200_000), idempotencyKey: key }).expect(200)).body;
      expect((await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(200_000), idempotencyKey: key }).expect(200)).body.id).toBe(p1.id);
      expect(db.payout.rows.filter((p) => p.ownerId === coraAcct)).toHaveLength(1);
      expect((await cora.get('/studio/earnings').expect(200)).body).toMatchObject({ reservedKobo: NAIRA(200_000), availableKobo: NAIRA(140_000) });
      expect((await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(200_000) })).body.error.code).toBe('INSUFFICIENT_BALANCE');
      // cancelling releases the reservation
      await cora.post(`/studio/payouts/${p1.id}/cancel`).expect(200);
      expect((await cora.get('/studio/earnings').expect(200)).body.availableKobo).toBe(NAIRA(340_000));
    });

    it('runs request → approve → bank details → paid, posts the ledger only at payment, and cannot be paid twice', async () => {
      const p = (await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(150_000) }).expect(200)).body;
      expect((await cora.post(`/admin/finance/payouts/${p.id}/approve`)).status).toBe(403);
      expect((await fin1.get(`/admin/finance/payouts/${p.id}/transfer-details`)).body.error.code).toBe('INVALID_STATE'); // not before approval
      expect((await fin1.get('/admin/finance/payouts').expect(200)).body.map((x: any) => x.id)).toContain(p.id);
      await fin1.post(`/admin/finance/payouts/${p.id}/approve`).expect(200);
      expect((await fin1.post(`/admin/finance/payouts/${p.id}/approve`)).body.error.code).toBe('INVALID_STATE');

      const beforePaid = await balances(fin1);
      const d = (await fin2.get(`/admin/finance/payouts/${p.id}/transfer-details`).expect(200)).body;
      expect(d).toMatchObject({ accountNumber: '0123456789', accountName: 'Cora Test', amountKobo: NAIRA(150_000) });
      expect(audit.some((a) => a.action === 'payout.destination_viewed' && a.resourceId === p.id)).toBe(true);
      await fin2.post(`/admin/finance/payouts/${p.id}/paid`, { bankReference: bankRef() }).expect(200);
      expect((await fin2.post(`/admin/finance/payouts/${p.id}/paid`, { bankReference: bankRef() })).body.error.code).toBe('INVALID_STATE');

      const afterPaid = await balances(fin1);
      expect(beforePaid.get(`CREATOR:${coraAcct}:PAYABLE`) - afterPaid.get(`CREATOR:${coraAcct}:PAYABLE`)).toBe(NAIRA(150_000));
      expect(beforePaid.get('PLATFORM_BANK') - afterPaid.get('PLATFORM_BANK')).toBe(NAIRA(150_000));
      expect(afterPaid.ledger.balanced).toBe(true);
      expect((await cora.get('/studio/earnings').expect(200)).body).toMatchObject({ payableKobo: NAIRA(190_000), reservedKobo: 0 });
      expect((await cora.get('/studio/payouts').expect(200)).body[0]).toMatchObject({ status: 'PAID' });
    });

    it('a failed transfer releases the reservation without touching the ledger; a rejection needs a reason', async () => {
      const p = (await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(100_000) }).expect(200)).body;
      await fin1.post(`/admin/finance/payouts/${p.id}/approve`).expect(200);
      const before = await balances(fin1);
      await fin2.post(`/admin/finance/payouts/${p.id}/failed`, { reason: 'Bank returned the transfer' }).expect(200);
      expect((await balances(fin1)).get(`CREATOR:${coraAcct}:PAYABLE`)).toBe(before.get(`CREATOR:${coraAcct}:PAYABLE`));
      expect((await cora.get('/studio/earnings').expect(200)).body.reservedKobo).toBe(0);
      const p2 = (await cora.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(100_000) }).expect(200)).body;
      expect((await fin1.post(`/admin/finance/payouts/${p2.id}/reject`, { reason: '' })).status).toBe(400);
      await fin1.post(`/admin/finance/payouts/${p2.id}/reject`, { reason: 'Account name does not match' }).expect(200);
    });

    it('a creator cannot touch another creator’s bank accounts or payouts', async () => {
      const intruder = bola;
      expect((await intruder.post('/studio/payouts', { destinationId: destId, amountKobo: NAIRA(100_000) })).status).toBe(404);
      expect((await intruder.post(`/studio/payout-destinations/${destId}/remove`)).status).toBe(404);
      expect((await intruder.get('/studio/payout-destinations').expect(200)).body).toEqual([]);
    });
  });

  it('the whole ledger is balanced after every flow above', async () => {
    const { ledger } = await balances(fin1);
    expect(ledger.balanced).toBe(true);
    expect(ledger.totalDebitKobo).toBeGreaterThan(0);
  });
});
