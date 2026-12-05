import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Creates the test database if needed and resets it and applies migrations once per run. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://ledger:ledger@localhost:5432/ledger_test';
  const dbName = new URL(url).pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => undefined });
  const exists = await admin`select 1 from pg_database where datname = ${dbName}`;
  if (exists.length === 0) await admin.unsafe(`create database "${dbName}"`);
  await admin.end();

  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  // Start from an empty schema so earlier migration histories never get in the way.
  await sql.unsafe('drop schema if exists drizzle cascade; drop schema if exists public cascade; create schema public;');
  const here = path.dirname(fileURLToPath(import.meta.url));
  await migrate(drizzle(sql), { migrationsFolder: path.join(here, '../drizzle') });
  await sql.end();
}
