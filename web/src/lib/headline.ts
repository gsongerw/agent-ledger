import { daysInPeriod, relativeChange, type Analysis, type ComparisonRow, type Period, type Totals, type Usefulness } from '@agent-ledger/engine';
import { count, hours, money, pct, plural, ratio } from './format';

/**
 * Plain-English answers generated from the computed numbers. Each function returns one
 * sentence that heads a section, so the page answers its question before showing evidence.
 */

function periodPhrase(label: string): string {
  return label.toLowerCase().startsWith('last') ? `in the ${label.toLowerCase()}` : `in ${label.toLowerCase()}`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function overviewHeadline(totals: Totals, usefulness: Usefulness, teams: number, periodLabel: string): string {
  if (totals.runs === 0) return `No agent runs were recorded ${periodPhrase(periodLabel)}. Add a dataset to see whether agents are worth it.`;
  const net = totals.net_usd >= 0 ? `returned ${money(totals.net_usd)} net (${ratio(totals.roi_ratio)} ROI)` : `cost ${money(-totals.net_usd)} more than the value they created`;
  const share =
    usefulness.share === null
      ? ''
      : `; ${pct(usefulness.share, 0)} of agent runs are in categories rated Useful (cheaper than doing the task directly and about as reliable)`;
  return `Across ${plural(teams, 'team')}, agents ${net} ${periodPhrase(periodLabel)}${share}.`;
}

export function roiAnswer(t: Totals, periodLabel: string): string {
  if (t.runs === 0) return `No agent runs ${periodPhrase(periodLabel)}, so there is no return to measure yet.`;
  if (t.net_usd < 0)
    return `Not yet: agents cost ${money(-t.net_usd)} more than the time they saved was worth ${periodPhrase(periodLabel)} (${ratio(t.roi_ratio)} ROI), even though they saved ${hours(t.hours_saved)}.`;
  return `Yes: agents returned ${money(t.net_usd)} net, ${ratio(t.roi_ratio)} what they cost, and saved ${hours(t.hours_saved)} of people's time ${periodPhrase(periodLabel)}.`;
}

export function usageAnswer(a: Analysis, prev: Totals | null, period: Period): string {
  const t = a.totals;
  if (t.runs === 0) return 'No agent runs in this period.';
  const perWeek = (t.runs / daysInPeriod(period)) * 7;
  const change = prev ? relativeChange(t.runs, prev.runs) : null;
  const trend = change === null ? '' : Math.abs(change) < 0.02 ? ', about the same as the previous period' : `, ${change > 0 ? 'up' : 'down'} ${pct(Math.abs(change), 0)} on the previous period`;
  const top = [...a.by_category].sort((x, y) => y.runs - x.runs)[0];
  const topText = top ? ` ${top.key} is the busiest category with ${pct(top.runs / t.runs, 0)} of runs.` : '';
  return `${plural(t.runs, 'agent run')}, about ${count(Math.round(perWeek))} a week${trend}.${topText}`;
}

export function reliabilityAnswer(a: Analysis): string {
  const t = a.totals;
  if (t.runs === 0) return 'No agent runs in this period.';
  const worst = a.by_category.filter((c) => c.runs >= 20 && c.success_rate !== null).sort((x, y) => x.success_rate! - y.success_rate!)[0];
  const failText = t.failures > 0 ? ` ${pct(t.failures / t.runs, 0)} failed, and fixing them cost ${money(t.rework_cost_usd)} in rework.` : ' None failed.';
  const worstText = worst && worst.success_rate! < (t.success_rate ?? 1) - 0.02 ? ` Least reliable: ${worst.key} (${pct(worst.success_rate, 0)}).` : '';
  return `${pct(t.success_rate, 0)} of agent runs succeeded.${failText}${worstText}`;
}

export function usefulnessAnswer(rows: ComparisonRow[], u: Usefulness): string {
  if (rows.length === 0) return 'No task category was done both by agents and directly in this period, so there is nothing to compare yet. Add a direct tasks dataset.';
  const useful = rows.filter((r) => r.verdict === 'useful').map((r) => r.task_category);
  const notUseful = rows.filter((r) => r.verdict === 'not_useful').map((r) => r.task_category);
  const head = useful.length
    ? `${useful.length} of ${plural(rows.length, 'category', 'categories')} ${useful.length === 1 ? 'is' : 'are'} rated Useful, cheaper and about as reliable as doing the task directly (${list(useful)}); they hold ${pct(u.share, 0)} of agent runs.`
    : `None of the ${plural(rows.length, 'category', 'categories')} compared is rated Useful (cheaper and about as reliable as doing the task directly).`;
  const tail = notUseful.length ? ` It costs more than direct work for ${list(notUseful)}.` : '';
  return head + tail;
}
