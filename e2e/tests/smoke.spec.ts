import type { Page } from '@playwright/test';
import { api, expect, settled, test, toast } from '../fixtures';

/**
 * Smoke suite for the demo (SPEC v2, D2–D7). Every test also fails on console
 * errors and failed requests (see fixtures.ts).
 */

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
/** The default UI period: the last 90 days, ending today. */
const PERIOD_Q = `from=${day(-89)}&to=${day(0)}`;

interface Totals {
  runs: number;
  net_usd: number;
  cost_usd: number;
}
async function totals(page: Page, slug: string): Promise<Totals> {
  const r = await api<{ analysis: { totals: Totals } }>(page, 'GET', `/workspaces/${slug}/analysis?${PERIOD_Q}`);
  expect(r.status).toBe(200);
  return r.body.analysis.totals;
}

test.describe('D2: every page loads without errors', () => {
  const pages = ['/', '/w/hr-service-delivery', '/w/hr-service-delivery/assumptions', '/datasets', '/datasets/new', '/benchmarks', '/benchmarks?tab=metr', '/benchmarks?tab=exgentic', '/activity', '/nope'];
  for (const p of pages) {
    test(`loads ${p}`, async ({ page }) => {
      await page.goto(p);
      await settled(page);
      await expect(page.locator('h1')).toBeVisible();
      await expect(page).toHaveTitle(/ · Agent Ledger$/);
      await expect(page.locator('.user-chip__name')).toHaveText('Avery Chen');
      await expect(page.getByText(/sign out|log out|sign in to/i)).toHaveCount(0);
    });
  }

  test('a dataset page loads', async ({ page }) => {
    const ds = await api<{ items: { id: string; kind: string }[] }>(page, 'GET', '/datasets?workspace=finance-operations');
    await page.goto(`/datasets/${ds.body.items[0]!.id}`);
    await settled(page);
    await expect(page.getByTestId('record-row').first()).toBeVisible();
  });
});

test.describe('D3: headline, KPIs and verdicts are computed', () => {
  test('overview answers "Are AI agents worth it?" with real numbers', async ({ page }) => {
    await page.goto('/');
    await settled(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Are AI agents worth it?' })).toBeVisible();
    const headline = page.getByTestId('headline');
    await expect(headline).toContainText('$');
    await expect(headline).toContainText('%');
    await expect(page.locator('.kpi')).toHaveCount(6);
    // The KPI label itself opens the calculation.
    await expect(headline).toContainText('rated Useful');
    await page.getByRole('button', { name: /Runs in Useful categories: how is this calculated/ }).click();
    const pop = page.locator('.calc-pop');
    await expect(pop).toContainText('Runs in Marginal categories');
    await expect(pop).toContainText('Previous period');
    await expect(pop).toContainText(/\d+(\.\d)?%/);
    await expect(pop.getByRole('link', { name: 'See the verdict for each category' })).toHaveAttribute('href', '#savings');
    // The add-dataset entry point is on screen.
    await expect(page.getByTestId('add-dataset-nav')).toBeVisible();
  });

  test('the savings chart shows every category with its verdict, Useful first', async ({ page }) => {
    await page.goto('/');
    await settled(page);
    const chart = page.locator('#savings');
    // No "Show all": the Not useful category (negative saving) is visible by default.
    await expect(chart.getByRole('button', { name: /Show all/ })).toHaveCount(0);
    await expect(chart.locator('svg text', { hasText: 'Dependency upgrade' })).toHaveCount(1);
    const chips = await chart.locator('svg text').allTextContents();
    const verdicts = chips.filter((t) => ['Useful', 'Marginal', 'Not useful', 'Not enough data'].includes(t));
    expect(verdicts.length).toBe(16);
    expect(verdicts.slice(0, verdicts.lastIndexOf('Useful') + 1).every((v) => v === 'Useful')).toBe(true);
    expect(verdicts).toContain('Not useful');
  });

  test('a workspace answers its four questions with verdicts that follow the rules', async ({ page }) => {
    await page.goto('/w/engineering-productivity');
    await settled(page);
    for (const id of ['roi', 'usage', 'reliability', 'usefulness']) {
      await expect(page.getByTestId(`answer-${id}`)).not.toBeEmpty();
    }
    const table = page.locator('#usefulness table');
    await expect(table.getByText('Useful', { exact: true }).first()).toBeVisible();
    await expect(table.getByText('Not useful', { exact: true })).toBeVisible();
    const a = await api<{ analysis: { comparison: { task_category: string; verdict: string }[] } }>(page, 'GET', `/workspaces/engineering-productivity/analysis?${PERIOD_Q}`);
    expect(a.body.analysis.comparison.find((r) => r.task_category === 'Dependency upgrade')?.verdict).toBe('not_useful');
  });
});

test.describe('D4: add a dataset, then edit, add, delete and export records', () => {
  test.describe.configure({ mode: 'serial' });
  test('guided Add dataset imports a messy CSV and changes the analysis', async ({ page }) => {
    const before = await totals(page, 'finance-operations');
    await page.goto('/');
    await settled(page);
    await page.getByTestId('add-dataset-nav').click();
    await expect(page).toHaveURL(/\/datasets\/new/);

    await page.getByRole('combobox', { name: 'Workspace' }).click();
    await page.getByRole('option', { name: 'Finance Operations' }).click();
    await page.locator('#ds-name').fill('Smoke import');
    await page.getByRole('button', { name: /Create and upload a CSV/ }).click();
    await expect(page.getByTestId('template-link')).toBeVisible();

    const csv = [
      'occurred_at,task_category,model,tokens_in,tokens_out,outcome,human_baseline_minutes,Notes',
      `${day(-3)},Invoice matching,claude-haiku-4-5,"12,000",800,success,15,ok`,
      `${day(-2)},Invoice matching,claude-haiku-4-5,9000,600,Succeeded,15,`,
      `${day(-2)}T10:30:00Z,Expense audit,claude-haiku-4-5,9000,600,success,12,`,
      `31/02/2026,Invoice matching,claude-haiku-4-5,9000,600,success,15,bad date`,
      `${day(-1)},,claude-haiku-4-5,9000,600,success,15,no category`,
      `${day(-1)},Invoice matching,claude-haiku-4-5,abc,600,maybe,,bad number and outcome`,
    ].join('\n');
    await page.getByTestId('upload-input').setInputFiles({ name: 'messy.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });

    await expect(page.getByText('messy.csv · 6 rows')).toBeVisible();
    await page.getByRole('button', { name: 'Review rows' }).click();
    await expect(page.getByText('3 rows have errors · 3 valid')).toBeVisible();
    await page.getByRole('button', { name: 'Import 3 valid rows' }).click();
    await expect(page.locator('#main').getByText('Imported 3 records')).toBeVisible();

    const after = await totals(page, 'finance-operations');
    expect(after.runs).toBe(before.runs + 3);

    await page.getByRole('button', { name: 'View records' }).click();
    await expect(page.getByTestId('record-row')).toHaveCount(3);
  });

  test('records can be edited, added, deleted and exported', async ({ page }) => {
    const list = await api<{ items: { id: string; name: string }[] }>(page, 'GET', '/datasets?workspace=finance-operations');
    const ds = list.body.items.find((d) => d.name === 'Smoke import')!;
    expect(ds).toBeTruthy();
    await page.goto(`/datasets/${ds.id}`);
    await settled(page);
    await expect(page.getByTestId('record-row')).toHaveCount(3);

    // Edit a cell in place.
    const firstCategory = page.getByTestId('record-row').first().locator('[data-field="task_category"]');
    await firstCategory.dblclick();
    const editor = page.locator('input.grid__editor');
    await editor.fill('Vendor onboarding');
    await editor.press('Enter');
    await expect(page.getByTestId('record-row').first().locator('[data-field="task_category"]')).toHaveText('Vendor onboarding');
    let recs = await api<{ items: { task_category: string }[] }>(page, 'GET', `/datasets/${ds.id}/records`);
    expect(recs.body.items.map((r) => r.task_category)).toContain('Vendor onboarding');

    // Add a record through the dialog.
    await page.getByRole('button', { name: 'Add record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add record' });
    // Occurred at defaults to now and outcome to success.
    await dialog.locator('#rec-task_category').fill('Invoice matching');
    await dialog.locator('#rec-model').fill('claude-haiku-4-5');
    await dialog.locator('#rec-tokens_in').fill('5000');
    await dialog.locator('#rec-tokens_out').fill('400');
    await dialog.getByRole('button', { name: 'Add record' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('record-row')).toHaveCount(4);

    // Select two records and delete them.
    await page.getByTestId('record-row').nth(0).getByRole('checkbox').check();
    await page.getByTestId('record-row').nth(1).getByRole('checkbox').check();
    await expect(page.getByTestId('bulk-bar')).toContainText('2 selected');
    await page.getByTestId('bulk-bar').getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^Delete 2 records/ }).click();
    await expect(page.getByTestId('record-row')).toHaveCount(2);
    recs = await api(page, 'GET', `/datasets/${ds.id}/records`);
    expect(recs.body.items).toHaveLength(2);

    // Export: the link downloads a CSV with a header and the two remaining rows.
    const href = await page.getByTestId('export-csv').getAttribute('href');
    expect(href).toBeTruthy();
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    const lines = (await res.text()).trim().split('\n');
    expect(lines[0]).toContain('occurred_at');
    expect(lines).toHaveLength(3);
  });
});

test.describe('D5: ROI assumptions', () => {
  test('preview updates live, Save changes the analysis and is logged in Activity', async ({ page }) => {
    const before = await totals(page, 'hr-service-delivery');
    await page.goto('/w/hr-service-delivery/assumptions');
    await settled(page);
    const preview = page.getByTestId('live-preview');
    await expect(preview).toContainText('No change');
    await page.locator('#p-platform_cost_monthly').fill('4000');
    // Cost moves by the platform-cost change before anything is saved.
    await expect(preview).toContainText('vs saved', { timeout: 5000 });
    await expect(page.getByTestId('save-assumptions')).toBeEnabled();
    await page.getByTestId('save-assumptions').click();
    await expect(toast(page, 'ROI assumptions saved')).toBeVisible();

    const after = await totals(page, 'hr-service-delivery');
    expect(after.cost_usd).toBeGreaterThan(before.cost_usd);
    expect(after.net_usd).toBeLessThan(before.net_usd);

    await page.goto('/activity');
    await settled(page);
    const first = page.getByTestId('activity-feed').locator('.feed__item').first();
    await expect(first).toContainText('This session');
    await expect(first).toContainText(/platform cost/i);
  });
});

test.describe('D6: Benchmarks', () => {
  test('tabs switch and each cites its source', async ({ page }) => {
    await page.goto('/benchmarks');
    await settled(page);
    const tabs: [string, string, RegExp][] = [
      ['Anthropic Economic Index', 'aei', /delegate more to agents/],
      ['METR task length', 'metr', /length of the task/],
      ['Exgentic agent traces', 'exgentic', /agent session cost/],
    ];
    for (const [label, id, question] of tabs) {
      await page.getByRole('tab', { name: label }).click();
      await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('heading', { name: question })).toBeVisible();
      const link = page.getByTestId(`source-${id}`);
      await expect(link).toBeVisible();
      expect(await link.getByRole('link').getAttribute('href')).toMatch(/^https:\/\//);
    }
    await expect(page).toHaveURL(/tab=exgentic/);
  });
});

test.describe('D8: layout at 1280×800', () => {
  test('no table overflows its container', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const ds = await api<{ items: { id: string; kind: string }[] }>(page, 'GET', '/datasets?workspace=hr-service-delivery');
    const runs = ds.body.items.find((d) => d.kind === 'agent_runs')!.id;
    const pages = ['/', '/w/hr-service-delivery', '/w/engineering-productivity', '/w/hr-service-delivery/assumptions', '/datasets', `/datasets/${runs}`, '/benchmarks', '/benchmarks?tab=metr', '/benchmarks?tab=exgentic'];
    for (const p of pages) {
      await page.goto(p);
      await settled(page);
      const over = await page.evaluate(() =>
        Array.from(document.querySelectorAll('table')).flatMap((t) => {
          let c: HTMLElement | null = t.parentElement;
          while (c && getComputedStyle(c).overflowX === 'visible') c = c.parentElement;
          const extra = c ? c.scrollWidth - c.clientWidth : 0;
          return extra > 1 ? [`${t.querySelector('caption')?.textContent ?? 'table'}: ${extra}px`] : [];
        }),
      );
      expect(over, `tables overflowing on ${p}`).toEqual([]);
    }
  });
});

test.describe('D7: no enterprise features', () => {
  test('auth, audit, user and approval endpoints do not exist', async ({ page }) => {
    for (const p of ['/auth/me', '/auth/session', '/audit', '/users', '/approvals', '/workspaces/hr-service-delivery/members']) {
      const r = await api(page, 'GET', p);
      expect(r.status, p).toBe(404);
    }
  });

  test('the UI has no sharing, login, roles, approvals or audit', async ({ page }) => {
    for (const p of ['/', '/w/hr-service-delivery', '/w/hr-service-delivery/assumptions', '/datasets']) {
      await page.goto(p);
      await settled(page);
      await expect(page.getByText(/\b(share with|sharing|approve|approval|audit log|members|sign out|request review)\b/i)).toHaveCount(0);
    }
  });
});

test.describe('Add dataset clean-up', () => {
  test('leaving the flow before importing deletes the empty dataset', async ({ page }) => {
    await page.goto('/datasets/new?workspace=customer-support');
    await settled(page);
    await page.locator('#ds-name').fill('Abandoned import');
    await page.getByRole('button', { name: /Create and upload a CSV/ }).click();
    await expect(page.getByTestId('template-link')).toBeVisible();
    // The template uses priced models and recent dates.
    const tpl = await page.request.get((await page.getByTestId('template-link').getAttribute('href'))!);
    expect(await tpl.text()).toMatch(/claude-(sonnet|haiku)-4-5/);
    await page.getByRole('link', { name: 'Datasets', exact: true }).first().click();
    await expect(async () => {
      const list = await api<{ items: { name: string }[] }>(page, 'GET', '/datasets?workspace=customer-support');
      expect(list.body.items.map((d) => d.name)).not.toContain('Abandoned import');
    }).toPass({ timeout: 5000 });
  });
});

test.describe('Demo: demo-import.csv flips a verdict', () => {
  test('importing the demo file makes Dependency upgrade Useful', async ({ page }) => {
    const verdict = async () => {
      const a = await api<{ analysis: { comparison: { task_category: string; verdict: string }[] } }>(page, 'GET', `/workspaces/engineering-productivity/analysis?${PERIOD_Q}`);
      return a.body.analysis.comparison.find((r) => r.task_category === 'Dependency upgrade')?.verdict;
    };
    expect(await verdict()).toBe('not_useful');
    await page.goto('/datasets/new?workspace=engineering-productivity');
    await settled(page);
    await page.locator('#ds-name').fill('Upgrade bot runs');
    await page.getByRole('button', { name: /Create and upload a CSV/ }).click();
    await page.getByTestId('upload-input').setInputFiles(new URL('../../demo-screens/demo-import.csv', import.meta.url).pathname);
    await page.getByRole('button', { name: 'Review rows' }).click();
    await expect(page.getByText('3 rows have errors · 321 valid')).toBeVisible();
    await expect(page.getByTestId('upload-warnings')).toContainText('internal-llm-v2');
    await page.getByRole('button', { name: 'Import 321 valid rows' }).click();
    await expect(page.locator('#main').getByText('Imported 321 records')).toBeVisible();
    expect(await verdict()).toBe('useful');
    await page.getByRole('link', { name: 'See the Engineering Productivity analysis' }).click();
    await settled(page);
    await expect(page.getByTestId('answer-usefulness')).toContainText('Dependency upgrade');
  });
});
