import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { loadConfig, type Config } from './config';
import { createDb, type DB } from './db/client';
import { AppError } from './errors';
import { ADMIN, ORG_NAME } from './context';
import { workspaceRoutes } from './routes/workspaces';
import { assumptionRoutes } from './routes/assumptions';
import { datasetRoutes } from './routes/datasets';
import { recordRoutes } from './routes/records';
import { analysisRoutes } from './routes/analysis';
import { referenceRoutes } from './routes/reference';
import { activityRoutes } from './routes/activity';

export interface BuildOptions {
  config?: Config;
  db?: DB;
  logger?: boolean;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hasNul(v: unknown, depth = 0): boolean {
  if (depth > 20) return false;
  if (typeof v === 'string') return v.includes('\u0000');
  if (Array.isArray(v)) return v.some((x) => hasNul(x, depth + 1));
  if (v && typeof v === 'object') return Object.entries(v).some(([k, x]) => k.includes('\u0000') || hasNul(x, depth + 1));
  return false;
}

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const config = opts.config ?? loadConfig();
  const db = opts.db ?? createDb(config.databaseUrl).db;

  const app = Fastify({ logger: opts.logger ? { level: process.env.LOG_LEVEL ?? 'info' } : false, bodyLimit: 2 * 1024 * 1024 });
  app.decorate('ctx', { db, config });
  await app.register(multipart, { limits: { fileSize: config.uploadLimitBytes, files: 1 } });

  // A single-user local demo has no sign-in, so two cheap guards apply:
  // 1. Only known host names are answered, which blocks DNS-rebinding pages from reading the API.
  // 2. A browser page on another site cannot make state-changing requests (its Origin would not match).
  const allowedHosts = new Set(config.allowedHosts);
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    if (!allowedHosts.has(host)) {
      return reply.status(421).send({ error: { code: 'host_not_allowed', message: `Host "${host}" is not allowed. Add it to ALLOWED_HOSTS to serve it.` } });
    }
  });
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.url.includes('%00')) throw new AppError(400, 'bad_request', 'Request contains a NUL byte');
    if (SAFE_METHODS.has(req.method) || !req.headers.origin) return;
    let originHost: string | null = null;
    try {
      originHost = new URL(req.headers.origin).host;
    } catch {
      originHost = null;
    }
    if (originHost !== req.headers.host) throw new AppError(403, 'cross_origin', 'Cross-origin request rejected');
  });

  // Postgres text cannot hold NUL bytes; reject them up front instead of failing with a 500.
  app.addHook('preValidation', async (req) => {
    if (req.url.startsWith('/api/') && req.body && typeof req.body === 'object' && hasNul(req.body)) {
      throw new AppError(400, 'bad_request', 'Request body contains a NUL byte');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'validation_error',
          message: err.issues[0] ? `${err.issues[0].path.join('.') || 'body'}: ${err.issues[0].message}` : 'Invalid request',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE' || e.code === 'FST_FILES_LIMIT') {
      return reply.status(413).send({ error: { code: 'file_too_large', message: 'Uploads are limited to 20 MB' } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ error: { code: e.code ?? 'bad_request', message: e.message ?? 'Bad request' } });
    }
    req.log.error(err);
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Try again.' } });
  });

  await app.register(
    async (api) => {
      api.get('/healthz', async () => {
        await db.execute('select 1');
        return { status: 'ok' };
      });
      api.get('/me', async () => ({ user: ADMIN, org: { name: ORG_NAME } }));
      await api.register(workspaceRoutes);
      await api.register(assumptionRoutes);
      await api.register(datasetRoutes);
      await api.register(recordRoutes);
      await api.register(analysisRoutes);
      await api.register(referenceRoutes);
      await api.register(activityRoutes);
      api.setNotFoundHandler((_req, reply) => {
        reply.status(404).send({ error: { code: 'not_found', message: 'Unknown API route' } });
      });
    },
    { prefix: '/api/v1' },
  );

  // Production: serve the built SPA with history fallback.
  if (config.webDist && existsSync(path.join(config.webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.status(404).send({ error: { code: 'not_found', message: 'Unknown API route' } });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
