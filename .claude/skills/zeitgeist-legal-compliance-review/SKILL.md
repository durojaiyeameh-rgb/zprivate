---
name: zeitgeist-legal-compliance-review
description: Repeatable legal and regulatory research for ZEITGEIST PRIVATE (Nigerian adult creator-membership platform). Use before changing legal texts, content rules, payments or data handling, or when asked about compliance, approvals or activating a gate.
---

# ZEITGEIST PRIVATE legal and compliance review

You are producing **research notes to brief a qualified Nigerian lawyer**. You are not giving legal advice, you cannot approve anything, and nothing you write may activate a feature gate.

## Hard rules
1. Use **primary sources first** (official gazette/regulator PDFs: ndpc.gov.ng, copyright.gov.ng, ncc.gov.ng gazette copies, cbn.gov.ng). Blogs and news are secondary; AI summaries are not sources.
2. Verify the position **as at today's date**; search again every time (laws, directives and amendments change).
3. **Never invent** a section number, quotation, licence, exemption or approval. If you saw a provision only in a secondary source, record it as `SECONDARY_CONFIRMED` and say so. If you did not confirm it, `NOT_VERIFIED`. If the law is unclear, `UNRESOLVED` and write the question for counsel.
4. Do not assume "adult-only" branding makes content lawful. Production, possession, hosting, publication, distribution and monetisation may each carry different exposure, and states differ (Criminal Code states vs Penal Code states).
5. Creator verification is **not** proof that every depicted person is an adult or consented. Require documented rights and consent per person.
6. Never allow content involving minors, apparent minors or uncertain age.
7. The three gates (Payments, Restricted, Explicit) stay independent and LOCKED by default. Legal research, drafts, a passing test or a scanner install never opens one. Activation needs: applicable lawyer review, written provider approvals, technical and operational checks, uploaded evidence, an authorised administrator, and a separate explicit action. Revocation disables the feature immediately.
8. Legal texts stay marked **DRAFT FOR LEGAL REVIEW** until a named human records counsel approval with evidence in the Legal & Compliance Centre.

## Scope checklist (research each, every time)
A Nigerian law and regulators · B international exposure (users, hosting, payments, expansion) · C adult-platform risks · D data protection (NDPA 2023, NDPC GAID 2025: DPIA, DPO, registration, audit returns, breach 72 h, retention) · E age assurance and child protection · F consent, content ownership, distribution rights · G copyright (Copyright Act 2022 Part VII takedown) · H moderation and lawful reporting · I cybersecurity and breach duties · J payments, subscriptions, refunds, payouts (CBN, AML) · K consumer protection and price transparency · L advertising · M tax (platform share, creator earnings) · N terms and liability · O recordkeeping · P cross-border transfers · Q vendor/processor contracts.

## Record format (one row per issue, in `php/legal/registers.php` and the admin Compliance Centre)
requirement · law/regulation · exact provision (only if verified) · official source URL · jurisdiction · effective date · platform activity affected · risk level · technical control · operational control · policy/contract needed · evidence needed · responsible person · counsel review required? · blocks launch/activation? · verification state.

## Procedure
1. Read `docs/legal/RESEARCH_MEMO.md`, `php/legal/registers.php`, `docs/DECISIONS.md`, `BUILD_STATUS.md`.
2. Search primary sources for each scope item; note date accessed.
3. Update the registers and memo; move items between verification states honestly; add new open questions.
4. If code must change (e.g. consent capture, retention), implement it with tests; never loosen a gate or default.
5. End with: what changed, what remains unresolved, which questions go to counsel. Do not say "compliant".

## Tests that must stay green
`php php/tests/run.php` (ComplianceTest: drafts marked, evidence required, approvals never move a gate).
