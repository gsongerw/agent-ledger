import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, expect, settled, test } from '../fixtures';

/**
 * D9: every page at 1440×900 (and 1280×800), saved to e2e/screenshots/.
 * Each shot also asserts that the page does not overflow horizontally.
 */
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../screenshots');
mkdirSync(OUT, { recursive: true });

const SIZES = [
  { w: 1440, h: 900 },
  { w: 1280, h: 800 },
] as const;

interface Shot {
  name: string;
  path: string | ((ids: Record<string, string>) => string);
  fullPage?: boolean;
  /** Runs after load, before the shot (open a popover, switch a tab...). */
  prepare?: (page: Page) => Promise<void>;
}

const HR = '/w/hr-service-delivery';
const SHOTS: Shot[] = [
  { name: '01-overview', path: '/', fullPage: true },
  { name: '01b-overview-kpi-popover', path: '/', prepare: async (p) => p.getByRole('button', { name: /Runs in Useful categories: how is this calculated/ }).click() },
  { name: '02-workspace', path: HR, fullPage: true },
  { name: '02b-workspace-usefulness', path: `${HR}#usefulness`, prepare: async (p) => p.locator('#usefulness').scrollIntoViewIfNeeded() },
  { name: '03-roi-assumptions', path: `${HR}/assumptions`, fullPage: true },
  { name: '04-datasets', path: '/datasets' },
  { name: '05-add-dataset', path: '/datasets/new?workspace=finance-operations' },
  { name: '06-dataset-records', path: (ids) => `/datasets/${ids.hrRuns}` },
  { name: '06b-dataset-records-issues', path: (ids) => `/datasets/${ids.hrRuns}?issue=any` },
  { name: '06c-dataset-upload', path: (ids) => `/datasets/${ids.hrRuns}?tab=upload` },
  { name: '06d-dataset-details', path: (ids) => `/datasets/${ids.hrRuns}?tab=details` },
  { name: '07-benchmarks-aei', path: '/benchmarks', fullPage: true },
  { name: '07b-benchmarks-metr', path: '/benchmarks?tab=metr' },
  { name: '07c-benchmarks-exgentic', path: '/benchmarks?tab=exgentic', fullPage: true },
  { name: '08-activity', path: '/activity' },
  { name: '09-not-found', path: '/nope' },
];

test.describe.configure({ mode: 'serial' });

for (const size of SIZES) {
  for (const shot of SHOTS) {
    test(`${shot.name} @ ${size.w}x${size.h}`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      const ids: Record<string, string> = {};
      if (typeof shot.path === 'function') {
        const ds = await api<{ items: { id: string; kind: string }[] }>(page, 'GET', '/datasets?workspace=hr-service-delivery');
        ids.hrRuns = ds.body.items.find((d) => d.kind === 'agent_runs')!.id;
      }
      await page.goto(typeof shot.path === 'function' ? shot.path(ids) : shot.path);
      await settled(page);
      if (shot.prepare) {
        await shot.prepare(page);
        await page.waitForTimeout(300);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'no horizontal page overflow').toBeLessThanOrEqual(1);
      const suffix = size.w === 1440 ? '' : `-${size.w}`;
      await page.screenshot({ path: path.join(OUT, `${shot.name}${suffix}.png`), fullPage: shot.fullPage ?? false });
    });
  }
}
