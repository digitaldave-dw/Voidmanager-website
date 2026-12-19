/**
 * openModel: open a project model in the viewer, from its stored converted file when that is current,
 * otherwise from its Forma file (converted in the browser and then stored for the next person).
 *
 * A stored file is current when it was converted from the Forma file's latest version, by the Fragments
 * version this viewer uses. When Forma cannot be checked because the user is not signed in with Autodesk,
 * the stored file is opened anyway and the result says it was not checked.
 */

import { FormaApiError, type FormaApi, type FormaModelRef, type FormaVersion } from '../../data/FormaApi';
import type { ModelApi, ProjectModel } from '../../data/ModelApi';
import type { ProjectOrigin } from '../../lib/ifcOrigin';

/** The @thatopen/fragments version that converts here (package.json; a test keeps them equal). */
export const FRAGMENTS_VERSION = '3.6.1';

export interface OpenProgress {
  label: string;
  percent: number;
  indeterminate?: boolean;
}

export interface ModelLoader {
  /** Converts an IFC and loads it; returns the converted file and the IFC's project origin. */
  loadIfc(
    bytes: Uint8Array,
    id: string,
    onProgress: (p: OpenProgress) => void,
  ): Promise<{ fragments?: Uint8Array; origin?: ProjectOrigin | null }>;
  loadFragments(id: string, bytes: Uint8Array, origin: ProjectOrigin | null): Promise<void>;
}

export interface OpenedModel {
  /** 'stored': the stored converted file; 'converted': the Forma file, converted just now. */
  source: 'stored' | 'converted';
  /** False when Forma could not be asked for its latest version (signed out). */
  checked: boolean;
  /** Forma version number of what was opened, when known. */
  versionNumber: number | null;
  /** Settles once the converted file is stored: 'stored', 'skipped' (nothing to store) or 'failed'. */
  saved: Promise<'stored' | 'skipped' | 'failed'>;
}

export class OpenModelError extends Error {
  constructor(
    message: string,
    /** The user must connect Forma (sign in with Autodesk) to open this model. */
    readonly signInNeeded = false,
  ) {
    super(message);
    this.name = 'OpenModelError';
  }
}

export interface OpenModelOptions {
  models: ModelApi;
  /** Null when the viewer has no Forma access at all. */
  forma: FormaApi | null;
  loader: ModelLoader;
  onProgress?: (p: OpenProgress) => void;
  /** Called when storing the converted file fails (it does not stop the model from opening). */
  onStoreFailed?: (error: unknown) => void;
  fragmentsVersion?: string;
}

/** The Forma file of a project model, or null when it has none. */
export function formaRef(model: ProjectModel): FormaModelRef | null {
  if (!model.formaProjectId || !model.formaItemId) return null;
  return { hubId: '', projectId: model.formaProjectId, itemId: model.formaItemId, name: model.name, region: model.formaRegion };
}

/** Whether a stored converted file is current, given the Forma file's latest version (null: unknown). */
export function isCurrent(model: ProjectModel, latest: FormaVersion | null, fragmentsVersion = FRAGMENTS_VERSION): boolean {
  const stored = model.latestFragment;
  if (!stored || stored.fragmentsVersion !== fragmentsVersion) return false;
  return latest === null || stored.sourceVersion === latest.versionId;
}

export async function openModel(model: ProjectModel, options: OpenModelOptions): Promise<OpenedModel> {
  const { models, forma, loader, onProgress = () => {}, onStoreFailed = () => {} } = options;
  const fragmentsVersion = options.fragmentsVersion ?? FRAGMENTS_VERSION;
  const ref = formaRef(model);

  // 1. Ask Forma for the latest version, unless the model has no Forma file or the user is signed out.
  let latest: FormaVersion | null = null;
  let checked = false;
  let signedOut = false;
  if (ref && forma) {
    onProgress({ label: `Checking ${model.name} in Forma`, percent: 0, indeterminate: true });
    try {
      latest = await forma.latestVersion(ref);
      checked = true;
    } catch (e) {
      if (!(e instanceof FormaApiError && e.signedOut)) throw e;
      signedOut = true;
    }
  }

  // 2. Current stored file (or nothing better to be had): open it.
  const stored = model.latestFragment;
  const canConvert = ref !== null && forma !== null && !signedOut;
  if (stored && (isCurrent(model, latest, fragmentsVersion) || !canConvert)) {
    return openStored(model, { models, loader, onProgress, checked });
  }
  if (!canConvert) {
    throw ref && forma
      ? new OpenModelError(`Connect Forma to open ${model.name}: it has not been converted yet.`, true)
      : new OpenModelError(`${model.name} has no Forma file and no converted file yet.`);
  }

  // 3. Convert the Forma file's latest version, open it, and store the converted file in the background.
  const label = `Downloading ${model.name}`;
  onProgress({ label, percent: 0 });
  const file = await forma!.download(ref!, (percent) => onProgress({ label, percent }));
  const loaded = await loader.loadIfc(file.bytes, model.name, onProgress);

  const sourceVersion = file.versionId ?? latest?.versionId ?? null;
  const sourceVersionNumber = file.versionNumber ?? latest?.versionNumber ?? null;
  const saved: Promise<'stored' | 'skipped' | 'failed'> =
    loaded.fragments && sourceVersion
      ? models
          .store(model.id, { sourceVersion, sourceVersionNumber, fragmentsVersion, projectOrigin: loaded.origin ?? null }, loaded.fragments)
          .then((info): 'stored' | 'skipped' => (info ? 'stored' : 'skipped'))
          .catch((e: unknown) => {
            onStoreFailed(e);
            return 'failed' as const;
          })
      : Promise.resolve('skipped');

  return { source: 'converted', checked, versionNumber: sourceVersionNumber, saved };
}

async function openStored(
  model: ProjectModel,
  { models, loader, onProgress, checked }: Pick<OpenModelOptions, 'models' | 'loader'> & { onProgress: (p: OpenProgress) => void; checked: boolean },
): Promise<OpenedModel> {
  const label = `Downloading ${model.name} (converted)`;
  onProgress({ label, percent: 0, indeterminate: true });
  const link = await models.latest(model.id);
  if (!link) throw new OpenModelError(`${model.name}: its converted file is no longer there. Refresh the list.`);
  const bytes = await models.download(link);
  onProgress({ label: 'Building the 3D view', percent: 100, indeterminate: true });
  await loader.loadFragments(model.name, bytes, link.projectOrigin);
  return { source: 'stored', checked, versionNumber: link.sourceVersionNumber, saved: Promise.resolve('skipped') };
}
