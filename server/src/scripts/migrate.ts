import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from '../db/client';
import { loadConfig } from '../config';

const config = loadConfig();
const { db, sql } = createDb(config.databaseUrl);
console.log(`Applying migrations from ${config.migrationsDir}`);
await migrate(db, { migrationsFolder: config.migrationsDir });
console.log('Migrations applied.');
await sql.end();
