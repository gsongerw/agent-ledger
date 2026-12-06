import { addDays, daysInMonth, daysInPeriod, monthsInPeriod, isInPeriod } from './period';
import { computeDirect, computeRun } from './run';
import { median } from './stats';
import { COMPARISON_MIN_SAMPLE, usefulnessShare, usefulnessVerdict } from './usefulness';
import type {
  AgentRunInput,
  Analysis,
  ComparisonRow,
  DataWarning,
  DirectResult,
  DirectTaskInput,
  GroupTotals,
  MonthTotals,
  Period,
  RoiParams,
  RunResult,
  Totals,
  Trend,
  TrendBucket,
  TrendGranularity,
  Winner,
} from './types';

interface Acc {
  runs: number;
  successes: number;
  partials: number;
  failures: number;
  value: number;
  token: number;
  review: number;
  rework: number;
  hours: number;
  excluded: number;
}

function emptyAcc(): Acc {
  return { runs: 0, successes: 0, partials: 0, failures: 0, value: 0, token: 0, review: 0, rework: 0, hours: 0, excluded: 0 };
}

function add(acc: Acc, r: RunResult): void {
  acc.runs += 1;
  if (r.outcome === 'success') acc.successes += 1;
  else if (r.outcome === 'partial') acc.partials += 1;
  else acc.failures += 1;
  acc.value += r.value_usd;
  acc.token += r.token_cost_usd;
  acc.review += r.review_cost_usd;
  acc.rework += r.rework_cost_usd;
  acc.hours += r.hours_saved;
  if (r.excluded) acc.excluded += 1;
}

/**
 * Builds derived metrics from additive components. Shared by per-workspace
 * totals and by `sumTotals` so that a roll-up equals the sum of its parts.
 *
 * cost      = token + review + rework + platform
 * net       = value - cost
 * roi_ratio = value / cost
 * cost_per_successful_task = (token + review + rework) / successes
 * payback_months = platform / (value - variable cost)   (0 with no platform cost, null if never)
 */
function derive(parts: {
  runs: number;
  successes: number;
  partials: number;
  failures: number;
  value: number;
  token: number;
  review: number;
  rework: number;
  platform: number;
  hours: number;
  excluded: number;
  months: number;
  hasPlatform: boolean;
}): Totals {
  const variableCost = parts.token + parts.review + parts.rework;
  const cost = variableCost + parts.platform;
  const variableNet = parts.value - variableCost;
  let payback: number | null = null;
  if (parts.hasPlatform) {
    if (parts.platform <= 0) payback = 0;
    else if (variableNet > 0) payback = parts.platform / variableNet;
  }
  return {
    runs: parts.runs,
    successes: parts.successes,
    partials: parts.partials,
    failures: parts.failures,
    success_rate: parts.runs > 0 ? parts.successes / parts.runs : null,
    value_usd: parts.value,
    token_cost_usd: parts.token,
    review_cost_usd: parts.review,
    rework_cost_usd: parts.rework,
    platform_cost_usd: parts.platform,
    cost_usd: cost,
    net_usd: parts.value - cost,
    roi_ratio: cost > 0 ? parts.value / cost : null,
    hours_saved: parts.hours,
    cost_per_successful_task: parts.successes > 0 ? variableCost / parts.successes : null,
    payback_months: payback,
    months_in_period: parts.months,
    excluded_count: parts.excluded,
  };
}

function finalize(acc: Acc, params: RoiParams, months: number, includePlatform: boolean): Totals {
  return derive({
    runs: acc.runs,
    successes: acc.successes,
    partials: acc.partials,
    failures: acc.failures,
    value: acc.value,
    token: acc.token,
    review: acc.review,
    rework: acc.rework,
    platform: includePlatform ? params.platform_cost_monthly * months : 0,
    hours: acc.hours,
    excluded: acc.excluded,
    months,
    hasPlatform: includePlatform,
  });
}

/**
 * Sums totals (e.g. workspaces into an org roll-up, all for the same period) and
 * recomputes the derived ratios from the summed components.
 */
export function sumTotals(list: Totals[], monthsInPeriodValue?: number): Totals {
  const s = { runs: 0, successes: 0, partials: 0, failures: 0, value: 0, token: 0, review: 0, rework: 0, platform: 0, hours: 0, excluded: 0 };
  for (const t of list) {
    s.runs += t.runs;
    s.successes += t.successes;
    s.partials += t.partials;
    s.failures += t.failures;
    s.value += t.value_usd;
    s.token += t.token_cost_usd;
    s.review += t.review_cost_usd;
    s.rework += t.rework_cost_usd;
    s.platform += t.platform_cost_usd;
    s.hours += t.hours_saved;
    s.excluded += t.excluded_count;
  }
  return derive({ ...s, months: monthsInPeriodValue ?? list[0]?.months_in_period ?? 0, hasPlatform: true });
}

export interface ComputedResults {
  runs: RunResult[];
  direct: DirectResult[];
}

/** Computes per-record results for records inside the period. */
export function computeResults(
  runs: AgentRunInput[],
  direct: DirectTaskInput[],
  params: RoiParams,
  period: Period,
): ComputedResults {
  const runResults: RunResult[] = [];
  for (const r of runs) {
    const res = computeRun(r, params);
    if (isInPeriod(res.day, period)) runResults.push(res);
  }
  const directResults: DirectResult[] = [];
  for (const t of direct) {
    const res = computeDirect(t, params);
    if (isInPeriod(res.day, period)) directResults.push(res);
  }
  return { runs: runResults, direct: directResults };
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const list = m.get(k);
    if (list) list.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function pickWinner(agent: number | null, direct: number | null): Winner {
  if (agent === null || direct === null) return null;
  const diff = agent - direct;
  const scale = Math.max(Math.abs(agent), Math.abs(direct), 1e-9);
  if (Math.abs(diff) / scale < 0.005) return 'tie';
  return diff < 0 ? 'agent' : 'direct';
}


/**
 * Agent vs direct comparison for every task category present in both channels.
 *
 * agent_cost_per_success  = total agent run cost (token + review + rework) / successful runs
 * direct_cost_per_success = total direct labour cost / successful direct tasks
 * (the same definition as Totals.cost_per_successful_task, so every page agrees)
 * human minutes           = median(review + rework minutes) vs median(direct duration)
 */
export function compareChannels(runs: RunResult[], direct: DirectResult[]): ComparisonRow[] {
  const agentBy = groupBy(runs, (r) => r.task_category);
  const directBy = groupBy(direct, (d) => d.task_category);
  const rows: ComparisonRow[] = [];
  for (const [cat, agentRuns] of agentBy) {
    const directTasks = directBy.get(cat);
    if (!directTasks || directTasks.length === 0) continue;
    const agentSuccesses = agentRuns.filter((r) => r.outcome === 'success').length;
    const directSuccesses = directTasks.filter((d) => d.outcome === 'success').length;
    const agentSuccess = agentSuccesses / agentRuns.length;
    const directSuccess = directSuccesses / directTasks.length;
    const agentMedianCost = median(agentRuns.map((r) => r.cost_usd));
    const directMedianCost = median(directTasks.map((d) => d.labour_cost_usd));
    const agentTotal = agentRuns.reduce((s, r) => s + r.cost_usd, 0);
    const directTotal = directTasks.reduce((s, d) => s + d.labour_cost_usd, 0);
    const agentCps = agentSuccesses > 0 ? agentTotal / agentSuccesses : null;
    const directCps = directSuccesses > 0 ? directTotal / directSuccesses : null;
    const agentMinutes = median(agentRuns.map((r) => r.review_minutes + r.rework_minutes));
    const directMinutes = median(directTasks.map((d) => d.duration_minutes));
    const fromRecord = agentRuns.filter((r) => r.review_source === 'record').length;
    const withoutBaseline = agentRuns.filter((r) => r.excluded).length;
    rows.push({
      task_category: cat,
      agent_runs: agentRuns.length,
      agent_success_rate: agentSuccess,
      agent_median_cost_per_run: agentMedianCost,
      agent_cost_per_success: agentCps,
      agent_median_human_minutes: agentMinutes,
      direct_tasks: directTasks.length,
      direct_success_rate: directSuccess,
      direct_median_cost_per_task: directMedianCost,
      direct_cost_per_success: directCps,
      direct_median_minutes: directMinutes,
      agent_review_source: fromRecord === agentRuns.length ? 'record' : fromRecord === 0 ? 'model_default' : 'mixed',
      agent_runs_without_baseline: withoutBaseline,
      savings_per_success: agentCps !== null && directCps !== null ? directCps - agentCps : null,
      minutes_saved_per_task: agentMinutes !== null && directMinutes !== null ? directMinutes - agentMinutes : null,
      cost_winner: pickWinner(agentCps, directCps),
      time_winner: pickWinner(agentMinutes, directMinutes),
      low_sample: agentRuns.length < COMPARISON_MIN_SAMPLE || directTasks.length < COMPARISON_MIN_SAMPLE,
      no_baseline: withoutBaseline * 2 > agentRuns.length,
      verdict: 'not_enough_data',
      verdict_reason: '',
    });
    const row = rows[rows.length - 1]!;
    const v = usefulnessVerdict(row);
    row.verdict = v.verdict;
    row.verdict_reason = v.reason;
  }
  rows.sort((a, b) => b.agent_runs - a.agent_runs || a.task_category.localeCompare(b.task_category));
  return rows;
}

const fmtCount = (n: number) => n.toLocaleString('en-US');
const runsUse = (n: number) => `${fmtCount(n)} ${n === 1 ? 'run uses' : 'runs use'}`;

/** Data-quality warnings: unpriced models, fallback prices, runs without a baseline. */
export function collectWarnings(runs: RunResult[]): DataWarning[] {
  const unknown = new Map<string, number>();
  const fallback = new Map<string, number>();
  const missing = new Map<string, number>();
  for (const r of runs) {
    if (r.price_status === 'unknown') unknown.set(r.model, (unknown.get(r.model) ?? 0) + 1);
    else if (r.price_status === 'fallback') fallback.set(r.model, (fallback.get(r.model) ?? 0) + 1);
    if (r.excluded) missing.set(r.task_category, (missing.get(r.task_category) ?? 0) + 1);
  }
  const out: DataWarning[] = [];
  for (const [model, count] of unknown) {
    out.push({
      code: 'unknown_model',
      subject: model,
      count,
      message: `${runsUse(count)} model ${model}, which has no token price. Token cost is counted as $0.`,
    });
  }
  for (const [model, count] of fallback) {
    out.push({
      code: 'fallback_price',
      subject: model,
      count,
      message: `${runsUse(count)} model ${model}, priced with the "unknown" fallback price.`,
    });
  }
  for (const [cat, count] of missing) {
    out.push({
      code: 'missing_baseline',
      subject: cat,
      count,
      message:
        count === 1
          ? `1 run in "${cat}" has no human baseline. It counts toward cost but not value.`
          : `${fmtCount(count)} runs in "${cat}" have no human baseline. They count toward cost but not value.`,
    });
  }
  out.sort((a, b) => b.count - a.count);
  return out;
}

/** Full workspace analysis for a period (SPEC §5 "Aggregates"). */
export function analyze(
  runs: AgentRunInput[],
  direct: DirectTaskInput[],
  params: RoiParams,
  period: Period,
): Analysis {
  return analyzeResults(computeResults(runs, direct, params, period), params, period);
}

/** Aggregates already-computed results (lets callers reuse per-record results). */
export function analyzeResults(results: ComputedResults, params: RoiParams, period: Period): Analysis {
  const months = monthsInPeriod(period);
  const totalMonths = months.reduce((s, m) => s + m.fraction, 0);

  const total = emptyAcc();
  const byCat = new Map<string, Acc>();
  const byModel = new Map<string, Acc>();
  const byMonth = new Map<string, Acc>(months.map((m) => [m.month, emptyAcc()]));

  for (const r of results.runs) {
    add(total, r);
    let c = byCat.get(r.task_category);
    if (!c) byCat.set(r.task_category, (c = emptyAcc()));
    add(c, r);
    let m = byModel.get(r.model);
    if (!m) byModel.set(r.model, (m = emptyAcc()));
    add(m, r);
    const mo = byMonth.get(r.month);
    if (mo) add(mo, r);
  }

  const groups = (map: Map<string, Acc>): GroupTotals[] =>
    [...map.entries()]
      .map(([key, acc]) => ({ key, ...finalize(acc, params, totalMonths, false) }))
      .sort((a, b) => b.net_usd - a.net_usd || a.key.localeCompare(b.key));

  const by_month: MonthTotals[] = months.map(({ month, fraction }) => ({
    month,
    ...finalize(byMonth.get(month) ?? emptyAcc(), params, fraction, true),
  }));

  let directCost = 0;
  let directMinutes = 0;
  for (const d of results.direct) {
    directCost += d.labour_cost_usd;
    directMinutes += d.duration_minutes;
  }

  const totals = finalize(total, params, totalMonths, true);
  const comparison = compareChannels(results.runs, results.direct);
  return {
    period,
    totals,
    by_category: groups(byCat),
    by_model: groups(byModel),
    by_month,
    comparison,
    usefulness: usefulnessShare(comparison, totals.runs),
    direct: { tasks: results.direct.length, labour_cost_usd: directCost, hours: directMinutes / 60 },
    warnings: collectWarnings(results.runs),
    excluded_count: totals.excluded_count,
  };
}

// ---------------------------------------------------------------------- trend

/** Weekly buckets for periods of up to 120 days, monthly beyond that. */
export function trendGranularity(period: Period): TrendGranularity {
  return daysInPeriod(period) <= 120 ? 'week' : 'month';
}

function bucketStart(day: string, g: TrendGranularity): string {
  if (g === 'month') return `${day.slice(0, 7)}-01`;
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((dow + 6) % 7)); // Monday
}

function bucketEnd(start: string, g: TrendGranularity): string {
  if (g === 'week') return addDays(start, 6);
  return `${start.slice(0, 7)}-${String(daysInMonth(start.slice(0, 7))).padStart(2, '0')}`;
}

function prevBucket(start: string, g: TrendGranularity): string {
  return g === 'week' ? addDays(start, -7) : bucketStart(addDays(start, -1), 'month');
}

/**
 * Trend for the analysis chart. `runs` must be computed over `range`, which should
 * start before the period (the server passes the previous period) so the chart can
 * show context: every bucket touching the period, plus at least `contextBuckets`
 * earlier buckets, and at least `minBuckets` buckets overall when data allows.
 *
 * A bucket that runs past the end of the range (the current week or month) is
 * `partial`; its run-rate projection is `projected`, so a half-finished week never
 * reads as a collapse.
 */
export function trendBuckets(runs: RunResult[], params: RoiParams, period: Period, range: Period, minBuckets = 6, contextBuckets = 2): Trend {
  const g = trendGranularity(period);
  const starts: string[] = [];
  for (let s = bucketStart(period.from, g); s <= period.to; s = addDays(bucketEnd(s, g), 1)) {
    // Never plot buckets that end before the workspace's first record: they would read as zero activity.
    if (bucketEnd(s, g) >= range.from) starts.push(s);
  }
  if (starts.length === 0) return { granularity: g, buckets: [] };
  const prior = Math.max(contextBuckets, minBuckets - starts.length);
  let first = starts[0]!;
  for (let i = 0; i < prior; i++) {
    const p = prevBucket(first, g);
    if (p < range.from) break;
    starts.unshift(p);
    first = p;
  }

  const accs = new Map<string, Acc>(starts.map((s) => [s, emptyAcc()]));
  for (const r of runs) {
    if (r.day < range.from || r.day > range.to) continue;
    const acc = accs.get(bucketStart(r.day, g));
    if (acc) add(acc, r);
  }

  const buckets: TrendBucket[] = starts.map((start) => {
    const end = bucketEnd(start, g);
    const from = start < range.from ? range.from : start;
    const to = end > range.to ? range.to : end;
    const days = daysInPeriod({ from: start, to: end });
    const covered = to >= from ? daysInPeriod({ from, to }) : 0;
    const fraction = to >= from ? monthsInPeriod({ from, to }).reduce((s, m) => s + m.fraction, 0) : 0;
    const totals = finalize(accs.get(start)!, params, fraction, true);
    const partial = covered < days;
    let projected: TrendBucket['projected'] = null;
    if (partial && covered > 0) {
      const scale = days / covered;
      const fullPlatform = params.platform_cost_monthly * monthsInPeriod({ from: start, to: end }).reduce((s, m) => s + m.fraction, 0);
      const value = totals.value_usd * scale;
      const cost = (totals.cost_usd - totals.platform_cost_usd) * scale + fullPlatform;
      projected = { value_usd: value, cost_usd: cost, net_usd: value - cost };
    }
    return {
      ...totals,
      start,
      end,
      covered_days: covered,
      days,
      in_period: end >= period.from && start <= period.to,
      partial,
      projected,
    };
  });
  return { granularity: g, buckets };
}
