import type { Page } from '@playwright/test';
import { expect, loginAs, settled, test } from '../fixtures';

/**
 * A10: the mutations made through the UI in a07–a09 appear in Activity with
 * actor, summary and an expandable before/after diff. Runs after those specs
 * (the suite is serial, one worker, files in name order).
 */
function event(page: Page, summary: string | RegExp) {
  return page.getByTestId('audit-event').filter({ hasText: summary }).first();
}

async function expectEvent(page: Page, actor: string, summary: string | RegExp) {
  const e = event(page, summary);
  await expect(e, String(summary)).toBeVisible();
  await expect(e.locator('.event__actor')).toHaveText(actor);
  return e;
}

test.describe('A10: activity log', () => {
  test('dataset mutations (A7) appear with actor, summary and diff', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto('/w/finance-operations/activity');
    await settled(page);
    const ds = '"E2E invoice bot export"';
    await expectEvent(page, 'Sam Rivera', `Created dataset ${ds} (agent runs)`);
    await expectEvent(page, 'Sam Rivera', `Uploaded 6 records to ${ds} from bot-export.csv (append); 2 rows rejected`);
    await expectEvent(page, 'Sam Rivera', `Added record Invoice matching (INV-NEW) to ${ds}`);
    await expectEvent(page, 'Sam Rivera', `Deleted 1 record from ${ds}`);
    await expectEvent(page, 'Sam Rivera', `Uploaded 6 records to ${ds} from roundtrip.csv (replace, replaced 6)`);
    const edit = await expectEvent(page, 'Sam Rivera', `Edited actor on record Invoice matching (INV-1) in ${ds}`);

    // Expand: before/after diff
    await edit.getByRole('button').click();
    const diff = edit.getByRole('table', { name: 'Changes' });
    await expect(diff.getByRole('row', { name: /actor/ })).toContainText('invoice-bot');
    await expect(diff.getByRole('row', { name: /actor/ })).toContainText('invoice-bot-v2');
  });

  test('model and member mutations (A8, A9) appear with actor, summary and diff', async ({ page }) => {
    await loginAs(page, 'jordan');
    await page.goto('/w/hr-service-delivery/activity');
    await settled(page);
    const save = await expectEvent(page, 'Jordan Patel', /Edited draft v3: labour_rates\.Policy question/);
    await expectEvent(page, 'Jordan Patel', 'Requested approval of draft v3 from Avery Chen');
    const approval = await expectEvent(page, 'Avery Chen', 'Approved v3 of the HR Service Delivery ROI model (supersedes v2)');
    await expectEvent(page, 'Avery Chen', 'v2 superseded by v3');
    await expectEvent(page, 'Jordan Patel', 'Added Riley Brooks to HR Service Delivery as editor');
    await expectEvent(page, 'Jordan Patel', 'Removed Riley Brooks from HR Service Delivery');
    const role = await expectEvent(page, 'Jordan Patel', "Changed Riley Brooks's role in HR Service Delivery from editor to viewer");

    await save.getByRole('button').click();
    await expect(save.getByRole('row', { name: /labour_rates\.Policy question/ })).toContainText('140');
    await approval.getByRole('button').click();
    await expect(approval).toContainText('Checked against the HR rate card.');

    await role.getByRole('button').click();
    const roleRow = role.getByRole('row', { name: /^role/ });
    await expect(roleRow).toContainText('editor');
    await expect(roleRow).toContainText('viewer');

    // Filter by entity type
    await page.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Membership' }).click();
    await settled(page);
    const events = page.getByTestId('audit-event');
    await expect(events.first()).toBeVisible();
    for (const text of await events.locator('.event__tags').allInnerTexts()) expect(text).toContain('Membership');
  });

  test('org admins see every workspace in the audit log; editors get the activity feed only', async ({ page }) => {
    await loginAs(page, 'avery');
    await page.goto('/admin/audit');
    await settled(page);
    await expect(event(page, 'Created dataset "E2E invoice bot export"')).toContainText('Finance Operations');
    await expect(event(page, 'Added Riley Brooks to HR Service Delivery')).toContainText('HR Service Delivery');

    // Sam is an editor in Finance: the feed shows dataset and model events, never member or record edits.
    await loginAs(page, 'sam');
    await page.goto('/w/finance-operations/activity');
    await settled(page);
    await expect(page.getByTestId('feed-note')).toBeVisible();
    await expect(event(page, 'Created dataset "E2E invoice bot export"')).toBeVisible();
    await expect(page.getByTestId('audit-event').filter({ hasText: 'Edited actor on record' })).toHaveCount(0);
    for (const text of await page.getByTestId('audit-event').locator('.event__tags').allInnerTexts()) expect(text).toMatch(/Dataset|Model version/);
  });
});
