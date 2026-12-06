import type { Analysis, ModelParams, Period, RoiParams, Totals, DataWarning, ComparisonRow, AgentRunInput, DirectTaskInput, Trend, Usefulness } from '@agent-ledger/engine';

export type DatasetKind = 'agent_runs' | 'direct_tasks';
export type Outcome = 'success' | 'partial' | 'failed';

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

/** The demo's single, automatically signed-in admin. */
export interface Me {
  user: { name: string; email: string; role: string };
  org: { name: string };
}

export interface WorkspaceRef {
  id: string;
  name: string;
  slug: string;
}

export interface Workspace extends WorkspaceRef {
  description: string;
  business_unit: string;
  created_at: string;
  dataset_count?: number;
  record_count?: number;
}

export interface DataFreshness {
  first_record_at: string | null;
  last_record_at: string | null;
  last_updated_at: string | null;
  agent_runs: number;
  direct_tasks: number;
  period_agent_runs: number;
  period_direct_tasks: number;
}

export interface WorkspaceAnalysis {
  workspace: WorkspaceRef & { business_unit: string };
  period: Period;
  previous_period: Period;
  params: RoiParams;
  analysis: Analysis;
  previous_totals: Totals;
  previous_usefulness: Usefulness;
  trend: Trend;
  data: DataFreshness;
  provenance: { assumptions_updated_at: string | null; org_defaults_updated_at: string | null };
}

export type OverviewComparisonRow = ComparisonRow & { workspace_id: string; workspace_name: string; workspace_slug: string };

export interface Overview {
  period: Period;
  previous_period: Period;
  totals: Totals;
  previous_totals: Totals;
  usefulness: Usefulness;
  previous_usefulness_share: number | null;
  workspaces: {
    workspace: WorkspaceRef & { business_unit: string };
    totals: Totals;
    previous_totals: Totals;
    usefulness: Usefulness;
    previous_usefulness: Usefulness;
    warnings: DataWarning[];
    data: DataFreshness;
  }[];
  comparison: OverviewComparisonRow[];
}

export interface AnalysisInputs {
  period: Period;
  previous_period: Period;
  runs: AgentRunInput[];
  direct: DirectTaskInput[];
}

export interface LabourRateRow {
  key: string;
  label: string;
  loaded_hourly_usd: number;
}
export interface TokenPriceRow {
  model: string;
  input: number;
  output: number;
  cached_input: number;
}

export interface OrgDefaults {
  labour_rates: LabourRateRow[];
  token_prices: TokenPriceRow[];
  updated_at: string | null;
}

export interface AssumptionsResponse {
  workspace: WorkspaceRef;
  /** The period the category counts and medians cover (the last 90 days). */
  period: Period;
  params: ModelParams;
  resolved: RoiParams;
  updated_at: string | null;
  org_defaults: { labour_rates: LabourRateRow[]; token_prices: TokenPriceRow[] };
  categories: { name: string; agent_runs: number; agent_runs_without_record_baseline: number; direct_tasks: number; direct_median_minutes: number | null }[];
  models: { name: string; records: number }[];
}

export interface Dataset {
  id: string;
  workspace_id: string;
  workspace: WorkspaceRef;
  name: string;
  kind: DatasetKind;
  description: string;
  source_note: string;
  column_mapping: Record<string, string | null> | null;
  created_at: string;
  updated_at: string;
  record_count: number;
  first_at: string | null;
  last_at: string | null;
  issue_count?: number;
}

export interface FieldInfo {
  key: string;
  label: string;
  type: 'datetime' | 'string' | 'int' | 'number' | 'outcome';
  required: boolean;
}

export interface DatasetDetail extends Dataset {
  facets: { task_category: Facet[]; model: Facet[]; outcome: Facet[] };
  fields: FieldInfo[];
}
export interface Facet {
  value: string;
  count: number;
}

export interface RecordRow {
  id: string;
  dataset_id: string;
  occurred_at: string;
  task_category: string;
  task_ref: string | null;
  actor: string | null;
  model: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  tokens_cached: number | null;
  duration_minutes: number | null;
  outcome: Outcome;
  human_baseline_minutes: number | null;
  review_minutes: number | null;
  extra: Record<string, unknown> | null;
  issues?: RecordIssue[];
}

export type RecordIssue = 'missing_baseline' | 'unpriced_model' | 'failed';

export interface UploadWarning {
  kind: 'unpriced_model' | 'missing_baseline';
  value: string;
  count: number;
  message: string;
}

export interface UploadPreview {
  upload_id: string;
  filename: string;
  row_count: number;
  columns: { name: string; inferred_type: string; samples: string[] }[];
  fields: FieldInfo[];
  mapping: Record<string, string | null>;
  rows: { row: number; raw: Record<string, string>; stored: Record<string, string | number | null> | null; errors: { field: string; message: string }[] }[];
  validation: {
    valid_count: number;
    error_count: number;
    errors: { row: number; field: string; column: string | null; value: string | null; message: string }[];
  };
  warnings: UploadWarning[];
  mapping_source?: 'remembered' | 'suggested';
}

export interface CommitResult {
  inserted: number;
  replaced: number;
  rejected_count: number;
  rejected: { row: number; errors: { field: string; message: string }[] }[];
}

export interface ActivityEvent {
  id: number;
  at: string;
  actor: string;
  workspace: string | null;
  kind: 'dataset' | 'upload' | 'assumptions' | 'records';
  summary: string;
  /** true for the pre-written sample events. */
  sample: boolean;
}

export interface Reference {
  _about: string;
  sources: { id: string; name: string; url: string }[];
  channels: {
    channel: string;
    label: string;
    month: string;
    automation_pct: number;
    directive_pct: number;
    feedback_loop_pct: number;
    task_iteration_pct: number;
    learning_pct: number;
    validation_pct: number;
    human_only_minutes: number;
    with_ai_minutes: number;
    speedup_x: number;
  }[];
  occupations: {
    occupation: string;
    share_api: number;
    share_chat: number;
    automation_api: number;
    automation_chat: number;
    speedup_api: number;
    speedup_chat: number;
  }[];
  workloads: { workload: string; sessions: number; tokens_in: number; tokens_out: number; llm_calls: number; cost_usd: number; duration_s: number }[];
  task_length_success: ({ bucket: string; order: number } & Record<string, number | string>)[];
  default_token_prices_usd_per_mtok: TokenPriceRow[];
}
