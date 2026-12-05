import type { ComparisonRow, Usefulness, Verdict } from './types';

/** Below this many tasks on either side a category comparison is "Not enough data". */
export const COMPARISON_MIN_SAMPLE = 30;
/** "Useful" allows the agent's success rate to trail direct work by at most this many points. */
export const VERDICT_MAX_SUCCESS_GAP = 0.05;
/** An agent saving less than this share of the direct cost per success is only "Marginal". */
export const VERDICT_MIN_SAVING_SHARE = 0.2;

const EPS = 1e-9;
const pts = (x: number) => `${(x * 100).toFixed(1)} pts`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

type VerdictInput = Pick<
  ComparisonRow,
  'agent_runs' | 'direct_tasks' | 'no_baseline' | 'agent_cost_per_success' | 'direct_cost_per_success' | 'agent_success_rate' | 'direct_success_rate'
>;

/**
 * Per-category verdict, applied in this order:
 * 1. Not enough data: fewer than 30 tasks on either side, no baseline, or no cost per success.
 * 2. Not useful: the agent costs the same or more per success.
 * 3. Marginal: cheaper, but its success rate is more than 5 points lower, or it saves less than 20% of the cost.
 * 4. Useful: cheaper per success and at most 5 points less successful.
 */
export function usefulnessVerdict(r: VerdictInput): { verdict: Verdict; reason: string } {
  if (r.agent_runs < COMPARISON_MIN_SAMPLE || r.direct_tasks < COMPARISON_MIN_SAMPLE) {
    return { verdict: 'not_enough_data', reason: `Fewer than ${COMPARISON_MIN_SAMPLE} tasks on one side (${r.agent_runs} agent, ${r.direct_tasks} direct).` };
  }
  if (r.no_baseline) return { verdict: 'not_enough_data', reason: 'Most agent runs have no human baseline, so their value is not measured.' };
  const a = r.agent_cost_per_success;
  const d = r.direct_cost_per_success;
  if (a === null || d === null || r.agent_success_rate === null || r.direct_success_rate === null) {
    return { verdict: 'not_enough_data', reason: 'No successful tasks on one side, so cost per success is unknown.' };
  }
  if (a >= d) return { verdict: 'not_useful', reason: 'The agent costs the same or more per successful task than doing it directly.' };
  const gap = r.direct_success_rate - r.agent_success_rate;
  const share = (d - a) / d;
  if (gap > VERDICT_MAX_SUCCESS_GAP + EPS) {
    return { verdict: 'marginal', reason: `Cheaper, but its success rate is ${pts(gap)} lower than doing it directly.` };
  }
  if (share < VERDICT_MIN_SAVING_SHARE - EPS) {
    return { verdict: 'marginal', reason: `Cheaper, but it saves only ${pct(share)} of the cost per success.` };
  }
  return { verdict: 'useful', reason: `Saves ${pct(share)} of the cost per success with a success rate within 5 pts of direct work.` };
}

/** Share of all agent runs that fall in categories with a "Useful" verdict. */
export function usefulnessShare(rows: Pick<ComparisonRow, 'verdict' | 'agent_runs'>[], totalRuns: number): Usefulness {
  const runs_by_verdict: Record<Verdict, number> = { useful: 0, marginal: 0, not_useful: 0, not_enough_data: 0 };
  const categories_by_verdict: Record<Verdict, number> = { useful: 0, marginal: 0, not_useful: 0, not_enough_data: 0 };
  for (const r of rows) {
    runs_by_verdict[r.verdict] += r.agent_runs;
    categories_by_verdict[r.verdict] += 1;
  }
  const compared = rows.reduce((s, r) => s + r.agent_runs, 0);
  return {
    share: totalRuns > 0 ? runs_by_verdict.useful / totalRuns : null,
    useful_runs: runs_by_verdict.useful,
    total_runs: totalRuns,
    runs_not_compared: Math.max(0, totalRuns - compared),
    runs_by_verdict,
    categories_by_verdict,
  };
}
