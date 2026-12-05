import { api, expect, loginAs, settled, test, toast } from '../fixtures';

const HR = '/w/hr-service-delivery';

test.describe('A9: workspace members', () => {
  test('workspace admin adds a member as editor, changes the role, then removes them', async ({ page }) => {
    await loginAs(page, 'jordan');
    await page.goto(`${HR}/members`);
    await settled(page);
    const table = page.getByRole('table', { name: 'Workspace members' });
    await expect(table.getByRole('row', { name: /Riley Brooks/ })).toHaveCount(0);

    // The person picker searches existing users; typing an unknown email offers an invite instead.
    const person = page.getByRole('combobox', { name: 'Person' });
    await person.fill('nobody-yet@example.com');
    await expect(page.getByRole('option', { name: 'Invite nobody-yet@example.com' })).toBeVisible();
    await person.fill('Riley');
    await page.getByRole('option', { name: /Riley Brooks/ }).click();
    await expect(person).toHaveValue('Riley Brooks');
    await page.getByRole('combobox', { name: 'Role', exact: true }).click();
    await page.getByRole('option', { name: 'Editor' }).click();
    await page.getByRole('button', { name: 'Add member' }).click();
    await expect(toast(page, 'Added Riley Brooks to HR Service Delivery as editor')).toBeVisible();
    const riley = table.getByRole('row', { name: /Riley Brooks/ });
    await expect(riley.getByRole('combobox', { name: 'Role for Riley Brooks' })).toHaveText('Editor');

    // Change role
    await riley.getByRole('combobox', { name: 'Role for Riley Brooks' }).click();
    await page.getByRole('option', { name: 'Viewer' }).click();
    await expect(toast(page, 'Riley Brooks is now viewer')).toBeVisible();
    await page.reload();
    await settled(page);
    await expect(table.getByRole('row', { name: /Riley Brooks/ }).getByRole('combobox', { name: 'Role for Riley Brooks' })).toHaveText('Viewer');

    // Remove (with confirmation naming the person)
    await table.getByRole('button', { name: 'Remove Riley Brooks' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Remove Riley Brooks from HR Service Delivery?' });
    await confirm.getByRole('button', { name: 'Remove member' }).click();
    await expect(toast(page, 'Removed Riley Brooks from HR Service Delivery')).toBeVisible();
    await expect(table.getByRole('row', { name: /Riley Brooks/ })).toHaveCount(0);
  });

  test('the last admin cannot be demoted or removed', async ({ page }) => {
    await loginAs(page, 'jordan');
    await page.goto(`${HR}/members`);
    await settled(page);
    const me = page.getByRole('table', { name: 'Workspace members' }).getByRole('row', { name: /Jordan Patel/ });
    await expect(me).toContainText('Last admin');
    await expect(me.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  });

  test('non-admins cannot manage members, in the UI or through the API', async ({ page, allowStatus }) => {
    allowStatus(403, '/members');
    // Sam is an editor in Finance: no add form, no role selects, no remove buttons.
    await loginAs(page, 'sam');
    await page.goto('/w/finance-operations/members');
    await settled(page);
    await expect(page.getByText('Only workspace admins can add, remove or change members.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add member' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: /^Role for/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(0);

    const members = await api<{ items: { user_id: string; name: string }[] }>(page, 'GET', '/workspaces/finance-operations/members');
    const morgan = members.body.items.find((m) => m.name === 'Morgan Lee')!;
    expect((await api(page, 'POST', '/workspaces/finance-operations/members', { email: 'riley.brooks@example.com', role: 'editor' })).status).toBe(403);
    expect((await api(page, 'PATCH', `/workspaces/finance-operations/members/${morgan.user_id}`, { role: 'editor' })).status).toBe(403);
    expect((await api(page, 'DELETE', `/workspaces/finance-operations/members/${morgan.user_id}`)).status).toBe(403);
  });
});
