/**
 * Seed data. Uses node-postgres directly (not the Prisma client) so it runs anywhere, deterministically,
 * and is idempotent (ON CONFLICT DO NOTHING).
 *
 *   npm run db:seed -w apps/api                 → reference data only (safe everywhere)
 *   SEED_DEMO=true npm run db:seed -w apps/api  → also fictional demo accounts (refused in production)
 *
 * Demo staff passwords are randomly generated at seed time and printed once. Nothing secret is committed.
 * Demo creators are FICTIONAL, GENERAL-classification only, and carry no media.
 */
import { randomBytes, randomUUID } from 'crypto';
import { Client } from 'pg';
import { hashPassword } from '../src/common/crypto/password';
import { pgUrl } from './pg-url';

const demo = process.env.SEED_DEMO === 'true';
if (demo && process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo accounts in production');

const POLICY: Array<[string, unknown, string]> = [
  ['gates.live_transactions', true, 'Runtime pause switch. false = pause all live transactions (cannot enable beyond deployment approval).'],
  ['gates.restricted_content', true, 'Runtime pause switch for SUGGESTIVE/SENSUAL content.'],
  ['gates.explicit_content', true, 'Runtime pause switch for EXPLICIT content.'],
  ['commission.platform_bps', 1500, '15% platform commission. Approved by the business owner on 2026-11-28 (DECISIONS D-05).'],
  ['payout.minimum_kobo', 10_000_000, 'Minimum payout request ₦100,000 (10,000,000 kobo). Approved by the business owner on 2026-11-28 (DECISIONS D-05).'],
  ['subscription.grace_days', 3, 'Days of access retained after a failed renewal before lapsing.'],
  ['discovery.emerging_window_days', 60, 'Newly approved creators are eligible for the Emerging shelf for this many days.'],
  ['moderation.sla_hours.content', 24, 'Target hours to first moderator decision on submitted content.'],
  ['moderation.sla_hours.emergency', 1, 'Target hours for suspected-minor / NCII escalations.'],
  ['age.minimum_years', 18, 'Minimum age. Not configurable below 18.'],
];

const CATEGORIES = [
  'Photography & Art',
  'Fashion & Style',
  'Music & Audio',
  'Storytelling & Fiction',
  'Fitness & Wellness',
  'Lifestyle & Travel',
  'Boudoir & Glamour',
  'Studio Productions',
];

// Chart of accounts (platform-level). Per-creator and per-studio payable accounts are created on demand
// with codes CREATOR:<id>:PAYABLE and STUDIO:<id>:PAYABLE.
const LEDGER: Array<[string, string, string, string]> = [
  ['PROCESSOR_CLEARING', 'Funds held at payment processor (pending settlement)', 'ASSET', 'PROCESSOR'],
  ['PLATFORM_BANK', 'Platform bank account', 'ASSET', 'PLATFORM'],
  ['PAYOUTS_IN_TRANSIT', 'Payouts initiated, not yet confirmed paid', 'ASSET', 'PLATFORM'],
  ['PLATFORM_COMMISSION_REVENUE', 'Platform commission revenue', 'REVENUE', 'PLATFORM'],
  ['PROCESSOR_FEE_EXPENSE', 'Payment processing fees', 'EXPENSE', 'PLATFORM'],
  ['CHARGEBACK_LOSS_EXPENSE', 'Chargebacks lost and not recoverable from creators', 'EXPENSE', 'PLATFORM'],
  ['REFUND_CLEARING', 'Refunds pending processor confirmation', 'ASSET', 'PLATFORM'],
];

async function main() {
  const c = new Client({ connectionString: pgUrl(process.env.DATABASE_URL) });
  await c.connect();
  try {
    await c.query('BEGIN');

    for (const [key, value, description] of POLICY)
      await c.query(
        `INSERT INTO public.policy_settings ("key","value","description","updatedAt") VALUES ($1,$2::jsonb,$3,now()) ON CONFLICT ("key") DO NOTHING`,
        [key, JSON.stringify(value), description],
      );

    for (const [i, name] of CATEGORIES.entries())
      await c.query(
        `INSERT INTO public.categories ("slug","name","sortOrder") VALUES ($1,$2,$3) ON CONFLICT ("slug") DO NOTHING`,
        [name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''), name, i],
      );

    for (const [code, name, type, owner] of LEDGER)
      await c.query(
        `INSERT INTO finance.ledger_accounts ("code","name","type","ownerType") VALUES ($1,$2,$3::finance."LedgerAccountType",$4::finance."LedgerOwnerType") ON CONFLICT ("code") DO NOTHING`,
        [code, name, type, owner],
      );

    if (demo) await seedDemo(c);
    await c.query('COMMIT');
    console.log(`Seed complete (${demo ? 'reference + demo' : 'reference only'}).`);
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}

async function seedDemo(c: Client) {
  const printed: string[] = [];
  const mkUser = async (email: string, roles: string[], displayName: string) => {
    const existing = await c.query(`SELECT "id" FROM public.users WHERE "email"=$1`, [email]);
    if (existing.rowCount) return existing.rows[0].id as string;
    const pw = randomBytes(12).toString('base64url');
    const id = randomUUID();
    await c.query(
      `INSERT INTO public.users ("id","email","emailVerifiedAt","passwordHash","roles","status","updatedAt")
       VALUES ($1,$2,now(),$3,$4::public."UserRole"[],'ACTIVE',now())`,
      [id, email, await hashPassword(pw), roles],
    );
    await c.query(`INSERT INTO public.subscriber_profiles ("userId","displayName","updatedAt") VALUES ($1,$2,now())`, [id, displayName]);
    printed.push(`${email.padEnd(34)} ${roles.join(',').padEnd(20)} ${pw}`);
    return id;
  };

  for (const [role, email] of [
    ['SUPER_ADMIN', 'superadmin@zeitgeist.test'],
    ['MODERATOR', 'moderator@zeitgeist.test'],
    ['FINANCE_ADMIN', 'finance@zeitgeist.test'],
    ['SUPPORT_ADMIN', 'support@zeitgeist.test'],
  ] as const)
    await mkUser(email, [role], role);
  await mkUser('subscriber@zeitgeist.test', ['SUBSCRIBER'], 'Demo Subscriber');

  const creators: Array<[string, string, string, string, string[]]> = [
    ['velvet_hour', 'Velvet Hour', 'Slow-burn storytelling and audio essays. Fictional demo creator.', 'velvet@zeitgeist.test', ['storytelling', 'audio']],
    ['lagos_noir', 'Lagos Noir', 'Street and portrait photography after dark. Fictional demo creator.', 'noir@zeitgeist.test', ['photography', 'editorial']],
    ['atelier_ife', 'Atelier Ife', 'Fashion studio diaries and styling sessions. Fictional demo creator.', 'ife@zeitgeist.test', ['fashion', 'style']],
  ];
  for (const [username, display, bio, email, tags] of creators) {
    const userId = await mkUser(email, ['INDIVIDUAL_CREATOR'], display);
    const ex = await c.query(`SELECT "id" FROM public.creator_accounts WHERE "userId"=$1`, [userId]);
    if (ex.rowCount) continue;
    const ca = await c.query(
      `INSERT INTO public.creator_accounts ("userId","status","approvedAt","updatedAt") VALUES ($1,'APPROVED',now(),now()) RETURNING "id"`,
      [userId],
    );
    await c.query(
      `INSERT INTO public.creator_profiles ("creatorAccountId","username","displayName","bio","tags","isListed","emergingUntil","updatedAt")
       VALUES ($1,$2,$3,$4,$5,true, now() + interval '60 days', now())`,
      [ca.rows[0].id, username, display, bio, tags],
    );
    await c.query(
      `INSERT INTO public.membership_tiers ("creatorAccountId","name","description","benefits","rank","monthlyPriceKobo","annualPriceKobo","updatedAt")
       VALUES ($1,'Insider','Behind-the-scenes releases and early access.',ARRAY['Members-only releases','Early access'],1,350000,3500000,now()),
              ($1,'Inner Circle','Everything in Insider plus premium series.',ARRAY['Premium series','Priority replies (Phase 2)'],2,900000,9000000,now())`,
      [ca.rows[0].id],
    );
  }

  if (printed.length) {
    console.log('\nDEMO ACCOUNTS (passwords shown once — they are not stored anywhere in plain text):');
    console.log(printed.join('\n'));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
