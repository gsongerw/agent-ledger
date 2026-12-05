import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { generateSampleData } from '@agent-ledger/seed';
import { buildApp } from '../src/app';
import { createDb, type DB } from '../src/db/client';
import { loadConfig } from '../src/config';
import { seedDatabase } from '../src/services/seed';

export const ANCHOR = '2026-11-30';
/** Fixed period used by tests: the 90 days ending on the seed anchor. */
export const PERIOD = { from: '2026-09-02', to: '2026-11-30' };

export interface TestCtx {
  app: FastifyInstance;
  db: DB;
  close: () => Promise<void>;
  users: Record<string, string>;
  login: (name: string) => Promise<string>;
  /** A new, uncached session (for tests that log out or expire it). */
  freshLogin: (name: string) => Promise<string>;
}

export async function setupApp(opts: { authMode?: 'dev' | 'header'; seed?: boolean } = {}): Promise<TestCtx> {
  const config = { ...loadConfig(), authMode: opts.authMode ?? 'dev', webDist: null };
  const { db, sql } = createDb(config.databaseUrl);
  if (opts.seed !== false) await seedDatabase(db, generateSampleData({ anchorDate: ANCHOR }), { reset: true });
  const app = await buildApp({ config, db });
  const users: Record<string, string> = {};
  if (config.authMode === 'dev') {
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/dev-users' });
    for (const u of res.json().items as { id: string; name: string }[]) users[u.name.split(' ')[0]!.toLowerCase()] = u.id;
  }
  const cookies = new Map<string, string>();
  const freshLogin = async (name: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/dev-login',
        payload: { userId: users[name] },
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      const set = res.cookies.find((c) => c.name === 'al_session');
      if (!set) throw new Error(`login failed for ${name}: ${res.body}`);
      return `al_session=${set.value}`;
  };
  return {
    app,
    db,
    users,
    freshLogin,
    login: async (name: string) => {
      const cached = cookies.get(name);
      if (cached) return cached;
      const cookie = await freshLogin(name);
      cookies.set(name, cookie);
      return cookie;
    },
    close: async () => {
      await app.close();
      await sql.end();
    },
  };
}

export async function call(
  ctx: TestCtx,
  who: string | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> {
  const cookie = who ? await ctx.login(who) : undefined;
  return ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    payload: payload as never,
    // Browsers send Sec-Fetch-Site on every request; the CSRF guard requires it (or Origin) on writes.
    headers: { ...(cookie ? { cookie } : {}), ...(headers.origin ? {} : { 'sec-fetch-site': 'same-origin' }), ...headers },
  });
}

export function multipart(filename: string, content: string, contentType = 'text/csv') {
  const boundary = '----agentledgertest' + Math.random().toString(16).slice(2);
  const body =
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n` +
    content +
    `\r\n--${boundary}--\r\n`;
  return { payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
