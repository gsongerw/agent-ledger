import type {
  Analysis,
  ModelParams,
  Period,
  RoiParams,
  ScenarioOverrides,
  Totals,
  DataWarning,
  ComparisonRow,
  AgentRunInput,
  DirectTaskInput,
  Change,
  Trend,
} from '@agent-ledger/engine';

export type OrgRole = 'admin' | 'member';
export type WorkspaceRole = 'viewer' | 'editor' | 'admin';
export type VersionStatus = 'draft' | 'approved' | 'superseded';
export type DatasetKind = 'agent_runs' | 'direct_tasks';
export type Outcome = 'success' | 'partial' | 'failed';

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface Me {
  user: { id: string; email: string; name: string; org_role: OrgRole };
  memberships: { workspace_id: string; slug: string; name: string; role: WorkspaceRole; archived: boolean }[];
  auth_mode: 'dev' | 'header';
  /** Production build with dev sign-in explicitly allowed: show the "Demo sign-in enabled" banner. */
  demo_mode?: boolean;
}

export interface DevUser {
  id: string;
  email: string;
  name: string;
  org_role: OrgRole;
  memberships: { workspace: string; role: WorkspaceRole }[];
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  business_unit: string;
  created_at: string;
  archived_at: string | null;
  role: WorkspaceRole;
  dataset_count: number;
  member_count: number;
  approved_version: number | null;
  draft_version: number | null;
  setup?: { done: number; total: number; steps: SetupStep[] };
  pending_approval?: { version: number; submitted_to: string | null } | null;
  last_activity_at?: string | null;
  last_90d?: { net_usd: number; roi_ratio: number | null } | null;
}

export interface SetupStep {
  key: 'admin' | 'agent_dataset' | 'agent_data' | 'direct_data' | 'draft' | 'approved';
  label: string;
  done: boolean;
  optional: boolean;
}

export interface VersionSummary {
  id: string;
  version: number;
  status: VersionStatus;
  approved_at: string | null;
  approved_by_name?: string | null;
  awaiting_approval?: boolean;
}

export interface DataFreshness {
  last_record_at: string | null;
  last_updated_at: string | null;
  agent_runs: number;
  direct_tasks: number;
}

export interface WorkspaceAnalysis {
  workspace: { id: string; name: string; slug: string };
  status: 'ok' | 'no_model';
  period: Period;
  previous_period: Period;
  model_version: VersionSummary | null;
  scenario: { id: string; name: string } | null;
  org_defaults_version: number | null;
  params: RoiParams | null;
  analysis: Analysis | null;
  previous_totals: Totals | null;
  trend: Trend | null;
  data: DataFreshness & { period_agent_runs: number; period_direct_tasks: number };
  computed_ms: number;
}

export interface Rollup {
  period: Period;
  previous_period: Period;
  totals: Totals;
  previous_totals: Totals;
  included_workspaces: number;
  workspaces: {
    workspace: { id: string; name: string; slug: string; business_unit: string };
    status: 'ok' | 'no_approved_model';
    model_version: VersionSummary | null;
    totals: Totals | null;
    previous_totals: Totals | null;
    warnings: DataWarning[];
    data: DataFreshness & { period_agent_runs?: number; period_direct_tasks?: number };
  }[];
  comparison: (ComparisonRow & { workspace_id: string; workspace_name: string })[];
}

export interface AnalysisInputs {
  period: Period;
  previous_period: Period;
  runs: AgentRunInput[];
  direct: DirectTaskInput[];
}

export interface UserRef {
  id: string;
  name: string;
}

export interface ModelVersion {
  id: string;
  version: number;
  status: VersionStatus;
  params: ModelParams;
  notes: string;
  created_by: UserRef | null;
  created_at: string;
  approved_by: UserRef | null;
  approved_at: string | null;
  approval_note: string | null;
  edited_by: UserRef[];
  awaiting_approval: boolean;
  submitted_at: string | null;
  submitted_by: UserRef | null;
  submitted_to: UserRef | null;
  submit_note: string | null;
}

export interface Approval {
  version_id: string;
  version: number;
  workspace: { id: string; slug: string; name: string };
  submitted_at: string;
  submitted_by: UserRef | null;
  submitted_to: UserRef | null;
  note: string | null;
  for_me: boolean;
  can_approve: boolean;
}

export interface Scenario {
  id: string;
  model_id: string;
  name: string;
  overrides: ScenarioOverrides;
  created_by: UserRef | null;
  created_at: string;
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
  version: number;
  labour_rates: LabourRateRow[];
  token_prices: TokenPriceRow[];
  updated_by: string | null;
  updated_at: string | null;
  history?: { id: string; version: number; updated_at: string; updated_by: string | null }[];
}

export interface ModelResponse {
  model: { id: string; name: string; workspace_id: string };
  versions: ModelVersion[];
  approved_version_id: string | null;
  scenarios: Scenario[];
  org_defaults: { version: number; labour_rates: LabourRateRow[]; token_prices: TokenPriceRow[] };
  approvers: { id: string; name: string; org_admin: boolean }[];
  permissions: { can_edit: boolean; can_approve: boolean; can_self_approve: boolean };
}

export interface DiffResponse {
  from: { id: string; version: number; status: VersionStatus; notes: string };
  to: { id: string; version: number; status: VersionStatus; notes: string };
  changes: Change[];
  stored_changes: Change[];
}

export interface Dataset {
  id: string;
  workspace_id: string;
  name: string;
  kind: DatasetKind;
  description: string;
  source_note: string;
  column_mapping: Record<string, string | null> | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  owner: UserRef | null;
  record_count: number;
  first_at: string | null;
  last_at: string | null;
  issue_count?: number;
  last_upload?: { at: string; by: string | null } | null;
  in_analysis?: boolean;
}

export interface FieldInfo {
  key: string;
  label: string;
  type: 'datetime' | 'string' | 'int' | 'number' | 'outcome';
  required: boolean;
}

export interface DatasetDetail extends Dataset {
  workspace: { id: string; slug: string; name: string };
  facets: { task_category: Facet[]; model: Facet[]; outcome: Facet[] };
  fields: FieldInfo[];
  can_edit: boolean;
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
  rows: { row: number; raw: Record<string, string>; errors: { field: string; message: string }[] }[];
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

export interface Member {
  user_id: string;
  name: string;
  email: string;
  org_role: OrgRole;
  role: WorkspaceRole;
  added_at?: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  org_role: OrgRole;
  created_at: string;
  workspace_count?: number;
}

export interface AuditEvent {
  id: number;
  at: string;
  actor: { id: string; name: string; email: string } | null;
  workspace: { id: string; name: string; slug: string } | null;
  entity_type: string;
  entity_id: string;
  action: string;
  summary: string;
  diff: { before?: unknown; after?: unknown } | null;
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
