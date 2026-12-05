import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { generateSampleData } from '@agent-ledger/seed';
import { buildApp } from '../src/app';
import { createDb, type DB } from '../src/db/client';
import { loadConfig } from '../src/config';
import { seedDatabase } from '../src/services/seed';

export const ANCHOR = '2026-11-30';
/** Fixed period used by tests: the 90 days ending on the seed anchor. */
export const PERIOD = { from: '2026-09-02', to: '2026-11-30' };
export const Q = `from=${PERIOD.from}&to=${PERIOD.to}`;

export interface TestCtx {
  app: FastifyInstance;
  db: DB;
  close: () => Promise<void>;
}

export async function setupApp(opts: { seed?: boolean } = {}): Promise<TestCtx> {
  const config = { ...loadConfig(), webDist: null };
  const { db, sql } = createDb(config.databaseUrl);
  if (opts.seed !== false) await seedDatabase(db, generateSampleData({ anchorDate: ANCHOR }), { reset: true, now: new Date(`${ANCHOR}T23:59:59Z`) });
  const app = await buildApp({ config, db });
  return {
    app,
    db,
    close: async () => {
      await app.close();
      await sql.end();
    },
  };
}

export async function call(
  ctx: TestCtx,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> {
  return ctx.app.inject({ method, url: `/api/v1${url}`, payload: payload as never, headers });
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
