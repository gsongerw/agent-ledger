import { eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { datasets, workspaces } from './db/schema';
import { notFound } from './errors';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID_RE.test(s);

export type Workspace = typeof workspaces.$inferSelect;
export type Dataset = typeof datasets.$inferSelect;

/** Finds a workspace by id or slug. */
export async function findWorkspace(db: DB, idOrSlug: string): Promise<Workspace> {
  const [ws] = await db
    .select()
    .from(workspaces)
    .where(isUuid(idOrSlug) ? eq(workspaces.id, idOrSlug) : eq(workspaces.slug, idOrSlug));
  if (!ws) throw notFound('Workspace');
  return ws;
}

export async function findDataset(db: DB, id: string): Promise<{ dataset: Dataset; ws: Workspace }> {
  const [dataset] = await db.select().from(datasets).where(eq(datasets.id, id));
  if (!dataset) throw notFound('Dataset');
  const ws = await findWorkspace(db, dataset.workspaceId);
  return { dataset, ws };
}
