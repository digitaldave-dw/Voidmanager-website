/*
 * Organization page (plan step 5) against the local API in Sample mode, where the caller is the sample
 * demo user, owner of "Sample company". Skipped unless E2E_API=1; see sampleApi.ts for how to
 * start the API and the viewer. Sample organizations live in memory: restart the API for a clean run.
 */
import { test, expect } from '@playwright/test';
import { HAS_SAMPLE_API, NEEDS_API } from './sampleApi';

test.skip(!HAS_SAMPLE_API, NEEDS_API);
test.describe.configure({ mode: 'serial' });

test('the owner sees members, open invitations and projects', async ({ page }) => {
  await page.goto('/#/viewer');
  await page.getByTestId('nav-organization').click();

  await expect(page.getByTestId('org-name')).toHaveText('Sample company', { timeout: 30_000 });
  await expect(page.getByTestId('org-my-role')).toHaveText('owner');
  await expect(page.getByTestId('org-member')).toHaveCount(3);
  await expect(page.locator('[data-testid="org-invitation"][data-email="architect@example.com"]')).toBeVisible();
  await expect(page.locator('[data-testid="org-project"][data-project-id="1"]')).toBeVisible();
});

test('invite someone, get the link, then revoke the invitation', async ({ page }) => {
  await page.goto('/#/organization');
  const email = `invitee.${Date.now()}@example.com`;

  await page.getByTestId('invite-email').fill(email);
  await page.getByTestId('invite-role').selectOption('admin');
  await page.getByTestId('invite-submit').click();

  await expect(page.getByTestId('invite-created')).toContainText(email);
  await expect(page.getByTestId('invite-address')).toHaveValue(/#\/viewer$/);
  await expect(page.getByTestId('invite-link')).toHaveValue(/#\/invitation\?token=.+/);
  const row = page.locator(`[data-testid="org-invitation"][data-email="${email}"]`);
  await expect(row).toContainText('admin');

  await row.getByTestId('invitation-revoke').click();
  await row.getByTestId('invitation-revoke').click(); // confirm
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId('org-notice')).toHaveAttribute('data-kind', 'ok');
});

test('change a role; the owner cannot be changed', async ({ page }) => {
  await page.goto('/#/organization');
  const modeler = page.locator('[data-testid="org-member"][data-email="modeler@example.com"]');

  await modeler.getByTestId('member-role').selectOption('admin');
  await expect(page.getByTestId('org-notice')).toContainText('modeler@example.com is now admin.');
  await expect(modeler.getByTestId('member-role')).toHaveValue('admin');
  await modeler.getByTestId('member-role').selectOption('member');
  await expect(modeler.getByTestId('member-role')).toHaveValue('member');

  const owner = page.locator('[data-testid="org-member"][data-email="demo.user@example.com"]');
  await expect(owner.getByTestId('member-role')).toHaveCount(0);
  await expect(owner.getByTestId('member-remove')).toHaveCount(0);
});

test('remove a project and add it back', async ({ page }) => {
  await page.goto('/#/organization');
  const school = page.locator('[data-testid="org-project"][data-project-id="2"]');

  await school.getByTestId('project-remove').click();
  await school.getByTestId('project-remove').click(); // confirm
  await expect(school).toHaveCount(0);

  await page.getByTestId('project-add-select').selectOption('2');
  await page.getByTestId('project-add').click();
  await expect(school).toBeVisible();
  await expect(page.getByTestId('org-notice')).toContainText('added to Sample company');
});

test('create a project, open it in the viewer to add models, then delete it', async ({ page }) => {
  await page.goto('/#/organization');
  const name = `Harbour ${Date.now()}`;

  await page.getByTestId('project-create-name').fill(name);
  await page.getByTestId('project-create').click();
  await expect(page.getByTestId('org-notice')).toContainText(`${name} is created.`);
  const row = page.getByTestId('org-project').filter({ hasText: name });
  await expect(row).toContainText('Website');

  // The same name again is refused, with the reason.
  await page.getByTestId('project-create-name').fill(name);
  await page.getByTestId('project-create').click();
  await expect(page.getByTestId('org-notice')).toContainText('already has a project with this name');

  await row.getByRole('link', { name }).click();
  await expect(page.getByTestId('project-select')).toHaveValue(name, { timeout: 60_000 });
  await expect(page.getByText(`"${name}" has no open voids.`)).toBeVisible();
  await page.getByTestId('models-open-dialog').click();
  await expect(page.getByTestId('models-dialog')).toContainText(name);

  await page.goto('/#/organization');
  await row.getByTestId('project-remove').click();
  await row.getByTestId('project-remove').click(); // confirm
  await expect(page.getByTestId('org-notice')).toContainText(`${name} is deleted.`);
  await expect(row).toHaveCount(0);
});

test('an invitation for another email address is refused', async ({ page }) => {
  // Create an invitation through the page, then open its link as the demo user (a different address).
  await page.goto('/#/organization');
  await page.getByTestId('invite-email').fill(`someone.${Date.now()}@example.com`);
  await page.getByTestId('invite-submit').click();
  const link = await page.getByTestId('invite-link').inputValue();

  await page.goto(link);
  await page.getByTestId('invitation-accept').click();
  await expect(page.getByTestId('invitation-error')).toContainText('another email address');
});

// The next tests change who is in what, so they come last.

test('the viewer points to an open invitation', async ({ page }) => {
  await page.goto('/#/viewer');
  await expect(page.getByTestId('invitation-banner')).toContainText('Partner company', { timeout: 60_000 });
  await page.getByTestId('invitation-banner').getByRole('link').click();
  await expect(page.getByTestId('my-invitation')).toContainText('Partner company');
});

test('the owner approves a colleague who asked to join', async ({ page }) => {
  await page.goto('/#/organization');
  const request = page.locator('[data-testid="org-join-request"][data-email="new.colleague@example.com"]');
  await expect(request).toContainText('Noa Newcomer', { timeout: 30_000 });

  await request.getByTestId('join-request-approve').click();
  await expect(page.getByTestId('org-notice')).toHaveText('Noa Newcomer is now a member.');
  await expect(page.getByTestId('org-join-requests')).toHaveCount(0);
  const member = page.locator('[data-testid="org-member"][data-email="new.colleague@example.com"]');
  await expect(member.getByTestId('member-role')).toHaveValue('member');
});

test('ask to join another organization of the company', async ({ page }) => {
  await page.goto('/#/organization');
  await expect(page.getByTestId('joinable-organization')).toContainText('Sample company North', { timeout: 30_000 });
  await page.getByTestId('join-request').click();
  await expect(page.getByTestId('join-requested')).toBeVisible();

  // Still waiting after a reload: the server knows it.
  await page.reload();
  await expect(page.getByTestId('join-requested')).toBeVisible({ timeout: 30_000 });
});

test('accept an invitation without its link', async ({ page }) => {
  await page.goto('/#/organization');
  await page.getByTestId('my-invitation-accept').click({ timeout: 30_000 });

  await expect(page.getByTestId('org-name')).toHaveText('Partner company');
  await expect(page.getByTestId('org-notice')).toContainText('You joined Partner company');
  // A plain member sees no requests or invitations to manage.
  await expect(page.getByTestId('org-join-requests')).toHaveCount(0);
  await expect(page.getByTestId('invite-submit')).toHaveCount(0);
  await expect(page.getByTestId('my-invitations')).toHaveCount(0);
});
