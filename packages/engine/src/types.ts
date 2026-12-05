/**
 * Core types of the Agent Ledger ROI engine.
 *
 * All money is USD, all durations are minutes unless the name says otherwise
 * (`hours_saved`). Token prices are USD per 1,000,000 tokens.
 */

export type Outcome = 'success' | 'partial' | 'failed';

export const OUTCOMES: readonly Outcome[] = ['success', 'partial', 'failed'] as const;

/** USD per 1M tokens. */
export interface TokenPrice {
  input: number;
  output: number;
  cached_input: number;
}

/** Labour rates keyed by task category, plus the mandatory `default` rate (loaded USD/hour). */
export type LabourRates = { default: number } & Record<string, number>;

/** Fully resolved parameters the engine computes with (SPEC §5 "RoiParams"). */
export interface RoiParams {
  currency: 'USD';
  labour_rates: LabourRates;
  token_prices: Record<string, TokenPrice>;
  /** Human-only minutes per task, used when a record has no `human_baseline_minutes`. */
  category_baselines: Record<string, number>;
  /** Human oversight minutes per agent run when a record has no `review_minutes`. */
  default_review_minutes: number;
  /** 0..1 value credited for `partial` outcomes. */
  partial_credit: number;
  /** Extra human minutes spent when an agent run fails. */
  failure_rework_minutes: number;
  /** Fixed licences / infrastructure allocated to the workspace per calendar month. */
  platform_cost_monthly: number;
}

/** Scalar parameters with their defaults (SPEC §5). */
export const DEFAULT_SCALARS = {
  default_review_minutes: 2,
  partial_credit: 0.5,
  failure_rework_minutes: 5,
  platform_cost_monthly: 0,
} as const;

export type ScalarParamKey = keyof typeof DEFAULT_SCALARS;
export const SCALAR_PARAM_KEYS = Object.keys(DEFAULT_SCALARS) as ScalarParamKey[];

/**
 * A workspace's ROI assumptions. Everything is optional: labour rates and token
 * prices are *overrides* layered on top of the organisation defaults, scalar params
 * fall back to `DEFAULT_SCALARS`.
 */
export interface ModelParams {
  labour_rates?: Record<string, number>;
  token_prices?: Record<string, TokenPrice>;
  category_baselines?: Record<string, number>;
  default_review_minutes?: number;
  partial_credit?: number;
  failure_rework_minutes?: number;
  platform_cost_monthly?: number;
}

/** Organisation defaults as stored by the server (SPEC §4 OrgDefaults). */
export interface OrgDefaultsInput {
  labour_rates: { key: string; label?: string; loaded_hourly_usd: number }[];
  token_prices: { model: string; input: number; output: number; cached_input: number }[];
}

export interface AgentRunInput {
  id?: string;
  occurred_at: string | Date;
  task_category: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  tokens_cached?: number | null;
  duration_minutes?: number | null;
  outcome: Outcome;
  human_baseline_minutes?: number | null;
  review_minutes?: number | null;
}

export interface DirectTaskInput {
  id?: string;
  occurred_at: string | Date;
  task_category: string;
  duration_minutes: number;
  outcome?: Outcome | null;
}

export type PriceStatus = 'priced' | 'fallback' | 'unknown';
export type BaselineSource = 'record' | 'category' | null;

export interface RunResult {
  /** UTC calendar day `YYYY-MM-DD`. */
  day: string;
  /** UTC calendar month `YYYY-MM`. */
  month: string;
  task_category: string;
  model: string;
  outcome: Outcome;
  credit: number;
  rate: number;
  baseline_minutes: number | null;
  baseline_source: BaselineSource;
  price_status: PriceStatus;
  review_minutes: number;
  /** Where review minutes came from: the record itself, or the model's default_review_minutes. */
  review_source: 'record' | 'model_default';
  rework_minutes: number;
  value_usd: number;
  token_cost_usd: number;
  review_cost_usd: number;
  rework_cost_usd: number;
  cost_usd: number;
  net_usd: number;
  hours_saved: number;
  /** True when no baseline was available: the run contributes cost but no value. */
  excluded: boolean;
}

export interface DirectResult {
  day: string;
  month: string;
  task_category: string;
  outcome: Outcome;
  rate: number;
  duration_minutes: number;
  labour_cost_usd: number;
}

export interface Period {
  /** Inclusive start day, `YYYY-MM-DD` (UTC). */
  from: string;
  /** Inclusive end day, `YYYY-MM-DD` (UTC). */
  to: string;
}

export interface Totals {
  runs: number;
  successes: number;
  partials: number;
  failures: number;
  success_rate: number | null;
  value_usd: number;
  token_cost_usd: number;
  review_cost_usd: number;
  rework_cost_usd: number;
  platform_cost_usd: number;
  /** token + review + rework + platform. */
  cost_usd: number;
  net_usd: number;
  /** value / cost; null when cost is 0. */
  roi_ratio: number | null;
  hours_saved: number;
  /** Variable cost (token + review + rework) per successful run. */
  cost_per_successful_task: number | null;
  /** Months of variable net benefit needed to recover one month of platform cost. */
  payback_months: number | null;
  /** Calendar-month fraction covered by the period (used for platform cost and payback). */
  months_in_period: number;
  excluded_count: number;
}

export interface GroupTotals extends Totals {
  key: string;
}

export interface MonthTotals extends Totals {
  month: string;
}

export type WarningCode = 'unknown_model' | 'fallback_price' | 'missing_baseline';

export interface DataWarning {
  code: WarningCode;
  /** Model id (price warnings) or task category (baseline warnings). */
  subject: string;
  count: number;
  message: string;
}

export type Winner = 'agent' | 'direct' | 'tie' | null;

/** Usefulness of an agent vs doing the task directly in software (see usefulness.ts for the rules). */
export type Verdict = 'useful' | 'marginal' | 'not_useful' | 'not_enough_data';

export interface Usefulness {
  /** Agent runs in "Useful" categories / all agent runs in the period; null with no runs. */
  share: number | null;
  useful_runs: number;
  total_runs: number;
  /** Agent runs in categories that have no direct tasks to compare with. */
  runs_not_compared: number;
  runs_by_verdict: Record<Verdict, number>;
  categories_by_verdict: Record<Verdict, number>;
}

export interface ComparisonRow {
  task_category: string;
  agent_runs: number;
  agent_success_rate: number | null;
  agent_median_cost_per_run: number | null;
  /** median agent run cost / agent success rate. */
  agent_cost_per_success: number | null;
  /** median of (review + rework) minutes per agent run. */
  agent_median_human_minutes: number | null;
  /** Where the agent's review minutes came from across its runs. */
  agent_review_source: 'record' | 'model_default' | 'mixed';
  /** Agent runs in the category without any human baseline (they earn no value). */
  agent_runs_without_baseline: number;
  direct_tasks: number;
  direct_success_rate: number | null;
  direct_median_cost_per_task: number | null;
  /** median direct labour cost / direct success rate. */
  direct_cost_per_success: number | null;
  direct_median_minutes: number | null;
  /** direct_cost_per_success - agent_cost_per_success (positive = agent cheaper). */
  savings_per_success: number | null;
  /** direct median minutes - agent median human minutes (positive = agent needs less human time). */
  minutes_saved_per_task: number | null;
  cost_winner: Winner;
  time_winner: Winner;
  /** Fewer than COMPARISON_MIN_SAMPLE tasks on either side: treat the saving as indicative only. */
  low_sample: boolean;
  /** Most agent runs lack a baseline, so the category's agent value is not measured. */
  no_baseline: boolean;
  verdict: Verdict;
  /** One plain-English sentence explaining the verdict. */
  verdict_reason: string;
}

export type TrendGranularity = 'week' | 'month';

/** One bucket of the analysis trend (a calendar week starting Monday, or a calendar month). */
export interface TrendBucket extends Totals {
  /** First and last day of the calendar bucket. */
  start: string;
  end: string;
  /** Days of the bucket inside the data range (start..range end). */
  covered_days: number;
  days: number;
  /** True when the bucket overlaps the selected period (the rest is context). */
  in_period: boolean;
  /** True when the bucket extends past the end of the range (e.g. the current week). */
  partial: boolean;
  /** Value, cost and net extrapolated to the whole bucket at the run rate so far (partial buckets only). */
  projected: { value_usd: number; cost_usd: number; net_usd: number } | null;
}

export interface Trend {
  granularity: TrendGranularity;
  buckets: TrendBucket[];
}

export interface DirectSummary {
  tasks: number;
  labour_cost_usd: number;
  hours: number;
}

export interface Analysis {
  period: Period;
  totals: Totals;
  by_category: GroupTotals[];
  by_model: GroupTotals[];
  by_month: MonthTotals[];
  comparison: ComparisonRow[];
  usefulness: Usefulness;
  direct: DirectSummary;
  warnings: DataWarning[];
  excluded_count: number;
}
