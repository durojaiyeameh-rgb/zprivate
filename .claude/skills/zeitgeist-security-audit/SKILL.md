---
name: zeitgeist-security-audit
description: Repeatable security audit for ZEITGEIST PRIVATE. Use before releases, after changes to auth, uploads, payments, admin, storage or gates, or when asked to review security.
---

# ZEITGEIST PRIVATE security audit

Inspect, run, and report. Fix failures before declaring anything done. Never claim the platform is "secure" or "malware-proof".

## Checklist (check each against the code, then prove with a test or a live probe)
1. **Authentication**: password hashing, lockout, same error for unknown user/wrong password, MFA + step-up for sensitive permissions (`Permissions::STEP_UP`).
2. **Roles/permissions**: every route is default-deny (`Router`); non-public routes need auth; admin routes name a `perm`. Try each route as member, creator, moderator, finance, super admin.
3. **Database access**: parameterised queries only; no string-built SQL with user input (watch `LIKE`/`ESCAPE`; MySQL differs from the SQLite test translator).
4. **API authorisation**: object-level checks (a creator never reads another creator's records; staff read messages only via a report).
5. **Upload security**: size and type limits, signature sniffing, private quarantine, scan before release, fail-closed (scanner down, stale signatures, unknown result), infected files securely deleted, image re-encode, rate limit. See `Scanner.php`, `Media.php`, `tests/MalwareTest.php`.
6. **Malware scanning**: `GET /admin/security/malware`. Confirm the scanner is *really* installed and signatures are current; never expose clamd on TCP.
7. **Private storage/signed URLs**: storage outside web root; URLs are user-bound, short-lived, re-checked on use; quarantined assets never delivered.
8. **Data protection**: sensitive fields encrypted (`Crypto`), no identity data in logs or responses; retention policy followed.
9. **Audit logs**: hash chain intact; admin actions recorded.
10. **PWA caching**: service worker never caches authenticated API or media responses.
11. **Sessions**: opaque, rotating, revoked on suspend/password change; CSRF header on unsafe methods.
12. **Rate limiting**: auth, register, upload, report, message endpoints.
13. **Payments**: ledger balances after every flow (`ledgerBalanced()`); idempotency; segregation of duties; the revenue rule lives only in `Revenue.php` (guard test fails on stray constants); no webhooks without signature verification.
14. **Webhooks**: none today; any new one must verify signatures, be idempotent, and replay-safe.
15. **Feature gates**: Payments, Restricted, Explicit independent and locked by default; no code path opens them from compliance data; revocation takes effect immediately.
16. **Dependencies**: `npm audit --omit=dev` in `apps/web`; check PHP extensions; do not install unvetted packages.
17. **Secrets**: none in the repo; config outside web root; rotate any token exposed in chat or logs.
18. **Backup/restore**: `bin/backup.php` runs, newest 14 kept, off-server copy exists, and a restore has been rehearsed.

## Procedure
`php php/tests/run.php` and `npx vitest run` (apps/web) must pass. Then probe the live site for: unauthenticated 401/403 on admin routes, security headers, `/api/v1/health/ready`, scanner status. Record results in `BUILD_STATUS.md` with date, and list blockers honestly.
