/**
 * Deterministic sample-data generator (SPEC §8).
 *
 * Everything here is pure: given the same anchor date and seed it returns the
 * same workspaces, ROI assumptions, records and sample activity. Records span
 * the nine months up to the anchor date so "last 90 days" always has data.
 *
 * Distributions are anchored to seed/reference.json:
 *  - token counts per run follow the per-session medians of the agent workloads,
 *  - agent wall time = human baseline / occupation speed-up (API channel),
 *  - success rates follow "agent success by human task length".
 */
import { addDays, type ModelParams, type Outcome } from '@agent-ledger/engine';
import reference from '../reference.json' with { type: 'json' };

export const SAMPLE_DESCRIPTION = 'Sample data generated for demonstration. Not real activity.';

// ------------------------------------------------------------------ PRNG
/** mulberry32: tiny, fast, deterministic. */
export function createRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    const u = Math.max(next(), 1e-12);
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
    weighted: <T>(items: readonly { value: T; weight: number }[]): T => {
      const total = items.reduce((s, i) => s + i.weight, 0);
      let r = next() * total;
      for (const it of items) {
        r -= it.weight;
        if (r <= 0) return it.value;
      }
      return items[items.length - 1]!.value;
    },
    /** log-normal multiplier with median 1. */
    lognormal: (sigma: number) => Math.exp(normal() * sigma),
    normal,
  };
}
export type Rng = ReturnType<typeof createRng>;

// ------------------------------------------------------------------ types
export interface SampleRecord {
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
}

export interface SampleDataset {
  name: string;
  kind: 'agent_runs' | 'direct_tasks';
  description: string;
  source_note: string;
  created_at: string;
  records: SampleRecord[];
}

export interface SampleWorkspace {
  name: string;
  slug: string;
  description: string;
  business_unit: string;
  created_at: string;
  /** The workspace's single, editable set of ROI assumptions (overrides on top of org defaults). */
  assumptions: ModelParams;
  datasets: SampleDataset[];
}

export interface SampleOrgDefaults {
  labour_rates: { key: string; label: string; loaded_hourly_usd: number }[];
  token_prices: { model: string; input: number; output: number; cached_input: number }[];
}

export interface SampleData {
  anchor: string;
  org: { name: string };
  org_defaults: SampleOrgDefaults;
  workspaces: SampleWorkspace[];
}

// ------------------------------------------------------------------ config
interface CategorySpec {
  name: string;
  /** Median human-only minutes per task. */
  baseline: number;
  /** Share of the workspace's agent volume. */
  share: number;
  /** Months (from the start of the 9-month window) before the category appears. */
  startsMonth?: number;
  /** Probability that the run log carries its own human baseline estimate. */
  recordBaselineRate: number;
  /** Agent success adjustment vs the task-length benchmark (percentage points). */
  successAdj?: number;
  /** Human review minutes logged on every run (agents whose output needs a long check). */
  reviewMinutes?: number;
  /** Share of the workspace's direct-task volume, when it differs from `share`. */
  directShare?: number;
  /** Direct tasks are this much faster than the agent baseline suggests (people with a good tool). */
  directSpeed?: number;
}

interface WorkspaceSpec {
  name: string;
  slug: string;
  business_unit: string;
  description: string;
  occupation: string;
  workload: string;
  agentRuns: number;
  directTasks: number;
  agents: string[];
  directActors: string[];
  refPrefix: string;
  categories: CategorySpec[];
  models: { value: string; weight: number }[];
  cacheRate: number;
  platformCost: number;
}

const UNPRICED_MODEL = 'gpt-4.1-mini';

const WORKSPACES: WorkspaceSpec[] = [
  {
    name: 'HR Service Delivery',
    slug: 'hr-service-delivery',
    business_unit: 'People',
    description: 'Employee questions, onboarding paperwork and benefits changes handled by the HR shared-service team.',
    occupation: 'Office and Administrative Support',
    workload: 'Personal assistant apps',
    agentRuns: 2300,
    directTasks: 620,
    agents: ['hr-policy-assistant', 'onboarding-agent', 'benefits-agent'],
    directActors: ['HR Ops queue', 'Benefits desk', 'Onboarding team'],
    refPrefix: 'HR',
    categories: [
      { name: 'Policy question', baseline: 12, share: 0.42, recordBaselineRate: 0.35, successAdj: 2 },
      { name: 'Onboarding paperwork', baseline: 35, share: 0.24, recordBaselineRate: 0.5 },
      { name: 'Benefits change', baseline: 22, share: 0.2, recordBaselineRate: 0.4, successAdj: -3, reviewMinutes: 20 },
      { name: 'Leave request', baseline: 15, share: 0.14, startsMonth: 6, recordBaselineRate: 0 },
    ],
    models: [
      { value: 'claude-haiku-4-5', weight: 0.5 },
      { value: 'claude-sonnet-4-5', weight: 0.35 },
      { value: 'gpt-5.2', weight: 0.15 },
    ],
    cacheRate: 0.55,
    platformCost: 1500,
  },
  {
    name: 'Finance Operations',
    slug: 'finance-operations',
    business_unit: 'Finance',
    description: 'Accounts payable matching, expense audits and vendor onboarding for the finance shared-service centre.',
    occupation: 'Business and Financial Operations',
    workload: 'Personal assistant apps',
    agentRuns: 3100,
    directTasks: 820,
    agents: ['ap-matcher', 'expense-auditor', 'vendor-intake-agent'],
    directActors: ['AP team', 'Expense review', 'Vendor master data'],
    refPrefix: 'FIN',
    categories: [
      { name: 'Invoice matching', baseline: 9, share: 0.46, recordBaselineRate: 0.6, successAdj: 3 },
      { name: 'Expense audit', baseline: 14, share: 0.3, recordBaselineRate: 0.45 },
      { name: 'Vendor onboarding', baseline: 48, share: 0.16, recordBaselineRate: 0.3, successAdj: -6 },
      { name: 'Month-end reconciliation', baseline: 95, share: 0.08, recordBaselineRate: 0.2, successAdj: -10 },
    ],
    models: [
      { value: 'claude-sonnet-4-5', weight: 0.45 },
      { value: 'gemini-3-pro-preview', weight: 0.25 },
      { value: 'claude-haiku-4-5', weight: 0.22 },
      { value: UNPRICED_MODEL, weight: 0.08 },
    ],
    cacheRate: 0.6,
    platformCost: 2500,
  },
  {
    name: 'Engineering Productivity',
    slug: 'engineering-productivity',
    business_unit: 'Technology',
    description: 'Coding agents doing code review, bug fixes and test authoring across product engineering teams.',
    occupation: 'Computer and Mathematical',
    workload: 'Software engineering',
    agentRuns: 2700,
    directTasks: 520,
    agents: ['review-agent', 'bugfix-agent', 'test-writer'],
    directActors: ['Platform team', 'Payments team', 'Mobile team'],
    refPrefix: 'ENG',
    categories: [
      { name: 'Code review', baseline: 25, share: 0.38, recordBaselineRate: 0.3 },
      { name: 'Bug fix', baseline: 70, share: 0.27, recordBaselineRate: 0.55, successAdj: -8 },
      { name: 'Test authoring', baseline: 45, share: 0.23, recordBaselineRate: 0.4, successAdj: 1 },
      { name: 'Dependency upgrade', baseline: 30, share: 0.12, recordBaselineRate: 0.25, reviewMinutes: 45, directShare: 0.2 },
    ],
    models: [
      { value: 'claude-opus-4-5', weight: 0.3 },
      { value: 'claude-sonnet-4-5', weight: 0.45 },
      { value: 'gpt-5.2', weight: 0.25 },
    ],
    cacheRate: 0.7,
    platformCost: 4000,
  },
  {
    name: 'Customer Support',
    slug: 'customer-support',
    business_unit: 'Operations',
    description: 'Front-line ticket triage, refunds and order-status questions.',
    occupation: 'Office and Administrative Support',
    workload: 'Customer service: retail',
    agentRuns: 3800,
    directTasks: 980,
    agents: ['triage-agent', 'refund-agent', 'order-status-bot'],
    directActors: ['Tier 1 queue', 'Tier 2 queue', 'Refunds desk'],
    refPrefix: 'CS',
    categories: [
      { name: 'Ticket triage', baseline: 6, share: 0.45, recordBaselineRate: 0.4, successAdj: 4 },
      { name: 'Refund request', baseline: 14, share: 0.25, recordBaselineRate: 0.35, successAdj: -4 },
      { name: 'Order status', baseline: 5, share: 0.3, recordBaselineRate: 0.3, successAdj: 6 },
      { name: 'Chargeback dispute', baseline: 40, share: 0.03, directShare: 0.008, recordBaselineRate: 0.5, successAdj: -2 },
    ],
    models: [
      { value: 'claude-haiku-4-5', weight: 0.55 },
      { value: 'DeepSeek-V3.2', weight: 0.2 },
      { value: 'claude-sonnet-4-5', weight: 0.17 },
      { value: UNPRICED_MODEL, weight: 0.08 },
    ],
    cacheRate: 0.5,
    platformCost: 3000,
  },
];

/** Category labour rates (loaded $/h) published in org defaults. */
const CATEGORY_RATES: { key: string; rate: number }[] = [
  { key: 'Code review', rate: 115 },
  { key: 'Bug fix', rate: 115 },
  { key: 'Test authoring', rate: 110 },
  { key: 'Dependency upgrade', rate: 110 },
  { key: 'Invoice matching', rate: 68 },
  { key: 'Expense audit', rate: 72 },
  { key: 'Vendor onboarding', rate: 72 },
  { key: 'Month-end reconciliation', rate: 90 },
  { key: 'Policy question', rate: 70 },
  { key: 'Onboarding paperwork', rate: 66 },
  { key: 'Benefits change', rate: 70 },
  { key: 'Ticket triage', rate: 52 },
  { key: 'Refund request', rate: 55 },
  { key: 'Order status', rate: 50 },
];

// ------------------------------------------------------------------ helpers
const round = (n: number, dp = 1) => Math.round(n * 10 ** dp) / 10 ** dp;

function successRateFor(baselineMinutes: number, adj: number): number {
  // Average of the four reference models per task-length bucket.
  const rows = reference.task_length_success;
  const bucket = baselineMinutes < 4 ? 0 : baselineMinutes < 15 ? 1 : baselineMinutes < 60 ? 2 : baselineMinutes < 240 ? 3 : 4;
  const row = rows.find((r) => r.order === bucket) as Record<string, number | string>;
  const frontier = ['Claude Opus 4.6', 'GPT-5.3-Codex', 'Gemini 3 Pro'].map((k) => Number(row[k]));
  const avg = frontier.reduce((s, v) => s + v, 0) / frontier.length;
  return Math.min(0.99, Math.max(0.4, (avg + adj) / 100 - 0.03));
}

function timestampWithin(rng: Rng, day: string): string {
  // Business hours, UTC: 07:00–19:00
  const minutes = 7 * 60 + Math.floor(rng.next() * 12 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  const ss = String(rng.int(0, 59)).padStart(2, '0');
  return `${day}T${hh}:${mm}:${ss}.000Z`;
}

/** Picks a day in [start, anchor] with volume growing ~10% month over month and lighter weekends. */
function makeDayPicker(rng: Rng, start: string, anchor: string, totalDays: number) {
  const days: { value: string; weight: number }[] = [];
  for (let i = 0; i < totalDays; i++) {
    const day = addDays(start, i);
    if (day > anchor) break;
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    const weekend = dow === 0 || dow === 6 ? 0.25 : 1;
    const growth = Math.pow(1.1, i / 30);
    days.push({ value: day, weight: weekend * growth });
  }
  return (minDay?: string) => {
    const pool = minDay ? days.filter((d) => d.value >= minDay) : days;
    return rng.weighted(pool);
  };
}

function genAgentRecords(rng: Rng, ws: WorkspaceSpec, start: string, anchor: string): SampleRecord[] {
  const occupation = reference.occupations.find((o) => o.occupation === ws.occupation)!;
  const workload = reference.workloads.find((w) => w.workload === ws.workload)!;
  const pickDay = makeDayPicker(rng, start, anchor, 280);
  const out: SampleRecord[] = [];
  let refCounter = 10_000;
  for (let i = 0; i < ws.agentRuns; i++) {
    const cat = rng.weighted(ws.categories.map((c) => ({ value: c, weight: c.share })));
    const minDay = cat.startsMonth ? addDays(start, cat.startsMonth * 30) : undefined;
    const day = pickDay(minDay);
    const model = rng.weighted(ws.models);
    const sizeFactor = Math.sqrt(cat.baseline / 20);
    const tokensIn = Math.max(800, Math.round((workload.tokens_in / 4) * sizeFactor * rng.lognormal(0.55)));
    const tokensOut = Math.max(60, Math.round(workload.tokens_out * sizeFactor * rng.lognormal(0.45)));
    const cached = Math.round(tokensIn * Math.min(0.95, Math.max(0, ws.cacheRate + rng.normal() * 0.12)));
    const pSuccess = successRateFor(cat.baseline, cat.successAdj ?? 0);
    const r = rng.next();
    const outcome: Outcome = r < pSuccess ? 'success' : r < pSuccess + (1 - pSuccess) * 0.45 ? 'partial' : 'failed';
    const humanBaseline = rng.next() < cat.recordBaselineRate ? round(cat.baseline * rng.lognormal(0.3)) : null;
    const reviewMinutes = cat.reviewMinutes
      ? round(cat.reviewMinutes * rng.lognormal(0.3), 1)
      : rng.next() < 0.3
        ? round(Math.max(0.5, 2 * rng.lognormal(0.5)), 1)
        : null;
    const duration = round(Math.max(0.2, (cat.baseline / occupation.speedup_api) * rng.lognormal(0.4)), 2);
    out.push({
      occurred_at: timestampWithin(rng, day),
      task_category: cat.name,
      task_ref: `${ws.refPrefix}-${refCounter++}`,
      actor: rng.pick(ws.agents),
      model,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      tokens_cached: cached,
      duration_minutes: duration,
      outcome,
      human_baseline_minutes: humanBaseline,
      review_minutes: reviewMinutes,
    });
  }
  out.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  return out;
}

function genDirectRecords(rng: Rng, ws: WorkspaceSpec, start: string, anchor: string): SampleRecord[] {
  const pickDay = makeDayPicker(rng, start, anchor, 280);
  const out: SampleRecord[] = [];
  let refCounter = 50_000;
  for (let i = 0; i < ws.directTasks; i++) {
    const cat = rng.weighted(ws.categories.map((c) => ({ value: c, weight: c.directShare ?? c.share })));
    const minDay = cat.startsMonth ? addDays(start, cat.startsMonth * 30) : undefined;
    const day = pickDay(minDay);
    const r = rng.next();
    const outcome: Outcome = r < 0.94 ? 'success' : r < 0.97 ? 'partial' : 'failed';
    out.push({
      occurred_at: timestampWithin(rng, day),
      task_category: cat.name,
      task_ref: `${ws.refPrefix}-${refCounter++}`,
      actor: rng.pick(ws.directActors),
      model: null,
      tokens_in: null,
      tokens_out: null,
      tokens_cached: null,
      duration_minutes: round(Math.max(1, cat.baseline * (cat.directSpeed ?? 1) * rng.lognormal(0.35)), 1),
      outcome,
      human_baseline_minutes: null,
      review_minutes: null,
    });
  }
  out.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  return out;
}

function baselinesFor(ws: WorkspaceSpec, factor: number, include: (c: CategorySpec) => boolean): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of ws.categories) if (include(c)) out[c.name] = round(c.baseline * factor, 0);
  return out;
}

const iso = (day: string, hour = 10) => `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;

// ------------------------------------------------------------------ main
export interface GenerateOptions {
  /** Last day of generated activity, `YYYY-MM-DD`. */
  anchorDate: string;
  seed?: number;
}

export function generateSampleData(opts: GenerateOptions): SampleData {
  const anchor = opts.anchorDate;
  const seed = opts.seed ?? 20260626;
  const start = addDays(anchor, -272); // ~9 months
  const orgCreated = addDays(start, -20);

  const orgDefaults: SampleOrgDefaults = {
    labour_rates: [
      { key: 'default', label: 'Default loaded rate', loaded_hourly_usd: 85 },
      ...CATEGORY_RATES.map((c) => ({ key: c.key, label: c.key, loaded_hourly_usd: c.rate })),
    ],
    token_prices: reference.default_token_prices_usd_per_mtok.map((p) => ({ ...p })),
  };

  const workspaces: SampleWorkspace[] = WORKSPACES.map((spec, idx) => {
    const rng = createRng(seed + idx * 7919);
    const created = addDays(orgCreated, 2 + idx);
    // Categories that started recently (HR "Leave request") have no baseline yet: the
    // Usefulness section shows them as "Not enough data" with a one-click fix.
    const assumptions: ModelParams = {
      category_baselines: baselinesFor(spec, 1, (c) => !c.startsMonth),
      default_review_minutes: spec.slug === 'customer-support' ? 1.5 : 2,
      partial_credit: 0.5,
      failure_rework_minutes: spec.slug === 'customer-support' ? 4 : 5,
      platform_cost_monthly: spec.platformCost,
      ...(spec.slug === 'finance-operations' ? { token_prices: { 'gemini-3-pro-preview': { input: 1.8, output: 10.8, cached_input: 0.18 } } } : {}),
    };
    const agentRecords = genAgentRecords(rng, spec, start, anchor);
    const directRecords = genDirectRecords(rng, spec, start, anchor);

    return {
      name: spec.name,
      slug: spec.slug,
      description: spec.description,
      business_unit: spec.business_unit,
      created_at: iso(created, 9),
      assumptions,
      datasets: [
        {
          name: `${spec.name} agent runs`,
          kind: 'agent_runs',
          description: `${SAMPLE_DESCRIPTION} Agent runs exported from the orchestration platform logs.`,
          source_note: 'Sample data · weekly export of agent run logs',
          created_at: iso(addDays(created, 4), 11),
          records: agentRecords,
        },
        {
          name: `${spec.name} direct tasks`,
          kind: 'direct_tasks',
          description: `${SAMPLE_DESCRIPTION} Tasks completed directly by people in the team's business software.`,
          source_note: 'Sample data · ticketing / workflow system export',
          created_at: iso(addDays(created, 4), 12),
          records: directRecords,
        },
      ],
    };
  });

  return { anchor, org: { name: 'Example Corp' }, org_defaults: orgDefaults, workspaces };
}

// ------------------------------------------------------------------ sample activity
export interface SampleActivityEvent {
  at: string;
  actor: string;
  workspace: string | null;
  kind: 'dataset' | 'upload' | 'assumptions' | 'records';
  summary: string;
}

/** The demo has one user; scheduled dataset loads are attributed to the import job. */
const ADMIN = 'Avery Chen';
const IMPORT = 'System import';
const at = (day: string, hour: number, minute = 0) => `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`;
const usd = (n: number) => '$' + n.toLocaleString('en-US');

/**
 * Fake, pre-written activity for the Activity page. Nothing in the app is recorded
 * for real; the page labels these "Sample activity".
 */
export function generateSampleActivity(data: SampleData): SampleActivityEvent[] {
  const out: SampleActivityEvent[] = [];
  data.workspaces.forEach((ws, i) => {
    for (const d of ws.datasets) {
      out.push({ at: d.created_at, actor: ADMIN, workspace: ws.name, kind: 'dataset', summary: `Created dataset "${d.name}"` });
    }
    // A monthly upload per dataset for the last four months.
    for (let m = 0; m < 4; m++) {
      const day = addDays(data.anchor, -m * 30 - 2 - i);
      for (const [j, d] of ws.datasets.entries()) {
        const n = d.records.filter((r) => r.occurred_at.slice(0, 10) <= day && r.occurred_at.slice(0, 10) > addDays(day, -30)).length;
        if (n === 0) continue;
        out.push({ at: at(day, 9 + j, 15 + i * 7), actor: IMPORT, workspace: ws.name, kind: 'upload', summary: `Loaded ${n.toLocaleString('en-US')} records into "${d.name}" (scheduled export)` });
      }
    }
    out.push({
      at: at(addDays(data.anchor, -40 - i * 3), 14, 20),
      actor: ADMIN,
      workspace: ws.name,
      kind: 'assumptions',
      summary: `Updated ROI assumptions: platform cost set to ${usd(ws.assumptions.platform_cost_monthly ?? 0)}/month`,
    });
    out.push({
      at: at(addDays(data.anchor, -9 - i), 11, 5),
      actor: ADMIN,
      workspace: ws.name,
      kind: 'records',
      summary: `Corrected ${3 + i} records in "${ws.datasets[0]!.name}" (task category typos)`,
    });
  });
  out.push({ at: at(addDays(data.anchor, -60), 10, 0), actor: ADMIN, workspace: null, kind: 'assumptions', summary: 'Updated org default labour rates for 14 task categories' });
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
