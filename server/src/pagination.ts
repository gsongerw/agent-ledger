import { badRequest } from './errors';
import { z } from 'zod';

export const pageQuery = z.object({
  cursor: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});

export function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  const n = Number(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw badRequest('Invalid cursor');
  return n;
}

export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), 'utf8').toString('base64url');
}

/** Offset-based page: callers fetch `limit + 1` rows starting at `offset`. */
export function pageOf<T>(rows: T[], offset: number, limit: number): { items: T[]; next_cursor: string | null } {
  const items = rows.slice(0, limit);
  return { items, next_cursor: rows.length > limit ? encodeCursor(offset + limit) : null };
}

/** Pages an in-memory list (for small collections such as workspaces or users). */
export function pageList<T>(all: T[], q: { cursor?: string; limit?: number }, defaultLimit = 200) {
  const offset = decodeCursor(q.cursor);
  const limit = q.limit ?? defaultLimit;
  return pageOf(all.slice(offset, offset + limit + 1), offset, limit);
}
