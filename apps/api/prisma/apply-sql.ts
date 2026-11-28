/**
 * Apply a SQL file (default: the integrity layer) using node-postgres. Idempotent files only.
 *   npm run db:integrity -w apps/api
 */
import { readFileSync } from 'fs';
import path from 'path';
import { Client } from 'pg';
import { pgUrl } from './pg-url';

async function main() {
  const file = path.resolve(process.argv[2] ?? path.join(__dirname, 'sql', 'integrity_constraints.sql'));
  const c = new Client({ connectionString: pgUrl(process.env.DATABASE_URL) });
  await c.connect();
  try {
    await c.query(readFileSync(file, 'utf8'));
    console.log(`Applied ${path.relative(process.cwd(), file)}`);
  } finally {
    await c.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
