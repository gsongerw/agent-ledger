import { api, expect, loginAs, PERSONAS, settled, test } from '../fixtures';

const NAMES = ['Avery Chen', 'Jordan Patel', 'Sam Rivera', 'Morgan Lee', 'Riley Brooks'];

test.describe('A4: dev login and role enforcement', () => {
  for (const name of NAMES) {
    test(`signs in through the persona picker as ${name}`, async ({ page }) => {
      await page.goto('/login');
      await page.getByRole('button', { name: `Sign in as ${name}` }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
      await expect(page.locator('.sidebar__foot')).toContainText(name);
      await settled(page);
    });
  }

  test('redirects anonymous visitors to the login page and back after sign-in', async ({ page }) => {
    await page.goto('/benchmarks');
    await expect(page).toHaveURL(/\/login\?next=%2Fbenchmarks/);
    await page.getByRole('button', { name: 'Sign in as Morgan Lee' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Benchmarks' })).toBeVisible();
  });

  test('viewer sees no edit controls', async ({ page }) => {
    await loginAs(page, 'morgan');
    await page.goto('/w/hr-service-delivery/datasets');
    await settled(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Datasets' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New dataset' })).toHaveCount(0);

    await page.getByRole('row', { name: /Open dataset HR Service Delivery agent runs/ }).click();
    await settled(page);
    await expect(page.getByRole('tab', { name: /Records/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Upload' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Settings' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add record' })).toHaveCount(0);

    await page.goto('/w/hr-service-delivery/model');
    await settled(page);
    await expect(page.getByRole('heading', { level: 1, name: 'ROI model' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Approve v/ })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Labour rate for Default (all other categories)' })).toBeDisabled();

    await page.goto('/w/hr-service-delivery/members');
    await settled(page);
    await expect(page.getByRole('button', { name: 'Add member' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  });

  test('server returns 403 for a viewer on every kind of edit', async ({ page }) => {
    await loginAs(page, 'morgan');
    const ds = await api<{ items: { id: string; kind: string }[] }>(page, 'GET', '/workspaces/hr-service-delivery/datasets');
    const datasetId = ds.body.items[0]!.id;
    const records = await api<{ items: { id: string }[] }>(page, 'GET', `/datasets/${datasetId}/records?limit=1`);
    const model = await api<{ versions: { id: string; status: string }[] }>(page, 'GET', '/workspaces/hr-service-delivery/model');
    const draft = model.body.versions.find((v) => v.status === 'draft')!;
    const users = await api<{ items: { id: string; email: string }[] }>(page, 'GET', '/auth/dev-users');
    const jordan = users.body.items.find((u) => u.email === PERSONAS.jordan)!;

    const attempts: [string, 'POST' | 'PATCH' | 'DELETE' | 'PUT', string, unknown?][] = [
      ['create dataset', 'POST', '/workspaces/hr-service-delivery/datasets', { name: 'Nope', kind: 'agent_runs' }],
      ['rename dataset', 'PATCH', `/datasets/${datasetId}`, { name: 'Nope' }],
      ['archive dataset', 'DELETE', `/datasets/${datasetId}`],
      ['edit record', 'PATCH', `/records/${records.body.items[0]!.id}`, { actor: 'x' }],
      ['delete record', 'DELETE', `/records/${records.body.items[0]!.id}`],
      ['edit model draft', 'PATCH', `/model-versions/${draft.id}`, { notes: 'x' }],
      ['approve model', 'POST', `/model-versions/${draft.id}/approve`, {}],
      ['create scenario', 'POST', '/workspaces/hr-service-delivery/model/scenarios', { name: 'x', overrides: {} }],
      ['add member', 'POST', '/workspaces/hr-service-delivery/members', { email: 'someone@example.com', role: 'viewer' }],
      ['change member role', 'PATCH', `/workspaces/hr-service-delivery/members/${jordan.id}`, { role: 'viewer' }],
      ['publish org defaults', 'PUT', '/org/defaults', { labour_rates: [{ key: 'default', loaded_hourly_usd: 1 }], token_prices: [] }],
    ];
    for (const [what, method, path, body] of attempts) {
      const res = await api<{ error: { code: string } }>(page, method, path, body);
      expect(res.status, what).toBe(403);
      expect(res.body.error.code, what).toBe('forbidden');
    }
  });
});
