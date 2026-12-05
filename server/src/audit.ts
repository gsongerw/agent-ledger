import { auditEvents } from './db/schema';
import type { Executor } from './db/client';

export interface AuditInput {
  actorUserId: string | null;
  workspaceId: string | null;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  diff?: { before?: unknown; after?: unknown } | null;
}

/** Appends an audit event. Always call inside the same transaction as the mutation. */
export async function audit(tx: Executor, e: AuditInput): Promise<void> {
  await tx.insert(auditEvents).values({
    actorUserId: e.actorUserId,
    workspaceId: e.workspaceId,
    entityType: e.entityType,
    entityId: e.entityId,
    action: e.action,
    summary: e.summary,
    diff: e.diff ?? null,
  });
}

/** Keeps only the keys that differ between before and after (for compact diffs). */
export function changedFields<T extends Record<string, unknown>>(before: T, after: Partial<T>): { before: Partial<T>; after: Partial<T> } {
  const b: Partial<T> = {};
  const a: Partial<T> = {};
  for (const k of Object.keys(after) as (keyof T)[]) {
    if (after[k] === undefined) continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b, after: a };
}
