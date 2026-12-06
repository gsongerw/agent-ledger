/**
 * Writes demo-screens/demo-import.csv: a messy agent-runs export for the Engineering
 * Productivity workspace, used in the demo script (docs/DEMO.md).
 *
 * - Non-standard headers ("When", "Workflow", "LLM", "Input toks", ...) that the
 *   mapping step recognises, plus an extra "Notes" column kept as extra data.
 * - 300 Dependency upgrade runs with light review: importing them flips that category
 *   from Not useful to Useful.
 * - 3 rows with errors (an impossible date, a missing category, text in a number column)
 *   and 1 run on a model without a token price (a warning).
 * - Dates fall in the 45 days before the day the file is generated, so they sit inside
 *   the default "last 90 days" period. Regenerate before a demo if the file is old:
 *
 *   pnpm --filter @agent-ledger/seed demo-csv [YYYY-MM-DD]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays } from '@agent-ledger/engine';

const anchor = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../demo-screens/demo-import.csv');

// Small deterministic PRNG so the file is stable for a given anchor date.
let seed = 20261206;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 2 ** 32;
  return seed / 2 ** 32;
};
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
const int = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
const csvCell = (v: string | number) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));

const header = ['When', 'Workflow', 'Ticket', 'LLM', 'Input toks', 'Output toks', 'Result', 'Human minutes', 'Review min', 'Notes'];
const rows: (string | number)[][] = [];

for (let i = 0; i < 300; i++) {
  const day = addDays(anchor, -int(1, 45));
  const time = `${String(int(8, 18)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`;
  const failed = i % 50 === 7; // 6 failures in 300
  const tokensIn = int(20_000, 90_000);
  rows.push([
    // Mixed date formats, as exports often have.
    i % 3 === 0 ? `${day}T${time}:00Z` : `${day} ${time}`,
    'Dependency upgrade',
    `DEP-${4000 + i}`,
    pick(['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-sonnet-4-5']),
    // Some token counts carry thousands separators.
    i % 4 === 0 ? tokensIn.toLocaleString('en-US') : tokensIn,
    int(1_500, 6_000),
    failed ? 'failed' : pick(['success', 'Succeeded', 'success', 'ok']),
    30,
    pick([2, 3, 3, 4]),
    i % 25 === 0 ? 'lockfile only' : '',
  ]);
}

// A few Code review runs, so the file is not a single category.
for (let i = 0; i < 20; i++) {
  rows.push([`${addDays(anchor, -int(1, 30))} 10:${String(10 + i).padStart(2, '0')}`, 'Code review', `PR-${9100 + i}`, 'claude-sonnet-4-5', int(30_000, 70_000), int(1_000, 3_000), 'success', 25, 2, '']);
}

// One valid run on a model with no token price: imports with a warning.
rows.push([`${addDays(anchor, -3)} 15:40`, 'Dependency upgrade', 'DEP-4999', 'internal-llm-v2', 41_000, 2_200, 'success', 30, 3, 'new model under trial']);

// Three rows with errors that the review step reports and skips.
rows.push([`2026-02-30 09:00`, 'Dependency upgrade', 'DEP-5001', 'claude-sonnet-4-5', 40_000, 2_000, 'success', 30, 3, 'impossible date']);
rows.push([`${addDays(anchor, -5)} 11:00`, '', 'DEP-5002', 'claude-sonnet-4-5', 38_000, 1_900, 'success', 30, 3, 'missing category']);
rows.push([`${addDays(anchor, -6)} 12:00`, 'Dependency upgrade', 'DEP-5003', 'claude-haiku-4-5', 'n/a', 1_800, 'success', 30, 3, 'tokens not recorded']);

rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n');
console.log(`Wrote ${rows.length} rows to ${path.relative(process.cwd(), out)} (dates up to ${addDays(anchor, -1)}).`);
