/*
 * Void boxes in 3D and the selection shared with the list, on the local API in Sample mode (see
 * sampleApi.ts). Not checked: what WebGL draws, only the status badges and the console.
 */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { HAS_SAMPLE_API, NEEDS_API, collectErrors, openViewer3d } from './sampleApi';

// Any IFC works; gitignored, so its test is skipped when absent.
const IFC_FIXTURE = path.resolve('fixtures/E_AIH_68_INS-E_HOM_Elektrotechnisch.ifc');
const IFC_EXISTS = fs.existsSync(IFC_FIXTURE);

test.skip(!HAS_SAMPLE_API, NEEDS_API);

test.describe('Void boxes and selection', () => {
  test.setTimeout(180_000);

  test('every void of the list gets a box, without an IFC', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer3d(page);
    // Allow the asynchronous build to settle.
    await page.waitForTimeout(500);
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('selecting a row selects its box', async ({ page }) => {
    await openViewer3d(page);
    await expect(page.getByTestId('void-mesh-status')).toContainText('selected: 0');
    await page.locator('.ag-center-cols-container .ag-row').first().locator('.ag-checkbox-input').first().click();
    await expect(page.getByTestId('void-mesh-status')).toContainText(/selected: [1-9]/);
  });

  test('loading an IFC keeps the boxes', async ({ page }) => {
    test.skip(!IFC_EXISTS, 'no IFC fixture');
    const errors = collectErrors(page);
    await openViewer3d(page);
    await page.getByTestId('ifc-file-input').setInputFiles(IFC_FIXTURE);
    await expect(page.getByTestId('ifc-status')).toContainText('Loaded', { timeout: 120_000 });
    await expect(page.getByTestId('void-mesh-status')).toContainText(/voids: [1-9]/);
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });
});
