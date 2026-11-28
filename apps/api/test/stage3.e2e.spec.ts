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
process.env.MEDIA_SCAN_MODE = 'skip'; // dev path; the fail-closed path is asserted below by un-readying an asset
process.env.MAX_UPLOAD_BYTES = '200000';
// Test-only gate config: the production default is closed and needs a real approval reference.
process.env.RESTRICTED_CONTENT_ENABLED = 'true';
process.env.EXPLICIT_CONTENT_ENABLED = 'true';
process.env.LEGAL_APPROVAL_REF = 'TEST-ONLY-NOT-A-REAL-APPROVAL';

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
import { OBJECT_STORAGE } from '../src/modules/media/storage';
import { MemoryStorage } from '../src/modules/media/storage';
import { ActivationGateService } from '../src/modules/policy/activation-gate.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { REDIS } from '../src/modules/redis/redis.module';
import { FakePrisma } from './support/fake-prisma';

const PW = 'copper-lantern-harmattan-42';
let ip = 10;
const nextIp = () => `10.2.${Math.floor(ip / 250)}.${ip++ % 250}`;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF-test-image-bytes-1234567890')]);

describe('Stage 3 — uploads, publishing, moderation, entitlement-checked delivery', () => {
  let app: INestApplication;
  let db: FakePrisma;
  let storage: MemoryStorage;
  const audit: Array<Record<string, any>> = [];

  class Client {
    cookie = ''; csrf = ''; ip = nextIp(); userId = '';
    req(method: 'get' | 'post' | 'put', path: string) {
      let r = request(app.getHttpServer())[method](path.startsWith('/api') ? path : `/api/v1${path}`).set('x-forwarded-for', this.ip);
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
      return res;
    }
  }

  async function makeUser(email: string, roles: string[], over: Record<string, any> = {}): Promise<Client> {
    const u = await db.user.create({ data: { email, passwordHash: await hashPassword(PW), roles, status: 'ACTIVE', emailVerifiedAt: new Date(), ...over } });
    await db.subscriberProfile.create({ data: { userId: u.id, displayName: email.split('@')[0], ageAssuredAt: new Date(), ageAssuranceMethod: 'SELF_DECLARATION' } });
    const c = new Client(); c.userId = u.id;
    if (!over.mfaEnabled) await c.login(email);
    return c;
  }
  async function makeCreator(email: string, username: string): Promise<{ c: Client; accountId: string }> {
    const c = await makeUser(email, ['SUBSCRIBER', 'INDIVIDUAL_CREATOR']);
    const acct = await db.creatorAccount.create({ data: { userId: c.userId, status: 'APPROVED', approvedAt: new Date() } });
    await db.creatorProfile.create({ data: { creatorAccountId: acct.id, username, displayName: username } });
    return { c, accountId: acct.id };
  }
  async function makeStaff(): Promise<Client> {
    const enc = app.get(EncryptionService, { strict: false });
    const secret = newTotpSecret();
    const c = await makeUser('staff3@example.test', ['SUPER_ADMIN'], { mfaEnabled: true, settings: { mfaLastStep: 0 } });
    await db.user.update({ where: { id: c.userId }, data: { mfaSecretEnc: enc.encrypt(secret, `users.mfaSecretEnc:${c.userId}`) } });
    await c.login('staff3@example.test');
    await c.post('/auth/mfa/verify', { code: totp(secret, Date.now()) }).expect(200);
    return c;
  }
  const upload = async (c: Client, bytes: Buffer, mimeType = 'image/jpeg', contentId?: string) => {
    const s = await c.post('/media/uploads', { mimeType, sizeBytes: bytes.length, ...(contentId ? { contentId } : {}) });
    if (s.status !== 200) return s;
    return c.req('put', `/media/uploads/${s.body.uploadId}`).set('Content-Type', mimeType).send(bytes);
  };
  const publish = async (creator: Client, staff: Client, body: Record<string, any>, rules: any[], priceKobo?: number) => {
    const c = await creator.post('/studio/content', body).expect(200);
    const id = c.body.id;
    if (body.type !== 'TEXT') {
      const up = await upload(creator, JPEG); expect(up.status).toBe(200);
      await creator.post(`/studio/content/${id}/media/${up.body.assetId}`).expect(200);
    }
    await creator.put(`/studio/content/${id}/access`, { rules, ...(priceKobo ? { priceKobo } : {}) }).expect(200);
    await creator.post(`/studio/content/${id}/rights`, { ownsRights: true, allParticipantsAdultAndConsented: true }).expect(200);
    await creator.post(`/studio/content/${id}/submit`).expect(200);
    await staff.post(`/admin/moderation/content/${id}/decide`, { decision: 'APPROVE' }).expect(200);
    return id as string;
  };

  let staff: Client, ada: Client, adaAccount: string;

  beforeAll(async () => {
    db = new FakePrisma();
    storage = new MemoryStorage();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(REDIS).useValue({ status: 'ready', ping: async () => 'PONG', connect: async () => undefined, disconnect: () => undefined })
      .overrideProvider(OBJECT_STORAGE).useValue(storage)
      .overrideProvider(AuditService).useValue({ record: async (r: any) => { audit.push(r); } })
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app, app.get(APP_CONFIG));
    await app.init();
    staff = await makeStaff();
    ({ c: ada, accountId: adaAccount } = await makeCreator('ada3@example.test', 'ada_three'));
  });
  afterAll(async () => app.close());

  describe('uploads', () => {
    it('only approved creators may upload; types, sizes and real bytes are verified', async () => {
      const sub = await makeUser('sub-up@example.test', ['SUBSCRIBER']);
      expect((await sub.post('/media/uploads', { mimeType: 'image/jpeg', sizeBytes: 10 })).status).toBe(403);
      expect((await ada.post('/media/uploads', { mimeType: 'application/x-msdownload', sizeBytes: 10 })).body.error.code).toBe('UNSUPPORTED_TYPE');
      expect((await ada.post('/media/uploads', { mimeType: 'image/jpeg', sizeBytes: 999_999_999 })).status).toBe(413);
      // declared JPEG, actually text → refused, nothing stored
      const before = storage.objects.size;
      expect((await upload(ada, Buffer.from('this is definitely not a jpeg image at all'))).body.error.code).toBe('CONTENT_MISMATCH');
      expect(storage.objects.size).toBe(before);
    });

    it('stores under an unguessable server-chosen key, records a hash, and each session works once', async () => {
      const s = await ada.post('/media/uploads', { mimeType: 'image/jpeg', sizeBytes: JPEG.length }).expect(200);
      const ok = await ada.req('put', `/media/uploads/${s.body.uploadId}`).set('Content-Type', 'image/jpeg').send(JPEG).expect(200);
      const asset = db.mediaAsset.rows.find((a) => a.id === ok.body.assetId)!;
      expect(asset.storageKey).toMatch(new RegExp(`^u/${adaAccount}/[0-9a-f]{36}\\.jpg$`));
      expect(asset.sha256).toHaveLength(64);
      expect(storage.objects.get(asset.storageKey)!.data.equals(JPEG)).toBe(true);
      expect((await ada.req('put', `/media/uploads/${s.body.uploadId}`).set('Content-Type', 'image/jpeg').send(JPEG)).status).toBe(409);
      const { c: bola } = await makeCreator('bola3@example.test', 'bola_three');
      const s2 = await ada.post('/media/uploads', { mimeType: 'image/jpeg', sizeBytes: JPEG.length }).expect(200);
      expect((await bola.req('put', `/media/uploads/${s2.body.uploadId}`).set('Content-Type', 'image/jpeg').send(JPEG)).status).toBe(404); // not their session
    });
  });

  describe('publishing workflow and moderation', () => {
    it('enforces rights declaration, access rules, ready media and a human decision; creators cannot approve themselves', async () => {
      const c = await ada.post('/studio/content', { type: 'PHOTO', title: 'Harmattan light', classification: 'GENERAL', tags: ['Lagos', 'lagos'] }).expect(200);
      const id = c.body.id;
      expect(c.body.tags).toEqual(['lagos']);
      expect((await ada.post(`/studio/content/${id}/submit`)).body.error.code).toBe('RIGHTS_REQUIRED');
      expect((await ada.post(`/studio/content/${id}/rights`, { ownsRights: true, allParticipantsAdultAndConsented: false })).body.error.code).toBe('DECLARATION_REQUIRED');
      await ada.post(`/studio/content/${id}/rights`, { ownsRights: true, allParticipantsAdultAndConsented: true }).expect(200);
      expect(db.consentRecord.rows.some((r) => r.kind === 'CONTENT_RIGHTS_DECLARATION' && r.contentId === id)).toBe(true);
      expect((await ada.post(`/studio/content/${id}/submit`)).body.error.code).toBe('RULES_REQUIRED');
      expect((await ada.put(`/studio/content/${id}/access`, { rules: [{ kind: 'PURCHASE' }] })).body.error.code).toBe('PRICE_REQUIRED');
      expect((await ada.put(`/studio/content/${id}/access`, { rules: [{ kind: 'TIER', tierId: '00000000-0000-4000-8000-000000000000' }] })).body.error.code).toBe('INVALID_TIER');
      await ada.put(`/studio/content/${id}/access`, { rules: [{ kind: 'FOLLOWERS' }] }).expect(200);
      expect((await ada.post(`/studio/content/${id}/submit`)).body.error.code).toBe('CONTENT_EMPTY');
      const up = await upload(ada, JPEG).then((r) => r.body.assetId);
      await ada.post(`/studio/content/${id}/media/${up}`).expect(200);

      // fail-closed: an asset that has not been cleared by a scanner blocks submission
      db.mediaAsset.rows.find((a) => a.id === up)!.processingStatus = 'UPLOADED';
      expect((await ada.post(`/studio/content/${id}/submit`)).body.error.code).toBe('MEDIA_NOT_READY');
      db.mediaAsset.rows.find((a) => a.id === up)!.processingStatus = 'READY';

      await ada.post(`/studio/content/${id}/submit`).expect(200);
      expect((await ada.put(`/studio/content/${id}`, { title: 'sneaky edit' })).body.error.code).toBe('NOT_EDITABLE');
      expect((await ada.post(`/admin/moderation/content/${id}/decide`, { decision: 'APPROVE' })).status).toBe(403); // no moderation permission
      expect((await staff.get('/admin/moderation/content').expect(200)).body.map((x: any) => x.id)).toContain(id);
      expect((await staff.post(`/admin/moderation/content/${id}/decide`, { decision: 'REJECT' })).body.error.code).toBe('REASON_REQUIRED');
      await staff.post(`/admin/moderation/content/${id}/decide`, { decision: 'REQUEST_CHANGES', reason: 'Please crop out the licence plate' }).expect(200);
      expect((await ada.get('/studio/content').expect(200)).body.find((x: any) => x.id === id).status).toBe('CHANGES_REQUESTED');
      await ada.put(`/studio/content/${id}`, { title: 'Harmattan light II' }).expect(200);
      await ada.post(`/studio/content/${id}/submit`).expect(200);
      await staff.post(`/admin/moderation/content/${id}/decide`, { decision: 'APPROVE' }).expect(200);
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['content.submitted', 'content.approve', 'content.request_changes']));
    });

    it('restricted content cannot carry a public preview; changing classification voids the rights declaration', async () => {
      const id = (await ada.post('/studio/content', { type: 'TEXT', title: 'After dark', body: 'text', classification: 'SENSUAL' }).expect(200)).body.id;
      expect((await ada.put(`/studio/content/${id}/access`, { rules: [{ kind: 'PUBLIC_PREVIEW' }] })).body.error.code).toBe('NO_PUBLIC_PREVIEW');
      await ada.post(`/studio/content/${id}/rights`, { ownsRights: true, allParticipantsAdultAndConsented: true }).expect(200);
      await ada.put(`/studio/content/${id}`, { classification: 'EXPLICIT' }).expect(200);
      expect(db.content.rows.find((c) => c.id === id)!.rightsComplete).toBe(false);
    });
  });

  describe('consumption: previews, entitlement-checked media, gates, age, takedown', () => {
    let preview: string, followers: string, tiered: string, adult: string, tierId: string;
    let follower: Client, stranger: Client, noAge: Client;

    beforeAll(async () => {
      preview = await publish(ada, staff, { type: 'TEXT', title: 'Free taster', body: 'Open to all', classification: 'GENERAL' }, [{ kind: 'PUBLIC_PREVIEW' }]);
      followers = await publish(ada, staff, { type: 'PHOTO', title: 'For followers', classification: 'GENERAL' }, [{ kind: 'FOLLOWERS' }]);
      const tier = await db.membershipTier.create({ data: { creatorAccountId: adaAccount, name: 'Inner circle', monthlyPriceKobo: BigInt(500_000) } });
      tierId = tier.id;
      tiered = await publish(ada, staff, { type: 'PHOTO', title: 'Inner circle only', classification: 'GENERAL' }, [{ kind: 'TIER', tierId }]);
      adult = await publish(ada, staff, { type: 'PHOTO', title: 'Adults only', classification: 'SENSUAL' }, [{ kind: 'FOLLOWERS' }]);
      follower = await makeUser('follower@example.test', ['SUBSCRIBER']);
      await db.follow.create({ data: { followerId: follower.userId, creatorAccountId: adaAccount } });
      stranger = await makeUser('stranger3@example.test', ['SUBSCRIBER']);
      noAge = await makeUser('noage@example.test', ['SUBSCRIBER']);
      await db.subscriberProfile.updateMany({ where: { userId: noAge.userId }, data: { ageAssuredAt: null } });
      await db.follow.create({ data: { followerId: noAge.userId, creatorAccountId: adaAccount } });
    });

    it('the public feed shows only published general previews, with no media and no internals', async () => {
      const feed = await new Client().get('/content/public').expect(200);
      expect(feed.body.map((x: any) => x.title)).toEqual(['Free taster']);
      expect(Object.keys(feed.body[0]).sort()).toEqual(['creator', 'id', 'publishedAt', 'title', 'type']);
    });

    it('logged-out visitors get previews but locked/age-gated items reveal nothing paid', async () => {
      const anon = new Client();
      expect((await anon.get(`/content/${preview}`).expect(200)).body).toMatchObject({ access: 'GRANTED', body: 'Open to all' });
      const locked = (await anon.get(`/content/${followers}`).expect(200)).body;
      expect(locked.access).toBe('LOCKED');
      expect(locked.media).toBeUndefined();
      expect(locked.body).toBeUndefined();
      expect((await anon.get(`/content/${adult}`).expect(200)).body.access).toBe('AGE_REQUIRED');
    });

    it('followers get signed, user-bound URLs; the bytes are delivered with private no-store headers', async () => {
      const v = (await follower.get(`/content/${followers}`).expect(200)).body;
      expect(v.access).toBe('GRANTED');
      const url = v.media[0].url as string;
      const res = await follower.get(url).expect(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.from(res.body).equals(JPEG)).toBe(true);
      expect((await stranger.get(`/content/${followers}`).expect(200)).body.access).toBe('LOCKED');
    });

    it('a leaked link is useless to anyone else, and tampering or lost entitlement stops delivery', async () => {
      const url = (await follower.get(`/content/${followers}`).expect(200)).body.media[0].url as string;
      expect((await stranger.get(url)).status).toBe(403); // bound to the follower's uid
      expect((await new Client().get(url)).status).toBe(401); // and requires a session
      expect((await follower.get(url.replace(/sig=[^&]+/, 'sig=AAAA'))).status).toBe(403);
      expect((await follower.get(url.replace(/exp=\d+/, `exp=${Math.floor(Date.now() / 1000) + 99999}`))).status).toBe(403);
      await db.follow.deleteMany({ where: { followerId: follower.userId } }); // unfollow after the link was minted
      expect((await follower.get(url)).status).toBe(404); // access re-checked at delivery time
      await db.follow.create({ data: { followerId: follower.userId, creatorAccountId: adaAccount } });
    });

    it('tier entitlements grant access only while live', async () => {
      expect((await stranger.get(`/content/${tiered}`).expect(200)).body.access).toBe('LOCKED');
      const e = await db.entitlement.create({ data: { userId: stranger.userId, resourceType: 'CREATOR_TIER', source: 'ADMIN_GRANT', tierId } });
      expect((await stranger.get(`/content/${tiered}`).expect(200)).body.access).toBe('GRANTED');
      await db.entitlement.update({ where: { id: e.id }, data: { revokedAt: new Date() } });
      expect((await stranger.get(`/content/${tiered}`).expect(200)).body.access).toBe('LOCKED');
      await db.entitlement.update({ where: { id: e.id }, data: { revokedAt: null, validUntil: new Date(Date.now() - 1000) } });
      expect((await stranger.get(`/content/${tiered}`).expect(200)).body.access).toBe('LOCKED'); // expired
    });

    it('restricted content needs a completed age assurance, and vanishes when the gate closes', async () => {
      expect((await noAge.get(`/content/${adult}`).expect(200)).body.access).toBe('AGE_REQUIRED');
      expect((await follower.get(`/content/${adult}`).expect(200)).body.access).toBe('GRANTED');

      const gates = app.get(ActivationGateService);
      db.policySetting.findMany = async () => [{ key: 'gates.restricted_content', value: false }];
      gates.invalidate();
      expect((await follower.get(`/content/${adult}`)).status).toBe(404); // runtime policy closed → nothing restricted is served
      expect((await ada.post('/studio/content', { type: 'TEXT', title: 'x', body: 'y', classification: 'SENSUAL' })).body.error.code).toBe('ACTIVATION_GATE_CLOSED');
      expect((await follower.get(`/content/${followers}`).expect(200)).body.access).toBe('GRANTED'); // general content unaffected
      db.policySetting.findMany = async () => [];
      gates.invalidate();
      expect((await follower.get(`/content/${adult}`).expect(200)).body.access).toBe('GRANTED');
    });

    it('takedown removes content for everyone except the owner and is audited with its reason', async () => {
      expect((await staff.post(`/admin/moderation/content/${followers}/takedown`, { reason: 'short' })).status).toBe(400);
      await staff.post(`/admin/moderation/content/${followers}/takedown`, { reason: 'Reported: depicts non-consenting person' }).expect(200);
      expect((await follower.get(`/content/${followers}`)).status).toBe(404);
      expect((await ada.get(`/content/${followers}`).expect(200)).body.access).toBe('OWNER');
      expect((await ada.post(`/studio/content/${followers}/archive`)).body.error.code).toBe('TAKEN_DOWN');
      expect(audit.some((a) => a.action === 'content.taken_down' && a.metadata?.reason)).toBe(true);
    });
  });
});
