/**
 * Prints the usefulness verdict per workspace and category for the generated sample
 * data (last 90 days to the anchor). Used to check the seed tells a varied story.
 *
 *   pnpm --filter @agent-ledger/seed verdicts [YYYY-MM-DD]
 */
import { addDays, analyze, resolveParams } from '@agent-ledger/engine';
import { generateSampleData } from '../src/generate';

const anchor = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const data = generateSampleData({ anchorDate: anchor });
const period = { from: addDays(anchor, -89), to: anchor };
const pct = (x: number | null) => (x === null ? '-' : `${(x * 100).toFixed(1)}%`);
const usd = (x: number | null) => (x === null ? '-' : `$${x.toFixed(2)}`);

for (const ws of data.workspaces) {
  const params = resolveParams(data.org_defaults, ws.assumptions);
  const runs = ws.datasets.filter((d) => d.kind === 'agent_runs').flatMap((d) => d.records);
  const direct = ws.datasets.filter((d) => d.kind === 'direct_tasks').flatMap((d) => d.records);
  const a = analyze(
    runs.map((r) => ({ ...r, model: r.model ?? '', tokens_in: r.tokens_in ?? 0, tokens_out: r.tokens_out ?? 0 })),
    direct.map((r) => ({ ...r, duration_minutes: r.duration_minutes ?? 0 })),
    params,
    period,
  );
  console.log(`\n${ws.name}: usefulness share ${pct(a.usefulness.share)}, net $${Math.round(a.totals.net_usd)}, ROI ${a.totals.roi_ratio?.toFixed(1)}x`);
  for (const r of a.comparison) {
    console.log(
      `  ${r.task_category.padEnd(26)} ${r.verdict.padEnd(16)} n=${r.agent_runs}/${r.direct_tasks}  agent ${usd(r.agent_cost_per_success)} @ ${pct(r.agent_success_rate)}  direct ${usd(r.direct_cost_per_success)} @ ${pct(r.direct_success_rate)}  ${r.verdict_reason}`,
    );
  }
}
