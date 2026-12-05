import { and, eq } from 'drizzle-orm';
import type { DB } from './db/client';
import { memberships, workspaces, type WorkspaceRole } from './db/schema';
import type { AuthUser } from './context';
import { forbidden, notFound } from './errors';

export const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 1, editor: 2, admin: 3 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID_RE.test(s);

export type Workspace = typeof workspaces.$inferSelect;

/** Effective workspace role. Org admins act as admin everywhere. */
export async function workspaceRole(db: DB, user: AuthUser, workspaceId: string): Promise<WorkspaceRole | null> {
  if (user.orgRole === 'admin') return 'admin';
  const [m] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, user.id)));
  return m?.role ?? null;
}

export async function findWorkspace(db: DB, idOrSlug: string): Promise<Workspace> {
  const [ws] = await db
    .select()
    .from(workspaces)
    .where(isUuid(idOrSlug) ? eq(workspaces.id, idOrSlug) : eq(workspaces.slug, idOrSlug));
  if (!ws) throw notFound('Workspace');
  return ws;
}

const ACTION_LABEL: Record<WorkspaceRole, string> = {
  viewer: 'view this workspace',
  editor: 'edit this workspace (editor role required)',
  admin: 'manage this workspace (workspace admin role required)',
};

/** Loads a workspace and asserts the user holds at least `min` in it. */
export async function requireWorkspace(
  db: DB,
  user: AuthUser,
  idOrSlug: string,
  min: WorkspaceRole,
): Promise<{ ws: Workspace; role: WorkspaceRole }> {
  const ws = await findWorkspace(db, idOrSlug);
  const role = await workspaceRole(db, user, ws.id);
  if (!role || ROLE_RANK[role] < ROLE_RANK[min]) throw forbidden(`You do not have permission to ${ACTION_LABEL[min]}`);
  if (ws.archivedAt && min !== 'viewer') throw forbidden('This workspace is archived and read-only');
  return { ws, role };
}

export function requireOrgAdmin(user: AuthUser): void {
  if (user.orgRole !== 'admin') throw forbidden('Only organization admins can do that');
}
