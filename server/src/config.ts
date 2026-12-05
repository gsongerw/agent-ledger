import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';

export type AuthMode = 'dev' | 'header';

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
  authMode: AuthMode;
  authHeader: string;
  sessionSecret: string;
  cookieSecure: boolean;
  webDist: string | null;
  migrationsDir: string;
  uploadLimitBytes: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const authMode = (env.AUTH_MODE ?? 'dev') as AuthMode;
  if (authMode !== 'dev' && authMode !== 'header') throw new Error(`AUTH_MODE must be "dev" or "header", got "${authMode}"`);
  const sessionSecret = env.SESSION_SECRET ?? 'dev-only-insecure-session-secret-change-me';
  if (env.NODE_ENV === 'production' && sessionSecret.startsWith('dev-only')) {
    throw new Error('SESSION_SECRET must be set in production');
  }
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://ledger:ledger@localhost:5432/ledger',
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    authMode,
    authHeader: (env.AUTH_HEADER ?? 'x-forwarded-email').toLowerCase(),
    sessionSecret,
    cookieSecure: env.COOKIE_SECURE === 'true',
    webDist: env.WEB_DIST ?? findUp(here, 'web/dist'),
    migrationsDir: env.MIGRATIONS_DIR ?? findUp(here, 'drizzle') ?? path.join(here, '../drizzle'),
    uploadLimitBytes: 20 * 1024 * 1024,
  };
}
