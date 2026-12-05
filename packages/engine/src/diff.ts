export interface Change {
  /** Dotted path, e.g. `labour_rates.default` or `token_prices.claude-haiku-4-5.input`. */
  path: string;
  before: unknown;
  after: unknown;
  kind: 'added' | 'removed' | 'changed';
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

/** Deep diff of two JSON-like values, flattened to leaf paths, sorted by path. */
export function diffObjects(before: unknown, after: unknown, prefix = ''): Change[] {
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const out: Change[] = [];
    for (const k of keys) {
      const p = prefix ? `${prefix}.${k}` : k;
      out.push(...diffObjects(before[k], after[k], p));
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (before === undefined) return [{ path: prefix, before: undefined, after, kind: 'added' }];
  if (after === undefined) return [{ path: prefix, before, after: undefined, kind: 'removed' }];
  return [{ path: prefix, before, after, kind: 'changed' }];
}
