# ZEITGEIST PRIVATE

*Your world. Your audience. Your terms.*

Premium, mobile-first creator membership marketplace (Nigeria first, NGN). Modular-monolith: **Next.js + Tailwind** web/PWA, **NestJS** API, **PostgreSQL + Prisma**, **Redis**, private **S3-compatible** media storage.

> **Status: Stage 1 of 7 complete** (foundation, design system, database). Authentication, creator accounts, publishing, memberships, payments, studio/admin consoles and trust & safety are **not built yet** — see [docs/PLAN.md](docs/PLAN.md). Nothing in this repo simulates a payment or a verification.

## Safety posture (read first)

Restricted adult content, explicit content and **all live transactions are disabled by default**. Each gate opens only when its deployment toggle **and** the matching written approval reference are present, and the API refuses to boot otherwise. See [docs/DECISIONS.md](docs/DECISIONS.md) — several items need a human/legal decision before Stage 4 and before any restricted content is enabled.

## Layout

```
apps/api      NestJS API (config, crypto, permissions, activation gates, payment-adapter contract, audit)
  prisma/     schema.prisma · sql/integrity_constraints.sql · seed.ts
apps/web      Next.js PWA (design system, app shell, service worker, CSP middleware)
docs/         PLAN · ARCHITECTURE · DECISIONS · TEST_REPORT
```

## Quick start

Requires Node ≥ 20, Docker (or local Postgres 16 / Redis 7 / MinIO).

```bash
npm install
cp .env.example apps/api/.env            # then generate real secrets (commands inside the file)
npm run infra:up                          # Postgres, Redis, MinIO (private buckets)

# Database — run on a machine that can download Prisma engines (binaries.prisma.sh)
npm run db:generate
npx prisma migrate dev --name init --schema apps/api/prisma/schema.prisma
npx prisma migrate dev --create-only --name integrity_constraints --schema apps/api/prisma/schema.prisma
#   → paste the contents of apps/api/prisma/sql/integrity_constraints.sql into the new migration.sql, then:
npx prisma migrate dev --schema apps/api/prisma/schema.prisma
npm run db:seed                           # reference data (gates, categories, chart of accounts)
SEED_DEMO=true npm run db:seed            # optional: fictional demo accounts (refused in production)

npm run dev:api                           # http://localhost:4000  (OpenAPI: /api/docs)
npm run dev:web                           # http://localhost:3000
```

`npm run db:integrity` applies the same SQL idempotently without creating a migration (useful for ad-hoc environments).

## Scripts

| | |
|---|---|
| `npm run typecheck` | TypeScript, both apps |
| `npm test` | API unit + HTTP tests, web unit/component tests |
| `npm run test:integration -w apps/api` | DB integrity tests (needs `TEST_DATABASE_URL` pointing at a migrated DB) |
| `npm run build` | Production builds |

## Environment

`.env.example` documents every variable. Highlights: `DATA_ENCRYPTION_KEYS` (versioned key ring for field encryption), `BLIND_INDEX_KEY`, `SESSION_SECRET`, `MEDIA_URL_SIGNING_SECRET`, and the activation gates (`LIVE_TRANSACTIONS_ENABLED`, `RESTRICTED_CONTENT_ENABLED`, `EXPLICIT_CONTENT_ENABLED`, `PAYMENT_PROVIDER_APPROVAL_REF`, `LEGAL_APPROVAL_REF`).

## Deployment

This stack needs a Node runtime, PostgreSQL, Redis and S3-compatible storage. It is **not suitable for shared cPanel hosting**. See D-07 in [docs/DECISIONS.md](docs/DECISIONS.md). Full deployment instructions are delivered in Stage 7.


## Status (2026-11-28)

Stages 1–2 are built and tested (see `docs/TEST_REPORT.md`). **Nothing is deployed and the platform cannot take real users or money yet** — see `docs/GO_LIVE.md` for exactly why and what is needed. Legal texts in `docs/legal/` are drafts for counsel. Owner decisions recorded in `docs/DECISIONS.md`.
