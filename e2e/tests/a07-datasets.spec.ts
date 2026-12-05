import { api, expect, loginAs, settled, test, toast, ORIGIN } from '../fixtures';

const FIN = '/w/finance-operations';
const NAME = 'E2E invoice bot export';

const day = (offset: number, hh: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return `${d.toISOString().slice(0, 10)} ${String(hh).padStart(2, '0')}:15`;
};

/** Non-standard headers on purpose; rows 4 and 7 are invalid. */
const CSV = [
  'When,Workflow,Ticket,Bot,LLM,Prompt Tokens,Completion Tokens,Result,Human minutes,Reviewer minutes,Region',
  `${day(-1, 9)},Invoice matching,INV-1,invoice-bot,claude-haiku-4-5,42000,1800,success,18,2,EU`,
  `${day(-2, 10)},Invoice matching,INV-2,invoice-bot,claude-haiku-4-5,39000,1500,success,18,2,EU`,
  `${day(-3, 11)},Expense audit,EXP-3,audit-bot,claude-sonnet-4-5,88000,4200,partial,25,4,US`,
  `${day(-4, 12)},Expense audit,EXP-4,audit-bot,claude-sonnet-4-5,91000,3900,maybe,25,4,US`,
  `${day(-5, 13)},Vendor onboarding,VEN-5,vendor-bot,gpt-5.2,120000,6100,failed,40,6,EU`,
  `${day(-6, 14)},Invoice matching,INV-6,invoice-bot,claude-haiku-4-5,41000,1700,success,18,2,US`,
  `${day(-7, 15)},Invoice matching,INV-7,invoice-bot,claude-haiku-4-5,abc,1600,success,18,2,US`,
  `${day(-8, 16)},Vendor onboarding,VEN-8,vendor-bot,gpt-5.2,118000,5900,success,40,6,EU`,
].join('\n');

test.describe('A7: datasets', () => {
  test('create, upload with mapping, validate, commit, edit, add, delete, export round-trip', async ({ page }) => {
    test.setTimeout(120_000);
    await loginAs(page, 'sam');
    await page.goto(`${FIN}/datasets`);
    await settled(page);

    // Create
    await page.getByRole('button', { name: 'New dataset' }).click();
    const dialog = page.getByRole('dialog', { name: 'New dataset' });
    await dialog.getByLabel('Name').fill(NAME);
    await dialog.getByLabel('Source').fill('Manual export from the invoice bot console');
    await dialog.getByRole('button', { name: 'Create dataset' }).click();
    await expect(page).toHaveURL(/\/datasets\/[0-9a-f-]{36}\?tab=upload/);
    const datasetId = page.url().match(/datasets\/([0-9a-f-]{36})/)![1]!;
    await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible();

    // Upload + auto-suggested mapping
    await page.getByTestId('upload-input').setInputFiles({ name: 'bot-export.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await expect(page.getByText('bot-export.csv · 8 rows · 11 columns')).toBeVisible();
    const expectMapped = async (field: string, column: string) => expect(page.getByRole('combobox', { name: `Column for ${field}` })).toHaveText(column);
    await expectMapped('Occurred at', 'When');
    await expectMapped('Task category', 'Workflow');
    await expectMapped('Task reference', 'Ticket');
    await expectMapped('Actor', 'Bot');
    await expectMapped('Model', 'LLM');
    await expectMapped('Input tokens', 'Prompt Tokens');
    await expectMapped('Output tokens', 'Completion Tokens');
    await expectMapped('Outcome', 'Result');
    await expectMapped('Human baseline (min)', 'Human minutes');
    await expectMapped('Review (min)', 'Reviewer minutes');
    await expect(page.getByText('Kept as extra data: Region')).toBeVisible();

    // Change one mapping by hand and back, to exercise the control.
    await page.getByRole('combobox', { name: 'Column for Actor' }).click();
    await page.getByRole('option', { name: /^Not mapped/ }).click();
    await expectMapped('Actor', 'Not mapped');
    await page.getByRole('combobox', { name: 'Column for Actor' }).click();
    await page.getByRole('option', { name: /^Bot/ }).click();

    // Row-level validation
    await page.getByRole('button', { name: 'Review rows' }).click();
    await expect(page.getByText('2 rows have errors · 6 valid')).toBeVisible();
    await expect(page.locator('tr.row-error')).toHaveCount(2);
    const errors = page.getByRole('table', { name: 'Row errors' });
    await expect(errors.getByRole('row', { name: /^4 Result maybe/ })).toBeVisible();
    await expect(errors.getByRole('row', { name: /^7 Prompt Tokens abc/ })).toBeVisible();

    // Commit
    await page.getByRole('button', { name: 'Import 6 valid rows' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Upload' }).getByText('Imported 6 records')).toBeVisible();
    await page.getByRole('button', { name: 'View records' }).click();
    const rows = page.getByTestId('record-row');
    await expect(rows).toHaveCount(6);
    await expect(rows.first().locator('[data-field="task_ref"]')).toHaveText('INV-1');

    // Inline edit, persisted after reload
    await rows.first().locator('[data-field="actor"]').dblclick();
    await page.getByRole('textbox', { name: 'Actor' }).fill('invoice-bot-v2');
    await page.keyboard.press('Enter');
    await expect(toast(page, 'Saved actor')).toBeVisible();
    await page.reload();
    await settled(page);
    await expect(page.getByTestId('record-row').first().locator('[data-field="actor"]')).toHaveText('invoice-bot-v2');

    // Invalid inline edit is rejected client-side
    await page.getByTestId('record-row').first().locator('[data-field="tokens_in"]').dblclick();
    await page.getByRole('textbox', { name: 'Input tokens' }).fill('-5');
    await page.keyboard.press('Enter');
    await expect(toast(page, 'Value not saved')).toBeVisible();
    await page.keyboard.press('Escape');

    // Add a row
    await page.getByRole('button', { name: 'Add record' }).click();
    const add = page.getByRole('dialog', { name: 'Add record' });
    await add.getByLabel(/^Task category/).fill('Invoice matching');
    await add.getByLabel(/^Task reference/).fill('INV-NEW');
    await add.getByLabel(/^Model/).fill('claude-haiku-4-5');
    await add.getByLabel(/^Input tokens/).fill('40000');
    await add.getByLabel(/^Output tokens/).fill('1500');
    await add.getByLabel(/^Human baseline/).fill('18');
    await add.getByRole('button', { name: 'Add record' }).click();
    await expect(toast(page, 'Added record INV-NEW')).toBeVisible();
    await expect(page.getByTestId('record-row')).toHaveCount(7);

    // Delete a row (with confirm), then check the count
    await page.getByRole('checkbox', { name: 'Select record INV-6' }).click();
    const bulk = page.getByTestId('bulk-bar');
    await expect(bulk).toContainText('1 selected');
    await bulk.getByRole('button', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Delete 1 record?' });
    await expect(confirm).toContainText(NAME);
    await confirm.getByRole('button', { name: 'Delete 1 record' }).click();
    await expect(toast(page, 'Deleted 1 record')).toBeVisible();
    await expect(page.getByTestId('record-row')).toHaveCount(6);
    await expect(page.getByRole('checkbox', { name: 'Select record INV-6' })).toHaveCount(0);

    // Export CSV round-trips: re-importing the export (replace) yields the same export.
    const exportRes = await page.request.get(`/api/v1/datasets/${datasetId}/export.csv`);
    expect(exportRes.ok()).toBeTruthy();
    const exported = await exportRes.text();
    const lines = exported.trim().split('\n');
    // Every column, including the unmapped "Region" kept as extra data.
    expect(lines[0]).toBe('occurred_at,task_category,task_ref,actor,model,tokens_in,tokens_out,tokens_cached,duration_minutes,outcome,human_baseline_minutes,review_minutes,Region');
    expect(lines).toHaveLength(7);
    expect(exported).toContain('invoice-bot-v2');
    expect(exported).toContain('INV-NEW');
    expect(exported).not.toContain('INV-6');

    const preview = await page.request.post(`/api/v1/datasets/${datasetId}/upload/preview`, {
      multipart: { file: { name: 'roundtrip.csv', mimeType: 'text/csv', buffer: Buffer.from(exported) } },
      headers: { origin: ORIGIN },
    });
    expect(preview.ok()).toBeTruthy();
    const p = (await preview.json()) as { upload_id: string; mapping: Record<string, string | null>; validation: { error_count: number } };
    expect(p.validation.error_count).toBe(0);
    const commit = await api<{ inserted: number; replaced: number; rejected_count: number }>(page, 'POST', `/datasets/${datasetId}/upload/commit`, {
      upload_id: p.upload_id,
      mapping: p.mapping,
      mode: 'replace',
    });
    expect(commit.body).toMatchObject({ inserted: 6, replaced: 6, rejected_count: 0 });
    const again = await (await page.request.get(`/api/v1/datasets/${datasetId}/export.csv`)).text();
    expect(again).toBe(exported);
  });
});
