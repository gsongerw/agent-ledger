import { api, expect, loginAs, settled, test, toast } from '../fixtures';

const HR = '/w/hr-service-delivery';

test.describe('A8: ROI model governance', () => {
  test('edit a draft with live preview, save, diff, request approval; an admin approves with a note', async ({ page }) => {
    test.setTimeout(120_000);
    await loginAs(page, 'jordan');
    await page.goto(`${HR}/model`);
    await settled(page);

    // Draft v3 (authored by Avery) is selected by default.
    await expect(page.getByTestId('version-v3')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByTestId('version-v3')).toContainText('Draft');
    await expect(page.getByTestId('version-v2')).toContainText('Approved');

    const preview = page.getByTestId('live-preview');
    const delta = preview.getByTestId('preview-delta');
    const before = await delta.innerText();
    const netBefore = await preview.locator('.preview__main').innerText();

    // Live preview updates as you type, before saving, and shows what the unsaved edits change.
    const rate = page.getByRole('textbox', { name: 'Labour rate for Policy question' });
    await rate.fill('140');
    await expect(page.locator('.page-meta')).toContainText('Unsaved changes');
    await expect(delta).not.toHaveText(before);
    await expect(preview.locator('.preview__main')).not.toHaveText(netBefore);
    await expect(preview.getByTestId('preview-edits-delta')).toContainText('from your edits');
    await expect(page.getByTestId('labour-row-Policy question')).toContainText('Override');

    // The diff includes unsaved values.
    await page.getByRole('button', { name: 'Diff vs approved' }).click();
    const unsavedDiff = page.getByRole('dialog', { name: 'v3 (with unsaved edits) vs approved v2' });
    await expect(unsavedDiff.getByRole('row', { name: /Labour rate · Policy question/ })).toContainText('140');
    await unsavedDiff.getByRole('button', { name: 'Close' }).click();

    // Leaving with unsaved edits asks first.
    await page.getByRole('link', { name: 'Datasets' }).first().click();
    const leave = page.getByRole('alertdialog', { name: 'Discard unsaved changes to draft v3?' });
    await expect(leave).toBeVisible();
    await leave.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/\/model/);

    // Approve is blocked while there are unsaved changes.
    await expect(page.getByRole('button', { name: 'Approve v3' })).toBeDisabled();

    // Save draft
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(toast(page, 'Saved draft v3')).toBeVisible();
    await expect(page.locator('.page-meta')).not.toContainText('Unsaved changes');
    await page.reload();
    await settled(page);
    await expect(page.getByRole('textbox', { name: 'Labour rate for Policy question' })).toHaveValue('140');

    // Diff vs approved shows the saved change
    await page.getByRole('button', { name: 'Diff vs approved' }).click();
    const diff = page.getByRole('dialog', { name: 'v3 vs approved v2' });
    const row = diff.getByRole('row', { name: /Labour rate · Policy question/ });
    await expect(row).toContainText('70');
    await expect(row).toContainText('140');
    await diff.getByRole('button', { name: 'Close' }).click();

    // Four-eyes: Jordan edited v3, so Jordan cannot approve it even as workspace admin.
    await expect(page.getByRole('button', { name: 'Approve v3' })).toBeDisabled();
    await expect(page.getByText('You edited this draft, so another admin must approve it.')).toBeVisible();

    // Jordan requests approval from Avery.
    await page.getByRole('button', { name: 'Request approval' }).click();
    const req = page.getByRole('dialog', { name: 'Request approval of draft v3' });
    await req.getByRole('combobox', { name: 'Approver' }).click();
    await page.getByRole('option', { name: /Avery Chen/ }).click();
    await req.getByLabel('Note for the approver').fill('Policy questions now use the senior HR rate.');
    await req.getByRole('button', { name: 'Request approval' }).click();
    await expect(toast(page, 'Requested approval of v3')).toBeVisible();
    await expect(page.getByTestId('awaiting-banner')).toContainText('Policy questions now use the senior HR rate.');
    await expect(page.getByTestId('version-v3')).toContainText('Awaiting approval');

    // Avery sees it on the Overview and approves from the review dialog, which requires a note.
    await loginAs(page, 'avery');
    await page.goto('/');
    await settled(page);
    const banner = page.getByTestId('approvals-banner');
    await expect(banner).toContainText('HR Service Delivery v3');
    await banner.getByRole('link', { name: 'HR Service Delivery v3' }).click();
    const dlg = page.getByRole('dialog', { name: /Approve v3 of the HR Service Delivery ROI model/ });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText('v2 will be superseded');
    await expect(dlg.getByTestId('approve-impact')).toContainText('Net value');
    await expect(dlg.getByRole('row', { name: /Labour rate · Policy question/ })).toBeVisible();
    const approveBtn = dlg.getByRole('button', { name: 'Approve v3' });
    await expect(approveBtn).toBeDisabled();
    await dlg.getByLabel('Approval note').fill('Checked against the HR rate card.');
    await approveBtn.click();
    await expect(toast(page, 'Approved v3')).toBeVisible();
    await expect(page.getByTestId('version-v3')).toContainText('Approved by Avery Chen');
    await expect(page.getByTestId('version-v2')).toContainText('Superseded');

    // Analysis now reflects v3, and the numbers match the preview.
    const previewNet = await page.getByTestId('live-preview').locator('.preview__main').innerText();
    await page.goto(HR);
    await settled(page);
    await expect(page.locator('.page-header')).toContainText('Approved v3 · Base');
    const analysis = await api<{ model_version: { version: number }; analysis: { totals: { net_usd: number } } }>(page, 'GET', '/workspaces/hr-service-delivery/analysis');
    expect(analysis.body.model_version.version).toBe(3);
    expect(`$${Math.round(analysis.body.analysis.totals.net_usd).toLocaleString('en-US')}`).toBe(previewNet);
  });

  test('the author of a draft cannot approve it unless they are an org admin', async ({ page, allowStatus }) => {
    allowStatus(403, '/approve');
    await loginAs(page, 'jordan');
    await page.goto(`${HR}/model`);
    await settled(page);

    // Jordan creates the next draft, so Jordan is its author.
    await page.getByRole('button', { name: /^New draft from v\d/ }).first().click();
    await expect(toast(page, /Created draft v\d+ from v\d+/)).toBeVisible();
    const approveBtn = page.getByRole('button', { name: /^Approve v\d+$/ });
    await expect(approveBtn).toBeDisabled();
    await expect(page.getByText('You created this draft, so another admin must approve it.')).toBeVisible();

    // The server enforces it too.
    const model = await api<{ versions: { id: string; status: string }[] }>(page, 'GET', '/workspaces/hr-service-delivery/model');
    const draft = model.body.versions.find((v) => v.status === 'draft')!;
    const res = await api<{ error: { code: string; message: string } }>(page, 'POST', `/model-versions/${draft.id}/approve`, { note: 'self' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('someone else must approve');

    // An org admin may approve their own draft; here Avery approves Jordan's.
    await loginAs(page, 'avery');
    await page.reload();
    await settled(page);
    await expect(page.getByRole('button', { name: /^Approve v\d+$/ })).toBeEnabled();
  });
});
