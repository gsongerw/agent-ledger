/**
 * pnpm db:seed            — seeds Example Corp sample data if the database is empty (idempotent)
 * pnpm db:seed --reset    — wipes all tables first, then seeds
 *
 * Env: SEED_ANCHOR_DATE=YYYY-MM-DD pins the last day of generated activity (defaults to today, UTC).
 */
import { sql as dsql } from 'drizzle-orm';
import { generateSampleData } from '@agent-ledger/seed';
import { createDb } from '../db/client';
import { loadConfig } from '../config';
import { seedDatabase } from '../services/seed';

const reset = process.argv.includes('--reset');
const config = loadConfig();
const { db, sql } = createDb(config.databaseUrl);

const anchor = process.env.SEED_ANCHOR_DATE ?? new Date().toISOString().slice(0, 10);
try {
  if (!reset) {
    const [row] = await db.execute<{ n: number }>(dsql`select count(*)::int as n from organizations`);
    if (row && Number(row.n) > 0) {
      console.log('Database already seeded. Run `pnpm db:seed --reset` to wipe and reseed.');
      process.exit(0);
    }
  }
  const started = Date.now();
  const data = generateSampleData({ anchorDate: anchor });
  const counts = await seedDatabase(db, data, { reset });
  console.log(
    `Seeded Example Corp (sample data, anchored ${anchor}): ${counts.users} users, ${counts.workspaces} workspaces, ` +
      `${counts.records.toLocaleString()} records, ${counts.audit} audit events in ${Date.now() - started} ms.`,
  );
} finally {
  await sql.end();
}
