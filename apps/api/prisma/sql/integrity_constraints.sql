-- ZEITGEIST PRIVATE — database integrity layer (PostgreSQL 16)
--
-- Things Prisma's schema language cannot express: CHECK constraints, partial unique indexes, GIN indexes,
-- append-only enforcement, and the balanced double-entry ledger guarantee.
--
-- Idempotent: safe to re-run. Apply AFTER the Prisma init migration:
--     npm run db:deploy -w apps/api     # applies prisma/migrations
--     npm run db:integrity -w apps/api  # applies this file (or paste it into a --create-only migration)
--
-- Column names are Prisma camelCase and therefore quoted.

BEGIN;

-- ────────────────────────── helpers ──────────────────────────

CREATE OR REPLACE FUNCTION public.zg_add_check(tbl regclass, cname text, expr text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl AND conname = cname) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (%s)', tbl, cname, expr);
  END IF;
END $$;

-- ────────────────────────── CHECK constraints ──────────────────────────

SELECT public.zg_add_check('public.users', 'users_email_lowercase', '"email" = lower("email")');
SELECT public.zg_add_check('public.creator_profiles', 'creator_profiles_username_format', '"username" ~ ''^[a-z0-9_]{3,30}$''');
SELECT public.zg_add_check('public.membership_tiers', 'membership_tiers_prices_nonneg',
  '"monthlyPriceKobo" >= 0 AND ("annualPriceKobo" IS NULL OR "annualPriceKobo" >= 0) AND "rank" >= 1');
SELECT public.zg_add_check('public.subscriptions', 'subscriptions_price_nonneg', '"priceKobo" >= 0');
SELECT public.zg_add_check('public.subscriptions', 'subscriptions_period_order',
  '"currentPeriodEnd" IS NULL OR "currentPeriodStart" IS NULL OR "currentPeriodEnd" > "currentPeriodStart"');
SELECT public.zg_add_check('public.purchases', 'purchases_price_nonneg', '"priceKobo" >= 0');
SELECT public.zg_add_check('public.purchases', 'purchases_single_product',
  '(("contentId" IS NOT NULL)::int + ("collectionId" IS NOT NULL)::int + ("experienceId" IS NOT NULL)::int) = 1');
SELECT public.zg_add_check('public.collections', 'collections_price_nonneg', '"priceKobo" >= 0');
SELECT public.zg_add_check('public.experiences', 'experiences_price_nonneg', '"priceKobo" >= 0');
SELECT public.zg_add_check('public.content', 'content_price_positive', '"priceKobo" IS NULL OR "priceKobo" > 0');
-- Restricted content can never be scheduled/published unless rights and consent are recorded complete.
SELECT public.zg_add_check('public.content', 'content_publish_requires_rights',
  '"status" NOT IN (''SCHEDULED'',''PUBLISHED'') OR "rightsComplete" = true');
SELECT public.zg_add_check('public.content', 'content_published_has_timestamp',
  '"status" <> ''PUBLISHED'' OR "publishedAt" IS NOT NULL');
SELECT public.zg_add_check('public.creator_studio_relationships', 'studio_share_bps_range',
  '"studioShareBps" BETWEEN 0 AND 10000');
SELECT public.zg_add_check('identity.consent_records', 'consent_version_positive', '"version" >= 1');
SELECT public.zg_add_check('finance.payments', 'payments_amounts_valid',
  '"amountKobo" > 0 AND "commissionBps" BETWEEN 0 AND 10000 AND "refundedKobo" BETWEEN 0 AND "amountKobo"');
SELECT public.zg_add_check('finance.ledger_entries', 'ledger_entries_amount_positive', '"amountKobo" > 0');
SELECT public.zg_add_check('finance.refunds', 'refunds_amount_positive', '"amountKobo" > 0');
SELECT public.zg_add_check('finance.disputes', 'disputes_amount_positive', '"amountKobo" > 0');
SELECT public.zg_add_check('finance.payouts', 'payouts_amount_positive', '"amountKobo" > 0');
SELECT public.zg_add_check('finance.settlement_records', 'settlement_net_consistent',
  '"grossKobo" - "feeKobo" = "netKobo" AND "feeKobo" >= 0');

-- ────────────────────────── Partial unique indexes ──────────────────────────

-- A subscriber can hold at most one live subscription per creator.
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_one_live_per_creator
  ON public.subscriptions ("subscriberId", "creatorAccountId")
  WHERE "status" IN ('INCOMPLETE','ACTIVE','PAST_DUE');

-- One non-revoked tier entitlement per subscription (prevents duplicate grants on retried webhooks).
CREATE UNIQUE INDEX IF NOT EXISTS entitlements_one_per_subscription
  ON public.entitlements ("subscriptionId")
  WHERE "subscriptionId" IS NOT NULL AND "revokedAt" IS NULL;

-- One non-revoked entitlement per purchase.
CREATE UNIQUE INDEX IF NOT EXISTS entitlements_one_per_purchase
  ON public.entitlements ("purchaseId")
  WHERE "purchaseId" IS NOT NULL AND "revokedAt" IS NULL;

-- A creator has at most one pending-or-active relationship with a given studio.
CREATE UNIQUE INDEX IF NOT EXISTS creator_studio_one_open_link
  ON public.creator_studio_relationships ("creatorAccountId", "studioId")
  WHERE "status" IN ('INVITED','ACTIVE');

-- One default payout destination per owner.
CREATE UNIQUE INDEX IF NOT EXISTS payout_destinations_one_default
  ON finance.payout_destinations ("ownerType", "ownerId")
  WHERE "isDefault" = true AND "revokedAt" IS NULL;

-- Only one open appeal per moderation case.
CREATE UNIQUE INDEX IF NOT EXISTS appeals_one_open_per_case
  ON public.appeals ("caseId")
  WHERE "status" = 'SUBMITTED';

-- ────────────────────────── Search indexes ──────────────────────────

CREATE INDEX IF NOT EXISTS creator_profiles_tags_gin ON public.creator_profiles USING GIN ("tags");
CREATE INDEX IF NOT EXISTS content_tags_gin          ON public.content          USING GIN ("tags");
CREATE INDEX IF NOT EXISTS creator_profiles_username_prefix
  ON public.creator_profiles ("username" text_pattern_ops);

-- ────────────────────────── Append-only enforcement ──────────────────────────

CREATE OR REPLACE FUNCTION public.zg_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on %.% is not permitted: table is append-only', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'finance.ledger_transactions',
    'finance.ledger_entries',
    'public.audit_logs',
    'public.moderation_actions'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zg_append_only ON %s', t);
    EXECUTE format('CREATE TRIGGER zg_append_only BEFORE UPDATE OR DELETE ON %s
                    FOR EACH ROW EXECUTE FUNCTION public.zg_forbid_mutation()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS zg_no_truncate ON %s', t);
    EXECUTE format('CREATE TRIGGER zg_no_truncate BEFORE TRUNCATE ON %s
                    FOR EACH STATEMENT EXECUTE FUNCTION public.zg_forbid_mutation()', t);
  END LOOP;
END $$;

-- Ledger accounts may be renamed but never deleted, and their identity is fixed.
CREATE OR REPLACE FUNCTION finance.zg_ledger_account_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ledger accounts cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."type" <> OLD."type" OR NEW."currency" <> OLD."currency"
     OR NEW."ownerType" <> OLD."ownerType" OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId" THEN
    RAISE EXCEPTION 'ledger account code/type/currency/owner are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zg_ledger_account_guard ON finance.ledger_accounts;
CREATE TRIGGER zg_ledger_account_guard BEFORE UPDATE OR DELETE ON finance.ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION finance.zg_ledger_account_guard();

-- Payment economics are fixed at creation; only lifecycle columns may change.
CREATE OR REPLACE FUNCTION finance.zg_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payments cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."amountKobo" <> OLD."amountKobo" OR NEW."commissionBps" <> OLD."commissionBps"
     OR NEW."currency" <> OLD."currency" OR NEW."userId" <> OLD."userId"
     OR NEW."creatorAccountId" <> OLD."creatorAccountId" OR NEW."idempotencyKey" <> OLD."idempotencyKey" THEN
    RAISE EXCEPTION 'payment amount, commission, currency, parties and idempotency key are immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zg_payment_guard ON finance.payments;
CREATE TRIGGER zg_payment_guard BEFORE UPDATE OR DELETE ON finance.payments
  FOR EACH ROW EXECUTE FUNCTION finance.zg_payment_guard();

-- Consent records are versioned and append-only; the only permitted change is recording a revocation.
CREATE OR REPLACE FUNCTION identity.zg_consent_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'consent records cannot be deleted; erase via the retention workflow' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'revokedAt' - 'revokedReason') IS DISTINCT FROM (to_jsonb(OLD) - 'revokedAt' - 'revokedReason') THEN
    RAISE EXCEPTION 'consent records are immutable; create a new version instead' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zg_consent_guard ON identity.consent_records;
CREATE TRIGGER zg_consent_guard BEFORE UPDATE OR DELETE ON identity.consent_records
  FOR EACH ROW EXECUTE FUNCTION identity.zg_consent_guard();

-- ────────────────────────── Balanced double-entry ledger ──────────────────────────
-- Checked at COMMIT (deferred) so a transaction row and its entries can be inserted in any order
-- inside one DB transaction. An unbalanced or single-sided posting makes the COMMIT fail.

CREATE OR REPLACE FUNCTION finance.zg_assert_transaction_balanced(txn uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  n int;
  bad record;
BEGIN
  SELECT count(*) INTO n FROM finance.ledger_entries WHERE "transactionId" = txn;
  IF n < 2 THEN
    RAISE EXCEPTION 'ledger transaction % has % entries; at least 2 required', txn, n
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT e."currency" AS currency,
         sum(CASE WHEN e."direction" = 'DEBIT'  THEN e."amountKobo" ELSE 0 END) AS debits,
         sum(CASE WHEN e."direction" = 'CREDIT' THEN e."amountKobo" ELSE 0 END) AS credits
    INTO bad
    FROM finance.ledger_entries e
   WHERE e."transactionId" = txn
   GROUP BY e."currency"
  HAVING sum(CASE WHEN e."direction" = 'DEBIT' THEN e."amountKobo" ELSE -e."amountKobo" END) <> 0
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'ledger transaction % is unbalanced in %: debits=% credits=%',
      txn, bad.currency, bad.debits, bad.credits USING ERRCODE = 'check_violation';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION finance.zg_entry_balance_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM finance.zg_assert_transaction_balanced(NEW."transactionId");
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION finance.zg_txn_balance_trigger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM finance.zg_assert_transaction_balanced(NEW."id");
  RETURN NULL;
END $$;

-- An entry's currency must match its account's currency.
CREATE OR REPLACE FUNCTION finance.zg_entry_currency_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE acct_currency text;
BEGIN
  SELECT "currency"::text INTO acct_currency FROM finance.ledger_accounts WHERE "id" = NEW."accountId";
  IF acct_currency IS DISTINCT FROM NEW."currency"::text THEN
    RAISE EXCEPTION 'entry currency % does not match account currency %', NEW."currency", acct_currency
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS zg_entry_currency_guard ON finance.ledger_entries;
CREATE TRIGGER zg_entry_currency_guard BEFORE INSERT ON finance.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION finance.zg_entry_currency_guard();

DROP TRIGGER IF EXISTS zg_entry_balanced ON finance.ledger_entries;
CREATE CONSTRAINT TRIGGER zg_entry_balanced AFTER INSERT ON finance.ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance.zg_entry_balance_trigger();

DROP TRIGGER IF EXISTS zg_txn_balanced ON finance.ledger_transactions;
CREATE CONSTRAINT TRIGGER zg_txn_balanced AFTER INSERT ON finance.ledger_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance.zg_txn_balance_trigger();

-- Convenience view: current balance per ledger account (credits positive for LIABILITY/REVENUE/EQUITY).
CREATE OR REPLACE VIEW finance.ledger_account_balances AS
SELECT a."id" AS "accountId", a."code", a."type", a."ownerType", a."ownerId", a."currency",
       COALESCE(sum(CASE WHEN e."direction" = 'DEBIT' THEN e."amountKobo" ELSE -e."amountKobo" END), 0) AS "debitMinusCreditKobo"
  FROM finance.ledger_accounts a
  LEFT JOIN finance.ledger_entries e ON e."accountId" = a."id"
 GROUP BY a."id";

-- ────────────────────────── Schema isolation ──────────────────────────
-- Identity and finance schemas are not readable via PUBLIC. A dedicated low-privilege runtime role
-- should be granted USAGE only where its module needs it (see docs/ARCHITECTURE.md → Data isolation).

REVOKE ALL ON SCHEMA identity FROM PUBLIC;
REVOKE ALL ON SCHEMA finance  FROM PUBLIC;

COMMIT;
