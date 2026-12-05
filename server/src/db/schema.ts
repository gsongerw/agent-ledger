import { sql } from 'drizzle-orm';
import {
  bigserial,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ModelParams, ScenarioOverrides } from '@agent-ledger/engine';

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export type OrgRole = 'admin' | 'member';
export type WorkspaceRole = 'viewer' | 'editor' | 'admin';
export type VersionStatus = 'draft' | 'approved' | 'superseded';
export type DatasetKind = 'agent_runs' | 'direct_tasks';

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

export const organizations = pgTable('organizations', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    orgRole: text('org_role').$type<OrgRole>().notNull().default('member'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email)],
);

export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    businessUnit: text('business_unit').notNull().default(''),
    createdAt: createdAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('workspaces_slug_unique').on(t.slug)],
);

export const memberships = pgTable(
  'memberships',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').$type<WorkspaceRole>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('memberships_user_idx').on(t.userId)],
);

export const orgDefaults = pgTable(
  'org_defaults',
  {
    id: id(),
    version: integer('version').notNull(),
    labourRates: jsonb('labour_rates').$type<LabourRateRow[]>().notNull(),
    tokenPrices: jsonb('token_prices').$type<TokenPriceRow[]>().notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('org_defaults_version_unique').on(t.version)],
);

export const roiModels = pgTable(
  'roi_models',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('roi_models_workspace_unique').on(t.workspaceId)],
);

export const roiModelVersions = pgTable(
  'roi_model_versions',
  {
    id: id(),
    modelId: uuid('model_id')
      .notNull()
      .references(() => roiModels.id),
    version: integer('version').notNull(),
    status: text('status').$type<VersionStatus>().notNull().default('draft'),
    params: jsonb('params').$type<ModelParams>().notNull(),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** Note the approver wrote when approving (required by the approve dialog). */
    approvalNote: text('approval_note'),
    /** Everyone who changed this draft's content (four-eyes: none of them may approve it). */
    editorIds: jsonb('editor_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Approval request: a draft submitted to a named approver is "awaiting approval". */
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references(() => users.id),
    submittedTo: uuid('submitted_to').references(() => users.id),
    submitNote: text('submit_note'),
  },
  (t) => [
    uniqueIndex('roi_model_versions_unique').on(t.modelId, t.version),
    // At most one approved version per model, enforced by the database.
    uniqueIndex('roi_model_versions_one_approved').on(t.modelId).where(sql`status = 'approved'`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const scenarios = pgTable('scenarios', {
  id: id(),
  modelId: uuid('model_id')
    .notNull()
    .references(() => roiModels.id),
  name: text('name').notNull(),
  overrides: jsonb('overrides').$type<ScenarioOverrides>().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

export const datasets = pgTable(
  'datasets',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    name: text('name').notNull(),
    kind: text('kind').$type<DatasetKind>().notNull(),
    description: text('description').notNull().default(''),
    sourceNote: text('source_note').notNull().default(''),
    columnMapping: jsonb('column_mapping').$type<Record<string, string | null>>(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('datasets_workspace_idx').on(t.workspaceId)],
);

export const records = pgTable(
  'records',
  {
    id: id(),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => datasets.id),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    taskCategory: text('task_category').notNull(),
    taskRef: text('task_ref'),
    actor: text('actor'),
    model: text('model'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    tokensCached: integer('tokens_cached'),
    durationMinutes: doublePrecision('duration_minutes'),
    outcome: text('outcome').$type<'success' | 'partial' | 'failed'>().notNull().default('success'),
    humanBaselineMinutes: doublePrecision('human_baseline_minutes'),
    reviewMinutes: doublePrecision('review_minutes'),
    extra: jsonb('extra').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index('records_dataset_occurred_idx').on(t.datasetId, t.occurredAt)],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    workspaceId: uuid('workspace_id').references(() => workspaces.id),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    summary: text('summary').notNull(),
    diff: jsonb('diff').$type<{ before?: unknown; after?: unknown } | null>(),
  },
  (t) => [index('audit_workspace_idx').on(t.workspaceId, t.id), index('audit_at_idx').on(t.at)],
);
