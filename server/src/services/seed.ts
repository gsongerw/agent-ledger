import { sql } from 'drizzle-orm';
import type { SampleData } from '@agent-ledger/seed';
import type { DB } from '../db/client';
import { assumptions, datasets, orgDefaults, records, workspaces } from '../db/schema';
import { invalidateAll } from './analysis';
import { resetActivity } from './activity';

export async function resetDatabase(db: DB): Promise<void> {
  await db.execute(sql`truncate table records, datasets, assumptions, workspaces, org_defaults restart identity cascade`);
  invalidateAll();
  resetActivity();
}

/** Inserts generated sample data in one transaction. */
export async function seedDatabase(db: DB, data: SampleData, opts: { reset?: boolean; now?: Date } = {}) {
  if (opts.reset) await resetDatabase(db);
  // When the anchor is today, generated business-hours timestamps can lie later today.
  // Nothing may be dated in the future: fold such times back into the hours before now.
  const nowMs = (opts.now ?? new Date()).getTime();
  const clamp = (d: string): Date => {
    const t = new Date(d).getTime();
    return new Date(t <= nowMs ? t : nowMs - 60_000 - ((t - nowMs) % (4 * 3_600_000)));
  };
  let recordCount = 0;

  await db.transaction(async (tx) => {
    await tx.insert(orgDefaults).values({ id: 1, labourRates: data.org_defaults.labour_rates, tokenPrices: data.org_defaults.token_prices });
    for (const w of data.workspaces) {
      const [ws] = await tx
        .insert(workspaces)
        .values({ name: w.name, slug: w.slug, description: w.description, businessUnit: w.business_unit, createdAt: new Date(w.created_at) })
        .returning();
      await tx.insert(assumptions).values({ workspaceId: ws!.id, params: w.assumptions });
      for (const d of w.datasets) {
        const last = d.records.length ? clamp(d.records[d.records.length - 1]!.occurred_at) : new Date(d.created_at);
        const [ds] = await tx
          .insert(datasets)
          .values({ workspaceId: ws!.id, name: d.name, kind: d.kind, description: d.description, sourceNote: d.source_note, createdAt: new Date(d.created_at), updatedAt: last })
          .returning();
        const rows = d.records.map((r) => ({
          datasetId: ds!.id,
          occurredAt: clamp(r.occurred_at),
          taskCategory: r.task_category,
          taskRef: r.task_ref,
          actor: r.actor,
          model: r.model,
          tokensIn: r.tokens_in,
          tokensOut: r.tokens_out,
          tokensCached: r.tokens_cached,
          durationMinutes: r.duration_minutes,
          outcome: r.outcome,
          humanBaselineMinutes: r.human_baseline_minutes,
          reviewMinutes: r.review_minutes,
        }));
        for (let i = 0; i < rows.length; i += 2000) await tx.insert(records).values(rows.slice(i, i + 2000));
        recordCount += rows.length;
      }
    }
  });
  invalidateAll();
  return { workspaces: data.workspaces.length, records: recordCount };
}
