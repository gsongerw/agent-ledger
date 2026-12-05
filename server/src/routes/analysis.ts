import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { previousPeriod } from '@agent-ledger/engine';
import { findWorkspace } from '../lookup';
import { analyzeWorkspace, loadInputs, parsePeriod, periodQuery } from '../services/analysis';

export async function analysisRoutes(app: FastifyInstance) {
  const { db } = app.ctx;

  app.get('/workspaces/:id/analysis', async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    const period = parsePeriod(periodQuery.parse(req.query));
    return analyzeWorkspace(db, await findWorkspace(db, id), period);
  });

  /**
   * Raw inputs for the in-browser live preview on the ROI assumptions page. Includes the
   * previous period so the client computes exactly what the server would.
   */
  app.get('/workspaces/:id/analysis/inputs', async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    const period = parsePeriod(periodQuery.parse(req.query));
    const ws = await findWorkspace(db, id);
    const prev = previousPeriod(period);
    const inputs = await loadInputs(db, ws.id, prev.from, period.to);
    return { period, previous_period: prev, runs: inputs.runs, direct: inputs.direct };
  });
}
