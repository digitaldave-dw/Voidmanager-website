/*
 * The viewer page's layout and 3D tools: top bar, divider, project switch, zoom, model browser. The layout
 * tests need nothing; the others the local API in Sample mode (see sampleApi.ts) and one a local IFC.
 */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { HAS_SAMPLE_API, NEEDS_API, OFFICE_PROJECT, collectErrors, openViewer3d } from './sampleApi';

// Any IFC works; gitignored, so its test is skipped when absent.
const IFC_FIXTURE = path.resolve('fixtures/E_AIH_68_INS-E_HOM_Elektrotechnisch.ifc');
const IFC_EXISTS = fs.existsSync(IFC_FIXTURE);

// ---------------------------------------------------------------------------
// M8 — layout (no fixtures needed)
// ---------------------------------------------------------------------------

test.describe('M8 — slim merged bar + layout', () => {
  test('global nav is hidden on /viewer; slim bar carries Home/Viewer', async ({ page }) => {
    await page.goto('/#/viewer');
    // The global <header class="app-nav"> must not render on the viewer route.
    await expect(page.locator('header.app-nav')).toHaveCount(0);
    // The slim bar's nav links are present even before the API has answered.
    await expect(page.getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Viewer' })).toBeVisible();
  });

  test('home route renders the marketing header (not the old global nav)', async ({ page }) => {
    await page.goto('/#/');
    // The old global app-nav is gone; Home owns its own marketing header.
    await expect(page.locator('header.app-nav')).toHaveCount(0);
    await expect(page.locator('header.site-header')).toHaveCount(1);
    // The header carries a Viewer link to the existing route.
    await expect(page.getByRole('link', { name: 'Viewer', exact: true })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// With the voids of the sample API
// ---------------------------------------------------------------------------

test.describe('Viewer tools', () => {
  test.skip(!HAS_SAMPLE_API, NEEDS_API);
  test.setTimeout(120_000);

  test('M8 — divider resizes the split; canvas stays non-zero', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer3d(page);

    const divider = page.getByTestId('split-divider');
    await expect(divider).toBeVisible();
    const box = await divider.boundingBox();
    expect(box).not.toBeNull();

    // The list is beside the 3D view: drag the divider 80px to the left.
    const x = box!.x + box!.width / 2;
    const y = box!.y + box!.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 80, y, { steps: 6 });
    await page.mouse.up();
    expect((await divider.boundingBox())!.x).toBeLessThan(box!.x - 40);

    const canvas = page.locator('canvas').first();
    const cbox = await canvas.boundingBox();
    expect(cbox!.width).toBeGreaterThan(0);
    expect(cbox!.height).toBeGreaterThan(0);
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('M9 — switching project rebuilds void meshes without errors', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer3d(page);

    const select = page.getByTestId('project-select');
    await select.selectOption({ label: OFFICE_PROJECT });
    // Meshes rebuild for the project; the badge must still report a void count.
    await expect(page.getByTestId('void-mesh-status')).toBeVisible();
    // And to another project: there is no "All projects", which mixed the voids of different projects.
    const names = await select.locator('option').allTextContents();
    expect(names).not.toContain('All projects');
    const other = names.find((n) => n !== OFFICE_PROJECT);
    if (other !== undefined) await select.selectOption({ label: other });
    await expect(page.getByTestId('void-mesh-status')).toBeVisible();
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('M12 — Zoom to is gated by selection; Zoom to Fit always works', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer3d(page);

    // No selection yet → Zoom to disabled.
    await expect(page.getByTestId('zoom-to-selection')).toBeDisabled();

    // Zoom to Fit works with no selection.
    await page.getByTestId('zoom-to-fit').click();

    // Select a grid row → Zoom to becomes enabled → click it.
    await page.waitForFunction(() => document.querySelectorAll('.ag-row').length > 0, {
      timeout: 20_000,
    });
    await page.locator('.ag-row').first().locator('.ag-checkbox-input').first().click();
    await expect(page.getByTestId('zoom-to-selection')).toBeEnabled();
    await page.getByTestId('zoom-to-selection').click();

    const canvas = page.locator('canvas').first();
    const cbox = await canvas.boundingBox();
    expect(cbox!.width).toBeGreaterThan(0);
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('M13/M11 — model browser node selects an IFC element (store-routed)', async ({ page }) => {
    test.skip(!IFC_EXISTS, 'no IFC fixture');
    const errors = collectErrors(page);
    await openViewer3d(page);

    // Load the IFC so the spatial structure exists.
    await page.getByTestId('ifc-file-input').setInputFiles(IFC_FIXTURE);
    await expect(page.getByTestId('ifc-status')).toContainText('Loaded', { timeout: 120_000 });

    // Browser panel is always visible — no toggle needed.
    await expect(page.getByTestId('model-browser')).toBeVisible();
    await expect(page.getByTestId('model-browser-node').first()).toBeVisible({ timeout: 20_000 });

    // Issue #1: at least one selectable node shows a real element Name (not "#id").
    const named = page
      .locator('[data-testid="model-browser-node"][data-selectable="true"]')
      .filter({ hasNotText: /^#\d+$/ });
    await expect(named.first()).toBeVisible({ timeout: 20_000 });

    // Click a selectable item node → selects the IFC element via the store.
    const itemNode = page.locator('[data-testid="model-browser-node"][data-selectable="true"]').first();
    await expect(itemNode).toBeVisible({ timeout: 20_000 });
    await itemNode.click();

    // selection-status should report at least one element selected (e:>=1).
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="selection-status"]');
        const m = el?.textContent?.match(/e:(\d+)/);
        return m ? parseInt(m[1], 10) >= 1 : false;
      },
      { timeout: 10_000 },
    );
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('M10 — clicking the 3D canvas does not throw', async ({ page }) => {
    const errors = collectErrors(page);
    await openViewer3d(page);
    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.waitForTimeout(300);
    expect(errors, `Console errors:\n${errors.join('\n')}`).toHaveLength(0);
  });
});
