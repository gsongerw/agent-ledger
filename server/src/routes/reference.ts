import type { FastifyInstance } from 'fastify';
import reference from '@agent-ledger/seed/reference.json' with { type: 'json' };

/** The three public benchmark datasets (Anthropic Economic Index, METR, Exgentic traces). */
export async function referenceRoutes(app: FastifyInstance) {
  app.get('/reference', async () => reference);
}
