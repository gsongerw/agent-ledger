/**
 * Deterministic sample-data generator (SPEC §8).
 *
 * Everything here is pure: given the same anchor date and seed it returns the
 * same organisation, users, workspaces, model versions and records. Records
 * span the nine months up to the anchor date so "last 90 days" always has data.
 *
 * Distributions are anchored to seed/reference.json:
 *  - token counts per run follow the per-session medians of the agent workloads,
 *  - agent wall time = human baseline / occupation speed-up (API channel),
 *  - success rates follow "agent success by human task length".
 */
import { addDays, type ModelParams, type Outcome, type ScenarioOverrides } from '@agent-ledger/engine';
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
export interface SampleUser {
  key: string;
  email: string;
  name: string;
  org_role: 'admin' | 'member';
}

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
  created_by: string;
  created_at: string;
  records: SampleRecord[];
}

export interface SampleVersion {
  version: number;
  status: 'draft' | 'approved' | 'superseded';
  params: ModelParams;
  notes: string;
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  /** Approval request: the draft was submitted to this user for approval. */
  submitted?: { by: string; to: string; at: string; note: string };
}

export interface SampleScenario {
  name: string;
  overrides: ScenarioOverrides;
  created_by: string;
  created_at: string;
}

export interface SampleWorkspace {
  name: string;
  slug: string;
  description: string;
  business_unit: string;
  created_at: string;
  members: { user: string; role: 'viewer' | 'editor' | 'admin' }[];
  versions: SampleVersion[];
  scenarios: SampleScenario[];
  datasets: SampleDataset[];
}

export interface SampleOrgDefaults {
  version: number;
  labour_rates: { key: string; label: string; loaded_hourly_usd: number }[];
  token_prices: { model: string; input: number; output: number; cached_input: number }[];
  updated_by: string;
  updated_at: string;
}

export interface SampleData {
  anchor: string;
  org: { name: string; created_at: string };
  users: SampleUser[];
  org_defaults: SampleOrgDefaults[];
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
      { name: 'Benefits change', baseline: 22, share: 0.2, recordBaselineRate: 0.4, successAdj: -3 },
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
      { name: 'Dependency upgrade', baseline: 30, share: 0.12, recordBaselineRate: 0.25 },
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
    description: 'Front-line ticket triage, refunds and order-status questions. ROI model still in draft.',
    occupation: 'Office and Administrative Support',
    workload: 'Customer service: retail',
    agentRuns: 3800,
    directTasks: 980,
    agents: ['triage-agent', 'refund-agent', 'order-status-bot'],
    directActors: ['Tier 1 queue', 'Tier 2 queue', 'Refunds desk'],
    refPrefix: 'CS',
    categories: [
      { name: 'Ticket triage', baseline: 6, share: 0.45, recordBaselineRate: 0.4, successAdj: 1 },
      { name: 'Refund request', baseline: 14, share: 0.25, recordBaselineRate: 0.35, successAdj: -4 },
      { name: 'Order status', baseline: 5, share: 0.3, recordBaselineRate: 0.3, successAdj: 2 },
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

const USERS: SampleUser[] = [
  { key: 'avery', email: 'avery.chen@example.com', name: 'Avery Chen', org_role: 'admin' },
  { key: 'jordan', email: 'jordan.patel@example.com', name: 'Jordan Patel', org_role: 'member' },
  { key: 'sam', email: 'sam.rivera@example.com', name: 'Sam Rivera', org_role: 'member' },
  { key: 'morgan', email: 'morgan.lee@example.com', name: 'Morgan Lee', org_role: 'member' },
  { key: 'riley', email: 'riley.brooks@example.com', name: 'Riley Brooks', org_role: 'member' },
];

const MEMBERS: Record<string, SampleWorkspace['members']> = {
  'hr-service-delivery': [
    { user: 'jordan', role: 'admin' },
    { user: 'morgan', role: 'viewer' },
  ],
  'finance-operations': [
    { user: 'sam', role: 'editor' },
    { user: 'morgan', role: 'viewer' },
  ],
  'engineering-productivity': [
    { user: 'riley', role: 'admin' },
    { user: 'morgan', role: 'viewer' },
  ],
  'customer-support': [
    { user: 'jordan', role: 'editor' },
    { user: 'morgan', role: 'viewer' },
  ],
};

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
    const reviewMinutes = rng.next() < 0.3 ? round(Math.max(0.5, 2 * rng.lognormal(0.5)), 1) : null;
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
    const cat = rng.weighted(ws.categories.map((c) => ({ value: c, weight: c.share })));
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
      duration_minutes: round(Math.max(1, cat.baseline * rng.lognormal(0.35)), 1),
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

  const prices = reference.default_token_prices_usd_per_mtok.map((p) => ({ ...p }));
  const orgDefaults: SampleOrgDefaults[] = [
    {
      version: 1,
      labour_rates: [{ key: 'default', label: 'Default loaded rate', loaded_hourly_usd: 80 }],
      token_prices: prices.filter((p) => p.model !== 'DeepSeek-V3.2'),
      updated_by: 'avery',
      updated_at: iso(addDays(orgCreated, 1), 9),
    },
    {
      version: 2,
      labour_rates: [
        { key: 'default', label: 'Default loaded rate', loaded_hourly_usd: 85 },
        ...CATEGORY_RATES.map((c) => ({ key: c.key, label: c.key, loaded_hourly_usd: c.rate })),
      ],
      token_prices: prices,
      updated_by: 'avery',
      updated_at: iso(addDays(start, 95), 15),
    },
  ];

  const workspaces: SampleWorkspace[] = WORKSPACES.map((spec, idx) => {
    const rng = createRng(seed + idx * 7919);
    const created = addDays(orgCreated, 2 + idx);
    const members = MEMBERS[spec.slug] ?? [];
    const admin = members.find((m) => m.role === 'admin')?.user ?? 'avery';
    const editor = members.find((m) => m.role === 'editor')?.user ?? admin;

    const lateCategories = spec.categories.filter((c) => c.startsMonth);
    const isSupport = spec.slug === 'customer-support';

    const v1: SampleVersion = {
      version: 1,
      status: 'superseded',
      params: {
        category_baselines: baselinesFor(spec, 0.85, (c) => !c.startsMonth),
        default_review_minutes: 3,
        partial_credit: 0.5,
        failure_rework_minutes: 6,
        platform_cost_monthly: spec.platformCost,
      },
      notes: 'Initial model. Baselines from a two-week time-and-motion study.',
      created_by: 'avery',
      created_at: iso(addDays(created, 3)),
      approved_by: admin === 'avery' ? 'avery' : admin,
      approved_at: iso(addDays(created, 6), 14),
    };
    const v2: SampleVersion = {
      version: 2,
      status: 'approved',
      params: {
        category_baselines: baselinesFor(spec, 1, (c) => !c.startsMonth),
        default_review_minutes: 2,
        partial_credit: 0.5,
        failure_rework_minutes: 5,
        platform_cost_monthly: spec.platformCost,
        ...(spec.slug === 'finance-operations' ? { token_prices: { 'gemini-3-pro-preview': { input: 1.8, output: 10.8, cached_input: 0.18 } } } : {}),
      },
      notes: 'Baselines recalibrated against six months of direct-task records; review time lowered to 2 minutes after QA sampling.',
      created_by: spec.slug === 'finance-operations' ? 'sam' : 'avery',
      created_at: iso(addDays(start, 120)),
      approved_by: spec.slug === 'hr-service-delivery' ? 'jordan' : 'avery',
      approved_at: iso(addDays(start, 124), 16),
    };
    const draftParams: ModelParams = {
      ...v2.params,
      category_baselines: baselinesFor(spec, 1, () => true),
      labour_rates: spec.slug === 'engineering-productivity' ? { 'Bug fix': 125 } : { default: 88 },
      platform_cost_monthly: Math.round(spec.platformCost * 1.2),
      partial_credit: 0.4,
    };
    const v3: SampleVersion = {
      version: 3,
      status: 'draft',
      params: draftParams,
      notes: lateCategories.length
        ? `Adds a baseline for ${lateCategories.map((c) => c.name).join(', ')}; platform cost updated for the new licence tier.`
        : 'Platform cost updated for the new licence tier; partial credit lowered to 0.4.',
      created_by: spec.slug === 'finance-operations' ? 'sam' : 'avery',
      created_at: iso(addDays(anchor, -6), 11),
      approved_by: null,
      approved_at: null,
      // Engineering's draft is waiting on its workspace admin, so approval requests show up in the sample.
      ...(spec.slug === 'engineering-productivity'
        ? { submitted: { by: 'avery', to: admin, at: iso(addDays(anchor, -5), 10), note: 'New licence tier from this quarter; baselines unchanged. Please check the platform cost.' } }
        : {}),
    };

    const versions: SampleVersion[] = isSupport
      ? [
          {
            version: 1,
            status: 'draft',
            params: {
              category_baselines: baselinesFor(spec, 1, () => true),
              default_review_minutes: 1.5,
              partial_credit: 0.5,
              failure_rework_minutes: 4,
              platform_cost_monthly: spec.platformCost,
            },
            notes: 'First draft — awaiting baseline sign-off from the support operations lead.',
            created_by: editor,
            created_at: iso(addDays(anchor, -12), 13),
            approved_by: null,
            approved_at: null,
          },
        ]
      : [v1, v2, v3];

    const scenarios: SampleScenario[] = [
      {
        name: 'Conservative',
        overrides: { labour_rate_multiplier: 0.85, partial_credit: 0.3 },
        created_by: isSupport ? editor : 'avery',
        created_at: iso(addDays(anchor, -30), 10),
      },
      {
        name: 'Scale-up (1.5× volume)',
        overrides: { adoption_multiplier: 1.5, platform_cost_monthly: Math.round(spec.platformCost * 1.4) },
        created_by: isSupport ? editor : 'avery',
        created_at: iso(addDays(anchor, -28), 15),
      },
    ];

    const agentRecords = genAgentRecords(rng, spec, start, anchor);
    const directRecords = genDirectRecords(rng, spec, start, anchor);

    return {
      name: spec.name,
      slug: spec.slug,
      description: spec.description,
      business_unit: spec.business_unit,
      created_at: iso(created, 9),
      members,
      versions,
      scenarios,
      datasets: [
        {
          name: `${spec.name} agent runs`,
          kind: 'agent_runs',
          description: `${SAMPLE_DESCRIPTION} Agent runs exported from the orchestration platform logs.`,
          source_note: 'Sample data · weekly export of agent run logs',
          created_by: editor,
          created_at: iso(addDays(created, 4), 11),
          records: agentRecords,
        },
        {
          name: `${spec.name} direct tasks`,
          kind: 'direct_tasks',
          description: `${SAMPLE_DESCRIPTION} Tasks completed directly by people in the team's business software.`,
          source_note: 'Sample data · ticketing / workflow system export',
          created_by: editor,
          created_at: iso(addDays(created, 4), 12),
          records: directRecords,
        },
      ],
    };
  });

  return {
    anchor,
    org: { name: 'Example Corp', created_at: iso(orgCreated, 8) },
    users: USERS,
    org_defaults: orgDefaults,
    workspaces,
  };
}
