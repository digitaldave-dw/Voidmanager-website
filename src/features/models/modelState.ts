/**
 * modelState: what the Models dialog says about a project model, from its stored converted file and
 * what Forma says its latest version is.
 */

import type { FormaVersion } from '../../data/FormaApi';
import type { ProjectModel } from '../../data/ModelApi';
import { FRAGMENTS_VERSION, isCurrent } from './openModel';

/** The result of asking Forma for a model's latest version. */
export type FormaCheck =
  | { tag: 'checking' }
  | { tag: 'latest'; version: FormaVersion }
  | { tag: 'signedOut' }
  | { tag: 'error'; message: string };

export interface ModelState {
  /** 'ready': opens from the stored file; 'convert': opens by converting; 'unknown': cannot tell yet. */
  tone: 'ready' | 'convert' | 'unknown' | 'error';
  text: string;
}

export function modelState(model: ProjectModel, check: FormaCheck | null, fragmentsVersion = FRAGMENTS_VERSION): ModelState {
  const stored = model.latestFragment;
  const storedText = stored ? `Converted v${stored.sourceVersionNumber ?? '?'}` : null;
  const hasForma = Boolean(model.formaProjectId && model.formaItemId);

  if (!hasForma) {
    return stored
      ? { tone: 'ready', text: `${storedText} · no Forma file` }
      : { tone: 'error', text: 'No Forma file and nothing converted' };
  }
  if (check === null || check.tag === 'checking') {
    return { tone: 'unknown', text: storedText ? `${storedText} · checking Forma…` : 'Checking Forma…' };
  }
  if (check.tag === 'signedOut') {
    return stored
      ? { tone: 'ready', text: `${storedText} · sign in to check for newer versions` }
      : { tone: 'error', text: 'Not converted yet · sign in with Autodesk to open' };
  }
  if (check.tag === 'error') {
    return { tone: 'error', text: check.message };
  }

  const latest = check.version;
  if (isCurrent(model, latest, fragmentsVersion)) {
    return { tone: 'ready', text: `${storedText} · up to date` };
  }
  const forma = `v${latest.versionNumber ?? '?'}`;
  if (!stored) return { tone: 'convert', text: `Not converted yet · converts ${forma} on open` };
  if (stored.fragmentsVersion !== fragmentsVersion && stored.sourceVersion === latest.versionId) {
    return { tone: 'convert', text: `${storedText} by an older viewer · converts again on open` };
  }
  return { tone: 'convert', text: `Newer in Forma (${forma}) · converts on open` };
}

/** The model name to suggest for a Forma file: its file name without ".ifc". */
export function suggestedName(fileName: string): string {
  return fileName.replace(/\.ifc$/i, '').trim();
}
