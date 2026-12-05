import { generateSampleActivity, generateSampleData, type SampleActivityEvent } from '@agent-ledger/seed';
import { ADMIN } from '../context';

/**
 * Activity is a demo feature: a list of pre-written sample events (generated from the
 * same deterministic sample data as the seed), plus whatever the user does in this
 * server session, kept in memory only. Nothing is written to the database.
 */
export interface ActivityEvent extends SampleActivityEvent {
  id: number;
  /** true for the pre-written sample events; false for things done in this session. */
  sample: boolean;
}

let events: ActivityEvent[] | null = null;
let nextId = 1;

function load(): ActivityEvent[] {
  if (!events) {
    const anchor = process.env.SEED_ANCHOR_DATE ?? new Date().toISOString().slice(0, 10);
    const sample = generateSampleActivity(generateSampleData({ anchorDate: anchor }));
    events = sample.map((e) => ({ ...e, id: nextId++, sample: true }));
  }
  return events;
}

export function listActivity(): ActivityEvent[] {
  return [...load()].sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
}

/** Adds a session event (assumptions saved, dataset created, records imported...). */
export function logActivity(e: { workspace: string | null; kind: SampleActivityEvent['kind']; summary: string }): void {
  load().push({ ...e, id: nextId++, at: new Date().toISOString(), actor: ADMIN.name, sample: false });
}

/** Test helper: forget session events. */
export function resetActivity(): void {
  events = null;
}
