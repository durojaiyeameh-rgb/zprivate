# BUILD_STATUS (2026-11-29)

Live: https://private.zeitgeist.ng (cPanel shared hosting; PHP 8.2/MySQL API + static Next.js export). Deploy = push to `main` → cPanel Git deploy.

## Done and tested in code (PHP suite + web tests)
- **Revenue 95/5**: one engine `php/src/Revenue.php` (`PLATFORM_COMMISSION_BPS=500`, guard ≤20%). Billing, ledger, referrals, UI, emails, creator agreement text and docs changed. Regression tests: all products use one rule, rounding never short-changes the creator, refunds reverse pro rata, ledger balances, and a guard test fails if a stale 15%/85% constant appears in server code. Unsettled payments are repriced at confirmation; **settled ledger rows are not rewritten**. Chargebacks do not exist for bank transfers (refunds only).
- **Malware pipeline**: `Scanner.php` (clamd over local UNIX socket, else clamscan; status; stale-signature check; secure delete), `Media::scanAsset` (quarantine → scan → image re-encode → release), retries (5 then SCAN_FAILED), scan history table, admin **Malware security** screen. Fail-closed on: no scanner, engine error, stale/unknown signature date, undecodable image.
- **Legal & Compliance Centre** (admin): 17-item obligations register, regulators, risks, open questions, vendors, 15 policy documents all marked DRAFT FOR LEGAL REVIEW, evidence-gated status changes, counsel-approval recording (human, step-up, evidence), history. Approvals never touch the activation gates (tested).
- Skills: `.claude/skills/zeitgeist-legal-compliance-review`, `.claude/skills/zeitgeist-security-audit`.
- Earlier this session: creator analytics, referral programme (20% of the platform share, funded from it), creator guide, backup script, funnel/overdue-payment metrics.

## NOT done / blockers
1. **ClamAV is NOT installed.** The host is cPanel shared hosting (no root); this workspace cannot install packages (apt blocked). The integration is tested only against test doubles (a clamscan-contract script and a clamd-protocol stub) that recognise the EICAR string. **EICAR has not been run through real ClamAV.** Until a ClamAV engine exists on the host (ask the host to enable ClamAV, or run a separate scanner on a VPS), every upload stays quarantined and unpublishable. The admin screen says so.
2. **Legal**: no counsel review has happened. The central question (is explicit/restricted adult content lawful in Nigeria, by state) is **unresolved** and launch-blocking. Provisions are `SECONDARY_CONFIRMED` at best. See `docs/legal/RESEARCH_MEMO.md`.
3. Gates: left exactly as configured by the owner before this task (no change made). The new Centre records no approvals; evidence for each activation has not been uploaded.
4. Payment provider/auto-matching, tax model, DPO/NDPC registration, data-retention jobs, hash-matching for re-uploads: not built.
5. Live verification of signed-in screens requires a human login (I never type passwords on the live site).
