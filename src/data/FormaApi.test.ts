import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FormaApi,
  FormaApiError,
  isIfc,
  markResumeAfterSignIn,
  recallModels,
  rememberModels,
  takeSignInResult,
  type FormaModelRef,
} from './FormaApi';

const API = 'http://api.test/';

const model: FormaModelRef = {
  hubId: 'b.hub',
  projectId: 'b.p1',
  itemId: 'urn:adsk.wipprod:dm.lineage:abc',
  name: 'Structural.ifc',
  region: 'EMEA',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const ifcBytes = new TextEncoder().encode('ISO-10303-21;');

describe('FormaApi', () => {
  it('sends the sign-in cookie and the hub region', async () => {
    const fetchFn = vi.fn(async () => json([]));
    const api = new FormaApi(API, fetchFn);

    await api.folder('b.p1', 'urn:adsk.wipprod:fs.folder:co.1', 'EMEA');

    expect(fetchFn).toHaveBeenCalledWith(
      'http://api.test/api/forma/projects/b.p1/folders/urn%3Aadsk.wipprod%3Afs.folder%3Aco.1/contents?region=EMEA',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('reads the latest version of a file without a link', async () => {
    const fetchFn = vi.fn(async () => json({ versionId: 'urn:v7', versionNumber: 7, fileName: 'Structural.ifc', sizeBytes: 120 }));
    const api = new FormaApi(API, fetchFn);

    const version = await api.latestVersion(model);

    expect(version).toEqual({ versionId: 'urn:v7', versionNumber: 7, fileName: 'Structural.ifc', sizeBytes: 120 });
    expect(fetchFn).toHaveBeenCalledWith(
      'http://api.test/api/forma/projects/b.p1/items/urn%3Aadsk.wipprod%3Adm.lineage%3Aabc/latest?region=EMEA',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('turns ProblemDetails into errors with their code', async () => {
    const api = new FormaApi(API, async () =>
      json({ title: 'Sign-in required', detail: 'Connect Forma (sign in with Autodesk) to see your Forma projects.', code: 'forma.not_connected' }, 401),
    );

    const error = await api.hubs().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(FormaApiError);
    expect((error as FormaApiError).code).toBe('forma.not_connected');
    expect((error as FormaApiError).signedOut).toBe(true);
    expect((error as FormaApiError).message).toBe('Connect Forma (sign in with Autodesk) to see your Forma projects.');
  });

  it('builds the Connect Forma URL with the page to come back to', () => {
    const api = new FormaApi(API);
    expect(api.connectUrl('http://localhost:5173/Voidmanager-website/#/viewer')).toBe(
      'http://api.test/auth/forma/connect?returnUrl=http%3A%2F%2Flocalhost%3A5173%2FVoidmanager-website%2F%23%2Fviewer',
    );
  });

  it('disconnects Forma with the cookie', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    await new FormaApi(API, fetchFn).disconnect();
    expect(fetchFn).toHaveBeenCalledWith('http://api.test/auth/forma/disconnect', { method: 'POST', credentials: 'include' });
  });

  it('downloads directly from the signed link, without credentials', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) =>
      String(input).startsWith('https://s3.example/')
        ? new Response(ifcBytes)
        : json({ url: 'https://s3.example/abc?sig=1', fileName: 'Structural.ifc', versionNumber: 4, versionId: 'v4', sizeBytes: ifcBytes.length, expiresAt: '' }),
    );
    const progress: number[] = [];

    const file = await new FormaApi(API, fetchFn).download(model, (p) => progress.push(p));

    expect(new TextDecoder().decode(file.bytes)).toBe('ISO-10303-21;');
    expect(file).toMatchObject({ fileName: 'Structural.ifc', versionNumber: 4, versionId: 'v4' });
    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      'http://api.test/api/forma/projects/b.p1/items/urn%3Aadsk.wipprod%3Adm.lineage%3Aabc/download?region=EMEA',
      expect.anything(),
    );
    expect(fetchFn).toHaveBeenNthCalledWith(2, 'https://s3.example/abc?sig=1');
    expect(progress.at(-1)).toBe(100);
  });

  it('falls back to the API when the browser may not read the signed link (CORS)', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://s3.example/')) throw new TypeError('Failed to fetch');
      if (url.includes('/download')) {
        return json({ url: 'https://s3.example/abc', fileName: 'Structural.ifc', versionNumber: 4, versionId: 'v4', sizeBytes: null, expiresAt: '' });
      }
      return new Response(ifcBytes);
    });

    const file = await new FormaApi(API, fetchFn).download(model);

    expect(new TextDecoder().decode(file.bytes)).toBe('ISO-10303-21;');
    expect(fetchFn).toHaveBeenLastCalledWith(
      'http://api.test/api/forma/projects/b.p1/items/urn%3Aadsk.wipprod%3Adm.lineage%3Aabc/content?region=EMEA',
      { credentials: 'include' },
    );
  });

  it('goes through the API when Forma serves the file only with the user token', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/download')
        ? json({ title: 'Conflict', detail: 'Proxy only', code: 'forma.proxy_only' }, 409)
        : new Response(ifcBytes, { headers: { 'Content-Disposition': "attachment; filename=\"x.ifc\"; filename*=UTF-8''Plumbing%20v2.ifc" } }),
    );

    const file = await new FormaApi(API, fetchFn).download(model);

    expect(file.fileName).toBe('Plumbing v2.ifc');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not fall back when the user is signed out', async () => {
    const api = new FormaApi(API, async () => json({ code: 'forma.not_connected', detail: 'Sign in' }, 401));

    await expect(api.download(model)).rejects.toMatchObject({ status: 401, code: 'forma.not_connected' });
  });
});

describe('isIfc', () => {
  it('accepts IFC files by type or extension only', () => {
    expect(isIfc({ kind: 'file', id: '1', name: 'A.ifc', fileType: 'ifc' })).toBe(true);
    expect(isIfc({ kind: 'file', id: '2', name: 'B.IFC' })).toBe(true);
    expect(isIfc({ kind: 'file', id: '3', name: 'C.rvt', fileType: 'rvt' })).toBe(false);
    expect(isIfc({ kind: 'folder', id: '4', name: 'Models.ifc' })).toBe(false);
  });
});

describe('remembered models', () => {
  beforeEach(() => localStorage.clear());

  it('are kept per Void Manager project', () => {
    rememberModels('Snowdon Towers', [model]);

    expect(recallModels('Snowdon Towers')).toEqual([model]);
    expect(recallModels(null)).toEqual([]);
  });

  it('ignore broken storage', () => {
    localStorage.setItem('vm.forma.models:*', '{not json');
    expect(recallModels(null)).toEqual([]);

    localStorage.setItem('vm.forma.models:*', JSON.stringify([{ name: 'no ids' }, model]));
    expect(recallModels(null)).toEqual([model]);
  });
});

describe('takeSignInResult', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => history.replaceState(null, '', '/'));

  it('returns the resume marker once', () => {
    markResumeAfterSignIn({ project: 'Snowdon Towers' });

    expect(takeSignInResult()).toEqual({ resume: { project: 'Snowdon Towers' }, failed: false });
    expect(takeSignInResult()).toEqual({ resume: null, failed: false });
  });

  it('reports a failed sign-in and removes the flag from the URL, keeping the hash route', () => {
    history.replaceState(null, '', '/Voidmanager-website/?x=1&forma=signin-failed#/viewer');

    expect(takeSignInResult().failed).toBe(true);
    expect(window.location.search).toBe('?x=1');
    expect(window.location.hash).toBe('#/viewer');
  });
});
