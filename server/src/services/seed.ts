import { sql } from 'drizzle-orm';
import type { SampleData } from '@agent-ledger/seed';
import type { DB } from '../db/client';
import {
  auditEvents,
  datasets,
  memberships,
  orgDefaults,
  organizations,
  records,
  roiModels,
  roiModelVersions,
  scenarios,
  users,
  workspaces,
} from '../db/schema';
import { invalidateAll } from './analysis';

type AuditRow = typeof auditEvents.$inferInsert;

export async function resetDatabase(db: DB): Promise<void> {
  await db.execute(
    sql`truncate table sessions, audit_events, records, datasets, scenarios, roi_model_versions, roi_models, memberships, workspaces, org_defaults, users, organizations restart identity cascade`,
  );
  invalidateAll();
}

/** Inserts generated sample data in one transaction. Audit events are written in chronological order. */
export async function seedDatabase(db: DB, data: SampleData, opts: { reset?: boolean; now?: Date } = {}) {
  if (opts.reset) await resetDatabase(db);
  // When the anchor is today, generated business-hours timestamps can lie later today.
  // Nothing may be dated in the future: fold such times back into the hours before now.
  const nowMs = (opts.now ?? new Date()).getTime();
  const clamp = (d: Date | string): Date => {
    const t = typeof d === 'string' ? new Date(d).getTime() : d.getTime();
    return new Date(t <= nowMs ? t : nowMs - 60_000 - ((t - nowMs) % (4 * 3_600_000)));
  };
  let recordCount = 0;
  const events: AuditRow[] = [];

  await db.transaction(async (tx) => {
    const [org] = await tx.insert(organizations).values({ name: data.org.name, createdAt: new Date(data.org.created_at) }).returning();
    const userIds = new Map<string, string>();
    for (const u of data.users) {
      const [row] = await tx
        .insert(users)
        .values({ email: u.email, name: u.name, orgRole: u.org_role, createdAt: new Date(data.org.created_at) })
        .returning();
      userIds.set(u.key, row!.id);
    }
    const uid = (key: string | null) => (key ? (userIds.get(key) ?? null) : null);
    const avery = uid('avery');

    events.push({
      at: new Date(data.org.created_at),
      actorUserId: avery,
      workspaceId: null,
      entityType: 'organization',
      entityId: org!.id,
      action: 'create',
      summary: `Created organization ${data.org.name} (sample data)`,
      diff: { after: { name: data.org.name } },
    });
    for (const u of data.users) {
      events.push({
        at: new Date(new Date(data.org.created_at).getTime() + 60_000),
        actorUserId: avery,
        workspaceId: null,
        entityType: 'user',
        entityId: userIds.get(u.key)!,
        action: 'create',
        summary: `Added user ${u.name} (${u.email}) as org ${u.org_role}`,
        diff: { after: { email: u.email, name: u.name, org_role: u.org_role } },
      });
    }

    let prevDefaults: (typeof data.org_defaults)[number] | null = null;
    for (const d of data.org_defaults) {
      const [row] = await tx
        .insert(orgDefaults)
        .values({ version: d.version, labourRates: d.labour_rates, tokenPrices: d.token_prices, updatedBy: uid(d.updated_by), updatedAt: new Date(d.updated_at) })
        .returning();
      events.push({
        at: new Date(d.updated_at),
        actorUserId: uid(d.updated_by),
        workspaceId: null,
        entityType: 'org_defaults',
        entityId: row!.id,
        action: 'update',
        summary: `Published org defaults v${d.version}`,
        diff: {
          before: prevDefaults ? { labour_rates: prevDefaults.labour_rates, token_prices: prevDefaults.token_prices } : null,
          after: { labour_rates: d.labour_rates, token_prices: d.token_prices },
        },
      });
      prevDefaults = d;
    }

    for (const w of data.workspaces) {
      const [ws] = await tx
        .insert(workspaces)
        .values({ orgId: org!.id, name: w.name, slug: w.slug, description: w.description, businessUnit: w.business_unit, createdAt: new Date(w.created_at) })
        .returning();
      const wsId = ws!.id;
      const createdAt = new Date(w.created_at);
      events.push({
        at: createdAt,
        actorUserId: avery,
        workspaceId: wsId,
        entityType: 'workspace',
        entityId: wsId,
        action: 'create',
        summary: `Created workspace ${w.name}`,
        diff: { after: { name: w.name, slug: w.slug, business_unit: w.business_unit } },
      });
      for (const [i, m] of w.members.entries()) {
        const at = new Date(createdAt.getTime() + (i + 1) * 3_600_000);
        await tx.insert(memberships).values({ workspaceId: wsId, userId: uid(m.user)!, role: m.role, createdAt: at });
        const name = data.users.find((u) => u.key === m.user)!.name;
        events.push({
          at,
          actorUserId: avery,
          workspaceId: wsId,
          entityType: 'membership',
          entityId: uid(m.user)!,
          action: 'create',
          summary: `Added ${name} to ${w.name} as ${m.role}`,
          diff: { after: { user: data.users.find((u) => u.key === m.user)!.email, role: m.role } },
        });
      }

      const [model] = await tx.insert(roiModels).values({ workspaceId: wsId, name: 'Primary ROI model', createdAt }).returning();
      for (const v of w.versions) {
        const [row] = await tx
          .insert(roiModelVersions)
          .values({
            modelId: model!.id,
            version: v.version,
            status: v.status,
            params: v.params,
            notes: v.notes,
            createdBy: uid(v.created_by),
            createdAt: new Date(v.created_at),
            approvedBy: uid(v.approved_by),
            approvedAt: v.approved_at ? clamp(v.approved_at) : null,
            submittedAt: v.submitted ? clamp(v.submitted.at) : null,
            submittedBy: v.submitted ? uid(v.submitted.by) : null,
            submittedTo: v.submitted ? uid(v.submitted.to) : null,
            submitNote: v.submitted?.note ?? null,
          })
          .returning();
        if (v.submitted) {
          const toName = data.users.find((u) => u.key === v.submitted!.to)?.name ?? v.submitted.to;
          events.push({
            at: new Date(v.submitted.at),
            actorUserId: uid(v.submitted.by),
            workspaceId: wsId,
            entityType: 'model_version',
            entityId: row!.id,
            action: 'submit',
            summary: `Requested approval of draft v${v.version} from ${toName}`,
            diff: { before: { awaiting_approval: false }, after: { awaiting_approval: true, approver: toName, note: v.submitted.note } },
          });
        }
        events.push({
          at: new Date(v.created_at),
          actorUserId: uid(v.created_by),
          workspaceId: wsId,
          entityType: 'model_version',
          entityId: row!.id,
          action: 'create',
          summary: `Created draft v${v.version} of the ${w.name} ROI model`,
          diff: { after: { version: v.version, status: 'draft', notes: v.notes, params: v.params } },
        });
        if (v.approved_at) {
          const prev = w.versions.find((x) => x.version === v.version - 1 && x.approved_at);
          events.push({
            at: new Date(v.approved_at),
            actorUserId: uid(v.approved_by),
            workspaceId: wsId,
            entityType: 'model_version',
            entityId: row!.id,
            action: 'approve',
            summary: `Approved v${v.version} of the ${w.name} ROI model${prev ? ` (supersedes v${prev.version})` : ''}`,
            diff: { before: { status: 'draft' }, after: { status: 'approved' } },
          });
        }
      }

      for (const s of w.scenarios) {
        const [row] = await tx
          .insert(scenarios)
          .values({ modelId: model!.id, name: s.name, overrides: s.overrides, createdBy: uid(s.created_by), createdAt: new Date(s.created_at) })
          .returning();
        events.push({
          at: new Date(s.created_at),
          actorUserId: uid(s.created_by),
          workspaceId: wsId,
          entityType: 'scenario',
          entityId: row!.id,
          action: 'create',
          summary: `Created scenario "${s.name}"`,
          diff: { after: { name: s.name, overrides: s.overrides } },
        });
      }

      for (const d of w.datasets) {
        const last = d.records[d.records.length - 1]?.occurred_at ?? d.created_at;
        const [row] = await tx
          .insert(datasets)
          .values({
            workspaceId: wsId,
            name: d.name,
            kind: d.kind,
            description: d.description,
            sourceNote: d.source_note,
            createdBy: uid(d.created_by),
            createdAt: new Date(d.created_at),
            updatedAt: clamp(last),
          })
          .returning();
        events.push({
          at: new Date(d.created_at),
          actorUserId: uid(d.created_by),
          workspaceId: wsId,
          entityType: 'dataset',
          entityId: row!.id,
          action: 'create',
          summary: `Created dataset "${d.name}" (${d.kind === 'agent_runs' ? 'agent runs' : 'direct tasks'})`,
          diff: { after: { name: d.name, kind: d.kind, description: d.description } },
        });
        const values = d.records.map((r) => ({
          datasetId: row!.id,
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
        for (let i = 0; i < values.length; i += 1000) await tx.insert(records).values(values.slice(i, i + 1000));
        recordCount += values.length;
        // One upload event per month of data, as if exported monthly.
        const byMonth = new Map<string, number>();
        for (const r of d.records) byMonth.set(r.occurred_at.slice(0, 7), (byMonth.get(r.occurred_at.slice(0, 7)) ?? 0) + 1);
        for (const [month, n] of byMonth) {
          const monthRecords = d.records.filter((r) => r.occurred_at.startsWith(month));
          const lastAt = new Date(monthRecords[monthRecords.length - 1]!.occurred_at);
          events.push({
            at: new Date(lastAt.getTime() + 3_600_000),
            actorUserId: uid(d.created_by),
            workspaceId: wsId,
            entityType: 'dataset',
            entityId: row!.id,
            action: 'upload',
            summary: `Uploaded ${n.toLocaleString('en-US')} records to "${d.name}" from export-${month}.csv (append)`,
            diff: { after: { filename: `export-${month}.csv`, mode: 'append', inserted: n, rejected: 0 } },
          });
        }
      }
    }

    for (const e of events) e.at = clamp(e.at as Date);
    events.sort((a, b) => (a.at as Date).getTime() - (b.at as Date).getTime());
    for (let i = 0; i < events.length; i += 500) await tx.insert(auditEvents).values(events.slice(i, i + 500));
  });

  invalidateAll();
  return { users: data.users.length, workspaces: data.workspaces.length, records: recordCount, audit: events.length };
}
