import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../context';
import { requireWorkspace } from '../authz';
import { analyzeWorkspace, loadInputs, parsePeriod, periodQuery } from '../services/analysis';
import { previousPeriod } from '@agent-ledger/engine';

export async function analysisRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/workspaces/:id/analysis', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const q = periodQuery
      .extend({ modelVersion: z.string().default('approved'), scenario: z.string().uuid().optional().or(z.literal('')) })
      .parse(req.query);
    const { ws } = await requireWorkspace(db, user, id, 'viewer');
    return analyzeWorkspace(db, ws, { period: parsePeriod(q), versionSelector: q.modelVersion, scenarioId: q.scenario || null });
  });

  /**
   * Raw inputs for the in-browser what-if preview (ROI model page). Includes the
   * previous period so the client can compute the same KPIs as the server.
   */
  app.get('/workspaces/:id/analysis/inputs', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().min(1) }).parse(req.params);
    const period = parsePeriod(periodQuery.parse(req.query));
    const { ws } = await requireWorkspace(db, user, id, 'viewer');
    const prev = previousPeriod(period);
    const inputs = await loadInputs(db, ws.id, prev.from, period.to);
    return { period, previous_period: prev, runs: inputs.runs, direct: inputs.direct };
  });
}
