# Stage 1 test report

Run date: 2026-11-28 · Node 22 · PostgreSQL 16.15 (local) · Next 15.5 · NestJS 11.

## Results

| Suite | Tests | Result | What it proves |
|---|---:|---|---|
| API unit — config | 6 | ✅ | Gates default closed; refuses to boot with a gate open and no approval reference; rejects short/placeholder secrets and non-HTTPS in prod; key-ring selection |
| API unit — encryption & passwords | 9 | ✅ | AES-GCM round-trip, non-determinism, **context binding**, tamper detection, **key rotation**, blind index; scrypt verify/salt/length bounds |
| API unit — permissions | 13 | ✅ | Support can't read identity/finance/messages; moderators can't touch finance; super-admin-only permissions; studio delegation rules incl. revocation |
| API unit — activation gates | 5 | ✅ | Fail-closed logic; runtime policy can pause but never open |
| API unit — audit | 4 | ✅ | PII/secret redaction, canonical JSON, hash-chain tamper evidence |
| API unit — payment adapter | 1 | ✅ | Every operation rejects (no simulated success). *This test caught a real bug (synchronous throw instead of rejected promise), now fixed.* |
| API HTTP (Nest + supertest, DB/Redis faked) | 9 | ✅ | Liveness/readiness, platform flags, security headers/CSP, CORS lock-down, validation (unknown fields rejected), no internal leakage, error envelope, OpenAPI, rate limiting |
| **API DB integrity (real PostgreSQL)** | 17 | ✅ | Balanced multi-leg ledger; unbalanced / single-sided / empty transactions rejected at COMMIT; ledger, audit and consent append-only; payment amount/commission immutable; refund ≤ paid; duplicate idempotency key and webhook event rejected; publish requires rights; username/email format; one live subscription per creator |
| Web — design tokens | 19 | ✅ | Every text/background/focus pairing ≥ WCAG AA |
| Web — service worker policy | 5 | ✅ | Allow-list only; never API/media/authenticated/signed/cross-origin/no-store; safe notification paths |
| Web — navigation | 5 | ✅ | Matches the brief exactly for subscriber/creator/admin; mobile overflow |
| Web — components & lib | 10 | ✅ | Button loading/busy + no accidental submit; label/hint/error ARIA; switch; alert vs status; **no dead links** in shell; API error envelope; network error; kobo formatting |
| `tsc` typecheck (api + web) | — | ✅ | No TypeScript errors |
| `next build` (production) | — | ✅ | Compiles, types valid, 8 routes |
| Production smoke (`next start`) | — | ✅ | CSP with per-request nonce applied to scripts; HSTS; `/sw.js` `no-cache` + `Service-Worker-Allowed`; manifest valid; `/design-system` is 404 in production; robots disallows all |

Totals: API 63 (46 + 17 DB), Web 39.

## Known limitations of this run (please read)

1. **Prisma could not run in the sandbox** (engine downloads from `binaries.prisma.sh` are blocked by network policy). Therefore:
   * `schema.prisma` was validated with `@prisma/internals` (54 models, 47 enums, 3 DB schemas: valid) but **`prisma generate` and `prisma migrate` have not been executed**. No Prisma init migration is committed; generate it with the Quick Start steps.
   * The DB integrity tests ran against a scratch database built from a **throwaway DDL rendering of the schema** (tables, columns, enums, primary and unique keys — no foreign keys or non-unique indexes), then the real `integrity_constraints.sql`. This genuinely exercises the triggers/CHECKs/partial indexes, but **foreign-key and index parity with Prisma's migration is unverified**. Re-run `npm run test:integration -w apps/api` against a Prisma-migrated database to close this.
   * Prisma-backed code (`AuditService.record`, `ActivationGateService` DB reads, `PrismaService`) typechecks against the un-generated Prisma stub and is exercised only through fakes.
2. The seed was run against the scratch DB (reference + demo, twice for idempotency; production refusal confirmed), not a Prisma-migrated DB.
3. No browser/device testing yet (installability, iOS safe areas, screen-reader pass). Planned for Stage 7 with Playwright.
4. Dependency audit (`npm audit`) not yet triaged.


---

# Stage 2 test report (auth, identity, creators, studios)

Run date: 2026-11-28 · same toolchain as Stage 1.

| Suite | Tests | Result | What it proves |
|---|---:|---|---|
| API unit — primitives | 14 | ✅ | TOTP matches **RFC 6238 vectors**; ±1-step window and step counter; token entropy/keyed hashing; OTP format; password policy (common bases like `Password1234` caught — *a real gap this test found*); username/reserved-name/contact-detail rules; exact age calculation |
| API unit — legal gate | 2 | ✅ | Production refuses sign-up until both legal texts have a published version |
| API unit — FakePrisma guard | 1 | ✅ | The test double rejects unknown columns, bad enum values, missing required columns and nulls — validated against a snapshot of the real schema |
| **API end-to-end (Nest + supertest, 20 flows)** | 20 | ✅ | Default-deny; age/terms/password validation; anti-enumeration on register, reset and phone; consent records; hashed passwords and hashed single-use tokens; email-verify-before-login; HttpOnly + SameSite cookie; CSRF enforced; server-side logout; lockout; reset revokes all sessions; change-password; **MFA enrolment, partial-session enforcement, TOTP replay rejection, single-use recovery codes**; staff cannot disable MFA / are blocked without it; phone OTP; rate limit; creator path (apply → profile → identity → submit → staff review → approval → public profile); **under-18 DOB stored nowhere**; identity encrypted with context binding; **duplicate-ID flag blocks approval**; approval impossible without an approved verification; privileged identity read needs reason + step-up and is audited first; public profile exposes a strict whitelist; studios: pending until staff verify business, owner-only access without enumeration, share cap, creator-chosen grants, delegation limited to grants, immediate revocation; audit trail contains no secrets or identity data |
| API DB integrity (real PostgreSQL, scratch schema) | 17 | ✅ | Unchanged from Stage 1; re-run after the schema edit |
| Web — auth forms + all earlier suites | 42 | ✅ | Registration UI is closed unless explicitly opened; server error shown and button recovers; MFA code step sends the in-memory CSRF token with credentials |
| `tsc` (api + web), `next build` | — | ✅ | 11 routes compile |

Totals: API 83 + 17 DB, Web 42. Mutation spot-check: disabling the CSRF comparison makes the CSRF test fail.

## Limitations specific to Stage 2 (please read)
1. **No real Prisma.** All Stage 2 services were exercised against `FakePrisma`, which enforces column names, enum values and required fields from the real schema but is **not** a database: unique-violation behaviour is simulated, there are no transactions, and no SQL runs. Generate and run the migrations, then add integration tests against a real DB before relying on any of this.
2. Email, SMS and bank/identity vendors are not connected. Mail/SMS tests use captured fakes; production defaults refuse.
3. The reviewer must read an identity (`identity:read`, super-admin only, MFA step-up) before approving it; the system does not yet *force* that order. Moderator-level verification review is not enabled — a product decision for D-04.
4. Studio *manager* invitations (adding staff to a studio) are deferred: doing it properly needs a notification inbox and consent from the invitee (Stage 3/5).
5. Account deletion/erasure endpoints exist at service level (`IdentityService.erase`) but are not exposed over HTTP yet.
6. No browser/device testing yet.

## Stage 3 — media, publishing, moderation, delivery
11 e2e tests (`apps/api/test/stage3.e2e.spec.ts`): upload gating and byte sniffing (declared JPEG that is text is refused, nothing stored); unguessable server-chosen keys and one-shot upload sessions; rights/consent declaration, access rules, scan-clearance gate, human moderation decisions (creators cannot approve); restricted content has no public preview; public feed exposes metadata only; signed URLs bound to the viewing user, with access re-checked at delivery (unfollow after minting → 404); expired/revoked tier entitlements; age-assurance requirement; runtime gate closure hides restricted content; takedown audited. Full API suite: 94 passed.
Not verified: S3Storage against a real bucket; a real malware scanner (none integrated — assets stay unpublishable in production until one is).


## Stage 4 — tiers, billing, ledger, refunds, payouts
18 e2e tests (`apps/api/test/stage4.e2e.spec.ts`) covering: tier validation, limits and rank hierarchy (and no leakage across creators); bank instructions with a unique reference and idempotent re-requests; no access before confirmation; exact-amount confirmation, one-time confirmation, unique bank reference with clean rollback; self-dealing blocks; rejection; gate-closed behaviour; renewal from period end, cancel-at-period-end, expiry; month-end date arithmetic; one-off purchases; full and partial refunds reversing the ledger exactly (including odd-kobo rounding); studio revenue share; payout minimum, verification, reservation, idempotency, no double-spend, approval/payment lifecycle, failure/rejection, cross-creator isolation; whole-ledger balance.
Full API suite: 112 passed. Real PostgreSQL: schema (with the new payment columns) and `integrity_constraints.sql` applied, 17 DB-integrity tests passed.
Web: 49 passed (new: payment instructions, billing panel, finance step-up retry, every available nav item has a real page). `next build` passes.
Not verified: concurrency under real row locks (the test double runs requests one at a time; services use `pg_advisory_xact_lock` and atomic status claims, which need a load test on real Postgres); the S3 adapter against a real bucket.
