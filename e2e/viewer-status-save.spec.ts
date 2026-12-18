/*
 * Status changes saved through the Void Manager API (plan step 6).
 * Needs a running API in Sample mode; skipped unless E2E_API=1, e.g.:
 *   API:    dotnet run --project src/VoidManager.Api --launch-profile http   (port 5080)
 *   Viewer: npm run dev, with VITE_API_URL=http://localhost:5080 in .env.local
 *   Test:   E2E_API=1 E2E_BASE_URL=http://localhost:5173/Voidmanager-website/ npx playwright test viewer-status-save
 * Calls the test makes to the API itself go to the API the viewer uses (read from the viewer's own
 * requests); E2E_API_URL overrides it. The sample API keeps changes in memory, so each run starts
 * from what the last one left.
 */
import { test, expect, type Page } from '@playwright/test';

test.skip(process.env.E2E_API !== '1', 'needs the local API (E2E_API=1)');
// The tests share one in-memory API, so they run one after another, each on its own row.
test.describe.configure({ mode: 'serial' });

const PROJECT = 'Sample project – office building';

/** The API the viewer talks to: E2E_API_URL, or else read from the viewer's first projects request. */
let apiUrl = process.env.E2E_API_URL;

async function openProject(page: Page) {
  const projectsRequest = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith('/api/projects'));
  await page.goto('/#/viewer');
  await page.getByTestId('api-connect').click();
  if (!apiUrl) {
    const url = (await projectsRequest).url();
    apiUrl = url.slice(0, url.lastIndexOf('/api/projects'));
  } else {
    projectsRequest.catch(() => {});
  }
  await expect(page.getByTestId('project-select')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('project-select').selectOption({ label: PROJECT });
  await expect(page.locator('.ag-center-cols-container .ag-row').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('source-badge')).toHaveText('Saves status');
}

/** Selects the row at `index` and returns its row index, void id and status. */
async function selectRow(page: Page, index: number) {
  const row = page.locator(`.ag-center-cols-container .ag-row[row-index="${index}"]`);
  await row.locator('.ag-checkbox-input').first().click();
  const rowIndex = String(index);
  const id = await row.getAttribute('row-id');
  // The chip shows a short label; data-status holds the stored value.
  const status = (await row.locator('[col-id="status"] [data-status]').getAttribute('data-status')) ?? '';
  return { rowIndex, id, status };
}

function statusCell(page: Page, rowIndex: string | null) {
  return page.locator(`.ag-center-cols-container .ag-row[row-index="${rowIndex}"] [col-id="status"] [data-status]`);
}

test('a status change is saved through the API and survives a reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await openProject(page);

  const { rowIndex, status } = await selectRow(page, 0);
  const target = status === 'approved' ? 'concept' : 'approved';
  await page.getByTestId('bulk-status-select').selectOption(target);

  await expect(page.getByTestId('status-notice')).toHaveAttribute('data-kind', /ok|warning/);
  await expect(statusCell(page, rowIndex)).toHaveAttribute('data-status', target);
  await expect(page.getByTestId('dirty-status')).toHaveCount(0);

  // A fresh page reads the saved status back from the API.
  await openProject(page);
  await expect(statusCell(page, rowIndex)).toHaveAttribute('data-status', target);
  expect(errors).toHaveLength(0);
});

test('rejecting asks for a reason; cancelling puts the old status back', async ({ page }) => {
  await openProject(page);
  const selected = await selectRow(page, 1);
  const { rowIndex } = selected;
  let { status } = selected;
  if (status === 'rejected') {
    await page.getByTestId('bulk-status-select').selectOption('concept');
    await expect(statusCell(page, rowIndex)).toHaveAttribute('data-status', 'concept');
    status = 'concept';
  }

  await page.getByTestId('bulk-status-select').selectOption('rejected');
  await expect(page.getByTestId('reject-form')).toBeVisible();
  await expect(page.getByTestId('reject-confirm')).toBeDisabled();
  await page.getByTestId('reject-cancel').click();
  await expect(page.getByTestId('reject-form')).toHaveCount(0);
  await expect(statusCell(page, rowIndex)).toHaveAttribute('data-status', status);

  await page.getByTestId('bulk-status-select').selectOption('rejected');
  await page.getByTestId('reject-reason').fill('Clashes with the main beam');
  await page.getByTestId('reject-confirm').click();
  await expect(page.getByTestId('status-notice')).toHaveAttribute('data-kind', /ok|warning/);
  await expect(statusCell(page, rowIndex)).toHaveAttribute('data-status', 'rejected');
});

test('a refused change is rolled back and the server explains why', async ({ page }) => {
  await openProject(page);
  const { rowIndex, id, status } = await selectRow(page, 2);
  // Someone else changes the void after this page loaded it.
  const other = status === 'executed' ? 'concept' : 'executed';
  const res = await page.request.patch(`${apiUrl}/api/voids/${id}/status`, { data: { status: other } });
  expect(res.ok()).toBe(true);

  const target = status === 'approved' ? 'concept' : 'approved';
  await page.getByTestId('bulk-status-select').selectOption(target);
  await expect(page.getByTestId('status-notice')).toHaveAttribute('data-kind', 'error');
  await expect(page.getByTestId('status-notice')).toContainText(`Void ${id}`);
  await expect(statusCell(page, rowIndex)).toHaveAttribute('data-status', status);
});

test('the list offers only the statuses the project role allows', async ({ page }) => {
  // The sample user is project administrator, who may give every status; answer as for a role with fewer.
  await page.route('**/api/projects/*/status-targets', (route) =>
    route.fulfill({ json: ['approved', 'rejected', 'on hold'] }),
  );
  await openProject(page);

  const { rowIndex, status } = await selectRow(page, 3);
  const expected = ['approved', 'rejected'].filter((s) => s !== status);
  const bulk = await page.getByTestId('bulk-status-select').locator('option').allTextContents();
  expect(bulk).toEqual(['Set status for selected…', 'approved', 'rejected']);

  // The Status cell's editor: the current status first, then the allowed others.
  await statusCell(page, rowIndex).dblclick();
  await page.locator(`.ag-row[row-index="${rowIndex}"] [col-id="status"]`).getByRole('combobox').click();
  const items = page.locator('.ag-select-list .ag-list-item');
  await expect(items.first()).toBeVisible();
  expect((await items.allTextContents()).map((t) => t.trim())).toEqual([status, ...expected]);
  await page.keyboard.press('Escape');
});
