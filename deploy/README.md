# Deployment (single VPS, HTTPS via Caddy) — prepared, NOT yet deployed

Status: nothing here has been run against a real server. The authoring sandbox has no Docker daemon, no route to zeitgeist.ng, and no hosting/DNS credentials.

## Why not the existing cPanel / WordPress.com setup
`zeitgeist.ng` is a self-hosted Jetpack site; the WordPress.com connector cannot manage its DNS (the domain is not in that account) and cPanel shared hosting cannot run PostgreSQL + Redis + background workers + private object storage for this stack.

## What you need (once)
1. A VPS with Docker (2 vCPU / 4 GB is enough to start), in a region you are comfortable with for NDPA data residency.
2. Two DNS **A** records at wherever zeitgeist.ng's DNS lives, both pointing to the VPS IP:
   `private.zeitgeist.ng` (web) and `api.private.zeitgeist.ng` (API).
3. A private S3-compatible bucket pair (media, identity evidence) and its keys.

## Steps
```bash
git clone <repo> && cd zeitgeist-private
cp .env.example deploy/.env.production      # fill every REQUIRED value; NODE_ENV=production
# also in the shell or deploy/.env: WEB_HOST=private.zeitgeist.ng API_HOST=api.private.zeitgeist.ng
#   PUBLIC_API_URL=https://api.private.zeitgeist.ng POSTGRES_PASSWORD=<long random>
# On any machine that can reach binaries.prisma.sh:  npx prisma migrate dev --name init -w apps/api
#   then commit apps/api/prisma/migrations (none exist yet) and apply apps/api/prisma/sql/integrity_constraints.sql
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.prod.yml exec api npx prisma migrate deploy
docker compose -f deploy/docker-compose.prod.yml exec -T db psql -U zeitgeist -d zeitgeist < apps/api/prisma/sql/integrity_constraints.sql   # integrity triggers/CHECKs
```
Production refuses to boot with gates open and no approval reference, and refuses sign-up until legal texts are published, so a first deploy is a safe closed preview (registration UI closed, no payments, no restricted content).

## Verify after deploy
`curl https://api.private.zeitgeist.ng/api/v1/health/ready` → ok; open `https://private.zeitgeist.ng`; check the certificate; confirm `/api/docs` is 404 in production.
