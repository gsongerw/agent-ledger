import { sql } from 'drizzle-orm';
import { doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ModelParams } from '@agent-ledger/engine';

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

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

export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    businessUnit: text('business_unit').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('workspaces_slug_unique').on(t.slug)],
);

/** Org-wide defaults every workspace inherits from. A single row (id = 1). */
export const orgDefaults = pgTable('org_defaults', {
  id: integer('id').primaryKey().default(1),
  labourRates: jsonb('labour_rates').$type<LabourRateRow[]>().notNull(),
  tokenPrices: jsonb('token_prices').$type<TokenPriceRow[]>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One editable set of ROI assumptions per workspace (overrides on top of the org defaults). */
export const assumptions = pgTable('assumptions', {
  workspaceId: uuid('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  params: jsonb('params').$type<ModelParams>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const datasets = pgTable(
  'datasets',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').$type<DatasetKind>().notNull(),
    description: text('description').notNull().default(''),
    sourceNote: text('source_note').notNull().default(''),
    columnMapping: jsonb('column_mapping').$type<Record<string, string | null>>(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('datasets_workspace_idx').on(t.workspaceId)],
);

export const records = pgTable(
  'records',
  {
    id: id(),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => datasets.id, { onDelete: 'cascade' }),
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
