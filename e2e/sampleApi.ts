/*
 * Opens the viewer on the local API in Sample mode, where the caller is the sample demo user. Specs that
 * need it skip themselves unless E2E_API=1:
 *   API:    dotnet run --project src/VoidManager.Api --launch-profile http   (port 5080)
 *   Viewer: npm run dev, with VITE_API_URL=http://localhost:5080 in .env.local
 *   Test:   E2E_API=1 npx playwright test
 */
import { expect, type Page } from '@playwright/test';

export const HAS_SAMPLE_API = process.env.E2E_API === '1';
export const NEEDS_API = 'needs the local API (E2E_API=1)';

export const OFFICE_PROJECT = 'Sample project – office building';

/** Collects console errors and uncaught exceptions from now on. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** The viewer connects by itself; waits for the void list, of one project or of all of them. */
export async function openViewer(page: Page, project?: string): Promise<void> {
  await page.goto('/#/viewer');
  await expect(page.getByTestId('project-select')).toBeVisible({ timeout: 60_000 });
  if (project !== undefined) await page.getByTestId('project-select').selectOption({ label: project });
  await expect(page.locator('.ag-center-cols-container .ag-row').first()).toBeVisible({ timeout: 30_000 });
}

/** openViewer, and then the 3D world with the void boxes in it. */
export async function openViewer3d(page: Page): Promise<void> {
  await openViewer(page);
  await expect(page.getByTestId('ifc-status')).toContainText('Ready', { timeout: 60_000 });
  await expect(page.getByTestId('void-mesh-status')).toContainText(/voids: [1-9]/, { timeout: 30_000 });
}
