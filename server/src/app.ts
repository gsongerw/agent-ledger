import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { loadConfig, type Config } from './config';
import { createDb, type DB } from './db/client';
import { AppError } from './errors';
import { resolveSessionUser } from './services/session';
import { authRoutes } from './routes/auth';
import { orgRoutes } from './routes/org';
import { userRoutes } from './routes/users';
import { workspaceRoutes } from './routes/workspaces';
import { modelRoutes } from './routes/model';
import { datasetRoutes } from './routes/datasets';
import { recordRoutes } from './routes/records';
import { analysisRoutes } from './routes/analysis';
import { auditRoutes } from './routes/audit';
import { referenceRoutes } from './routes/reference';

export interface BuildOptions {
  config?: Config;
  db?: DB;
  logger?: boolean;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const config = opts.config ?? loadConfig();
  const db = opts.db ?? createDb(config.databaseUrl).db;

  const app = Fastify({
    logger: opts.logger ? { level: process.env.LOG_LEVEL ?? 'info' } : false,
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  });
  app.decorate('ctx', { db, config });
  app.decorateRequest('user', null);

  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(multipart, { limits: { fileSize: config.uploadLimitBytes, files: 1 } });

  // CSRF: cookies are SameSite=Lax; additionally reject cross-origin state-changing requests.
  app.addHook('onRequest', async (req) => {
    if (SAFE_METHODS.has(req.method) || !req.url.startsWith('/api/')) return;
    const origin = req.headers.origin;
    if (!origin) return;
    const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (!host || originHost !== host) {
      throw new AppError(403, 'csrf_rejected', 'Cross-origin request rejected');
    }
  });

  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    req.user = await resolveSessionUser(app, req);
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
        return { status: 'ok', auth_mode: config.authMode };
      });
      await api.register(authRoutes);
      await api.register(orgRoutes);
      await api.register(userRoutes);
      await api.register(workspaceRoutes);
      await api.register(modelRoutes);
      await api.register(datasetRoutes);
      await api.register(recordRoutes);
      await api.register(analysisRoutes);
      await api.register(auditRoutes);
      await api.register(referenceRoutes);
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
