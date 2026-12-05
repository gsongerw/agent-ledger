import type { Page } from '@playwright/test';
import { api, expect, loginAs, settled, test, toast } from '../fixtures';

/**
 * Round-2 flows (drill-down, approval requests, setup checklist, bulk edit) and
 * regressions for the validator's defects. Runs after a07–a11, so it only relies on
 * seeded state that those specs leave alone (Engineering, Customer Support).
 */
const ENG = '/w/engineering-productivity';
const CS = '/w/customer-support';

async function agentDataset(page: Page, slug: string) {
  const res = await api<{ items: { id: string; kind: string; record_count: number }[] }>(page, 'GET', `/workspaces/${slug}/datasets`);
  return res.body.items.filter((d) => d.kind === 'agent_runs').sort((a, b) => b.record_count - a.record_count)[0]!;
}

test.describe('Round 2: drill-down and records grid', () => {
  test('a category row in the analysis opens the matching records, with the same count', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto(ENG);
    await settled(page);

    const table = page.getByRole('table', { name: 'By task category' });
    const firstRow = table.locator('tbody tr').first();
    const category = (await firstRow.locator('td').nth(0).innerText()).trim();
    const runs = (await firstRow.locator('td').nth(1).innerText()).trim();
    await firstRow.getByRole('link', { name: category }).click();

    await expect(page).toHaveURL(/\/datasets\/[0-9a-f-]{36}\?.*category=/);
    await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}/);
    await settled(page);
    await expect(page.getByTestId('records-count')).toContainText(`Showing ${runs} of`);
    await expect(page.getByTestId('date-chip')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Task category' })).toHaveText(category);

    // Filters live in the URL: a reload lands on the same rows.
    await page.reload();
    await settled(page);
    await expect(page.getByTestId('records-count')).toContainText(`Showing ${runs} of`);

    // Removing the date chip widens the result and drops from/to from the URL.
    await page.getByRole('button', { name: 'Remove date filter' }).click();
    await expect(page).not.toHaveURL(/from=/);
  });

  test('KPI calculation popover shows the worked numbers and links to the records', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto(ENG);
    await settled(page);
    await page.getByRole('button', { name: 'How is Net value calculated?' }).click();
    const pop = page.locator('.calc-pop');
    await expect(pop).toContainText('Value of human time saved');
    await expect(pop).toContainText('Platform');
    await expect(pop).toContainText(/Approved model v\d/);
    await pop.getByRole('link', { name: /^View [\d,]+ records?$/ }).click();
    await expect(page).toHaveURL(/\/datasets\/[0-9a-f-]{36}\?from=/);
  });

  test('issues filter and warning outlines; viewers get no selection checkboxes', async ({ page }) => {
    await loginAs(page, 'morgan');
    const ds = await agentDataset(page, 'finance-operations');
    await page.goto(`/w/finance-operations/datasets/${ds.id}?issue=unpriced_model`);
    await settled(page);
    await expect(page.getByTestId('records-count')).toContainText(/Showing [1-9][\d,]* of [\d,]+ records with unpriced model/);
    await expect(page.locator('[data-field="model"][data-warning="true"]').first()).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByTestId('bulk-bar')).toHaveCount(0);
    // Identity column comes first, then the columns that drive value.
    const headers = await page.getByRole('columnheader').allInnerTexts();
    expect(headers.slice(0, 4).map((h) => h.replace(/[*\s]+$/g, '').trim())).toEqual(['Occurred at', 'Task category', 'Outcome', 'Model']);
  });

  test('bulk edit: set an outcome on a selection, and "select all matching"', async ({ page }) => {
    await loginAs(page, 'avery');
    // A small dataset of our own so the seeded numbers stay untouched.
    const created = await api<{ id: string }>(page, 'POST', '/workspaces/customer-support/datasets', { name: 'E2E bulk edit', kind: 'agent_runs' });
    const now = Date.now();
    const records = Array.from({ length: 5 }, (_, i) => ({
      occurred_at: new Date(now - (i + 1) * 3_600_000).toISOString(),
      task_category: 'Ticket triage',
      task_ref: `BULK-${i + 1}`,
      model: 'claude-haiku-4-5',
      tokens_in: 1000,
      tokens_out: 200,
      outcome: 'success',
    }));
    expect((await api(page, 'POST', `/datasets/${created.body.id}/records`, { records })).status).toBe(201);

    await page.goto(`${CS}/datasets/${created.body.id}`);
    await settled(page);
    await page.getByRole('checkbox', { name: 'Select record BULK-1' }).click();
    await page.getByRole('checkbox', { name: 'Select record BULK-2' }).click();
    const bar = page.getByTestId('bulk-bar');
    await expect(bar).toContainText('2 selected');
    await bar.getByRole('button', { name: 'Set…' }).click();
    await page.getByRole('menuitem', { name: 'Outcome' }).click();
    const dlg = page.getByRole('dialog', { name: 'Set outcome on 2 records' });
    await dlg.getByRole('combobox', { name: 'Outcome' }).click();
    await page.getByRole('option', { name: 'failed' }).click();
    await dlg.getByRole('button', { name: 'Set outcome' }).click();
    await expect(toast(page, 'Updated outcome on 2 records')).toBeVisible();

    await page.goto(`${CS}/datasets/${created.body.id}?outcome=failed`);
    await settled(page);
    await expect(page.getByTestId('records-count')).toContainText('Showing 2 of 5 records');

    // The change is audited.
    const audit = await api<{ items: { action: string; summary: string }[] }>(page, 'GET', `/audit?workspaceId=customer-support&entityType=record`);
    expect(audit.body.items.some((e) => e.action === 'bulk_update' && e.summary.includes('Set outcome to "failed" on 2 records'))).toBeTruthy();

    // "Select all N matching" covers rows that are not loaded yet.
    const big = await agentDataset(page, 'customer-support');
    await page.goto(`${CS}/datasets/${big.id}`);
    await settled(page);
    await page.getByRole('checkbox', { name: 'Select all loaded records' }).click();
    await page.getByRole('button', { name: /^Select all [\d,]+ matching$/ }).click();
    await expect(page.getByTestId('bulk-bar')).toContainText(`All ${big.record_count.toLocaleString('en-US')} records matching selected`);
    await page.getByTestId('bulk-bar').getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByTestId('bulk-bar')).toHaveCount(0);
  });
});

test.describe('Round 2: approvals and setup', () => {
  test('a pending approval request shows on the approver’s Overview, sidebar and Workspaces list', async ({ page }) => {
    await loginAs(page, 'riley');
    await page.goto('/');
    await settled(page);
    await expect(page.getByTestId('approvals-banner')).toContainText('Engineering Productivity v3');
    await page.goto(ENG);
    await settled(page);
    await expect(page.getByRole('link', { name: /ROI model, 1 awaiting approval/ })).toBeVisible();
    await page.goto('/workspaces');
    await settled(page);
    await expect(page.getByRole('row', { name: /Engineering Productivity/ })).toContainText('v3 awaiting approval');
    await page.goto(`${ENG}/model`);
    await settled(page);
    await expect(page.getByTestId('awaiting-banner')).toContainText('Requested by Avery Chen');
    await expect(page.getByTestId('version-v3')).toContainText('Awaiting approval');
  });

  test('a workspace without an admin shows the setup checklist and a Setup chip', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto(CS);
    await settled(page);
    const list = page.getByTestId('setup-checklist');
    await expect(list).toContainText('Add a workspace admin');
    await expect(list).toContainText(/\d of 6 steps done/);
    await page.goto('/workspaces');
    await settled(page);
    await expect(page.getByRole('row', { name: /Customer Support/ }).getByTestId('setup-chip')).toContainText(/Setup \d\/6/);
  });
});

test.describe('Round 2: defect regressions', () => {
  test('viewers get the activity feed without any 403, and no audit-log entry point', async ({ page }) => {
    await loginAs(page, 'morgan');
    await page.goto('/w/hr-service-delivery/activity');
    await settled(page);
    await expect(page.getByTestId('feed-note')).toBeVisible();
    await expect(page.getByTestId('audit-event').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
    // The org audit log route explains instead of fetching (the guard fails the test on any 403).
    await page.goto('/admin/audit');
    await settled(page);
    await expect(page.getByText('The audit log is for organization admins')).toBeVisible();
    // The feed export only contains feed events.
    const csv = await page.request.get('/api/v1/audit/export.csv?workspaceId=hr-service-delivery');
    expect(csv.ok()).toBeTruthy();
    const types = new Set(
      (await csv.text())
        .trim()
        .split('\n')
        .slice(1)
        .map((l) => l.split(',')[4]),
    );
    for (const t of types) expect(['model_version', 'dataset']).toContain(t);
    // Benchmarks: a viewer cannot use a benchmark as a baseline, so the button is hidden.
    await page.goto('/benchmarks');
    await settled(page);
    await expect(page.getByRole('button', { name: 'Use as category baseline' })).toHaveCount(0);
  });

  test('sidebar footer shows the role in the current workspace; meta row shows period counts', async ({ page }) => {
    await loginAs(page, 'jordan');
    await page.goto('/w/hr-service-delivery');
    await settled(page);
    await expect(page.getByRole('button', { name: /Account menu for Jordan Patel/ })).toContainText('Admin · HR Service Delivery');
    await expect(page.getByTestId('period-counts')).toContainText(/In period: [\d,]+ agent runs? · [\d,]+ direct tasks?/);
  });

  test('390px: the upload stepper and org defaults fit the screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, 'avery');
    const ds = await agentDataset(page, 'customer-support');
    await page.goto(`${CS}/datasets/${ds.id}?tab=upload`);
    await settled(page);
    await expect(page.locator('.stepper__item[data-state="current"] .stepper__label')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const stepper = await page.locator('.stepper').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(stepper).toBeLessThanOrEqual(0);

    await page.goto('/admin/defaults');
    await settled(page);
    const del = page.getByRole('button', { name: /^Remove rate / }).first();
    const box = (await del.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const input = (await page.getByRole('textbox', { name: /^Rate for / }).first().boundingBox())!;
    expect(input.width).toBeGreaterThan(200);
  });

  test('1440px: the overview roll-up shows every column without horizontal scrolling', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto('/');
    await settled(page);
    const wrap = page.locator('.only-wide .table-wrap');
    const over = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
    await expect(page.getByRole('columnheader', { name: 'Status' })).toBeInViewport();
  });

  test('1024px: the sidebar collapses to an icon rail with tooltips', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await loginAs(page, 'jordan');
    await page.goto('/w/hr-service-delivery/datasets');
    await settled(page);
    const link = page.locator('.sidebar').getByRole('link', { name: 'Datasets' });
    await expect(link).toHaveClass(/nav-link/);
    await expect(link.locator('span')).toBeHidden();
    expect((await link.boundingBox())!.width).toBeLessThanOrEqual(48);
    await link.hover();
    await expect(page.getByRole('tooltip', { name: 'Datasets' })).toBeVisible();
  });
});
