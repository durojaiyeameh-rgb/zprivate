# Architecture (Stage 1)

## Shape

Modular monolith. One NestJS API process (plus a worker process from Stage 3), one Next.js app, PostgreSQL, Redis, private S3-compatible storage. Domains are Nest modules with explicit boundaries; there are no microservices.

```
Browser/PWA ──HTTPS──▶ Next.js (SSR, CSP nonce) ──cookie session──▶ NestJS API ──▶ PostgreSQL (public | identity | finance)
                                                                         ├────────▶ Redis (rate limits, sessions cache, BullMQ)
                                                                         └────────▶ S3 (private buckets only)
```

## Domain modules (target)

`auth` · `identity` (vault) · `creators` · `studios` · `content` · `media` · `discovery` · `memberships` · `entitlements` · `payments` · `ledger` · `payouts` · `moderation` · `notifications` · `analytics` · `admin` · `policy` · `audit`.
Stage 1 ships the cross-cutting foundations: `config`, `crypto`, `permissions`, `policy` (activation gates), `payments` (adapter contract), `audit`, `health`, `prisma`, `redis`.

## Data isolation

* **Three Postgres schemas.** `identity` (private_identities, verification_records, consent_records) and `finance` (ledger, payments, payouts…) are separate from `public`. `REVOKE ALL … FROM PUBLIC` is applied to both.
* **No single "everything" user table.** `users` holds only credentials/status. Profile, creator, identity and payment data live in separate tables.
* **Field-level encryption** (AES-256-GCM, versioned key ring, AAD bound to `table.column:rowId`) for legal name, DOB, address, ID numbers, payout account details, MFA secrets, message bodies. A keyed **blind index** supports duplicate-ID detection without decryption.
* **Single access path.** Only the (Stage 2) `IdentityVault` service may read the `identity` schema; it requires `identity:read`, a step-up MFA, a stated reason, and writes an audit record. No public DTO has a field that could carry identity data.
* **Hardening to apply at deploy (Stage 7):** separate DB roles — `zg_app` (public schema), `zg_identity` (identity schema, used only by the vault via a second connection pool), `zg_finance` (finance schema, used only by the ledger/payment services) — so a SQL-injection or logic bug in one module cannot read another's data.

## Money & ledger

* Integer **kobo** (`BigInt`) everywhere. Subscriptions snapshot price; payments snapshot commission bps.
* **Double-entry**: `ledger_transactions` → ≥2 `ledger_entries`; a **deferred constraint trigger** rejects any unbalanced or single-sided transaction at COMMIT; entries/transactions/audit rows are **append-only** (UPDATE/DELETE/TRUNCATE rejected); corrections are new reversing transactions. `idempotency_key` is globally unique, so a webhook retry cannot double-post.
* Chart of accounts (seeded): `PROCESSOR_CLEARING`, `PLATFORM_BANK`, `PAYOUTS_IN_TRANSIT`, `PLATFORM_COMMISSION_REVENUE`, `PROCESSOR_FEE_EXPENSE`, `CHARGEBACK_LOSS_EXPENSE`, `REFUND_CLEARING`; per-creator/studio `…:<id>:PAYABLE` liability accounts are created on demand.
* Typical charge of ₦1,000 at the 5% platform share: DR `PLATFORM_BANK` 100,000 · CR `CREATOR:<id>:PAYABLE` 95,000 · CR `PLATFORM_COMMISSION_REVENUE` 5,000. All products use `Zg\Revenue::split()`. Studio share splits the creator leg into creator + `STUDIO:<id>:PAYABLE`.
* `webhook_events` is unique on `(provider, eventId)` and stores only signature-verified payloads.

## Authorisation model

Permission-based RBAC (`apps/api/src/common/permissions`) **plus** resource checks in each module (ownership, studio delegation, entitlements). Highlights, all unit-tested: support staff cannot read identities, messages or finance; moderators cannot touch finance; only `SUPER_ADMIN` holds identity/policy/staff permissions; privileged permissions require step-up MFA and are always audited. Studio managers act for a creator only when the studio membership is live, the relationship is `ACTIVE` (creator-revocable), the creator explicitly granted that capability, and the manager holds it; payout-destination changes are never delegable.

Every protected read is authorised from an **entitlement** (subscription/purchase/grant) or ownership/staff permission — never from client-supplied state.

## Activation gates (fail closed)

`evaluateGates()` = deployment approval (env toggle **and** approval reference) ∧ runtime policy pause. Runtime policy can only *tighten*. The API will not boot with a gate open and no approval reference; the payment provider factory throws for any provider name without a registered adapter; `DisabledPaymentProvider` fails every call (there is no simulated-success path). Public `/platform/status` exposes the gate booleans so the UI shows honest disabled states.

## Media security (Stage 3 design)

Private buckets only (no public bucket exists). Upload via short-lived pre-signed PUT bound to an `upload_session` (size/MIME declared). Worker: malware scan → type sniffing → re-encode (strips EXIF) → renditions → per-viewer **watermark** on delivery. Delivery: API authorises via entitlement, then returns a ≤60-second signed URL or streams via the API; URLs are never stored. Restricted classifications require moderation approval and complete rights/consent (enforced by a DB CHECK as a backstop).

## Sessions, CSRF, rate limiting (Stage 2 design)

Opaque random session tokens in `HttpOnly; Secure; SameSite=Lax` cookies (hash stored), double-submit CSRF token (`x-csrf-token`, hash stored on the session), idle + absolute expiry, rotate on privilege change, revoke-all on password change. Global throttle now; Redis-backed per-route limits on auth, OTP and reporting endpoints in Stage 2. Account lockout and OTP attempt counters are already in the schema.

## PWA

Allow-list-only service worker (static assets and `/offline` only). **Never cached:** `/api`, media, authenticated pages, cross-origin (signed URLs), non-GET, anything `no-store`/`private`. Navigations are network-first with a static offline page. Explicit user-approved updates; `CLEAR_CACHES` on logout. Push payloads are discreet (generic copy); click targets are same-origin paths only. Nonce-based CSP via middleware; HSTS in production; `/sw.js` is served `no-cache`.

## Design system

Charcoal/near-black surfaces, burgundy accents, ivory type, restrained champagne metal; Fraunces (display) + Inter (UI), self-hosted. Tokens live in `tailwind.config.ts`; every text/background pairing used by components is **asserted ≥ WCAG AA** in `apps/web/test/tokens.contrast.test.ts`. 44px minimum targets, visible focus ring, reduced-motion support, native `<dialog>`.
Navigation entries whose destination isn't built yet render as explicitly disabled controls (never dead links).


## Stage 2 additions

* **Sessions:** opaque 256-bit tokens in an HttpOnly, SameSite=Lax cookie (`__Host-` prefixed in production); only an HMAC of the token is stored. CSRF token = HMAC bound to the session token, sent as `x-csrf-token` on every unsafe request. Consumer idle/absolute limits 14/30 days; staff 30 min / 12 h. Global default-deny `SessionGuard`, then `PermissionsGuard` (permission, staff-MFA-enrolment, step-up).
* **MFA:** TOTP (RFC 6238) with replay protection and hashed single-use recovery codes; a login without a completed challenge yields a *partial* session that can only reach the challenge endpoints.
* **Anti-enumeration:** register / forgot-password / phone-request return identical responses for existing and unknown identifiers; login equalises timing with a dummy hash.
* **Identity vault:** `identity.private_identities`, field-level AES-GCM with `table.column:userId` AAD, keyed blind index for duplicate detection (a match is flagged to the reviewer, never to the submitter). Reads require `identity:read` + step-up + reason and write the audit record first. Under-18 submissions are rejected and nothing is stored.
* **Verification providers:** `VerificationProvider` port; `Disabled` (default) and `ManualReview` implementations. Vendors plug in later.
* **Delegation:** `StudioAuthorisationService.assertCanActFor(userId, creatorAccountId, grant)` is the single choke point later stages must call.
