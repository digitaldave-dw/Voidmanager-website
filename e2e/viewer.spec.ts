/*
 * The void list on the local API in Sample mode (see sampleApi.ts).
 */
import { test, expect } from '@playwright/test';
import { HAS_SAMPLE_API, NEEDS_API, collectErrors, openViewer } from './sampleApi';

test.skip(!HAS_SAMPLE_API, NEEDS_API);

test.describe('Viewer — void datagrid', () => {
  test('the list shows the voids of all projects at first', async ({ page }) => {
    await openViewer(page);

    const rows = page.locator('.ag-center-cols-container .ag-row');
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
  });

  test('all visible status values are within APPROVAL_STATUSES', async ({ page }) => {
    await openViewer(page);

    const VALID_STATUSES = [
      'concept',
      'open for review',
      'approved',
      'rejected',
      'released for execution',
      'executed',
    ];

    // Scope to data rows only (inside ag-center-cols-container, not the header).
    // The chip shows a short label; data-status holds the stored value.
    const statusCells = page.locator('.ag-center-cols-container [col-id="status"] [data-status]');
    const cellCount = await statusCells.count();
    expect(cellCount).toBeGreaterThan(0);

    for (let i = 0; i < cellCount; i++) {
      const text = (await statusCells.nth(i).getAttribute('data-status')) ?? '';
      if (text !== '') {
        expect(VALID_STATUSES, `Unexpected status: "${text}"`).toContain(text);
      }
    }
  });

  test('a status chip in the filter bar reduces rows', async ({ page }) => {
    await openViewer(page);

    const allRows = page.locator('.ag-center-cols-container .ag-row');
    const totalBefore = await allRows.count();
    expect(totalBefore).toBeGreaterThan(0);

    // The grid has no per-column filter inputs any more; filtering lives in the filter bar.
    await expect(page.locator('.ag-floating-filter')).toHaveCount(0);
    await page.getByTestId('status-filter-approved').click();
    await expect(page.getByTestId('status-filter-approved')).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400);

    const totalAfter = await allRows.count();
    // Either rows are reduced, or (if all happen to be 'approved') same count.
    expect(totalAfter).toBeLessThanOrEqual(totalBefore);
    await expect(page.locator('[col-id="status"] [data-testid="header-filter-dot"]')).toBeVisible();
  });

  test('clicking a column header sorts the grid', async ({ page }) => {
    await openViewer(page);

    // Click the Status column header (role=columnheader, not the floating filter row).
    const statusHeader = page.locator('[role="columnheader"][col-id="status"]');
    await statusHeader.click();
    await page.waitForTimeout(300);

    // Expect an aria-sort attribute set to ascending or descending.
    const ariaSort = await statusHeader.getAttribute('aria-sort');
    expect(ariaSort).toBeTruthy();
    expect(['ascending', 'descending']).toContain(ariaSort);
  });

  test('column chooser can hide and re-show a column', async ({ page }) => {
    await openViewer(page);

    // Verify Host column is visible initially.
    const hostCells = page.locator('[col-id="host"]');
    await expect(hostCells.first()).toBeVisible();

    // Open column chooser.
    const chooserBtn = page.getByRole('button', { name: /columns/i });
    await chooserBtn.click();

    // Uncheck "Host".
    const hostCheckbox = page.getByRole('dialog', { name: /column chooser/i }).getByRole('checkbox', { name: /^host$/i });
    await hostCheckbox.uncheck();
    await page.waitForTimeout(300);

    // Host column should be hidden — cells should not be present.
    await expect(page.locator('[col-id="host"]')).toHaveCount(0);

    // Re-check Host.
    await hostCheckbox.check();
    await page.waitForTimeout(300);

    // Host column should be visible again.
    await expect(page.locator('[col-id="host"]').first()).toBeVisible();

    // Close chooser.
    await page.getByRole('button', { name: /close column chooser/i }).click();
  });

  test('zero console errors during the full flow', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer(page);

    // Interact: open chooser, sort, filter — then check no errors.
    const chooserBtn = page.getByRole('button', { name: /columns/i });
    await chooserBtn.click();
    await page.getByRole('button', { name: /close column chooser/i }).click();

    // Click a header to sort.
    await page.locator('[role="columnheader"][col-id="status"]').click();
    await page.waitForTimeout(200);

    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('multi-row selection works (checkbox click)', async ({ page }) => {
    await openViewer(page);

    // Click the checkbox in the first data row to select it.
    const firstRowCheckbox = page.locator('.ag-center-cols-container .ag-row').first()
      .locator('.ag-selection-checkbox');
    await firstRowCheckbox.click();
    await page.waitForTimeout(300);

    // At least one row should now have the selected class.
    const selectedRows = page.locator('.ag-row-selected');
    const selectedCount = await selectedRows.count();
    expect(selectedCount).toBeGreaterThan(0);
  });
});
