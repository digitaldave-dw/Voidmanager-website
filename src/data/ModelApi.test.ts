import type { ProjectOrigin } from '../lib/ifcOrigin';
import { describe, expect, it, vi } from 'vitest';
import { ModelApi, ModelApiError, type FragmentDownload } from './ModelApi';

const API = 'http://api.test/';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const problem = (status: number, code: string, detail = 'No.') => json({ title: 'Error', detail, code }, status);

const origin: ProjectOrigin = { location: [10, 20, 0], xAxis: [1, 0, 0], zAxis: [0, 0, 1] };

describe('ModelApi', () => {
  it('lists the models of a project with the sign-in cookie', async () => {
    const fetchFn = vi.fn(async () => json([{ id: 1, name: 'Structure' }]));
    const api = new ModelApi(API, fetchFn);

    const models = await api.list(7);

    expect(models).toEqual([{ id: 1, name: 'Structure' }]);
    expect(fetchFn).toHaveBeenCalledWith('http://api.test/api/projects/7/models', expect.objectContaining({ method: 'GET', credentials: 'include' }));
  });

  it('adds a model as JSON', async () => {
    const fetchFn = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => json({ id: 3, name: 'Plumbing' }, 201));
    const api = new ModelApi(API, fetchFn);

    await api.add(7, { name: 'Plumbing', formaProjectId: 'b.p1', formaItemId: 'urn:i', formaRegion: 'EMEA' });

    const init = fetchFn.mock.calls[0][1]!;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Plumbing', formaProjectId: 'b.p1', formaItemId: 'urn:i', formaRegion: 'EMEA' });
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('turns ProblemDetails into errors with their code', async () => {
    const api = new ModelApi(API, async () => problem(403, 'model.role_required', 'Only a project administrator can remove models.'));

    const error = await api.remove(3).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ModelApiError);
    expect(error).toMatchObject({ status: 403, code: 'model.role_required', message: 'Only a project administrator can remove models.' });
  });

  it('reports a model without a converted file as null', async () => {
    const api = new ModelApi(API, async () => problem(404, 'model.no_fragment'));

    expect(await api.latest(3)).toBeNull();
  });

  it('still fails when the model itself is missing', async () => {
    const api = new ModelApi(API, async () => problem(404, 'model.not_found'));

    await expect(api.latest(3)).rejects.toMatchObject({ code: 'model.not_found' });
  });

  it('downloads a converted file and checks its size', async () => {
    const link: FragmentDownload = {
      fragmentId: 5,
      sourceVersion: 'urn:v2',
      sourceVersionNumber: 2,
      fragmentsVersion: '3.6.1',
      projectOrigin: origin,
      sizeBytes: 3,
      url: 'http://api.test/api/fragment-files/tok',
      expiresAt: '',
    };
    const api = new ModelApi(API, async () => new Response(new Uint8Array([1, 2, 3])));

    expect(await api.download(link)).toEqual(new Uint8Array([1, 2, 3]));
    await expect(api.download({ ...link, sizeBytes: 4 })).rejects.toMatchObject({ code: 'model.size' });
  });

  it('stores a converted file: register, upload, complete', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith('/fragments')) {
        return json({ fragmentId: 9, uploadUrl: 'http://api.test/api/fragment-files/up', method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, expiresAt: '' }, 201);
      }
      if (String(url).endsWith('/up')) return new Response(null, { status: 204 });
      return json({ id: 9, sourceVersion: 'urn:v2', fragmentsVersion: '3.6.1', sizeBytes: 3 });
    });
    const api = new ModelApi(API, fetchFn);
    const bytes = new Uint8Array([1, 2, 3]);

    const stored = await api.store(4, { sourceVersion: 'urn:v2', sourceVersionNumber: 2, fragmentsVersion: '3.6.1', projectOrigin: origin }, bytes);

    expect(stored).toMatchObject({ id: 9 });
    expect(calls.map((c) => `${c.init?.method} ${c.url}`)).toEqual([
      'POST http://api.test/api/models/4/fragments',
      'PUT http://api.test/api/fragment-files/up',
      'POST http://api.test/api/models/4/fragments/9/complete',
    ]);
    expect(JSON.parse(calls[0].init!.body as string)).toEqual({
      sourceVersion: 'urn:v2',
      sourceVersionNumber: 2,
      fragmentsVersion: '3.6.1',
      projectOrigin: origin,
      sizeBytes: 3,
    });
    expect(calls[1].init!.body).toBe(bytes);
    expect(calls[1].init!.headers).toEqual({ 'Content-Type': 'application/octet-stream' });
  });

  it('skips storing a version someone else already converted', async () => {
    const fetchFn = vi.fn(async () => problem(409, 'model.already_converted'));
    const api = new ModelApi(API, fetchFn);

    const stored = await api.store(4, { sourceVersion: 'urn:v2', sourceVersionNumber: 2, fragmentsVersion: '3.6.1' }, new Uint8Array([1]));

    expect(stored).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('fails when the upload is refused', async () => {
    const fetchFn = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith('/fragments')
        ? json({ fragmentId: 9, uploadUrl: 'http://api.test/up', method: 'PUT', headers: {}, expiresAt: '' }, 201)
        : problem(403, 'model.link_expired'),
    );
    const api = new ModelApi(API, fetchFn);

    await expect(api.store(4, { sourceVersion: 'v', sourceVersionNumber: null, fragmentsVersion: '3.6.1' }, new Uint8Array([1]))).rejects.toMatchObject({
      code: 'model.link_expired',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
