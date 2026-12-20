import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './ApiRepository';
import { OrganizationApi, canManage, companyFromEmail, formatDate, invitationLink, startAddress } from './OrganizationApi';

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status }),
  );
}

describe('OrganizationApi', () => {
  it('sends the invitation as JSON with the sign-in cookie', async () => {
    const created = { id: 3, email: 'a@example.com', role: 'member', expiresAt: '2026-12-24T09:00:00Z', token: 't' };
    const fetchFn = fakeFetch(201, created);
    const api = new OrganizationApi('http://api.test/', fetchFn);

    expect(await api.invite(1, 'a@example.com', 'member')).toEqual(created);

    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('http://api.test/api/organizations/1/invitations');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'a@example.com', role: 'member' });
  });

  it('creates a project by name', async () => {
    const created = { name: 'Harbour', projectId: 1_000_000_000, addedAt: '2026-12-20T10:00:00+00:00', isWebProject: true };
    const fetchFn = fakeFetch(201, created);

    await expect(new OrganizationApi('http://api.test', fetchFn).createProject(1, 'Harbour')).resolves.toEqual(created);
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('http://api.test/api/organizations/1/projects');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Harbour' });
  });

  it('returns nothing for 204 and sends no body for a delete', async () => {
    const fetchFn = fakeFetch(204, null);
    const api = new OrganizationApi('http://api.test', fetchFn);

    await expect(api.removeMember(1, 7)).resolves.toBeUndefined();
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('http://api.test/api/organizations/1/members/7');
    expect(init?.method).toBe('DELETE');
    expect(init?.body).toBeUndefined();
  });

  it.each([
    ['acceptOwnInvitation', (api: OrganizationApi) => api.acceptOwnInvitation(4), 'POST', '/api/invitations/4/accept'],
    ['requestToJoin', (api: OrganizationApi) => api.requestToJoin(3), 'POST', '/api/organizations/3/join-requests'],
    ['approveJoinRequest', (api: OrganizationApi) => api.approveJoinRequest(1, 8), 'POST', '/api/organizations/1/join-requests/8/approve'],
    ['declineJoinRequest', (api: OrganizationApi) => api.declineJoinRequest(1, 8), 'DELETE', '/api/organizations/1/join-requests/8'],
  ])('%s calls its endpoint with the cookie and no body', async (_name, call, method, path) => {
    const fetchFn = fakeFetch(200, {});
    await call(new OrganizationApi('http://api.test', fetchFn));

    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe(`http://api.test${path}`);
    expect(init?.method).toBe(method);
    expect(init?.credentials).toBe('include');
    expect(init?.body).toBeUndefined();
  });

  it('throws ApiError with the server reason', async () => {
    const api = new OrganizationApi('http://api.test', fakeFetch(409, { detail: 'already a member', code: 'organization.already_member' }));

    const error = await api.invite(1, 'b@example.com', 'admin').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).detail).toBe('already a member');
  });
});

describe('helpers', () => {
  it('builds the invitation link on this site with the token encoded', () => {
    expect(invitationLink('a+b/c', { origin: 'https://app.test', pathname: '/Voidmanager-website/' })).toBe(
      'https://app.test/Voidmanager-website/#/invitation?token=a%2Bb%2Fc',
    );
  });

  it('sends new users to the viewer of this site, without the query', () => {
    expect(startAddress({ origin: 'https://app.test', pathname: '/Voidmanager-website/' })).toBe(
      'https://app.test/Voidmanager-website/#/viewer',
    );
  });

  it.each([
    ['ann@acme.nl', 'Acme'],
    ['ann@mail.acme.nl', 'Acme'],
    ['ann@acme.co.uk', 'Acme'],
    ['ann@acme.onmicrosoft.com', 'Acme'],
    ['ann@gmail.com', ''],
    ['not an address', ''],
  ])('guesses the company of %s', (email, company) => {
    expect(companyFromEmail(email)).toBe(company);
  });

  it('only owner and admin manage', () => {
    expect([canManage('owner'), canManage('admin'), canManage('member')]).toEqual([true, true, false]);
  });

  it('writes dates as DD-MM-YYYY', () => {
    expect(formatDate('2026-12-24T12:00:00Z')).toBe('24-12-2026');
  });
});
