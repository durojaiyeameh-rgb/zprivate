# Legal obligations register

> Research notes to brief counsel. NOT legal advice. Verification: SECONDARY_CONFIRMED = confirmed from published secondary/official sources, wording not checked by counsel; NOT_VERIFIED; UNRESOLVED. Generated from `php/legal/registers.php` on 2026-11-29.

## OB-01 Lawfulness of adult content in Nigeria
- **Requirement:** Establish in writing whether hosting, publishing, distributing and monetising each adult-content category is lawful, in which states, and what licences or classifications apply.
- **Law:** Criminal Code Act (obscene publications, ss. 233B–233D reported by secondary sources); Penal Code (northern states); state laws; Cybercrimes Act 2015 as amended 2024; Violence Against Persons (Prohibition) Act 2015
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria (federal and state) / not recorded
- **Activity affected:** Explicit and restricted content features
- **Risk:** CRITICAL · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** UNRESOLVED
- **Technical control:** Keep the Restricted and Explicit gates LOCKED in code until cleared; per-category classification already enforced.
- **Operational control:** Obtain counsel opinion by content category and by state; record it before any activation.
- **Document:** Counsel opinion
- **Evidence:** Signed counsel opinion
- **Responsible:** Owner + external counsel

## OB-02 No content involving minors or apparent minors
- **Requirement:** Absolute prohibition; prevent, detect, remove and report child sexual abuse material.
- **Law:** Cybercrimes (Prohibition, Prevention, etc.) Act 2015 as amended 2024 (child pornography offence reported as s. 23); Child's Rights Act 2003; Trafficking in Persons (Prohibition) Enforcement and Administration Act 2015
- **Provision:** s. 23 (Cybercrimes Act): reported by secondary sources, exact text unverified
- **Source:** https://ncc.gov.ng/media/648/view
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** All uploads; creator and participant verification
- **Risk:** CRITICAL · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** Manual identity + age verification; participant records; immediate takedown path; no automated approval.
- **Operational control:** Written reporting procedure with the correct authority; staff training; evidence preservation rules.
- **Document:** Content Moderation Policy; Law Enforcement Request Procedure
- **Evidence:** Reporting contact confirmed by counsel; moderator training log
- **Responsible:** Trust & Safety lead

## OB-03 Non-consensual intimate imagery and image-based abuse
- **Requirement:** Act expeditiously to remove non-consensual intimate content; prevent re-upload.
- **Law:** NITDA Code of Practice for Interactive Computer Service Platforms/Internet Intermediaries (2022); Cybercrimes Act; Violence Against Persons (Prohibition) Act 2015
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Reports, takedown, appeals
- **Risk:** CRITICAL · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Report + takedown workflow exists; add hash-matching for re-uploads (not built).
- **Operational control:** Defined response times; named reviewer; victim support contacts.
- **Document:** Copyright and Takedown Policy; Content Moderation Policy
- **Evidence:** Response-time log
- **Responsible:** Trust & Safety lead

## OB-04 Consent and rights for every depicted person
- **Requirement:** Record legal name, proof of 18+, and written consent of each participant before publication. Creator verification is not consent evidence.
- **Law:** Contract/consent law; Nigeria Data Protection Act 2023 (sensitive data); Copyright Act 2022 (ownership, performers' rights)
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Publishing flow
- **Risk:** CRITICAL · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Rights declaration and participant records are required before submission (built).
- **Operational control:** Spot-audit consent records; retention rule agreed with counsel.
- **Document:** Content Rights and Consent Declaration
- **Evidence:** Audit sample results
- **Responsible:** Trust & Safety lead

## OB-05 Data protection compliance (NDPA 2023)
- **Requirement:** Lawful basis, notice, rights handling, security, DPO, records, DPIA for high-risk processing, processor contracts, breach reporting.
- **Law:** Nigeria Data Protection Act 2023
- **Provision:** ss. 24–25 principles/lawful basis; s. 28 DPIA; s. 32 DPO; s. 39 security; s. 40 breach notice (NDPC within 72 h of awareness, s. 40(2)); ss. 41–43 cross-border: section numbers confirmed from secondary sources only
- **Source:** https://www.dataguidance.com/sites/default/files/data_protection_act_2023.pdf
- **Jurisdiction / effective:** Nigeria / 2023-06-12
- **Activity affected:** All personal data, including identity documents and adult-content preferences
- **Risk:** HIGH · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** Encryption at rest for sensitive fields (built), audit log (built), retention jobs (not built), data-subject export/delete (not built).
- **Operational control:** Appoint DPO; maintain record of processing; run and file DPIA; breach drill.
- **Document:** Privacy Policy; Data Retention Policy; Incident Response Policy
- **Evidence:** DPIA, ROPA, DPO appointment
- **Responsible:** Owner / DPO

## OB-06 NDPC GAID 2025 implementation
- **Requirement:** Follow the General Application and Implementation Directive: registration as a data controller/processor of major importance if applicable, annual compliance audit returns via a licensed DPCO, DPIA/LIA/TIA, breach notification (Art. 33/34 reported).
- **Law:** NDPC/NDP ACT-GAID/01/2025
- **Provision:** Articles cited by secondary sources only
- **Source:** https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf
- **Jurisdiction / effective:** Nigeria / 2025-09-19
- **Activity affected:** Company-level compliance
- **Risk:** HIGH · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** n/a
- **Operational control:** Determine thresholds (major importance), register if required, engage DPCO, file audit return.
- **Document:** Registration / audit evidence
- **Evidence:** NDPC filing receipts
- **Responsible:** Owner / DPO

## OB-07 Cross-border transfers
- **Requirement:** Transfers of personal data outside Nigeria only on an adequacy decision or approved safeguard; document hosting location and every processor.
- **Law:** Nigeria Data Protection Act 2023 ss. 41–43; GAID 2025
- **Provision:** ss. 41–43 (secondary sources)
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria + hosting country / not recorded
- **Activity affected:** Hosting, email delivery, any analytics or scanning vendor
- **Risk:** HIGH · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** No third-party scanning of identity documents or private media.
- **Operational control:** Vendor register with data location and transfer basis.
- **Document:** Vendor contracts
- **Evidence:** Transfer assessment per vendor
- **Responsible:** Owner / DPO

## OB-08 Copyright takedown handling
- **Requirement:** Receive notices, notify the uploader, remove expeditiously, handle counter-notice, suspend repeat infringers, reject misrepresentation.
- **Law:** Copyright Act 2022
- **Provision:** Part VII: ss. 54 (notice to take down), 55 (take down), 56 (repeat infringers), 57 (misrepresentation), 58 (content at direction of users) per the Act's arrangement of sections; s. 108 defines online service provider (secondary)
- **Source:** https://www.copyright.gov.ng/CopyrightAct/CopyrightAct2023FinalPublication1.pdf
- **Jurisdiction / effective:** Nigeria / 2023-03-17
- **Activity affected:** Uploads, reports, appeals
- **Risk:** HIGH · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** Takedown and appeal workflow exists; add a formal copyright-notice intake form and repeat-infringer counter.
- **Operational control:** Designated agent; response-time standard.
- **Document:** Copyright and Takedown Policy
- **Evidence:** Notice log
- **Responsible:** Trust & Safety lead

## OB-09 Cybercrimes Act duties (records, cooperation)
- **Requirement:** Retain traffic/subscriber data as the Act and NDPA allow; respond lawfully to law-enforcement requests; protect against offences facilitated through the service.
- **Law:** Cybercrimes (Prohibition, Prevention, etc.) Act 2015 as amended 2024
- **Provision:** s. 38 (retention) amended by the 2024 Amendment Act (secondary)
- **Source:** https://www.judy.legal/legislation/akn/ng/act/2015/17
- **Jurisdiction / effective:** Nigeria / 2024-02-28
- **Activity affected:** Logging, law-enforcement requests
- **Risk:** MEDIUM · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** Hash-chained audit log (built).
- **Operational control:** Written request-handling procedure; counsel contact.
- **Document:** Law Enforcement Request Procedure
- **Evidence:** Request log
- **Responsible:** Owner / counsel

## OB-10 Payment processing and bank-transfer receipts
- **Requirement:** Confirm CBN and payment-system rules for receiving customer funds into a corporate account, for holding creator balances and for paying creators; AML/KYC and record-keeping.
- **Law:** CBN regulations; Money Laundering (Prevention and Prohibition) Act 2022; Companies and Allied Matters Act 2020
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Payments, balances, payouts
- **Risk:** CRITICAL · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Manual confirmation, double-entry ledger, segregation of duties (built).
- **Operational control:** Written advice on whether holding creator funds needs a licence; bank approval of the business model.
- **Document:** Refund and Cancellation Policy; Creator Agreement
- **Evidence:** Bank + counsel confirmation
- **Responsible:** Owner + external counsel

## OB-11 Consumer protection and transparent pricing
- **Requirement:** Clear prices, refund terms, no hidden charges; fair terms.
- **Law:** Federal Competition and Consumer Protection Act 2018
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Checkout, refunds, marketing claims
- **Risk:** MEDIUM · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Price and bank details shown before payment (built).
- **Operational control:** Publish refund policy; no earnings guarantees.
- **Document:** Refund and Cancellation Policy
- **Evidence:** Policy approval
- **Responsible:** Owner

## OB-12 Advertising and marketing claims
- **Requirement:** Marketing must not mislead; online advertising falls under the advertising regulator.
- **Law:** Advertising Regulatory Council of Nigeria Act 2022
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Landing pages, creator guide, emails
- **Risk:** MEDIUM · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Earnings figures are labelled arithmetic, never promised (built).
- **Operational control:** Review adult-content advertising rules before paid promotion.
- **Document:** Marketing review checklist
- **Evidence:** Review record
- **Responsible:** Owner

## OB-13 Tax on platform revenue and creator earnings
- **Requirement:** Corporate income tax, VAT on platform services, withholding obligations, creator tax responsibilities and any reporting.
- **Law:** Companies Income Tax Act; Value Added Tax Act; Finance Acts; Personal Income Tax Act
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Commission, payouts
- **Risk:** HIGH · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Revenue engine isolates platform share; tax lines not yet modelled.
- **Operational control:** Appoint tax adviser; decide VAT treatment of the 5% share and payout withholding.
- **Document:** Creator Agreement
- **Evidence:** Tax adviser memo
- **Responsible:** Owner / tax adviser

## OB-14 Film and video classification/distribution
- **Requirement:** Check whether distributing video content triggers classification or registration duties.
- **Law:** National Film and Video Censors Board Act
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Video uploads
- **Risk:** HIGH · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Video uploads allowed technically; publication is gated.
- **Operational control:** Counsel to confirm applicability.
- **Document:** Counsel opinion
- **Evidence:** Counsel opinion
- **Responsible:** External counsel

## OB-15 Cybersecurity and breach response
- **Requirement:** Reasonable security; 72-hour breach notification to NDPC where required; notify data subjects at high risk.
- **Law:** Nigeria Data Protection Act 2023 s. 39–40; GAID 2025
- **Provision:** s. 40(2)–(3) (secondary)
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Whole platform
- **Risk:** HIGH · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** SECONDARY_CONFIRMED
- **Technical control:** Security controls per security-audit skill; backups (daily); scanner (not installed on host).
- **Operational control:** Run an incident drill; named incident lead.
- **Document:** Incident Response Policy
- **Evidence:** Drill report
- **Responsible:** Owner

## OB-16 Terms, liability and recordkeeping
- **Requirement:** Enforceable terms, limits on liability, record retention and audit evidence.
- **Law:** Contract law; CAMA 2020
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Nigeria / not recorded
- **Activity affected:** Terms, agreements
- **Risk:** MEDIUM · **Blocks launch/activation:** yes · **Counsel required:** yes · **Verification:** NOT_VERIFIED
- **Technical control:** Consent versions are stored per user (built).
- **Operational control:** Counsel review of all agreements.
- **Document:** Terms of Service; Creator Agreement; Studio Agreement
- **Evidence:** Counsel sign-off
- **Responsible:** Owner + counsel

## OB-17 International users and expansion
- **Requirement:** If users or creators outside Nigeria are served, other regimes (e.g. EU/UK/US adult-content, age-verification, record-keeping and payment rules) may apply.
- **Law:** Foreign law (not researched)
- **Provision:** not verified
- **Source:** none yet
- **Jurisdiction / effective:** Other / not recorded
- **Activity affected:** Non-Nigerian users, hosting
- **Risk:** MEDIUM · **Blocks launch/activation:** no · **Counsel required:** yes · **Verification:** UNRESOLVED
- **Technical control:** Service is Nigeria-only today; keep it so.
- **Operational control:** Do not market outside Nigeria without advice.
- **Document:** Counsel opinion
- **Evidence:** Counsel opinion
- **Responsible:** Owner

