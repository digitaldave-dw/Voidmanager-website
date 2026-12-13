/*
 * Comments on voids through the Void Manager API (plan step 7). Needs the local API in Sample mode;
 * skipped unless E2E_API=1. See viewer-status-save.spec.ts for how to start the API and the viewer.
 * The sample API has comments on void 1002, and on 1007, which was merged into 1006.
 */
import { test, expect, type Page } from '@playwright/test';

test.skip(process.env.E2E_API !== '1', 'needs the local API (E2E_API=1)');
test.describe.configure({ mode: 'serial' });

async function openOfficeProject(page: Page) {
  await page.goto('/#/viewer');
  await page.getByTestId('api-connect').click();
  await expect(page.getByTestId('project-select')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('project-select').selectOption({ label: 'Sample project – office building' });
  await expect(page.locator('.ag-center-cols-container .ag-row').first()).toBeVisible({ timeout: 30_000 });
}

async function selectVoid(page: Page, id: number) {
  const checkbox = page.locator(`.ag-center-cols-container .ag-row[row-id="${id}"] .ag-checkbox-input`).first();
  // The last row of a short grid sits under ag-grid's horizontal scrollbar, which takes the
  // pointer; send the click to the checkbox itself.
  await checkbox.dispatchEvent('click');
  await expect(checkbox).toBeChecked();
}

test('the thread of the selected void shows Revit and web comments, oldest first', async ({ page }) => {
  await openOfficeProject(page);
  await expect(page.getByTestId('comment-hint')).toHaveText('Select a void to see its comments.');

  await selectVoid(page, 1002);
  const items = page.getByTestId('comment-item');
  await expect(items.first()).toContainText('modeler@example.com');
  await expect(items.first()).toContainText('Revit');
  await expect(items.nth(1)).toContainText('Demo user');
});

test('the list marks voids with new comments, and opening the thread clears the mark', async ({ page }) => {
  await openOfficeProject(page);
  const marker = (id: number) => page.locator(`.ag-row[row-id="${id}"] [data-testid="comment-marker"]`).first();

  // 1002: a Revit question that the demo user answered, so nothing is new there.
  await expect(marker(1002)).toHaveAttribute('data-new', '0');
  await expect(marker(1002)).toHaveText('2');

  // 1006 shows the comment on 1007, merged into it; once its thread has been shown nothing is new.
  await selectVoid(page, 1006);
  await expect(page.getByTestId('comment-item').first()).toBeVisible();
  await expect(marker(1006)).toHaveAttribute('data-new', '0');

  await page.getByTestId('new-comments-filter').click();
  await expect(page.getByTestId('new-comments-filter')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ag-center-cols-container .ag-row[row-id="1006"]')).toHaveCount(0);
  await expect(page.locator('.ag-center-cols-container .ag-row[row-id="1002"]')).toHaveCount(0);
});

test('a comment is added and stays after a reload', async ({ page }) => {
  await openOfficeProject(page);
  await selectVoid(page, 1001);
  await expect(page.getByTestId('comment-input')).toBeVisible();
  const text = `Please check the duct size ${Date.now()}`;

  await page.getByTestId('comment-input').fill(text);
  await page.getByTestId('comment-submit').click();
  await expect(page.getByTestId('comment-item').last()).toContainText(text);
  await expect(page.getByTestId('comment-input')).toHaveValue('');

  await openOfficeProject(page);
  await selectVoid(page, 1001);
  await expect(page.getByTestId('comment-item').last()).toContainText(text);
});

test('a comment on a merged void shows in the thread of the void it was merged into', async ({ page }) => {
  await openOfficeProject(page);
  await selectVoid(page, 1006);
  await expect(page.getByTestId('comment-item').filter({ hasText: 'On void 1007' })).toBeVisible();
});
