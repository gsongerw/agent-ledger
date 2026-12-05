import { z } from 'zod';

/** A real calendar day, `YYYY-MM-DD` (rejects 2026-02-30 and 2026-13-45). */
export const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d) return false;
    const y = t.getUTCFullYear();
    return y >= 2000 && y <= 2100;
  }, 'Not a real calendar date');
