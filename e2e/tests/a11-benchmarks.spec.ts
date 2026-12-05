import { expect, loginAs, settled, test } from '../fixtures';

test.describe('A11: benchmarks', () => {
  test('renders all four reference sections with source links', async ({ page }) => {
    await loginAs(page, 'morgan');
    await page.goto('/benchmarks');
    await settled(page);
    const sections: [string, RegExp][] = [
      ['Speed-up and automation by channel', /huggingface\.co\/datasets\/Anthropic\/EconomicIndex/],
      ['By occupation', /huggingface\.co\/datasets\/Anthropic\/EconomicIndex/],
      ['Agent session cost by workload', /huggingface\.co\/datasets\/Exgentic\/agent-llm-traces/],
      ['Agent success by human task length', /github\.com\/METR\/eval-analysis-public/],
    ];
    for (const [title, href] of sections) {
      const section = page.locator('section.section', { has: page.getByRole('heading', { name: title, exact: true }) }).last();
      await expect(section.getByRole('heading', { name: title, exact: true })).toBeVisible();
      const link = page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) }).locator('.source a').first();
      await expect(link).toHaveAttribute('href', href);
      await expect(link).toHaveAttribute('target', '_blank');
    }
    await expect(page.getByRole('table', { name: 'Occupation benchmarks' }).getByRole('row')).toHaveCount(12);
    await expect(page.getByRole('table', { name: 'Workload benchmarks' }).getByRole('row')).toHaveCount(7);
  });

  test('"Use as category baseline" pre-fills a draft baseline', async ({ page }) => {
    await loginAs(page, 'sam');
    await page.goto('/benchmarks');
    await settled(page);
    await page.getByRole('button', { name: 'Use as category baseline' }).click();
    const dialog = page.getByRole('dialog', { name: 'Use as category baseline' });
    await expect(dialog.getByLabel('Human-only minutes per task')).toHaveValue('67.8');
    await dialog.getByLabel('Task category').fill('Expense audit');
    await dialog.getByLabel('Human-only minutes per task').fill('30');
    await dialog.getByRole('button', { name: 'Open draft model' }).click();
    await expect(page).toHaveURL(/\/w\/finance-operations\/model\?addBaseline=Expense%20audit&minutes=30/);
    await settled(page);
    await expect(page.getByLabel('Baseline minutes for Expense audit')).toHaveValue('30');
    await expect(page.locator('.page-meta')).toContainText('Unsaved changes');
  });
});
