# Synthetic QA accounts (105 fictional Nigerian test profiles)

**Status of this change: committed to a branch only. Nothing has been run against staging or production.**
Merging to `main` triggers the cPanel deploy, which runs `php bin/migrate.php` and therefore applies migration 005 to the live database. The accounts themselves are only created when you run the seed command below.

## What it adds
| Piece | Where |
|---|---|
| Migration (additive: 3 columns on `users`, new `qa_accounts` table, DB-level CHECK/UNIQUE constraints) | `php/migrations/005_synthetic_qa_accounts.sql` |
| Dataset: 105 profiles (80 F / 25 M; 75 creators, 30 subscribers; all 6 zones), unique random numbers, bios | `php/qa/dataset.json` |
| 180 generated images (105 avatars, 75 creator banners) | `php/qa/images/` |
| Seeder / validator CLI | `php/bin/qa-seed.php` |
| Logic, guards, validation | `php/src/Qa.php`, `php/src/Routes/QaRoutes.php` |
| Admin console (staff only) | `/admin/qa` (web) and `/api/v1/admin/qa/*` |
| Directory without secrets | `docs/qa/qa-directory.csv` |
| Regenerate dataset/images (only if you edit profiles) | `python3 tools/qa/build.py` |

Ameh's real admin account is **not** synthetic. It gets reserved number 1 through a separate step (below).

## Safeguards (enforced in code, covered by `php/tests/QaTest.php`)
- Flags on every account: `users.isSynthetic = 1`, `users.accountEnvironment = 'SYNTHETIC_QA'`, reserved `qa-user-NNNN@example.com` address, row in `qa_accounts` (group `QA`).
- Role is `SUBSCRIBER` only. Creators stay `DRAFT` and unlisted. No identity, consent or age-assurance records are created, so no activation gate is bypassed.
- Cannot pay, subscribe, buy, request payouts, submit identity, apply as a creator, or be approved (`QA_ACCOUNT_RESTRICTED`). No followers, content, messages or notifications are created. The mailer drops mail to `@example.com` QA addresses.
- Sign-in is refused (generic invalid-credentials) unless config `QA_LOGIN_ENABLED` is `true` (default `false`).
- Public `/creators/<username or number>` returns the same 404 as a non-existent creator. Staff with `qa:read` see the profile labelled SYNTHETIC QA.
- Excluded from genuine user counts (`Qa::genuineUserCount`). The seed is INSERT-only: any collision with an existing record aborts before anything is written, and no existing user is modified.
- Admin changes need `qa:manage` and a fresh MFA step-up. Delete requires typing the QA ID (bulk: `DELETE SYNTHETIC`) and is refused if the account has any commercial or social activity.
- Passwords are random, hashed with Argon2id by the app's own auth code. Plaintext exists only in the credentials file the seeder writes (mode 0600, outside the web root).

## Runbook
1. **Take a database backup** (cPanel Backup or phpMyAdmin export). Do staging first if you have one.
2. Deploy the branch (or copy `php/` into the app dir) and apply migrations: `php bin/migrate.php`.
3. Preview, writes nothing: `php bin/qa-seed.php`
4. Create the accounts:
   - staging: `php bin/qa-seed.php --apply`
   - production: `php bin/qa-seed.php --apply --confirm-production --backup-confirmed`
   Re-running is safe: already-seeded accounts are skipped, no new credentials file is written.
5. Validate: `php bin/qa-seed.php --validate --credentials=<path to the csv from step 4>` (23 checks; exit code 0 only if all pass).
6. Move the credentials CSV off the server into your password manager and delete it from the server.
7. Give Ameh number 1 (optional, once): `php bin/qa-seed.php --owner-number-for=<your admin email>`. Only a real, non-synthetic SUPER_ADMIN with no number yet qualifies.
8. To let QA accounts sign in (e.g. for testing the subscriber experience), set `QA_LOGIN_ENABLED => true` in `config.php`; set it back to `false` afterwards.

## Known limitations
- **Images are generated abstract artwork with initials, not portraits.** The brief asked for profile/cover images; realistic people would require either real photos or AI face generation, which was deliberately not done for fictional people on an adult platform.
- Profile permalink is `/u/<username>` and numeric alias `/u/<number>`. These resolve through the API for staff; the static front-end has no dedicated `/u/` page, and the creator page does not yet show a SYNTHETIC QA banner (the API returns `synthetic: true` and `label`).
- `dist/web` was not rebuilt, so the `/admin/qa` page appears live only after the web app is rebuilt and deployed with your usual build settings. The API and CLI work without it.
- MySQL DDL is not transactional: if migration 005 fails midway, remove the partial objects by hand before re-running (the backup in step 1 covers this).
- Validation was run only against the SQLite test database and a scratch SQLite copy. It has not been run on MySQL.
