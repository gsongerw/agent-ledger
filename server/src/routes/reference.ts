import type { FastifyInstance } from 'fastify';
import reference from '@agent-ledger/seed/reference.json' with { type: 'json' };
import { requireUser } from '../context';

export async function referenceRoutes(app: FastifyInstance) {
  app.get('/reference', async (req) => {
    requireUser(req);
    return reference;
  });
}
