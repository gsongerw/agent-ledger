// Recreates, migrates and reseeds the e2e database before the test server starts.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const dbName = new URL(url).pathname.slice(1);
const adminUrl = new URL(url);
adminUrl.pathname = '/postgres';
const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => undefined });
// Always start from a fresh database so earlier schemas never interfere.
await admin.unsafe(`drop database if exists "${dbName}" with (force)`);
await admin.unsafe(`create database "${dbName}"`);
await admin.end();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const run = (...args) => execFileSync('pnpm', ['--filter', '@agent-ledger/server', ...args], { cwd: root, stdio: 'inherit', env: process.env });
run('db:migrate');
run('db:seed', '--reset');
