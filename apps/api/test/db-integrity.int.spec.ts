/**
 * Database-level guarantees: balanced ledger, append-only records, immutable payment economics,
 * and the CHECK / partial-unique constraints from prisma/sql/integrity_constraints.sql.
 *
 * Requires a migrated database. Skipped unless TEST_DATABASE_URL is set:
 *   TEST_DATABASE_URL=postgresql://... npm run test -w apps/api -- db-integrity
 */
import { Client } from 'pg';
import { randomUUID } from 'crypto';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('database integrity layer', () => {
  let c: Client;
  const q = (sql: string, params: unknown[] = []) => c.query(sql, params);

  async function expectRejects(fn: () => Promise<unknown>, pattern: RegExp) {
    await q('BEGIN');
    try {
      await fn();
      await q('COMMIT'); // deferred constraint triggers fire here
      throw new Error('expected the database to reject this, but it succeeded');
    } catch (e) {
      await q('ROLLBACK').catch(() => undefined);
      expect(String((e as Error).message)).toMatch(pattern);
    }
  }

  async function account(code: string, type: string, ownerType = 'PLATFORM') {
    const r = await q(
      `INSERT INTO finance.ledger_accounts ("code","name","type","ownerType") VALUES ($1,$1,$2::finance."LedgerAccountType",$3::finance."LedgerOwnerType")
       ON CONFLICT ("code") DO UPDATE SET "name"=EXCLUDED."name" RETURNING "id"`,
      [code, type, ownerType],
    );
    return r.rows[0].id as string;
  }

  async function txn(key: string) {
    const r = await q(
      `INSERT INTO finance.ledger_transactions ("kind","idempotencyKey","description")
       VALUES ('ADJUSTMENT', $1, 'test') RETURNING "id"`,
      [key],
    );
    return r.rows[0].id as string;
  }

  const entry = (t: string, a: string, dir: 'DEBIT' | 'CREDIT', amt: number) =>
    q(
      `INSERT INTO finance.ledger_entries ("transactionId","accountId","direction","amountKobo")
       VALUES ($1,$2,$3::finance."EntryDirection",$4)`,
      [t, a, dir, amt],
    );

  let cash: string;
  let creatorLiab: string;

  beforeAll(async () => {
    c = new Client({ connectionString: url });
    await c.connect();
    cash = await account('TEST_CASH', 'ASSET');
    creatorLiab = await account('TEST_CREATOR_LIAB', 'LIABILITY', 'CREATOR');
  });
  afterAll(async () => c.end());

  describe('ledger', () => {
    it('commits a balanced two-sided transaction', async () => {
      await q('BEGIN');
      const t = await txn(`bal-${randomUUID()}`);
      await entry(t, cash, 'DEBIT', 10_000);
      await entry(t, creatorLiab, 'CREDIT', 10_000);
      await q('COMMIT');
    });

    it('commits a multi-leg split (charge → creator + commission)', async () => {
      const commission = await account('TEST_COMMISSION', 'REVENUE');
      await q('BEGIN');
      const t = await txn(`split-${randomUUID()}`);
      await entry(t, cash, 'DEBIT', 10_000);
      await entry(t, creatorLiab, 'CREDIT', 8_500);
      await entry(t, commission, 'CREDIT', 1_500);
      await q('COMMIT');
    });

    it('rejects an unbalanced transaction at commit', async () => {
      await expectRejects(async () => {
        const t = await txn(`unbal-${randomUUID()}`);
        await entry(t, cash, 'DEBIT', 10_000);
        await entry(t, creatorLiab, 'CREDIT', 9_999);
      }, /unbalanced/);
    });

    it('rejects a single-sided transaction', async () => {
      await expectRejects(async () => {
        const t = await txn(`single-${randomUUID()}`);
        await entry(t, cash, 'DEBIT', 100);
      }, /at least 2 required/);
    });

    it('rejects a transaction with no entries', async () => {
      await expectRejects(async () => {
        await txn(`empty-${randomUUID()}`);
      }, /at least 2 required/);
    });

    it('rejects zero or negative amounts', async () => {
      await expectRejects(async () => {
        const t = await txn(`zero-${randomUUID()}`);
        await entry(t, cash, 'DEBIT', 0);
      }, /ledger_entries_amount_positive/);
    });

    it('makes entries and transactions immutable', async () => {
      const row = await q(`SELECT "id","transactionId" FROM finance.ledger_entries LIMIT 1`);
      await expectRejects(
        () => q(`UPDATE finance.ledger_entries SET "amountKobo"=1 WHERE "id"=$1`, [row.rows[0].id]),
        /append-only/,
      );
      await expectRejects(
        () => q(`DELETE FROM finance.ledger_entries WHERE "id"=$1`, [row.rows[0].id]),
        /append-only/,
      );
      await expectRejects(
        () => q(`UPDATE finance.ledger_transactions SET "description"='x' WHERE "id"=$1`, [row.rows[0].transactionId]),
        /append-only/,
      );
      await expectRejects(() => q(`TRUNCATE finance.ledger_entries`), /append-only/);
    });

    it('never allows ledger accounts to be deleted or re-typed', async () => {
      await expectRejects(() => q(`DELETE FROM finance.ledger_accounts WHERE "id"=$1`, [cash]), /cannot be deleted/);
      await expectRejects(
        () => q(`UPDATE finance.ledger_accounts SET "code"='HACK' WHERE "id"=$1`, [cash]),
        /immutable/,
      );
    });
  });

  describe('payments', () => {
    const payment = async () => {
      const r = await q(
        `INSERT INTO finance.payments ("userId","creatorAccountId","purpose","provider","idempotencyKey","amountKobo","commissionBps","updatedAt")
         VALUES ($1,$2,'PURCHASE','test',$3,50000,1500,now()) RETURNING "id"`,
        [randomUUID(), randomUUID(), `pay-${randomUUID()}`],
      );
      return r.rows[0].id as string;
    };

    it('enforces unique idempotency keys (no duplicate payment processing)', async () => {
      const key = `dup-${randomUUID()}`;
      const ins = () =>
        q(
          `INSERT INTO finance.payments ("userId","creatorAccountId","purpose","provider","idempotencyKey","amountKobo","commissionBps","updatedAt")
           VALUES ($1,$2,'PURCHASE','test',$3,50000,1500,now())`,
          [randomUUID(), randomUUID(), key],
        );
      await ins();
      await expect(ins()).rejects.toThrow(/duplicate key/);
    });

    it('allows lifecycle changes but freezes amount and commission', async () => {
      const id = await payment();
      await q(`UPDATE finance.payments SET "status"='SUCCEEDED' WHERE "id"=$1`, [id]);
      await expectRejects(() => q(`UPDATE finance.payments SET "amountKobo"=1 WHERE "id"=$1`, [id]), /immutable/);
      await expectRejects(() => q(`UPDATE finance.payments SET "commissionBps"=0 WHERE "id"=$1`, [id]), /immutable/);
      await expectRejects(() => q(`DELETE FROM finance.payments WHERE "id"=$1`, [id]), /cannot be deleted/);
    });

    it('prevents refunding more than was paid', async () => {
      const id = await payment();
      await expectRejects(
        () => q(`UPDATE finance.payments SET "refundedKobo"=50001 WHERE "id"=$1`, [id]),
        /payments_amounts_valid/,
      );
    });

    it('makes webhook events idempotent per provider event id', async () => {
      const ev = `evt-${randomUUID()}`;
      const ins = () =>
        q(`INSERT INTO finance.webhook_events ("provider","eventId","eventType","signatureValid","payload") VALUES ('test',$1,'charge.success',true,'{}')`, [ev]);
      await ins();
      await expect(ins()).rejects.toThrow(/duplicate key/);
    });
  });

  describe('audit + consent', () => {
    it('audit log is append-only', async () => {
      const r = await q(`INSERT INTO public.audit_logs ("action","resourceType") VALUES ('test.action','test') RETURNING "id"`);
      const id = r.rows[0].id;
      await expectRejects(() => q(`UPDATE public.audit_logs SET "action"='tampered' WHERE "id"=$1`, [id]), /append-only/);
      await expectRejects(() => q(`DELETE FROM public.audit_logs WHERE "id"=$1`, [id]), /append-only/);
    });

    it('consent records can be revoked but not rewritten or deleted', async () => {
      const r = await q(
        `INSERT INTO identity.consent_records ("subjectUserId","kind","documentVersion","version")
         VALUES ($1,'TERMS_OF_SERVICE','2026-11-01',1) RETURNING "id"`,
        [randomUUID()],
      );
      const id = r.rows[0].id;
      await q(`UPDATE identity.consent_records SET "revokedAt"=now(), "revokedReason"='user request' WHERE "id"=$1`, [id]);
      await expectRejects(() => q(`UPDATE identity.consent_records SET "documentVersion"='x' WHERE "id"=$1`, [id]), /immutable/);
      await expectRejects(() => q(`DELETE FROM identity.consent_records WHERE "id"=$1`, [id]), /cannot be deleted/);
    });
  });

  describe('content & membership constraints', () => {
    async function seedCreator() {
      const u = await q(
        `INSERT INTO public.users ("email","passwordHash","updatedAt") VALUES ($1,'x',now()) RETURNING "id"`,
        [`t-${randomUUID()}@example.test`],
      );
      const ca = await q(
        `INSERT INTO public.creator_accounts ("userId","updatedAt") VALUES ($1,now()) RETURNING "id"`,
        [u.rows[0].id],
      );
      return { userId: u.rows[0].id as string, creatorId: ca.rows[0].id as string };
    }

    it('rejects lower-case violations and bad usernames', async () => {
      await expectRejects(
        () => q(`INSERT INTO public.users ("email","passwordHash","updatedAt") VALUES ('MixedCase@Example.test','x',now())`),
        /users_email_lowercase/,
      );
      const { creatorId } = await seedCreator();
      await expectRejects(
        () => q(`INSERT INTO public.creator_profiles ("creatorAccountId","username","displayName","updatedAt") VALUES ($1,'Bad Name!','x',now())`, [creatorId]),
        /creator_profiles_username_format/,
      );
    });

    it('refuses to schedule or publish content without completed rights/consent', async () => {
      const { userId, creatorId } = await seedCreator();
      await expectRejects(
        () =>
          q(
            `INSERT INTO public.content ("creatorAccountId","authoredByUserId","type","title","status","publishedAt","rightsComplete","updatedAt")
             VALUES ($1,$2,'PHOTO','t','PUBLISHED',now(),false,now())`,
            [creatorId, userId],
          ),
        /content_publish_requires_rights/,
      );
      await q(
        `INSERT INTO public.content ("creatorAccountId","authoredByUserId","type","title","status","publishedAt","rightsComplete","updatedAt")
         VALUES ($1,$2,'PHOTO','t','PUBLISHED',now(),true,now())`,
        [creatorId, userId],
      );
    });

    it('allows only one live subscription per subscriber per creator', async () => {
      const { creatorId } = await seedCreator();
      const subscriber = (await seedCreator()).userId;
      const tier = await q(
        `INSERT INTO public.membership_tiers ("creatorAccountId","name","monthlyPriceKobo","updatedAt") VALUES ($1,'Gold',500000,now()) RETURNING "id"`,
        [creatorId],
      );
      const sub = (status: string) =>
        q(
          `INSERT INTO public.subscriptions ("subscriberId","creatorAccountId","tierId","interval","status","priceKobo","updatedAt")
           VALUES ($1,$2,$3,'MONTHLY',$4::public."SubscriptionStatus",500000,now())`,
          [subscriber, creatorId, tier.rows[0].id, status],
        );
      await sub('ACTIVE');
      await expect(sub('ACTIVE')).rejects.toThrow(/subscriptions_one_live_per_creator/);
      await sub('CANCELLED'); // historical rows are unrestricted
    });
  });
});
