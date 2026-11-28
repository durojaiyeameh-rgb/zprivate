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
process.env.TRUST_PROXY = 'true'; // tests vary x-forwarded-for so per-IP throttles don't interfere
process.env.VERIFICATION_PROVIDER = 'manual';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.factory';
import { AppModule } from '../src/app.module';
import { EncryptionService } from '../src/common/crypto/encryption.service';
import { hashPassword } from '../src/common/crypto/password';
import { APP_CONFIG } from '../src/config/config.module';
import { AuditService } from '../src/modules/audit/audit.service';
import { MAILER, SMS_SENDER } from '../src/modules/auth/mailer';
import { newTotpSecret, totp } from '../src/modules/auth/totp';
import { StudioAuthorisationService } from '../src/modules/studios/studio-authorisation.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { REDIS } from '../src/modules/redis/redis.module';
import { FakePrisma } from './support/fake-prisma';

const PW = 'copper-lantern-harmattan-42';
const API = '/api/v1';
let ipCounter = 10;
const nextIp = () => `10.1.${Math.floor(ipCounter / 250)}.${ipCounter++ % 250}`;

describe('Stage 2 — auth, identity, creators, studios (full HTTP flows, in-memory DB)', () => {
  let app: INestApplication;
  let db: FakePrisma;
  let enc: EncryptionService;
  const mails: Array<{ to: string; template: string; data: Record<string, string> }> = [];
  const sms: Array<{ to: string; text: string }> = [];
  const audit: Array<Record<string, any>> = [];
  const lastMail = (to: string, template: string) => [...mails].reverse().find((m) => m.to === to && m.template === template);
  const tokenFrom = (m?: { data: Record<string, string> }) => decodeURIComponent(/token=([^&]+)/.exec(m!.data.url)![1]);

  class Client {
    cookie = '';
    csrf = '';
    ip = nextIp();
    req(method: 'get' | 'post' | 'put', path: string, body?: object) {
      let r = request(app.getHttpServer())[method](`${API}${path}`).set('x-forwarded-for', this.ip);
      if (this.cookie) r = r.set('Cookie', this.cookie);
      if (this.csrf && method !== 'get') r = r.set('x-csrf-token', this.csrf);
      return body ? r.send(body) : r;
    }
    get = (p: string) => this.req('get', p);
    post = (p: string, b: object = {}) => this.req('post', p, b);
    put = (p: string, b: object = {}) => this.req('put', p, b);
    async login(email: string, password = PW) {
      const res = await this.post('/auth/login', { email, password });
      if (res.status === 200) {
        this.cookie = (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
        this.csrf = res.body.csrfToken;
      }
      return res;
    }
  }

  async function signUp(email: string, displayName = 'Test User'): Promise<Client> {
    const c = new Client();
    const r = await c.post('/auth/register', { email, password: PW, displayName, ageConfirmed: true, acceptTerms: true });
    expect(r.status).toBe(201);
    await c.post('/auth/verify-email', { token: tokenFrom(lastMail(email, 'verify-email')) }).expect(200);
    await c.login(email);
    return c;
  }

  let staffSecret: string;
  async function staffClient(email = 'staff@example.test'): Promise<Client> {
    const u = await db.user.create({ data: { email, passwordHash: await hashPassword(PW), roles: ['SUPER_ADMIN'], status: 'ACTIVE', emailVerifiedAt: new Date(), mfaEnabled: true, settings: { mfaLastStep: 0 } } });
    staffSecret = newTotpSecret();
    await db.user.update({ where: { id: u.id }, data: { mfaSecretEnc: enc.encrypt(staffSecret, `users.mfaSecretEnc:${u.id}`) } });
    const c = new Client();
    const l = await c.login(email);
    expect(l.body.mfaRequired).toBe(true);
    await c.post('/auth/mfa/verify', { code: totp(staffSecret, Date.now()) }).expect(200);
    return c;
  }

  beforeAll(async () => {
    db = new FakePrisma();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(REDIS).useValue({ status: 'ready', ping: async () => 'PONG', connect: async () => undefined, disconnect: () => undefined })
      .overrideProvider(MAILER).useValue({ configured: true, send: async (m: any) => { mails.push(m); } })
      .overrideProvider(SMS_SENDER).useValue({ configured: true, send: async (m: any) => { sms.push(m); } })
      .overrideProvider(AuditService).useValue({ record: async (r: any) => { audit.push(r); } })
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app, app.get(APP_CONFIG));
    await app.init();
    enc = app.get(EncryptionService, { strict: false });
  });
  afterAll(async () => app.close());

  // ───────────────────────── registration & sessions ─────────────────────────
  describe('registration, verification, login', () => {
    it('is default-deny: protected routes need a session, health stays public', async () => {
      await new Client().get('/auth/session').expect(401);
      await new Client().get('/identity/verifications').expect(401);
      await new Client().get('/health/live').expect(200);
    });

    it('validates age confirmation, terms and password strength', async () => {
      const c = new Client();
      const base = { email: 'v1@example.test', password: PW, displayName: 'V One', ageConfirmed: true, acceptTerms: true };
      expect((await c.post('/auth/register', { ...base, ageConfirmed: false })).body.error.code).toBe('AGE_CONFIRMATION_REQUIRED');
      expect((await c.post('/auth/register', { ...base, acceptTerms: false })).body.error.code).toBe('TERMS_REQUIRED');
      expect((await c.post('/auth/register', { ...base, password: 'short' })).body.error.code).toBe('WEAK_PASSWORD');
      expect((await c.post('/auth/register', { ...base, extra: 'x' })).status).toBe(400); // unknown fields rejected
      expect(db.user.rows.find((u) => u.email === 'v1@example.test')).toBeUndefined();
    });

    it('registers, stores consent records and a hashed (never plaintext) password, and is anti-enumeration', async () => {
      const c = new Client();
      const body = { email: 'Ada.Obi@Example.test', password: PW, displayName: 'Ada', ageConfirmed: true, acceptTerms: true };
      const first = await c.post('/auth/register', body);
      const second = await c.post('/auth/register', { ...body, displayName: 'Someone Else' });
      expect(first.status).toBe(201);
      expect(second.body).toEqual(first.body); // identical response whether or not the address exists
      const users = db.user.rows.filter((u) => u.email === 'ada.obi@example.test');
      expect(users).toHaveLength(1);
      expect(users[0].passwordHash).not.toContain(PW);
      expect(users[0].status).toBe('PENDING_VERIFICATION');
      expect(lastMail('ada.obi@example.test', 'already-registered')).toBeDefined();
      const kinds = db.consentRecord.rows.filter((r) => r.subjectUserId === users[0].id).map((r) => r.kind).sort();
      expect(kinds).toEqual(['AGE_DECLARATION', 'PRIVACY_POLICY', 'TERMS_OF_SERVICE']);
    });

    it('refuses sign-in until email is verified; verification links are single-use; tokens are stored hashed', async () => {
      const c = new Client();
      await c.post('/auth/register', { email: 'u1@example.test', password: PW, displayName: 'U One', ageConfirmed: true, acceptTerms: true });
      expect((await c.login('u1@example.test')).body.error.code).toBe('EMAIL_NOT_VERIFIED');
      const token = tokenFrom(lastMail('u1@example.test', 'verify-email'));
      expect(db.authToken.rows.some((t) => t.tokenHash === token)).toBe(false);
      await c.post('/auth/verify-email', { token }).expect(200);
      expect((await c.post('/auth/verify-email', { token })).body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
      expect((await c.post('/auth/verify-email', { token: 'x'.repeat(43) })).status).toBe(400);
      expect((await c.login('u1@example.test')).status).toBe(200);
    });

    it('issues an HttpOnly SameSite cookie, requires CSRF on unsafe requests, and logout revokes the session', async () => {
      const c = await signUp('u2@example.test');
      const raw = (await new Client().post('/auth/login', { email: 'u2@example.test', password: PW })).headers['set-cookie'] as unknown as string[];
      expect(raw[0]).toMatch(/HttpOnly/i);
      expect(raw[0]).toMatch(/SameSite=Lax/i);
      expect(raw[0]).not.toMatch(/zg_session=;/);

      const noCsrf = new Client(); noCsrf.cookie = c.cookie; // cookie but no CSRF header
      expect((await noCsrf.post('/auth/logout')).body.error.code).toBe('CSRF_FAILED');
      const wrongCsrf = new Client(); wrongCsrf.cookie = c.cookie; wrongCsrf.csrf = 'nope';
      expect((await wrongCsrf.post('/auth/logout')).status).toBe(403);

      const s = await c.get('/auth/session').expect(200);
      expect(s.body.user.email).toBe('u2@example.test');
      expect(s.body.csrfToken).toBe(c.csrf);
      await c.post('/auth/logout').expect(200);
      expect((await c.get('/auth/session')).status).toBe(401); // revoked server-side, not just cleared client-side
    });

    it('gives the same error for unknown email and wrong password, then locks after repeated failures', async () => {
      await signUp('lock@example.test');
      const c = new Client();
      const unknown = await c.post('/auth/login', { email: 'nobody@example.test', password: PW });
      const wrong = await c.post('/auth/login', { email: 'lock@example.test', password: 'not-the-password-1' });
      expect(wrong.status).toBe(401);
      expect(wrong.body.error).toEqual({ ...unknown.body.error, requestId: wrong.body.error.requestId });
      for (let i = 0; i < 4; i++) await c.post('/auth/login', { email: 'lock@example.test', password: 'not-the-password-1' });
      const locked = await c.post('/auth/login', { email: 'lock@example.test', password: PW });
      expect(locked.status).toBe(429);
      expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
      expect(lastMail('lock@example.test', 'security-alert')).toBeDefined();
    });

    it('rate-limits registration per IP', async () => {
      const c = new Client();
      const codes: number[] = [];
      for (let i = 0; i < 7; i++) codes.push((await c.post('/auth/register', { email: `rl${i}@example.test` })).status);
      expect(codes.at(-1)).toBe(429);
    });
  });

  // ───────────────────────── password reset ─────────────────────────
  describe('password reset and change', () => {
    it('does not reveal whether the account exists; resets once; revokes all sessions', async () => {
      const c = await signUp('reset@example.test');
      const anon = new Client();
      const a = await anon.post('/auth/forgot-password', { email: 'reset@example.test' });
      const b = await anon.post('/auth/forgot-password', { email: 'ghost@example.test' });
      expect(a.status).toBe(200);
      expect(b.body).toEqual(a.body);
      expect(lastMail('ghost@example.test', 'password-reset')).toBeUndefined();
      const token = tokenFrom(lastMail('reset@example.test', 'password-reset'));

      expect((await anon.post('/auth/reset-password', { token, password: 'short' })).body.error.code).toBe('WEAK_PASSWORD');
      // a failed attempt on weak password consumed the token (single-use is the safer failure mode)
      expect((await anon.post('/auth/reset-password', { token, password: 'another-long-passphrase-9' })).status).toBe(400);

      await anon.post('/auth/forgot-password', { email: 'reset@example.test' });
      const t2 = tokenFrom(lastMail('reset@example.test', 'password-reset'));
      await anon.post('/auth/reset-password', { token: t2, password: 'another-long-passphrase-9' }).expect(200);
      expect((await c.get('/auth/session')).status).toBe(401); // old session killed
      expect((await new Client().login('reset@example.test', PW)).status).toBe(401);
      expect((await new Client().login('reset@example.test', 'another-long-passphrase-9')).status).toBe(200);
      expect(lastMail('reset@example.test', 'password-changed')).toBeDefined();
    });

    it('change-password needs the current password and keeps only the current session', async () => {
      const c = await signUp('chg@example.test');
      const other = new Client(); await other.login('chg@example.test');
      expect((await c.post('/auth/change-password', { currentPassword: 'wrong-wrong-wrong-1', newPassword: 'yet-another-passphrase-5' })).status).toBe(401);
      await c.post('/auth/change-password', { currentPassword: PW, newPassword: 'yet-another-passphrase-5' }).expect(200);
      expect((await c.get('/auth/session')).status).toBe(200);
      expect((await other.get('/auth/session')).status).toBe(401);
    });
  });

  // ───────────────────────── MFA ─────────────────────────
  describe('multi-factor authentication', () => {
    it('enrols with TOTP, then enforces the challenge, rejects replay and allows single-use recovery codes', async () => {
      const email = 'mfa@example.test';
      const c = await signUp(email);
      const setup = await c.post('/auth/mfa/setup').expect(200);
      const user = db.user.rows.find((u) => u.email === email)!;
      expect(user.mfaSecretEnc).not.toContain(setup.body.secret); // encrypted at rest
      expect((await c.post('/auth/mfa/confirm', { code: '000000' })).body.error.code).toBe('INVALID_MFA_CODE');
      const t0 = Date.now();
      const done = await c.post('/auth/mfa/confirm', { code: totp(setup.body.secret, t0) }).expect(200);
      expect(done.body.recoveryCodes).toHaveLength(8);
      expect(JSON.stringify(user.settings)).not.toContain(done.body.recoveryCodes[0]); // recovery codes stored hashed

      // new login → partial session: can see the challenge, nothing else
      const c2 = new Client();
      expect((await c2.login(email)).body.mfaRequired).toBe(true);
      expect((await c2.get('/identity/verifications')).body.error.code).toBe('MFA_REQUIRED');
      expect((await c2.get('/auth/session')).status).toBe(200);
      // the code used to enrol belongs to the same 30s step → replay refused
      expect((await c2.post('/auth/mfa/verify', { code: totp(setup.body.secret, t0) })).status).toBe(401);
      // next step's code is accepted
      await c2.post('/auth/mfa/verify', { code: totp(setup.body.secret, t0 + 30_000) }).expect(200);
      await c2.get('/identity/verifications').expect(200);

      // recovery code works exactly once
      const c3 = new Client(); await c3.login(email);
      await c3.post('/auth/mfa/verify', { code: done.body.recoveryCodes[0] }).expect(200);
      const c4 = new Client(); await c4.login(email);
      expect((await c4.post('/auth/mfa/verify', { code: done.body.recoveryCodes[0] })).status).toBe(401);
    });

    it('staff cannot turn MFA off and are blocked from privileged routes without it', async () => {
      const noMfa = await db.user.create({ data: { email: 'mod@example.test', passwordHash: await hashPassword(PW), roles: ['MODERATOR'], status: 'ACTIVE', emailVerifiedAt: new Date() } });
      const m = new Client(); await m.login('mod@example.test');
      expect((await m.get('/admin/creator-applications')).body.error.code).toBe('MFA_ENROLMENT_REQUIRED');
      expect(noMfa.id).toBeDefined();
      const staff = await staffClient('staff-mfa@example.test');
      expect((await staff.post('/auth/mfa/disable', { password: PW, code: totp(staffSecret, Date.now() + 60_000) })).body.error.code).toBe('MFA_REQUIRED_FOR_STAFF');
    });
  });

  // ───────────────────────── phone ─────────────────────────
  describe('phone verification', () => {
    it('verifies a phone via OTP, rejects wrong codes and bad formats, and does not reveal taken numbers', async () => {
      const a = await signUp('ph1@example.test');
      expect((await a.post('/auth/phone/request', { phone: '08031234567' })).body.error.code).toBe('INVALID_PHONE');
      await a.post('/auth/phone/request', { phone: '+2348031234567' }).expect(200);
      const code = /(\d{6})/.exec(sms.at(-1)!.text)![1];
      expect((await a.post('/auth/phone/confirm', { code: code === '000000' ? '111111' : '000000' })).body.error.code).toBe('INVALID_OR_EXPIRED_CODE');
      await a.post('/auth/phone/confirm', { code }).expect(200);
      expect(db.user.rows.find((u) => u.email === 'ph1@example.test')!.phoneVerifiedAt).toBeTruthy();

      const b = await signUp('ph2@example.test');
      const before = sms.length;
      expect((await b.post('/auth/phone/request', { phone: '+2348031234567' })).status).toBe(200); // same response…
      expect(sms.length).toBe(before); // …but no code is sent to a number someone else owns
    });
  });

  // ───────────────────────── creators & identity ─────────────────────────
  describe('creator application with human-reviewed identity', () => {
    let staff: Client;
    beforeAll(async () => { staff = await staffClient('staff-main@example.test'); });
    const submitIdentity = (c: Client, over: Record<string, string> = {}) =>
      c.post('/identity/submit', { legalName: 'Adaeze Chinwe Obi', dateOfBirth: '1992-05-14', idDocumentType: 'NIN', idDocumentNumber: '12345678901', address: '12 Admiralty Way, Lekki', ...over });

    it('walks the full path: apply → profile → identity → submit → staff verification → approval → public profile', async () => {
      const c = await signUp('creator1@example.test', 'Ada');
      const me = db.user.rows.find((u) => u.email === 'creator1@example.test')!;

      expect((await c.post('/creators/me/application', { acceptCreatorAgreement: false, confirmAllParticipantsAdult: true })).body.error.code).toBe('AGREEMENT_REQUIRED');
      expect((await c.post('/creators/me/application', { acceptCreatorAgreement: true, confirmAllParticipantsAdult: false })).body.error.code).toBe('ADULT_PARTICIPANTS_REQUIRED');
      await c.post('/creators/me/application', { acceptCreatorAgreement: true, confirmAllParticipantsAdult: true }).expect(200);

      // username & profile rules
      expect((await c.put('/creators/me/profile', { username: 'admin', displayName: 'Ada' })).body.error.code).toBe('INVALID_USERNAME');
      expect((await c.put('/creators/me/profile', { username: 'Ada O', displayName: 'Ada' })).status).toBe(400);
      expect((await c.put('/creators/me/profile', { username: 'ada_o', displayName: 'Ada', bio: 'email me ada@mail.com' })).body.error.code).toBe('CONTACT_DETAILS_NOT_ALLOWED');
      await c.put('/creators/me/profile', { username: 'ada_o', displayName: 'Ada O', bio: 'Lagos storyteller', tags: ['Fiction', 'fiction', 'audio'] }).expect(200);
      expect((await c.get('/creators/username-available?username=ada_o')).body.available).toBe(false);
      expect((await c.get('/creators/username-available?username=ada_free')).body.available).toBe(true);

      // cannot submit without identity
      expect((await c.post('/creators/me/application/submit')).body.error.code).toBe('IDENTITY_REQUIRED');

      // under-age: rejected, nothing stored
      const minor = await submitIdentity(c, { dateOfBirth: new Date(Date.now() - 17 * 365.25 * 86_400_000).toISOString().slice(0, 10) });
      expect(minor.body.error.code).toBe('UNDERAGE');
      expect(db.privateIdentity.rows.some((r) => r.userId === me.id)).toBe(false);

      // adult: stored encrypted, bound to the user (AAD), blind-indexed
      const ok = await submitIdentity(c).expect(200);
      expect(ok.body.status).toBe('NEEDS_REVIEW');
      const vault = db.privateIdentity.rows.find((r) => r.userId === me.id)!;
      expect(JSON.stringify(vault)).not.toMatch(/Adaeze|1992-05-14|12345678901|Admiralty/);
      expect(vault.idDocumentBlindIndex).toBeTruthy();
      expect(() => enc.decrypt(vault.legalNameEnc, 'identity.private_identities.legalNameEnc:someone-else')).toThrow();

      await c.post('/creators/me/application/submit').expect(200);

      // staff: approval is impossible until the verification record is approved
      const q = await staff.get('/admin/creator-applications').expect(200);
      const app = q.body.find((r: any) => r.username === 'ada_o');
      expect(app).toBeDefined();
      expect((await staff.post(`/admin/creator-applications/${app.id}/review`, { decision: 'APPROVED' })).body.error.code).toBe('IDENTITY_NOT_APPROVED');

      // privileged identity read: needs a reason, is audited BEFORE data is returned
      expect((await staff.post(`/admin/identity/${me.id}/read`, { reason: 'short' })).status).toBe(400);
      const read = await staff.post(`/admin/identity/${me.id}/read`, { reason: 'Verifying creator application against NIN' }).expect(200);
      expect(read.body.legalName).toBe('Adaeze Chinwe Obi');
      expect(audit.some((a) => a.action === 'identity.read' && a.resourceId === me.id && a.metadata?.reason)).toBe(true);
      expect(JSON.stringify(audit.filter((a) => a.action === 'identity.read'))).not.toMatch(/Adaeze|12345678901/);
      expect((await c.post(`/admin/identity/${me.id}/read`, { reason: 'I want to see my own data please' })).status).toBe(403);

      const vq = await staff.get('/admin/verifications?kind=CREATOR_IDENTITY').expect(200);
      const rec = vq.body.find((r: any) => r.userId === me.id);
      expect(JSON.stringify(rec)).not.toMatch(/Adaeze/); // queue carries no identity data
      expect((await staff.post(`/admin/verifications/${rec.id}/review`, { decision: 'REJECTED' })).body.error.code).toBe('REASON_REQUIRED');
      await staff.post(`/admin/verifications/${rec.id}/review`, { decision: 'APPROVED' }).expect(200);
      expect((await staff.post(`/admin/verifications/${rec.id}/review`, { decision: 'APPROVED' })).body.error.code).toBe('ALREADY_DECIDED');

      // public profile is hidden until approval
      expect((await new Client().get('/creators/ada_o')).status).toBe(404);
      await staff.post(`/admin/creator-applications/${app.id}/review`, { decision: 'APPROVED' }).expect(200);
      expect(db.user.rows.find((u) => u.id === me.id)!.roles).toEqual(expect.arrayContaining(['SUBSCRIBER', 'INDIVIDUAL_CREATOR']));

      const pub = await new Client().get('/creators/ada_o').expect(200);
      expect(Object.keys(pub.body).sort()).toEqual(['accentTheme', 'bio', 'displayName', 'emerging', 'followerCount', 'tags', 'username']);
      expect(pub.body.tags).toEqual(['fiction', 'audio']);
      expect(pub.body.emerging).toBe(true);
      expect(JSON.stringify(pub.body)).not.toContain(me.id);
      expect((await new Client().get('/creators/not_a_creator')).status).toBe(404);

      // handles are frozen after approval
      expect((await c.put('/creators/me/profile', { username: 'ada_new', displayName: 'Ada O' })).body.error.code).toBe('USERNAME_LOCKED');
    });

    it('flags duplicate identity documents for the reviewer without telling the submitter, and blocks approval', async () => {
      const a = await signUp('dup1@example.test', 'Dup A');
      const b = await signUp('dup2@example.test', 'Dup B');
      await a.post('/creators/me/application', { acceptCreatorAgreement: true, confirmAllParticipantsAdult: true }).expect(200);
      await b.post('/creators/me/application', { acceptCreatorAgreement: true, confirmAllParticipantsAdult: true }).expect(200);
      await submitIdentity(a, { idDocumentNumber: '99999999999' }).expect(200);
      const second = await submitIdentity(b, { legalName: 'Other Person', idDocumentNumber: '999-9999-9999' }).expect(200); // same number, different formatting
      expect(JSON.stringify(second.body)).not.toMatch(/dup/i);
      const bUser = db.user.rows.find((u) => u.email === 'dup2@example.test')!;
      const rec = db.verificationRecord.rows.find((r) => r.userId === bUser.id)!;
      expect(rec.outcome.duplicateSuspected).toBe(true);
      expect((await staff.post(`/admin/verifications/${rec.id}/review`, { decision: 'APPROVED' })).body.error.code).toBe('DUPLICATE_SUSPECTED');
      await staff.post(`/admin/verifications/${rec.id}/review`, { decision: 'REJECTED', reason: 'Same ID as another account' }).expect(200);
      expect((await b.get('/identity/verifications')).body[0]).toMatchObject({ status: 'REJECTED', rejectionReason: 'Same ID as another account' });
    });

    it('verification is fail-closed when no provider is configured', async () => {
      const { DisabledVerificationProvider } = await import('../src/modules/identity/verification-provider');
      expect(new DisabledVerificationProvider().configured).toBe(false);
    });
  });

  // ───────────────────────── studios ─────────────────────────
  describe('studios, invitations and delegated authority', () => {
    let staff: Client;
    let owner: Client;
    let studioId: string;
    let creator: Client;
    let creatorAccountId: string;

    beforeAll(async () => {
      staff = await staffClient('staff-studio@example.test');
      // an approved creator
      creator = await signUp('creator2@example.test', 'Bola');
      await creator.post('/creators/me/application', { acceptCreatorAgreement: true, confirmAllParticipantsAdult: true });
      await creator.put('/creators/me/profile', { username: 'bola_k', displayName: 'Bola K' });
      await creator.post('/identity/submit', { legalName: 'Bolanle Kuti', dateOfBirth: '1990-01-01', idDocumentType: 'NIN', idDocumentNumber: '55555555555' });
      await creator.post('/creators/me/application/submit');
      const u = db.user.rows.find((x) => x.email === 'creator2@example.test')!;
      const rec = db.verificationRecord.rows.find((r) => r.userId === u.id)!;
      await staff.post(`/admin/verifications/${rec.id}/review`, { decision: 'APPROVED' }).expect(200);
      const acct = db.creatorAccount.rows.find((a) => a.userId === u.id)!;
      creatorAccountId = acct.id;
      await staff.post(`/admin/creator-applications/${acct.id}/review`, { decision: 'APPROVED' }).expect(200);
      owner = await signUp('studio-owner@example.test', 'Studio Owner');
    });

    it('creates a studio in PENDING state; invitations are blocked until staff verify the business', async () => {
      expect((await owner.post('/studios', { name: 'Lagos Nights', slug: 'admin', acceptStudioAgreement: true })).body.error.code).toBe('SLUG_UNAVAILABLE');
      expect((await owner.post('/studios', { name: 'Lagos Nights', slug: 'lagos-nights', acceptStudioAgreement: false })).body.error.code).toBe('AGREEMENT_REQUIRED');
      const created = await owner.post('/studios', { name: 'Lagos Nights', slug: 'lagos-nights', acceptStudioAgreement: true }).expect(200);
      studioId = created.body.studioId;
      expect(created.body.status).toBe('PENDING_VERIFICATION');
      // roles changed server-side → log in again to pick up the STUDIO role
      owner = new Client(); await owner.login('studio-owner@example.test');
      expect((await owner.post(`/studios/${studioId}/invitations`, { creatorUsername: 'bola_k', studioShareBps: 1000 })).body.error.code).toBe('STUDIO_NOT_ACTIVE');

      await owner.post(`/studios/${studioId}/business-verification`, { registeredName: 'Lagos Nights Ltd', registrationNumber: 'RC1234567' }).expect(200);
      const q = await staff.get('/admin/verifications?kind=STUDIO_BUSINESS').expect(200);
      await staff.post(`/admin/verifications/${q.body.find((r: any) => r.studioId === studioId).id}/review`, { decision: 'APPROVED' }).expect(200);
      expect(db.studio.rows.find((s) => s.id === studioId)!.status).toBe('ACTIVE');
    });

    it('hides studios from non-owners (no enumeration)', async () => {
      const stranger = await signUp('stranger@example.test');
      expect((await stranger.post(`/studios/${studioId}/invitations`, { creatorUsername: 'bola_k', studioShareBps: 1000 })).status).toBe(403); // no STUDIO role
      const other = await signUp('other-owner@example.test');
      await other.post('/studios', { name: 'Other', slug: 'other-studio', acceptStudioAgreement: true }).expect(200);
      const other2 = new Client(); await other2.login('other-owner@example.test');
      expect((await other2.post(`/studios/${studioId}/invitations`, { creatorUsername: 'bola_k', studioShareBps: 1000 })).status).toBe(404);
    });

    it('enforces the studio revenue-share ceiling and approved-creator-only invitations', async () => {
      expect((await owner.post(`/studios/${studioId}/invitations`, { creatorUsername: 'bola_k', studioShareBps: 5000 })).body.error.code).toBe('SHARE_TOO_HIGH');
      expect((await owner.post(`/studios/${studioId}/invitations`, { creatorUsername: 'ada_o2', studioShareBps: 1000 })).body.error.code).toBe('CREATOR_NOT_FOUND');
    });

    it('creator accepts with a chosen subset of grants; studio can act only inside them; revocation is immediate', async () => {
      const inv = await owner.post(`/studios/${studioId}/invitations`, { creatorUsername: 'bola_k', studioShareBps: 1000 }).expect(200);
      expect(lastMail('creator2@example.test', 'studio-invitation')).toBeDefined();
      expect((await owner.post(`/studios/${studioId}/invitations`, { creatorUsername: 'bola_k', studioShareBps: 1000 })).body.error.code).toBe('ALREADY_INVITED');

      const list = await creator.get('/studio-invitations').expect(200);
      expect(list.body[0]).toMatchObject({ studioName: 'Lagos Nights', status: 'INVITED', studioShareBps: 1000, grantedPermissions: [] });
      // payout changes are not delegable → not in the grantable list
      expect((await creator.post(`/studio-invitations/${inv.body.invitationId}/respond`, { accept: true, grantedPermissions: ['payout:change'] })).body.error.code).toBe('INVALID_GRANT');
      await creator.post(`/studio-invitations/${inv.body.invitationId}/respond`, { accept: true, grantedPermissions: ['content:write', 'analytics:read'] }).expect(200);
      expect((await creator.post(`/studio-invitations/${inv.body.invitationId}/respond`, { accept: true })).body.error.code).toBe('INVALID_STATE');
      expect(db.consentRecord.rows.some((r) => r.kind === 'REVENUE_SHARE_AGREEMENT' && r.contentId === inv.body.invitationId)).toBe(true);

      const authz = app.get(StudioAuthorisationService);
      const ownerUser = db.user.rows.find((u) => u.email === 'studio-owner@example.test')!;
      const creatorUser = db.user.rows.find((u) => u.email === 'creator2@example.test')!;
      await expect(authz.assertCanActFor(ownerUser.id, creatorAccountId, 'content:write')).resolves.toBeUndefined();
      await expect(authz.assertCanActFor(ownerUser.id, creatorAccountId, 'earnings:read')).rejects.toThrow(); // not granted
      await expect(authz.assertCanActFor(creatorUser.id, creatorAccountId, 'earnings:read')).resolves.toBeUndefined(); // creator acts for self
      const stranger = db.user.rows.find((u) => u.email === 'stranger@example.test')!;
      await expect(authz.assertCanActFor(stranger.id, creatorAccountId, 'content:write')).rejects.toThrow();

      // the studio owner cannot end it on the creator's behalf by guessing ids, but either party can revoke
      const stranger2 = await signUp('stranger2@example.test');
      expect((await stranger2.post(`/studio-relationships/${inv.body.invitationId}/revoke`)).status).toBe(404);
      await creator.post(`/studio-relationships/${inv.body.invitationId}/revoke`).expect(200);
      await expect(authz.assertCanActFor(ownerUser.id, creatorAccountId, 'content:write')).rejects.toThrow();
      expect(db.creatorStudioRelationship.rows.find((r) => r.id === inv.body.invitationId)!.grantedPermissions).toEqual([]);
    });
  });

  // ───────────────────────── audit trail ─────────────────────────
  it('writes audit events for sensitive actions and never puts secrets or identity data in them', () => {
    const actions = new Set(audit.map((a) => a.action));
    for (const a of ['auth.register', 'auth.login', 'auth.mfa_enabled', 'identity.submitted', 'identity.read', 'identity.underage_rejected', 'verification.approved', 'creator.application_approved', 'studio.created', 'studio.invitation_accepted', 'studio.relationship_revoked'])
      expect(actions).toContain(a);
    const blob = JSON.stringify(audit);
    expect(blob).not.toContain(PW);
    expect(blob).not.toMatch(/Adaeze|Bolanle|12345678901|55555555555/);
  });
});
