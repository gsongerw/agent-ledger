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

/** Secrets that appear in this repository (defaults, examples, compose) and must never protect a real deployment. */
const KNOWN_DEFAULT_SECRETS = new Set([
  'change-me-to-a-long-random-string',
  'local-compose-secret-replace-me-before-sharing',
  'test-secret',
]);
export function isKnownDefaultSecret(secret: string): boolean {
  return secret.length < 16 || secret.startsWith('dev-only') || KNOWN_DEFAULT_SECRETS.has(secret);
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
  /** Honour X-Forwarded-* headers (only when a trusted reverse proxy sits in front). */
  trustProxy: boolean;
  /** Header mode: optional allow-list of email domains (lower case). Empty = any domain. */
  allowedEmailDomains: string[];
  /** Production with dev sign-in or a known default secret, explicitly allowed (demo deployments). */
  demoMode: boolean;
  sessionMaxAgeSeconds: number;
  webDist: string | null;
  migrationsDir: string;
  uploadLimitBytes: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const authMode = (env.AUTH_MODE ?? 'dev') as AuthMode;
  if (authMode !== 'dev' && authMode !== 'header') throw new Error(`AUTH_MODE must be "dev" or "header", got "${authMode}"`);
  const sessionSecret = env.SESSION_SECRET ?? 'dev-only-insecure-session-secret-change-me';
  const production = env.NODE_ENV === 'production';
  const weakSecret = isKnownDefaultSecret(sessionSecret);
  const allowDemo = env.ALLOW_DEV_AUTH_IN_PRODUCTION === 'true';
  if (production && (authMode === 'dev' || weakSecret) && !allowDemo) {
    throw new Error(
      authMode === 'dev'
        ? 'AUTH_MODE=dev lets anyone sign in as any user. Refusing to start with NODE_ENV=production. ' +
            'Use AUTH_MODE=header behind your SSO proxy, or set ALLOW_DEV_AUTH_IN_PRODUCTION=true for a throwaway demo.'
        : 'SESSION_SECRET is unset or a published default. Set a long random value (e.g. `openssl rand -hex 32`), ' +
            'or set ALLOW_DEV_AUTH_IN_PRODUCTION=true for a throwaway demo.',
    );
  }
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://ledger:ledger@localhost:5432/ledger',
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    authMode,
    authHeader: (env.AUTH_HEADER ?? 'x-forwarded-email').toLowerCase(),
    sessionSecret,
    cookieSecure: env.COOKIE_SECURE === 'true',
    trustProxy: env.TRUST_PROXY === 'true',
    allowedEmailDomains: (env.ALLOWED_EMAIL_DOMAINS ?? '')
      .split(',')
      .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean),
    demoMode: production && (authMode === 'dev' || weakSecret),
    sessionMaxAgeSeconds: Number(env.SESSION_MAX_AGE_HOURS ?? 24 * 7) * 3600,
    webDist: env.WEB_DIST ?? findUp(here, 'web/dist'),
    migrationsDir: env.MIGRATIONS_DIR ?? findUp(here, 'drizzle') ?? path.join(here, '../drizzle'),
    uploadLimitBytes: 20 * 1024 * 1024,
  };
}
