import { describe, expect, it } from 'vitest';
import type { ProjectModel } from '../../data/ModelApi';
import { modelState, suggestedName } from './modelState';
import { FRAGMENTS_VERSION } from './openModel';

function model(overrides: Partial<ProjectModel> = {}): ProjectModel {
  return {
    id: 1,
    projectId: 7,
    name: 'Structure',
    revitModelName: null,
    discipline: null,
    formaProjectId: 'b.p1',
    formaItemId: 'urn:item',
    formaRegion: null,
    createdAt: '',
    latestFragment: { id: 2, sourceVersion: 'urn:v2', sourceVersionNumber: 2, fragmentsVersion: FRAGMENTS_VERSION, sizeBytes: 1, convertedAt: '' },
    ...overrides,
  };
}

const latest = (versionId: string, versionNumber: number) => ({ tag: 'latest' as const, version: { versionId, versionNumber, fileName: '', sizeBytes: null } });

describe('modelState', () => {
  it('says a stored file of the latest version is up to date', () => {
    expect(modelState(model(), latest('urn:v2', 2))).toEqual({ tone: 'ready', text: 'Converted v2 · up to date' });
  });

  it('says a newer Forma version converts on open', () => {
    expect(modelState(model(), latest('urn:v3', 3))).toEqual({ tone: 'convert', text: 'Newer in Forma (v3) · converts on open' });
  });

  it('says a file converted by another Fragments version converts again', () => {
    const old = model();
    old.latestFragment!.fragmentsVersion = '3.5.0';
    expect(modelState(old, latest('urn:v2', 2)).text).toBe('Converted v2 by an older viewer · converts again on open');
  });

  it('says a model never converted converts on open', () => {
    expect(modelState(model({ latestFragment: null }), latest('urn:v1', 1)).text).toBe('Not converted yet · converts v1 on open');
  });

  it('asks to connect Forma when it cannot be checked', () => {
    expect(modelState(model(), { tag: 'signedOut' }).tone).toBe('ready');
    expect(modelState(model({ latestFragment: null }), { tag: 'signedOut' }).tone).toBe('error');
  });

  it('handles models without a Forma file', () => {
    expect(modelState(model({ formaItemId: null }), null).text).toBe('Converted v2 · no Forma file');
    expect(modelState(model({ formaItemId: null, latestFragment: null }), null).tone).toBe('error');
  });

  it('shows checking while Forma is asked', () => {
    expect(modelState(model(), { tag: 'checking' })).toEqual({ tone: 'unknown', text: 'Converted v2 · checking Forma…' });
  });
});

describe('suggestedName', () => {
  it('drops the .ifc extension', () => {
    expect(suggestedName('Structure.IFC')).toBe('Structure');
  });
});
