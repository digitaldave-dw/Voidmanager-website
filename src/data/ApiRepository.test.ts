import { describe, it, expect, vi } from 'vitest';
import { ApiError, ApiRepository } from './ApiRepository';

const projects = [
  { id: 7, name: 'Alpha', company: 'Acme', voidCountByStatus: {} },
  { id: 9, name: 'Beta', company: null, voidCountByStatus: {} },
];

const apiVoid = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  externalId: `ext-${id}`,
  type: 'rectangle',
  status: 'open for review',
  assignedTo: 'a@example.com',
  story: { name: 'Level 1', elevationMm: 3600 },
  host: 'Wall A',
  sizeMm: { diameter: null, width: 500, height: 400 },
  thicknessMm: 200,
  location: { x: 1, y: 2, z: 3 },
  direction: null,
  sequenceName: null,
  isClosed: false,
  building: 'B1',
  mergedIntoId: null,
  intersections: [],
  ...extra,
});

function fakeFetch(routes: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).replace('http://api.test', '');
    if (!(path in routes)) {
      return new Response(JSON.stringify({ title: 'Not Found', detail: `No route ${path}` }), { status: 404 });
    }
    return new Response(JSON.stringify(routes[path]), { status: 200 });
  });
}

describe('ApiRepository', () => {
  it('lists projects as id + name', async () => {
    const repo = new ApiRepository('http://api.test/', fakeFetch({ '/api/projects': projects }));
    expect(await repo.listProjects()).toEqual([
      { id: 7, name: 'Alpha' },
      { id: 9, name: 'Beta' },
    ]);
  });

  it('keeps projects with the same name apart', async () => {
    const same = [
      { ...projects[0], id: 7, name: 'Alpha' },
      { ...projects[0], id: 8, name: 'Alpha' },
      { ...projects[0], id: 9, name: 'Alpha (2)' },
      { ...projects[0], id: 10, name: 'Alpha' },
    ];
    const repo = new ApiRepository('http://api.test', fakeFetch({ '/api/projects': same, '/api/projects/8/voids?includeClosed=false': [apiVoid(11)] }));

    expect(await repo.listProjects()).toEqual([
      { id: 7, name: 'Alpha' },
      { id: 8, name: 'Alpha (3)' },
      { id: 9, name: 'Alpha (2)' },
      { id: 10, name: 'Alpha (4)' },
    ]);
    expect((await repo.listVoids({ projectName: 'Alpha (3)' })).map((v) => v.id)).toEqual([11]);
  });

  it('maps API voids to VoidRow and filters by project name', async () => {
    const fetchFn = fakeFetch({
      '/api/projects': projects,
      '/api/projects/7/voids?includeClosed=true': [apiVoid(11)],
    });
    const repo = new ApiRepository('http://api.test', fetchFn);

    const rows = await repo.listVoids({ projectName: 'Alpha', includeClosed: true });

    expect(rows).toEqual([
      {
        id: 11,
        externalId: 'ext-11',
        type: 'rectangle',
        status: 'open for review',
        assignedTo: 'a@example.com',
        story: { name: 'Level 1', elevation: 3600 },
        host: 'Wall A',
        sizeMm: { width: 500, height: 400 },
        thicknessMm: 200,
        location: { x: 1, y: 2, z: 3 },
        direction: null,
        sequenceName: null,
        isClosed: false,
      },
    ]);
  });

  it('fetches voids of all projects when no project is given', async () => {
    const repo = new ApiRepository(
      'http://api.test',
      fakeFetch({
        '/api/projects': projects,
        '/api/projects/7/voids?includeClosed=false': [apiVoid(11)],
        '/api/projects/9/voids?includeClosed=false': [
          apiVoid(21, { type: 'circle', sizeMm: { diameter: 160, width: null, height: null } }),
        ],
      }),
    );

    const rows = await repo.listVoids();

    expect(rows.map((r) => r.id)).toEqual([11, 21]);
    expect(rows[1].sizeMm).toEqual({ diameter: 160 });
  });

  it('gives each void the statuses the project roles allow, none for a closed void', async () => {
    const repo = new ApiRepository(
      'http://api.test',
      fakeFetch({
        '/api/projects': projects,
        '/api/projects/7/voids?includeClosed=true': [apiVoid(11), apiVoid(12, { isClosed: true })],
        // Core's extra statuses are left out, as in the void panel.
        '/api/projects/7/status-targets': ['approved', 'on hold', 'executed', 'cancelled'],
      }),
    );

    const rows = await repo.listVoids({ projectName: 'Alpha', includeClosed: true });

    expect(rows.map((r) => r.allowedStatuses)).toEqual([['approved', 'executed'], []]);
  });

  it('leaves the allowed statuses out when the API has no status-targets endpoint', async () => {
    const repo = new ApiRepository(
      'http://api.test',
      fakeFetch({ '/api/projects': projects, '/api/projects/7/voids?includeClosed=false': [apiVoid(11)] }),
    );

    const [row] = await repo.listVoids({ projectName: 'Alpha' });

    expect(row.allowedStatuses).toBeUndefined();
  });

  it('fails loudly on an unknown status or an API error', async () => {
    const bad = new ApiRepository(
      'http://api.test',
      fakeFetch({ '/api/projects': projects, '/api/projects/7/voids?includeClosed=false': [apiVoid(11, { status: 'Open' })] }),
    );
    await expect(bad.listVoids({ projectName: 'Alpha' })).rejects.toThrow(/unknown status "Open"/);

    const missing = new ApiRepository('http://api.test', fakeFetch({ '/api/projects': projects }));
    await expect(missing.listVoids({ projectName: 'Beta' })).rejects.toThrow(/API 404.*No route/);
    await expect(missing.listVoids({ projectName: 'Gamma' })).rejects.toThrow(/Unknown project "Gamma"/);
  });

  it('saves a status with PATCH, sending the expected status, reason and the sign-in cookie', async () => {
    const fetchFn = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ projectId: 7, void: apiVoid(11, { status: 'rejected' }), history: [], statusOptions: [], warning: 'Careful' }), {
        status: 200,
      }),
    );
    const repo = new ApiRepository('http://api.test', fetchFn);

    const result = await repo.updateVoidStatus(11, 'rejected', { expectedStatus: 'open for review', reason: 'Too close to the edge' });

    expect(result).toEqual({ status: 'rejected', warning: 'Careful' });
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('http://api.test/api/voids/11/status');
    expect(init?.method).toBe('PATCH');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({
      status: 'rejected',
      expectedStatus: 'open for review',
      reason: 'Too close to the edge',
    });
  });

  it('gives the server explanation when a status change is refused', async () => {
    const repo = new ApiRepository(
      'http://api.test',
      vi.fn(async () => new Response(JSON.stringify({ title: 'Forbidden', detail: 'Only a contractor can reject.' }), { status: 403 })),
    );

    const error = await repo.updateVoidStatus(11, 'rejected').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(403);
    expect((error as ApiError).detail).toBe('Only a contractor can reject.');
  });

  it('reads a comment thread and posts a comment with the sign-in cookie', async () => {
    const thread = { voidId: 11, canComment: true, cannotComment: null, comments: [] };
    const added = { id: 5, voidId: 11, author: 'a@example.com', authorName: 'A', body: 'Hi', source: 'web', createdAt: '2026-12-10T09:00:00Z' };
    const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Response(JSON.stringify(init?.method === 'POST' ? added : thread), { status: init?.method === 'POST' ? 201 : 200 }),
    );
    const repo = new ApiRepository('http://api.test', fetchFn);

    expect(repo.hasComments).toBe(true);
    expect(await repo.getComments(11)).toEqual(thread);
    expect(await repo.addComment(11, 'Hi')).toEqual(added);

    const [url, init] = fetchFn.mock.calls[1];
    expect(String(url)).toBe('http://api.test/api/voids/11/comments');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ body: 'Hi' });
  });
  it('reads the comment summary of a project and marks a thread read (204, no body)', async () => {
    const summary = [{ voidId: 11, count: 2, newCount: 1, lastCommentAt: '2026-12-12T09:00:00Z' }];
    const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' ? new Response(null, { status: 204 }) : new Response(JSON.stringify(summary), { status: 200 }),
    );
    const repo = new ApiRepository('http://api.test', fetchFn);

    expect(await repo.getCommentSummary(7)).toEqual(summary);
    await expect(repo.markCommentsRead(11, 42)).resolves.toBeUndefined();

    expect(String(fetchFn.mock.calls[0][0])).toBe('http://api.test/api/projects/7/comment-summary');
    const [url, init] = fetchFn.mock.calls[1];
    expect(String(url)).toBe('http://api.test/api/voids/11/comments/read');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ upToCommentId: 42 });
  });

  it('reads a void with its history and keeps only the statuses the web app knows', async () => {
    const entry = {
      id: 5,
      property: 'StatusOfApproval',
      valueBefore: 'open for review',
      valueAfter: 'rejected',
      changedAt: '2026-12-12T09:30:00Z',
      changedBy: 'reviewer@example.com',
      causeType: 'web',
      cause: 'Too close to the edge',
    };
    const repo = new ApiRepository(
      'http://api.test',
      fakeFetch({
        '/api/voids/11': {
          projectId: 7,
          void: apiVoid(11, { status: 'rejected' }),
          history: [entry],
          statusOptions: [
            { status: 'open for review', warning: null },
            { status: 'on hold', warning: null },
            { status: 'approved', warning: 'Careful' },
          ],
        },
      }),
    );

    const detail = await repo.getVoidDetail(11);

    expect(detail.projectId).toBe(7);
    expect(detail.void.status).toBe('rejected');
    expect(detail.history).toEqual([entry]);
    expect(detail.statusOptions).toEqual([
      { status: 'open for review', warning: null },
      { status: 'approved', warning: 'Careful' },
    ]);
  });
});
