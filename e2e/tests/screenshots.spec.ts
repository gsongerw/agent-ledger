import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, expect, loginAs, settled, test, type Persona } from '../fixtures';

/**
 * A13: every page at three viewport sizes, saved to e2e/screenshots/. Each shot
 * also asserts that the page does not overflow horizontally.
 */
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../screenshots');
mkdirSync(OUT, { recursive: true });

const SIZES = [
  { w: 1440, h: 900 },
  { w: 1024, h: 768 },
  { w: 390, h: 844 },
] as const;

interface Shot {
  name: string;
  path: string | ((ids: Record<string, string>) => string);
  as: Persona | null;
  allow403?: boolean;
  fullPage?: boolean;
}

const HR = '/w/hr-service-delivery';
const SHOTS: Shot[] = [
  { name: '01-login', path: '/login', as: null },
  { name: '02-overview', path: '/', as: 'avery', fullPage: true },
  { name: '03-workspaces', path: '/workspaces', as: 'avery' },
  { name: '04-analysis', path: HR, as: 'jordan', fullPage: true },
  { name: '04b-analysis-no-approved-model', path: '/w/customer-support', as: 'jordan' },
  { name: '05-datasets', path: `${HR}/datasets`, as: 'jordan' },
  { name: '06-dataset-records', path: (ids) => `${HR}/datasets/${ids.hrRuns}`, as: 'jordan' },
  { name: '06d-dataset-records-issues', path: (ids) => `${HR}/datasets/${ids.hrRuns}?issue=any`, as: 'jordan' },
  { name: '06b-dataset-upload', path: (ids) => `${HR}/datasets/${ids.hrRuns}?tab=upload`, as: 'jordan' },
  { name: '06c-dataset-settings', path: (ids) => `${HR}/datasets/${ids.hrRuns}?tab=settings`, as: 'jordan' },
  { name: '07-roi-model', path: `${HR}/model`, as: 'jordan', fullPage: true },
  { name: '07b-roi-model-scenarios', path: `${HR}/model?tab=scenarios`, as: 'jordan' },
  { name: '07c-roi-model-awaiting-approval', path: '/w/engineering-productivity/model', as: 'riley', fullPage: true },
  { name: '08-members', path: `${HR}/members`, as: 'jordan', fullPage: true },
  { name: '09-activity', path: `${HR}/activity`, as: 'jordan' },
  { name: '09b-activity-viewer-feed', path: `${HR}/activity`, as: 'morgan' },
  { name: '10-benchmarks', path: '/benchmarks', as: 'avery', fullPage: true },
  { name: '11-org-defaults', path: '/admin/defaults', as: 'avery' },
  { name: '12-users', path: '/admin/users', as: 'avery' },
  { name: '13-audit-log', path: '/admin/audit', as: 'avery' },
  { name: '13b-audit-log-no-permission', path: '/admin/audit', as: 'morgan' },
  { name: '14-not-found', path: '/no-such-page', as: 'avery' },
];

let ids: Record<string, string> = {};

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await loginAs(page, 'jordan');
  const r = await api<{ items: { id: string; kind: string }[] }>(page, 'GET', '/workspaces/hr-service-delivery/datasets');
  ids = { hrRuns: r.body.items.find((d) => d.kind === 'agent_runs')!.id };
  await page.close();
});

for (const size of SIZES) {
  for (const shot of SHOTS) {
    test(`${shot.name} @ ${size.w}x${size.h}`, async ({ page, allowStatus }) => {
      if (shot.allow403) allowStatus(403);
      await page.setViewportSize({ width: size.w, height: size.h });
      if (shot.as) await loginAs(page, shot.as);
      const target = typeof shot.path === 'function' ? shot.path(ids) : shot.path;
      await page.goto(target);
      await settled(page);
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'horizontal page overflow (px)').toBeLessThanOrEqual(0);
      await page.screenshot({ path: path.join(OUT, `${shot.name}-${size.w}x${size.h}.png`), fullPage: shot.fullPage ?? false });
    });
  }
}
