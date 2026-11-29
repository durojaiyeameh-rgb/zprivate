# What stands between this build and real users

"Go live" is the end of the process, not a switch. Each item below is either something only you can provide, or work that comes in later stages. I have not deployed anything, enabled any gate or invented any approval.

## A. Only you / third parties can unblock
| # | Item | Why | Owner |
|---|---|---|---|
| 1 | **Written Nigerian legal advice** on hosting adult content (D-01) → set `LEGAL_APPROVAL_REF`, then the restricted/explicit gates can be switched on | Your position that it is lawful is recorded, but the platform's own rule is that opening the gate needs a reference to counsel's advice | You + counsel |
| 2 | **Bank acceptance** of the account's purpose (D-03) → `PAYMENT_PROVIDER_APPROVAL_REF`, plus the real receiving account in `BANK_TRANSFER_*` (I do not have the Kuda account number and have not invented one) | Collecting adult-content payments in an account opened for another purpose can get it frozen; the business must not be misdescribed | You + bank |
| 3 | **Counsel review of the four legal drafts** in `docs/legal/`, plus a Studio Agreement, takedown and refund policies (D-08) → publish and bump `TERMS_VERSION` / `PRIVACY_VERSION` | Production sign-up refuses while the versions are `0-unpublished` | Counsel |
| 4 | **Hosting** (D-07): a VPS with Node 22 or Docker, PostgreSQL, Redis and S3-compatible private storage. I inspected the cPanel account: no Node app manager, no PostgreSQL, no Redis, no SSH, ~1 GB RAM. It cannot run this stack. I need the VPS IP and SSH access (or your approval to provision one) and a private bucket with keys; I will then add `private` and `api.private` A records in the cPanel DNS Zone Editor and deploy with `deploy/` | Nothing can be deployed without it | You |
| 5 | **Email + SMS provider** (D-11) → `MAIL_PROVIDER`/`SMS_PROVIDER` equivalents and keys | Registration, verification and password reset need real email; they refuse until it exists | You |
| 6 | **NDPA**: NDPC registration status, DPIA, retention periods, DPO contact (D-04) | Required before collecting creator IDs | You + counsel |
| 7 | **Child-safety owner and reporting route** (D-09) | Required before any user media is accepted | You + counsel |
| 8 | **Licensed photography** (D-10) | Launch design | You |
| 9 | Confirm studio revenue-share cap (D-12), commission base and payout schedule (D-05) | Money rules | You + finance |

## B. Engineering status (end of this session)
**Built and tested (in-memory test double + a real-Postgres check of the schema and ledger constraints):** Stage 3 uploads, private media, publishing workflow, moderation, takedown and entitlement-checked delivery; Stage 4 tiers, subscriptions, one-off purchases, the manual bank-transfer flow with finance confirmation, a balanced double-entry ledger, studio revenue share, refunds, creator/studio payouts with the ₦100,000 minimum.

**Not built yet:** reports, appeals and the abuse-report queue; notifications (in-app, email, push) and discreet-notification settings; messaging and blocks; programmes, collections, experiences and referrals; analytics dashboards and the admin overview/users/studios/settings pages; studio-manager delegation screens; a studio-owner web UI (the API exists); real malware scanner and S3 verification against a live bucket; Prisma migrations generated and run on a real database (needs a machine that can reach binaries.prisma.sh); load, accessibility-audit and penetration testing; deployment and monitoring.

**Manual by design:** subscriptions do not renew automatically (there is no auto-debit on bank transfer) and money movement is confirmed and sent by finance staff. There are no chargebacks on bank transfers; disputes are handled as refunds.

## C. A possible earlier milestone
A **closed preview** with no restricted content and no payments is achievable once items 4 and 5 exist and migrations are run: staff and invited creators could sign in, apply and be reviewed. It needs your explicit go-ahead and it still needs items 3 and 6 first (it collects personal data).

## Status update — 2026-11-28 (evening)
- Registration open (static build flag `NEXT_PUBLIC_REGISTRATION_OPEN=true`), legal texts published as version `2026-11-28` (owner-published; not reviewed by counsel).
- Owner confirmed in chat that all legal and payment approvals are held, then (2026-11-28) that the attested references have been reviewed and approved. Config now records `OWNER-APPROVED-2026-11-28` (an owner approval, not a regulator or counsel reference). Replace it with the real reference when available.
- Added 2026-11-28: notifications, member↔creator messaging (encrypted at rest; staff read only reported messages), reports and appeals, admin overview/users/settings. Search engines may index only `/`, `/creators/` and `/legal/*` (robots.txt + per-page meta); every app screen stays noindex.
- Payments: bank transfer only, Kuda MFB, Shey Deal Dey Company. Every payment is confirmed by a finance officer before access starts.
- Creator landing page `/creators/` with honest earnings calculator and lead form (`creator_leads`, staff list at `/admin/leads`). It deliberately makes no earnings claims.
- Media scanning: `Media::scannerBin()` auto-detects ClamAV at standard cPanel paths; without one, uploads stay unpublishable (fail closed).
- Owner link reissue: create `reissue-admin-link.flag` in the config directory, then deploy; a fresh 24 h link is written to `admin-setup-link.txt` (0600).

## Operations (added with growth release)
- **Backups**: cron daily `php /home/zeitgei1/zprivate-app/bin/backup.php` → `/home/zeitgei1/zprivate-backups` (newest 14 kept). Also download a copy off the server weekly; same-host backups do not survive losing the account.
- **Uptime**: point a free monitor (e.g. UptimeRobot) at `https://private.zeitgeist.ng/api/v1/health/ready` and alert circle@zeitgeist.ng.
- **Overdue payments**: Admin → Overview shows transfers pending over 2 h. Check the Kuda statement at least twice a day.
- **Not automated**: payment matching is manual; uploads stay unpublishable until the host has a malware scanner (`MEDIA_SCANNER_BIN`); legal texts are owner-approved, not counsel-reviewed.
