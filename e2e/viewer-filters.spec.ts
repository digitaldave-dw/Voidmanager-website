/*
 * Filtering the void list from a column header (the filter icon opens the filter bar's menu).
 * Needs a running API in Sample mode; skipped unless E2E_API=1 (see sampleApi.ts).
 */
import { test, expect } from '@playwright/test';
import { HAS_SAMPLE_API, NEEDS_API, OFFICE_PROJECT, openViewer } from './sampleApi';

test.skip(!HAS_SAMPLE_API, NEEDS_API);

test('the Level header filter narrows the list and marks the column', async ({ page }) => {
  await openViewer(page, OFFICE_PROJECT);
  const rows = page.locator('.ag-center-cols-container .ag-row');
  const before = await rows.count();

  // No per-column filter inputs; the header shows a filter icon instead.
  await expect(page.locator('.ag-floating-filter')).toHaveCount(0);
  const header = page.locator('.ag-header-cell[col-id="level"]');
  await header.hover();
  await page.getByTestId('header-filter-level').click();

  // The filter bar's menu opens for Level, and the click did not sort the column.
  const menu = page.getByTestId('filter-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-label', 'Filter by Level');
  await expect(header).not.toHaveAttribute('aria-sort', /ascending|descending/);

  await menu.locator('input[type="checkbox"]').first().check();
  await page.getByTestId('filter-apply').click();
  await expect(menu).toBeHidden();

  await expect(page.locator('[data-testid="filter-token"][data-field="level"]')).toBeVisible();
  await expect(header.getByTestId('header-filter-dot')).toBeVisible();
  expect(await rows.count()).toBeLessThanOrEqual(before);

  // Clearing the filters removes the token and the dot again.
  await page.getByTestId('clear-filters').click();
  await expect(header.getByTestId('header-filter-dot')).toHaveCount(0);
  await expect(page.locator('[data-testid="filter-token"]')).toHaveCount(0);
});

test('the void list can be docked under the 3D view and back', async ({ page }) => {
  // Every test has its own empty storage, so the list starts in its default place.
  await openViewer(page, OFFICE_PROJECT);

  const workspace = page.getByTestId('workspace');
  await expect(workspace).toHaveAttribute('data-dock', 'side');
  await page.getByTestId('dock-bottom').click();
  await expect(workspace).toHaveAttribute('data-dock', 'bottom');
  await expect(page.getByTestId('dock-bottom')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('split-divider')).toHaveAttribute('aria-orientation', 'horizontal');

  // Under the 3D view the list spans the width, so more columns are shown.
  await expect(page.locator('.ag-header-cell[col-id="assignedTo"]')).toBeVisible();
  // The choice is remembered.
  expect(await page.evaluate(() => localStorage.getItem('vm.listDock'))).toBe('bottom');

  await page.getByTestId('dock-side').click();
  await expect(workspace).toHaveAttribute('data-dock', 'side');
  await expect(page.locator('.ag-header-cell[col-id="assignedTo"]')).toHaveCount(0);
});
