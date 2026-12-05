import { api, expect, loginAs, settled, test } from '../fixtures';

interface Totals {
  runs: number;
  value_usd: number;
  cost_usd: number;
  net_usd: number;
  hours_saved: number;
  platform_cost_usd: number;
}
interface Rollup {
  period: { from: string; to: string };
  totals: Totals;
  workspaces: { workspace: { slug: string; name: string }; status: string; totals: Totals | null }[];
}

test.describe('A5: org overview roll-up', () => {
  test('roll-up equals the sum of each workspace analysis for the same period', async ({ page }) => {
    await loginAs(page, 'avery');
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const today = day(0);
    for (const p of [{ from: day(-89), to: today }, { from: `${today.slice(0, 4)}-01-01`, to: today }, { from: day(-29), to: today }]) {
      const roll = await api<Rollup>(page, 'GET', `/org/rollup?from=${p.from}&to=${p.to}`);
      expect(roll.status).toBe(200);
      expect(roll.body.workspaces).toHaveLength(4);
      const sum: Totals = { runs: 0, value_usd: 0, cost_usd: 0, net_usd: 0, hours_saved: 0, platform_cost_usd: 0 };
      for (const w of roll.body.workspaces) {
        const a = await api<{ status: string; analysis: { totals: Totals } | null }>(page, 'GET', `/workspaces/${w.workspace.slug}/analysis?from=${p.from}&to=${p.to}`);
        expect(a.status).toBe(200);
        if (w.workspace.slug === 'customer-support') {
          expect(a.body.status).toBe('no_model');
          expect(w.status).toBe('no_approved_model');
          expect(w.totals).toBeNull();
          continue;
        }
        const t = a.body.analysis!.totals;
        expect(w.totals!.net_usd).toBeCloseTo(t.net_usd, 6);
        for (const k of Object.keys(sum) as (keyof Totals)[]) sum[k] += t[k];
      }
      for (const k of Object.keys(sum) as (keyof Totals)[]) expect(roll.body.totals[k], `${k} ${p.from}..${p.to}`).toBeCloseTo(sum[k], 6);
    }
  });

  test('shows all four workspaces and "No approved model" for Customer Support', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto('/');
    await settled(page);
    const table = page.getByRole('table', { name: 'Workspace roll-up' });
    for (const name of ['HR Service Delivery', 'Finance Operations', 'Engineering Productivity', 'Customer Support']) {
      await expect(table.getByRole('row', { name: new RegExp(`Open ${name} analysis`) })).toBeVisible();
    }
    const support = table.getByRole('row', { name: /Open Customer Support analysis/ });
    await expect(support).toContainText('No approved model');
    await expect(support).not.toContainText('$');

    // KPI net value equals the API total.
    const roll = await api<Rollup>(page, 'GET', `/org/rollup`);
    const net = Math.round(roll.body.totals.net_usd);
    await expect(table.locator('tfoot')).toContainText(`$${net.toLocaleString('en-US')}`);
  });
});
