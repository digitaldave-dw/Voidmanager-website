import { readFileSync } from 'node:fs';
import type { ProjectOrigin } from '../../lib/ifcOrigin';
import { describe, expect, it, vi } from 'vitest';
import { FormaApi, FormaApiError } from '../../data/FormaApi';
import { ModelApi, type FragmentDownload, type ProjectModel } from '../../data/ModelApi';
import { FRAGMENTS_VERSION, isCurrent, openModel, OpenModelError, type ModelLoader } from './openModel';

const origin: ProjectOrigin = { location: [1, 2, 3], xAxis: [1, 0, 0], zAxis: [0, 0, 1] };

function model(overrides: Partial<ProjectModel> = {}): ProjectModel {
  return {
    id: 4,
    projectId: 7,
    name: 'Structure',
    revitModelName: null,
    discipline: null,
    formaProjectId: 'b.p1',
    formaItemId: 'urn:item',
    formaRegion: 'EMEA',
    createdAt: '',
    latestFragment: {
      id: 9,
      sourceVersion: 'urn:v2',
      sourceVersionNumber: 2,
      fragmentsVersion: FRAGMENTS_VERSION,
      sizeBytes: 3,
      convertedAt: '',
    },
    ...overrides,
  };
}

const link: FragmentDownload = {
  fragmentId: 9,
  sourceVersion: 'urn:v2',
  sourceVersionNumber: 2,
  fragmentsVersion: FRAGMENTS_VERSION,
  projectOrigin: origin,
  sizeBytes: 3,
  url: 'http://api.test/f',
  expiresAt: '',
};

function setup({ latest = { versionId: 'urn:v2', versionNumber: 2, fileName: 'S.ifc', sizeBytes: 10 } as object | Error } = {}) {
  const forma = new FormaApi('http://api.test');
  const models = new ModelApi('http://api.test');
  vi.spyOn(forma, 'latestVersion').mockImplementation(async () => {
    if (latest instanceof Error) throw latest;
    return latest as never;
  });
  vi.spyOn(forma, 'download').mockResolvedValue({ bytes: new Uint8Array([7]), fileName: 'S.ifc', versionNumber: 3, versionId: 'urn:v3' });
  vi.spyOn(models, 'latest').mockResolvedValue(link);
  vi.spyOn(models, 'download').mockResolvedValue(new Uint8Array([1, 2, 3]));
  const store = vi.spyOn(models, 'store').mockResolvedValue({ id: 10 } as never);
  const loader: ModelLoader = {
    loadIfc: vi.fn(async () => ({ fragments: new Uint8Array([5, 5]), origin })),
    loadFragments: vi.fn(async () => {}),
  };
  return { forma, models, loader, store };
}

describe('openModel', () => {
  it('keeps the Fragments version in step with package.json', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@thatopen/fragments']).toBe(FRAGMENTS_VERSION);
  });

  it('opens the stored file when it matches the latest Forma version', async () => {
    const { forma, models, loader } = setup();

    const opened = await openModel(model(), { forma, models, loader });

    expect(opened).toMatchObject({ source: 'stored', checked: true, versionNumber: 2 });
    expect(loader.loadFragments).toHaveBeenCalledWith('Structure', new Uint8Array([1, 2, 3]), origin);
    expect(forma.download).not.toHaveBeenCalled();
  });

  it('converts and stores a newer Forma version', async () => {
    const { forma, models, loader, store } = setup({ latest: { versionId: 'urn:v3', versionNumber: 3, fileName: 'S.ifc', sizeBytes: 10 } });

    const opened = await openModel(model(), { forma, models, loader });

    expect(opened).toMatchObject({ source: 'converted', checked: true, versionNumber: 3 });
    expect(await opened.saved).toBe('stored');
    expect(loader.loadIfc).toHaveBeenCalledWith(new Uint8Array([7]), 'Structure', expect.any(Function));
    expect(store).toHaveBeenCalledWith(
      4,
      { sourceVersion: 'urn:v3', sourceVersionNumber: 3, fragmentsVersion: FRAGMENTS_VERSION, projectOrigin: origin },
      new Uint8Array([5, 5]),
    );
  });

  it('converts again when the stored file is from another Fragments version', async () => {
    const { forma, models, loader } = setup();
    const old = model();
    old.latestFragment!.fragmentsVersion = '3.5.0';

    const opened = await openModel(old, { forma, models, loader });

    expect(opened.source).toBe('converted');
  });

  it('opens the stored file unchecked when signed out of Autodesk', async () => {
    const { forma, models, loader } = setup({ latest: new FormaApiError('Sign in', 401, 'forma.not_connected') });

    const opened = await openModel(model(), { forma, models, loader });

    expect(opened).toMatchObject({ source: 'stored', checked: false });
  });

  it('asks to sign in when signed out and nothing is stored', async () => {
    const { forma, models, loader } = setup({ latest: new FormaApiError('Sign in', 401, 'forma.not_connected') });

    const error = await openModel(model({ latestFragment: null }), { forma, models, loader }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OpenModelError);
    expect((error as OpenModelError).signInNeeded).toBe(true);
  });

  it('opens a model without a Forma file from its stored file', async () => {
    const { forma, models, loader } = setup();

    const opened = await openModel(model({ formaProjectId: null, formaItemId: null }), { forma, models, loader });

    expect(opened).toMatchObject({ source: 'stored', checked: false });
    expect(forma.latestVersion).not.toHaveBeenCalled();
  });

  it('still opens the model when storing fails', async () => {
    const { forma, models, loader, store } = setup({ latest: { versionId: 'urn:v3', versionNumber: 3, fileName: 'S.ifc', sizeBytes: 10 } });
    store.mockRejectedValue(new Error('storage down'));
    const onStoreFailed = vi.fn();

    const opened = await openModel(model(), { forma, models, loader, onStoreFailed });

    expect(opened.source).toBe('converted');
    expect(await opened.saved).toBe('failed');
    expect(onStoreFailed).toHaveBeenCalledWith(expect.objectContaining({ message: 'storage down' }));
  });

  it('passes other Forma errors on', async () => {
    const { forma, models, loader } = setup({ latest: new FormaApiError('No access', 403, 'forma.forbidden') });

    await expect(openModel(model(), { forma, models, loader })).rejects.toMatchObject({ code: 'forma.forbidden' });
  });
});

describe('isCurrent', () => {
  it('needs a stored file of this Fragments version from the latest Forma version', () => {
    const latest = { versionId: 'urn:v2', versionNumber: 2, fileName: '', sizeBytes: null };
    expect(isCurrent(model(), latest)).toBe(true);
    expect(isCurrent(model(), { ...latest, versionId: 'urn:v3' })).toBe(false);
    expect(isCurrent(model(), null)).toBe(true);
    expect(isCurrent(model({ latestFragment: null }), latest)).toBe(false);
  });
});
