# Implementation plan

Existing repository: none (greenfield). Nothing to preserve.

| Stage | Scope | Status |
|---|---|---|
| 1 | Monorepo, architecture, design system, PWA shell, full DB schema + integrity layer, config/crypto/permissions/gates/audit foundations | **Done** (see TEST_REPORT) |
| 2 | Auth (register/login/sessions/CSRF/MFA/recovery), verification-provider interfaces, identity vault module, creator application + public profiles, studio accounts & invitations | **Done** (see TEST_REPORT; studio manager invitations deferred to Stage 3/5) |
| 3 | Upload sessions, S3 private storage + signed delivery, media processing worker (BullMQ), watermarking, publishing + moderation gate, entitlement-checked reads, discovery | |
| 4 | Memberships/tiers, subscription lifecycle, entitlements, **manual bank-transfer payment provider** (unique reference, finance confirmation, reconciliation — owner decision D-03), ledger posting service, refunds/disputes/payouts (₦100,000 minimum) | Live collection blocked on bank acceptance (D-03) |
| 5 | Creator Studio dashboard, studio management, admin console (permissions + audit) | |
| 6 | Trust & safety (reports, queues, takedown, appeals, emergency escalation), analytics, notifications (in-app/email/web-push), PWA completion | |
| 7 | E2E tests, security review, performance, deployment docs, test report | |

## Integration blockers / missing dependencies

1. **Prisma engine download** is blocked in the build sandbox (`binaries.prisma.sh`). Consequence: `prisma generate` / `migrate` could not run here, so the Prisma-backed service code (audit writer, policy reads, all future repositories) is typechecked against Prisma's un-generated stub and is **not exercised against a live database in CI-in-sandbox**. Resolve by running the Quick Start DB steps on a normal machine, or allowing that host. Until then I verify DB behaviour through raw `pg` tests only.
2. Payment provider, ID-verification provider, email/SMS providers, push (VAPID) keys, malware scanner, media-processing toolchain (ffmpeg/libvips) — none configured; each is behind an interface with a safe disabled state.
3. Legal approvals and written payment-provider approval (D-01, D-03).
4. Licensed imagery — none included; the UI uses typographic/monogram treatments only (see IMAGERY.md).
5. **Go-live** — see GO_LIVE.md for the full list of what stands between the current build and real users.
