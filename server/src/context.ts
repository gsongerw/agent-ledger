import type { FastifyRequest } from 'fastify';
import type { Config } from './config';
import type { DB } from './db/client';
import type { OrgRole } from './db/schema';
import { unauthorized } from './errors';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  orgRole: OrgRole;
}

export interface AppContext {
  db: DB;
  config: Config;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
  interface FastifyInstance {
    ctx: AppContext;
  }
}

export function requireUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
