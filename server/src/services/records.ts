import type { DatasetKind } from '../db/schema';
import { type records } from '../db/schema';

export type FieldType = 'datetime' | 'string' | 'int' | 'number' | 'outcome';

export interface FieldSpec {
  key: StandardField;
  label: string;
  type: FieldType;
  required: Record<DatasetKind, boolean>;
  /** Field is not part of the schema for this kind. */
  hidden?: Partial<Record<DatasetKind, boolean>>;
  synonyms: string[];
}

export const STANDARD_FIELDS = [
  'occurred_at',
  'task_category',
  'task_ref',
  'actor',
  'model',
  'tokens_in',
  'tokens_out',
  'tokens_cached',
  'duration_minutes',
  'outcome',
  'human_baseline_minutes',
  'review_minutes',
] as const;
export type StandardField = (typeof STANDARD_FIELDS)[number];

export const FIELD_SPECS: FieldSpec[] = [
  {
    key: 'occurred_at',
    label: 'Occurred at',
    type: 'datetime',
    required: { agent_runs: true, direct_tasks: true },
    synonyms: ['occurred_at', 'occurred', 'timestamp', 'time', 'date', 'datetime', 'started_at', 'start_time', 'created_at', 'run_at', 'completed_at', 'when'],
  },
  {
    key: 'task_category',
    label: 'Task category',
    type: 'string',
    required: { agent_runs: true, direct_tasks: true },
    synonyms: ['task_category', 'category', 'task_type', 'type', 'workflow', 'task', 'use_case', 'process'],
  },
  {
    key: 'task_ref',
    label: 'Task reference',
    type: 'string',
    required: { agent_runs: false, direct_tasks: false },
    synonyms: ['task_ref', 'ref', 'reference', 'ticket', 'ticket_id', 'case_id', 'external_id', 'id', 'task_id', 'run_id'],
  },
  {
    key: 'actor',
    label: 'Actor',
    type: 'string',
    required: { agent_runs: false, direct_tasks: false },
    synonyms: ['actor', 'agent', 'agent_name', 'bot', 'bot_name', 'user', 'owner', 'person', 'assignee', 'team', 'handled_by', 'worker'],
  },
  {
    key: 'model',
    label: 'Model',
    type: 'string',
    required: { agent_runs: true, direct_tasks: false },
    hidden: { direct_tasks: true },
    synonyms: ['model', 'model_id', 'model_name', 'llm', 'engine'],
  },
  {
    key: 'tokens_in',
    label: 'Input tokens',
    type: 'int',
    required: { agent_runs: true, direct_tasks: false },
    hidden: { direct_tasks: true },
    synonyms: ['tokens_in', 'input_tokens', 'prompt_tokens', 'in_tokens', 'tokens_input', 'input_token_count'],
  },
  {
    key: 'tokens_out',
    label: 'Output tokens',
    type: 'int',
    required: { agent_runs: true, direct_tasks: false },
    hidden: { direct_tasks: true },
    synonyms: ['tokens_out', 'output_tokens', 'completion_tokens', 'out_tokens', 'tokens_output', 'output_token_count'],
  },
  {
    key: 'tokens_cached',
    label: 'Cached input tokens',
    type: 'int',
    required: { agent_runs: false, direct_tasks: false },
    hidden: { direct_tasks: true },
    synonyms: ['tokens_cached', 'cached_tokens', 'cache_read_tokens', 'cached_input_tokens', 'cache_tokens'],
  },
  {
    key: 'duration_minutes',
    label: 'Duration (min)',
    type: 'number',
    required: { agent_runs: false, direct_tasks: true },
    synonyms: ['duration_minutes', 'duration_min', 'duration_mins', 'minutes', 'duration', 'handle_time', 'handle_time_min', 'wall_minutes', 'time_spent_min', 'time_spent'],
  },
  {
    key: 'outcome',
    label: 'Outcome',
    type: 'outcome',
    required: { agent_runs: true, direct_tasks: false },
    synonyms: ['outcome', 'status', 'result', 'resolution', 'state'],
  },
  {
    key: 'human_baseline_minutes',
    label: 'Human baseline (min)',
    type: 'number',
    required: { agent_runs: false, direct_tasks: false },
    hidden: { direct_tasks: true },
    synonyms: ['human_baseline_minutes', 'baseline_minutes', 'human_minutes', 'manual_minutes', 'baseline', 'human_baseline'],
  },
  {
    key: 'review_minutes',
    label: 'Review (min)',
    type: 'number',
    required: { agent_runs: false, direct_tasks: false },
    hidden: { direct_tasks: true },
    synonyms: ['review_minutes', 'review_min', 'reviewer_minutes', 'reviewer_min', 'review_mins', 'oversight_minutes', 'qa_minutes', 'review_time', 'review'],
  },
];

export function fieldsFor(kind: DatasetKind): FieldSpec[] {
  return FIELD_SPECS.filter((f) => !f.hidden?.[kind]);
}

export interface RecordValues {
  occurred_at: string;
  task_category: string;
  task_ref: string | null;
  actor: string | null;
  model: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  tokens_cached: number | null;
  duration_minutes: number | null;
  outcome: 'success' | 'partial' | 'failed';
  human_baseline_minutes: number | null;
  review_minutes: number | null;
  extra: Record<string, unknown> | null;
}

export interface FieldError {
  field: string;
  message: string;
}

const OUTCOME_SYNONYMS: Record<string, 'success' | 'partial' | 'failed'> = {
  success: 'success',
  succeeded: 'success',
  successful: 'success',
  resolved: 'success',
  ok: 'success',
  done: 'success',
  completed: 'success',
  complete: 'success',
  pass: 'success',
  passed: 'success',
  true: 'success',
  yes: 'success',
  '1': 'success',
  partial: 'partial',
  partially: 'partial',
  partial_success: 'partial',
  escalated: 'partial',
  failed: 'failed',
  fail: 'failed',
  failure: 'failed',
  error: 'failed',
  errored: 'failed',
  false: 'failed',
  no: 'failed',
  '0': 'failed',
};

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

export function parseDateValue(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let d: Date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) d = new Date(`${s}T00:00:00Z`);
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) d = new Date(`${s.replace(' ', 'T')}Z`);
  else d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  // Engines roll impossible ISO days over (2026-02-30 → 2026-03-02); refuse them instead.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (ymd && (+ymd[2]! < 1 || +ymd[2]! > 12 || +ymd[3]! < 1 || +ymd[3]! > new Date(Date.UTC(+ymd[1]!, +ymd[2]!, 0)).getUTCDate())) return null;
  const y = d.getUTCFullYear();
  if (y < 2000 || y > 2100) return null;
  return d;
}

/** "1,5" could mean 1.5 (European decimal) or 15 — never guess. */
const AMBIGUOUS_COMMA = /^-?\d+,\d+$/;
const THOUSANDS = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;

/**
 * Parses a number. Commas are accepted only as thousands separators in the
 * strict form 1,234 or 12,345,678.9; anything else with a comma is rejected.
 */
export function parseNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/[ _]/g, '');
  if (s.includes(',')) {
    if (!THOUSANDS.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  if (!/^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function notANumber(v: unknown): string {
  const s = String(v).trim();
  return AMBIGUOUS_COMMA.test(s)
    ? `"${s}" is ambiguous: use a dot for decimals (${s.replace(',', '.')}) or no separator`
    : `"${s}" is not a number`;
}

/**
 * Validates and normalises one record for a dataset kind. Accepts strings
 * (CSV) or typed JSON values. Returns the values plus field-level errors.
 */
export function normalizeRecord(raw: Record<string, unknown>, kind: DatasetKind): { value: RecordValues | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const out: Partial<RecordValues> = {};
  for (const spec of FIELD_SPECS) {
    const v = raw[spec.key];
    if (spec.hidden?.[kind]) {
      (out as Record<string, unknown>)[spec.key] = null;
      continue;
    }
    if (isBlank(v)) {
      if (spec.required[kind]) errors.push({ field: spec.key, message: `${spec.label} is required` });
      (out as Record<string, unknown>)[spec.key] = spec.key === 'outcome' ? 'success' : null;
      continue;
    }
    switch (spec.type) {
      case 'datetime': {
        const d = parseDateValue(v);
        if (!d) errors.push({ field: spec.key, message: `"${String(v)}" is not a valid date` });
        else out.occurred_at = d.toISOString();
        break;
      }
      case 'string': {
        const s = String(v).trim();
        if (s.length > 200) errors.push({ field: spec.key, message: `${spec.label} must be 200 characters or fewer` });
        else (out as Record<string, unknown>)[spec.key] = s;
        break;
      }
      case 'int': {
        const n = parseNumber(v);
        if (n === null) errors.push({ field: spec.key, message: notANumber(v) });
        else if (!Number.isInteger(n)) errors.push({ field: spec.key, message: `${spec.label} must be a whole number` });
        else if (n < 0) errors.push({ field: spec.key, message: `${spec.label} cannot be negative` });
        else if (n > 2_000_000_000) errors.push({ field: spec.key, message: `${spec.label} is too large` });
        else (out as Record<string, unknown>)[spec.key] = n;
        break;
      }
      case 'number': {
        const n = parseNumber(v);
        if (n === null) errors.push({ field: spec.key, message: notANumber(v) });
        else if (n < 0) errors.push({ field: spec.key, message: `${spec.label} cannot be negative` });
        else if (n > 100_000) errors.push({ field: spec.key, message: `${spec.label} is too large` });
        else (out as Record<string, unknown>)[spec.key] = n;
        break;
      }
      case 'outcome': {
        const k = String(v).trim().toLowerCase().replace(/[\s-]+/g, '_');
        const o = OUTCOME_SYNONYMS[k];
        if (!o) errors.push({ field: spec.key, message: `"${String(v)}" is not an outcome (use success, partial or failed)` });
        else out.outcome = o;
        break;
      }
    }
  }
  if (out.tokens_cached !== null && out.tokens_cached !== undefined && out.tokens_in !== null && out.tokens_in !== undefined && out.tokens_cached > out.tokens_in) {
    errors.push({ field: 'tokens_cached', message: 'Cached input tokens cannot exceed input tokens' });
  }
  const extra = raw.extra;
  out.extra = extra && typeof extra === 'object' && !Array.isArray(extra) && Object.keys(extra).length ? (extra as Record<string, unknown>) : null;
  if (errors.length) return { value: null, errors };
  return { value: out as RecordValues, errors };
}

export type RecordRow = typeof records.$inferSelect;

export function serializeRecord(r: RecordRow) {
  return {
    id: r.id,
    dataset_id: r.datasetId,
    occurred_at: r.occurredAt.toISOString(),
    task_category: r.taskCategory,
    task_ref: r.taskRef,
    actor: r.actor,
    model: r.model,
    tokens_in: r.tokensIn,
    tokens_out: r.tokensOut,
    tokens_cached: r.tokensCached,
    duration_minutes: r.durationMinutes,
    outcome: r.outcome,
    human_baseline_minutes: r.humanBaselineMinutes,
    review_minutes: r.reviewMinutes,
    extra: r.extra,
  };
}

export function toInsert(datasetId: string, v: RecordValues): typeof records.$inferInsert {
  return {
    datasetId,
    occurredAt: new Date(v.occurred_at),
    taskCategory: v.task_category,
    taskRef: v.task_ref,
    actor: v.actor,
    model: v.model,
    tokensIn: v.tokens_in,
    tokensOut: v.tokens_out,
    tokensCached: v.tokens_cached,
    durationMinutes: v.duration_minutes,
    outcome: v.outcome,
    humanBaselineMinutes: v.human_baseline_minutes,
    reviewMinutes: v.review_minutes,
    extra: v.extra,
  };
}

// ------------------------------------------------------------------ mapping

export function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Maps a normalised header that names a token count to its field, or null. */
export function tokenField(n: string): 'tokens_in' | 'tokens_out' | 'tokens_cached' | null {
  const words = n.split('_');
  if (!words.some((w) => /^(tok|toks|token|tokens|tkn|tkns)$/.test(w))) return null;
  if (words.some((w) => /^(cache|cached|caching)$/.test(w))) return 'tokens_cached';
  if (words.some((w) => /^(out|output|outputs|completion|completions|generated|response)$/.test(w))) return 'tokens_out';
  if (words.some((w) => /^(in|input|inputs|prompt|prompts|request)$/.test(w))) return 'tokens_in';
  return null;
}

const GENERIC_SYNONYMS = new Set(['minutes', 'duration', 'time', 'date', 'type', 'task', 'status', 'state', 'review', 'baseline', 'result']);

/**
 * Suggests which uploaded column feeds each standard field (each column used once).
 * Pass 1 takes exact (normalised) header matches for every field; pass 2 fills the
 * remaining fields with prefix/suffix matches on specific synonyms only.
 */
export function suggestMapping(columns: string[], kind: DatasetKind): Record<string, string | null> {
  const normalized = columns.map((c) => ({ c, n: normalizeHeader(c) }));
  const used = new Set<string>();
  const mapping: Record<string, string | null> = {};
  const specs = fieldsFor(kind);
  for (const spec of specs) {
    mapping[spec.key] = null;
    for (const syn of spec.synonyms) {
      const hit = normalized.find((x) => !used.has(x.c) && x.n === syn);
      if (hit) {
        mapping[spec.key] = hit.c;
        used.add(hit.c);
        break;
      }
    }
  }
  // Pass 1b: token columns in any word order and abbreviation ("Output toks", "tokens out", "in tok").
  for (const x of normalized) {
    if (used.has(x.c)) continue;
    const key = tokenField(x.n);
    if (key && key in mapping && !mapping[key]) {
      mapping[key] = x.c;
      used.add(x.c);
    }
  }
  for (const spec of specs) {
    if (mapping[spec.key]) continue;
    for (const syn of spec.synonyms) {
      if (syn.length < 4 || GENERIC_SYNONYMS.has(syn)) continue;
      const hit = normalized.find((x) => !used.has(x.c) && (x.n.startsWith(`${syn}_`) || x.n.endsWith(`_${syn}`)));
      if (hit) {
        mapping[spec.key] = hit.c;
        used.add(hit.c);
        break;
      }
    }
  }
  return mapping;
}

/** Applies a column mapping to a raw uploaded row; unmapped columns go to `extra`. */
export function applyMapping(row: Record<string, string>, mapping: Record<string, string | null>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const mappedColumns = new Set<string>();
  for (const [field, column] of Object.entries(mapping)) {
    if (!column) continue;
    out[field] = row[column];
    mappedColumns.add(column);
  }
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!mappedColumns.has(k) && v !== '' && v !== undefined && v !== null) extra[k] = v;
  }
  if (Object.keys(extra).length) out.extra = extra;
  return out;
}

export function inferType(samples: string[]): 'integer' | 'number' | 'datetime' | 'text' | 'empty' {
  const vals = samples.filter((s) => s !== '' && s !== undefined && s !== null);
  if (vals.length === 0) return 'empty';
  if (vals.every((v) => /^-?\d+$/.test(v.trim()) || THOUSANDS.test(v.trim()))) return 'integer';
  if (vals.every((v) => parseNumber(v) !== null)) return 'number';
  if (vals.every((v) => /\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}/.test(v) && parseDateValue(v) !== null)) return 'datetime';
  return 'text';
}
