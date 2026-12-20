/*
 * The way into the viewer for someone who is signed out or not in an organization yet. The API's answers
 * are faked in the browser, so no API is needed (only VITE_API_URL, see playwright.config.ts).
 */
import { test, expect, type Page } from '@playwright/test';

const ME = {
  id: 7,
  email: 'ann@acme.example',
  name: 'Ann Architect',
  emailVerified: true,
  organizations: [] as object[],
  invitations: [] as object[],
  joinableOrganizations: [] as object[],
};

const INVITATION = {
  id: 2,
  organizationId: 5,
  organizationName: 'Partner company',
  role: 'member',
  invitedBy: 'Pat Partner',
  expiresAt: '2027-01-03T12:00:00Z',
};

const ORGANIZATION = {
  id: 9,
  name: 'Acme',
  myRole: 'owner',
  members: [{ userId: 7, email: ME.email, name: ME.name, role: 'owner', joinedAt: '2026-12-20T09:00:00Z' }],
  projects: [],
  invitations: [],
  joinRequests: [],
};

type Answer = { status?: number; json?: unknown };

/** Answers the API calls from `answers` ("GET /api/me"); returns the calls that were made. */
async function fakeApi(page: Page, answers: Record<string, () => Answer>): Promise<string[]> {
  const calls: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => {
      const call = `${route.request().method()} ${new URL(route.request().url()).pathname}`;
      calls.push(call);
      const answer = answers[call]?.() ?? { status: 404, json: { detail: `No fake answer for ${call}` } };
      return route.fulfill({ status: answer.status ?? 200, json: answer.json ?? null });
    },
  );
  return calls;
}

const session = (signedIn: boolean, configured = true) => () => ({
  json: { configured, signedIn, name: signedIn ? ME.name : null, email: signedIn ? ME.email : null },
});

const SIGNED_OUT = {
  'GET /api/session': session(false),
  'GET /api/projects': () => ({ status: 401 }),
  'GET /api/me': () => ({ status: 401 }),
};

test('signed out: the viewer asks to sign in, and there is no .db option any more', async ({ page }) => {
  await fakeApi(page, SIGNED_OUT);
  await page.goto('/#/viewer');

  await expect(page.getByTestId('sign-in-screen')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('start-sign-in')).toHaveAttribute('href', /\/auth\/login\?returnUrl=.*%23%2Fviewer$/);
  await expect(page.getByTestId('sign-in-cookie-hint')).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
});

test('back from Microsoft but still signed out: the screen explains the blocked cookie', async ({ page }) => {
  await fakeApi(page, SIGNED_OUT);
  // The sign-in redirect; Microsoft is replaced by a page that only goes back.
  await page.route('**/auth/login?**', (route) => {
    const back = new URL(route.request().url()).searchParams.get('returnUrl');
    return route.fulfill({ contentType: 'text/html', body: `<a id="back" href="${back}">Back</a>` });
  });
  await page.goto('/#/viewer');
  await page.getByTestId('start-sign-in').click();
  await page.locator('#back').click();

  await expect(page.getByTestId('sign-in-cookie-hint')).toContainText('allow cookies for this site');
});

test('a server without a Microsoft app says so', async ({ page }) => {
  await fakeApi(page, { ...SIGNED_OUT, 'GET /api/session': session(false, false) });
  await page.goto('/#/viewer');
  await expect(page.getByTestId('sign-in-not-configured')).toBeVisible({ timeout: 30_000 });
});

test('a failing server can be tried again', async ({ page }) => {
  let up = false;
  await fakeApi(page, {
    'GET /api/session': session(true),
    'GET /api/projects': () => (up ? { json: [] } : { status: 503, json: { detail: 'The database is starting.' } }),
    'GET /api/me': () => ({ json: ME }),
  });
  await page.goto('/#/viewer');
  await expect(page.getByTestId('connection-error')).toContainText('The database is starting.', { timeout: 30_000 });

  up = true;
  await page.getByTestId('connection-retry').click();
  await expect(page.getByTestId('welcome')).toBeVisible();
});

test('the first user of a company sets up the organization and sees what to do next', async ({ page }) => {
  let created = false;
  await fakeApi(page, {
    'GET /api/session': session(true),
    'GET /api/projects': () => ({ json: [] }),
    'GET /api/me': () => ({ json: created ? { ...ME, organizations: [{ id: 9, name: 'Acme', role: 'owner' }] } : ME }),
    'POST /api/organizations': () => {
      created = true;
      return { status: 201, json: ORGANIZATION };
    },
    'GET /api/organizations/9': () => ({ json: ORGANIZATION }),
  });
  await page.goto('/#/viewer');

  await expect(page.getByTestId('welcome')).toContainText('Welcome, Ann Architect', { timeout: 30_000 });
  await expect(page.getByTestId('org-create-name')).toHaveValue('Acme');
  await expect(page.getByTestId('welcome-no-invitation')).toContainText(ME.email);
  await page.getByTestId('org-create-submit').click();

  await expect(page).toHaveURL(/#\/organization\?org=9$/);
  await expect(page.getByTestId('org-name')).toHaveText('Acme');
  await expect(page.getByTestId('org-next-steps')).toContainText('Invite your team');
  await expect(page.getByTestId('org-next-steps')).toContainText('Create your projects');
});

test('an invited user joins from the welcome screen, without a link', async ({ page }) => {
  let joined = false;
  const calls = await fakeApi(page, {
    'GET /api/session': session(true),
    'GET /api/projects': () => ({ json: [] }),
    'GET /api/me': () => ({
      json: joined
        ? { ...ME, organizations: [{ id: 5, name: 'Partner company', role: 'member' }] }
        : { ...ME, invitations: [INVITATION] },
    }),
    'POST /api/invitations/2/accept': () => {
      joined = true;
      return { json: { id: 5, name: 'Partner company', role: 'member' } };
    },
  });
  await page.goto('/#/viewer');

  await expect(page.getByTestId('my-invitation')).toContainText('Pat Partner invited you as member', { timeout: 30_000 });
  await expect(page.getByTestId('welcome-no-invitation')).toHaveCount(0);
  await page.getByTestId('my-invitation-accept').click();

  // In the organization now; it has no projects yet.
  await expect(page.getByText('No projects yet', { exact: true })).toBeVisible();
  expect(calls).toContain('POST /api/invitations/2/accept');
});

test('a colleague asks to join the organization of the company', async ({ page }) => {
  await fakeApi(page, {
    'GET /api/session': session(true),
    'GET /api/projects': () => ({ json: [] }),
    'GET /api/me': () => ({ json: { ...ME, joinableOrganizations: [{ id: 3, name: 'Acme North', requested: false }] } }),
    'POST /api/organizations/3/join-requests': () => ({ json: { id: 3, name: 'Acme North', requested: true } }),
  });
  await page.goto('/#/viewer');

  await expect(page.getByTestId('joinable-organization')).toContainText('Acme North', { timeout: 30_000 });
  await page.getByTestId('join-request').click();
  await expect(page.getByTestId('join-requested')).toHaveText('Waiting for approval');
  await expect(page.getByTestId('join-request')).toHaveCount(0);
});

test('an invitation that cannot be accepted shows the reason', async ({ page }) => {
  await fakeApi(page, {
    'GET /api/session': session(true),
    'GET /api/projects': () => ({ json: [] }),
    'GET /api/me': () => ({ json: { ...ME, invitations: [INVITATION] } }),
    'POST /api/invitations/2/accept': () => ({ status: 410, json: { detail: 'This invitation has expired.' } }),
  });
  await page.goto('/#/viewer');
  await page.getByTestId('my-invitation-accept').click({ timeout: 30_000 });
  await expect(page.getByTestId('onboarding-error')).toHaveText('This invitation has expired.');
  await expect(page.getByTestId('my-invitation-accept')).toBeEnabled();
});
