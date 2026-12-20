/*
 * The 3D view in the viewer page, with the voids of the local API in Sample mode (see sampleApi.ts) and a
 * local IFC. WebGL runs on SwiftShader in headless Chromium: no pixel checks, only the DOM, the status
 * badge and the console.
 */
import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { HAS_SAMPLE_API, NEEDS_API, collectErrors, openViewer } from './sampleApi';

// Any IFC works; gitignored, so its test is skipped when absent.
const IFC_FIXTURE = path.resolve('fixtures/E_AIH_68_INS-E_HOM_Elektrotechnisch.ifc');
const IFC_EXISTS = fs.existsSync(IFC_FIXTURE);

test.skip(!HAS_SAMPLE_API, NEEDS_API);

/**
 * Load an IFC file into the 3D viewer via the file input.
 * Waits for the status to change to "Loaded N elements".
 */
async function loadIfc(page: Page): Promise<void> {
  const ifcInput = page.getByTestId('ifc-file-input');
  await expect(ifcInput).toBeAttached({ timeout: 10_000 });
  await ifcInput.setInputFiles(IFC_FIXTURE);

  // Wait until status shows "Loaded N elements" — generous timeout for large model
  await expect(page.getByTestId('ifc-status')).toContainText('Loaded', { timeout: 120_000 });
}

test.describe('3D Viewer — IFC loading (M2 Stage A)', () => {
  // Each test in this suite gets its own generous timeout.
  // OBC world init + IFC parsing take significant time in headless Chromium.
  test.setTimeout(180_000);

  test('ThreeDViewer mounts and shows status badge with the voids', async ({ page }) => {
    await openViewer(page);

    const statusBadge = page.getByTestId('ifc-status');
    await expect(statusBadge).toBeVisible();
    // Should show either "Ready" or "Initializing" while setting up
    const text = await statusBadge.textContent();
    expect(text).toBeTruthy();
  });

  test('ifc-file-input is present and reachable', async ({ page }) => {
    await openViewer(page);

    const ifcInput = page.getByTestId('ifc-file-input');
    // Input is intentionally hidden (display:none) — the "Load IFC" button triggers it.
    // setInputFiles() works on hidden inputs; we assert attached, not visible.
    await expect(ifcInput).toBeAttached({ timeout: 10_000 });
    await expect(ifcInput).toHaveAttribute('accept', '.ifc');
  });

  test('canvas is present with non-zero dimensions with the voids', async ({ page }) => {
    await openViewer(page);

    // Wait for "ready" state (world initialized)
    await expect(page.getByTestId('ifc-status')).toContainText('Ready', { timeout: 30_000 });

    // A <canvas> element should exist inside the 3D pane
    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible({ timeout: 10_000 });

    // Canvas dimensions should be non-zero
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);
  });

  test('loading fixture IFC reports > 0 elements', async ({ page }) => {
    test.skip(!IFC_EXISTS, 'no IFC fixture');
    const errors = collectErrors(page);
    await openViewer(page);

    // Wait for the viewer to initialise
    await expect(page.getByTestId('ifc-status')).toContainText('Ready', { timeout: 30_000 });

    // Load the IFC
    await loadIfc(page);

    // Status should report element count > 0
    const statusText = await page.getByTestId('ifc-status').textContent();
    expect(statusText).toMatch(/Loaded \d+ elements/);

    // Extract and assert count > 0
    const match = statusText?.match(/Loaded (\d+) elements/);
    expect(match).not.toBeNull();
    const count = parseInt(match![1], 10);
    expect(count).toBeGreaterThan(0);

    // Verify canvas still present
    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box!.width).toBeGreaterThan(0);

    // No console errors during entire flow
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('zero console errors while the viewer starts', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer(page);

    // Wait for viewer to be ready
    await expect(page.getByTestId('ifc-status')).toContainText('Ready', { timeout: 30_000 });

    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });
});
