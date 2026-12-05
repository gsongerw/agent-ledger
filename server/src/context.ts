import type { Config } from './config';
import type { DB } from './db/client';

export interface AppContext {
  db: DB;
  config: Config;
}

declare module 'fastify' {
  interface FastifyInstance {
    ctx: AppContext;
  }
}

/** The demo has exactly one user, signed in automatically. There is no login, no roles and no sharing. */
export const ADMIN = { name: 'Avery Chen', email: 'avery.chen@example.com', role: 'Admin' } as const;
export const ORG_NAME = 'Example Corp';
