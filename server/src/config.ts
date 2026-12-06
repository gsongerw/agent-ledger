import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';

function findUp(start: string, rel: string): string | null {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, rel);
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const here = path.dirname(fileURLToPath(import.meta.url));

export interface Config {
  databaseUrl: string;
  port: number;
  host: string;
  webDist: string | null;
  migrationsDir: string;
  uploadLimitBytes: number;
  /** Host names the server answers to (blocks DNS rebinding). Always includes localhost and loopback addresses. */
  allowedHosts: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://ledger:ledger@localhost:5432/ledger',
    port: Number(env.PORT ?? 3000),
    // A local demo: listen on localhost unless told otherwise (Docker sets HOST=0.0.0.0).
    host: env.HOST ?? '127.0.0.1',
    webDist: env.WEB_DIST ?? findUp(here, 'web/dist'),
    migrationsDir: env.MIGRATIONS_DIR ?? findUp(here, 'drizzle') ?? path.join(here, '../drizzle'),
    uploadLimitBytes: 20 * 1024 * 1024,
    allowedHosts: [
      'localhost',
      '127.0.0.1',
      '[::1]',
      ...(env.ALLOWED_HOSTS ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    ],
  };
}
