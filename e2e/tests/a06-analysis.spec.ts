import { analyze, computeScenario, resolveParams, type AgentRunInput, type DirectTaskInput, type ModelParams, type OrgDefaultsInput, type ScenarioOverrides, type Totals } from '@agent-ledger/engine';
import type { Page } from '@playwright/test';
import { api, expect, loginAs, settled, test } from '../fixtures';

const HR = 'hr-service-delivery';

async function kpi(page: Page, label: string) {
  return (await page.locator('.kpi', { hasText: label }).locator('.kpi__value').innerText()).trim();
}

async function choose(page: Page, combobox: string, option: RegExp) {
  await page.getByRole('combobox', { name: combobox }).click();
  await page.getByRole('option', { name: option }).click();
}

test.describe('A6: workspace analysis', () => {
  test('switching model version and scenario changes the numbers', async ({ page }) => {
    await loginAs(page, 'jordan');
    await page.goto(`/w/${HR}`);
    await settled(page);
    await expect(page.locator('.page-header')).toContainText('Approved v2 · Base');
    const approvedNet = await kpi(page, 'Net value');
    const approvedRoi = await kpi(page, 'ROI ratio');

    await choose(page, 'Model version', /^Draft v3/);
    await expect(page).toHaveURL(/model=draft/);
    await expect(page.locator('.page-header')).toContainText('Draft v3 · Base');
    await settled(page);
    await expect.poll(() => kpi(page, 'Net value')).not.toBe(approvedNet);

    await choose(page, 'Model version', /^Approved v2/);
    await expect.poll(() => kpi(page, 'Net value')).toBe(approvedNet);

    await choose(page, 'Scenario', /^Conservative/);
    await expect(page.locator('.page-header')).toContainText('Approved v2 · Conservative');
    await settled(page);
    await expect.poll(() => kpi(page, 'ROI ratio')).not.toBe(approvedRoi);
  });

  test('API numbers match the engine computed independently from the raw inputs', async ({ page }) => {
    await loginAs(page, 'jordan');
    const inputs = await api<{ period: { from: string; to: string }; runs: AgentRunInput[]; direct: DirectTaskInput[] }>(page, 'GET', `/workspaces/${HR}/analysis/inputs`);
    const model = await api<{
      versions: { id: string; status: string; params: ModelParams }[];
      scenarios: { id: string; name: string; overrides: ScenarioOverrides }[];
      org_defaults: OrgDefaultsInput;
    }>(page, 'GET', `/workspaces/${HR}/model`);
    const approved = model.body.versions.find((v) => v.status === 'approved')!;
    const draft = model.body.versions.find((v) => v.status === 'draft')!;
    const conservative = model.body.scenarios.find((s) => s.name.startsWith('Conservative'))!;
    const { from, to } = inputs.body.period;

    const cases: { label: string; query: string; params: ReturnType<typeof resolveParams> }[] = [
      { label: 'approved', query: 'modelVersion=approved', params: resolveParams(model.body.org_defaults, approved.params) },
      { label: 'draft', query: 'modelVersion=draft', params: resolveParams(model.body.org_defaults, draft.params) },
      {
        label: 'approved + Conservative',
        query: `modelVersion=approved&scenario=${conservative.id}`,
        params: computeScenario(resolveParams(model.body.org_defaults, approved.params), conservative.overrides),
      },
    ];
    const nets: number[] = [];
    for (const c of cases) {
      const expected = analyze(inputs.body.runs, inputs.body.direct, c.params, inputs.body.period).totals;
      const res = await api<{ analysis: { totals: Totals } }>(page, 'GET', `/workspaces/${HR}/analysis?from=${from}&to=${to}&${c.query}`);
      expect(res.status).toBe(200);
      const got = res.body.analysis.totals;
      for (const k of ['runs', 'value_usd', 'cost_usd', 'net_usd', 'hours_saved', 'platform_cost_usd'] as const) {
        expect(got[k], `${c.label} ${k}`).toBeCloseTo(expected[k], 6);
      }
      expect(got.roi_ratio ?? 0, `${c.label} roi`).toBeCloseTo(expected.roi_ratio ?? 0, 6);
      nets.push(got.net_usd);
    }
    expect(new Set(nets.map((n) => n.toFixed(2))).size).toBe(3);
  });
});
