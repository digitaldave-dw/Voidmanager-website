/**
 * ModelApi: the models of a Void Manager project and their stored converted (Fragments) files.
 *
 * Calls (digitaldave-dw/VoidManagerWeb, Features/Models):
 *   GET    /api/projects/{id}/models                         → ProjectModel[]
 *   POST   /api/projects/{id}/models                         → ProjectModel (201)
 *   DELETE /api/models/{id}                                  → 204
 *   POST   /api/models/{id}/fragments                        → FragmentUpload (201): a short-lived upload link
 *   POST   /api/models/{id}/fragments/{fragmentId}/complete  → ModelFragmentInfo
 *   GET    /api/models/{id}/fragments/latest                 → FragmentDownload: a short-lived download link
 *
 * The browser never gets a permanent storage link: upload and download links expire after a few minutes.
 */

import type { ProjectOrigin } from '../lib/ifcOrigin';

export interface ModelFragmentInfo {
  id: number;
  /** Forma version URN the file was converted from. */
  sourceVersion: string;
  sourceVersionNumber: number | null;
  /** The @thatopen/fragments version that converted it. */
  fragmentsVersion: string;
  sizeBytes: number;
  convertedAt: string;
}

export interface ProjectModel {
  id: number;
  projectId: number;
  name: string;
  revitModelName: string | null;
  discipline: string | null;
  formaProjectId: string | null;
  formaItemId: string | null;
  formaRegion: string | null;
  createdAt: string;
  latestFragment: ModelFragmentInfo | null;
}

export interface AddModelRequest {
  name: string;
  revitModelName?: string | null;
  discipline?: string | null;
  formaProjectId?: string | null;
  formaItemId?: string | null;
  formaRegion?: string | null;
}

export interface RegisterFragmentRequest {
  sourceVersion: string;
  sourceVersionNumber: number | null;
  fragmentsVersion: string;
  sizeBytes: number;
  projectOrigin?: ProjectOrigin | null;
}

export interface FragmentUpload {
  fragmentId: number;
  uploadUrl: string;
  method: string;
  headers: Record<string, string>;
  expiresAt: string;
}

export interface FragmentDownload {
  fragmentId: number;
  sourceVersion: string;
  sourceVersionNumber: number | null;
  fragmentsVersion: string;
  projectOrigin: ProjectOrigin | null;
  sizeBytes: number;
  url: string;
  expiresAt: string;
}

/** An API error with the ProblemDetails `code`, e.g. `model.role_required`. */
export class ModelApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'ModelApiError';
  }
}

export class ModelApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  list(projectId: number): Promise<ProjectModel[]> {
    return this.send(`/api/projects/${projectId}/models`, { method: 'GET' });
  }

  add(projectId: number, request: AddModelRequest): Promise<ProjectModel> {
    return this.send(`/api/projects/${projectId}/models`, json('POST', request));
  }

  async remove(modelId: number): Promise<void> {
    await this.send(`/api/models/${modelId}`, { method: 'DELETE' });
  }

  /** The newest stored converted file, or null when the model has none yet. */
  async latest(modelId: number): Promise<FragmentDownload | null> {
    try {
      return await this.send<FragmentDownload>(`/api/models/${modelId}/fragments/latest`, { method: 'GET' });
    } catch (e) {
      if (e instanceof ModelApiError && e.code === 'model.no_fragment') return null;
      throw e;
    }
  }

  /** Downloads a stored converted file through its short-lived link. */
  async download(link: FragmentDownload): Promise<Uint8Array> {
    const response = await this.fetchFn(link.url, { credentials: 'include' });
    if (!response.ok) throw await toError(response, 'the converted file');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== link.sizeBytes) {
      throw new ModelApiError(`The converted file is ${bytes.length} bytes, expected ${link.sizeBytes}.`, 0, 'model.size');
    }
    return bytes;
  }

  /**
   * Stores a converted file: registers it, sends it to the short-lived upload link, and confirms it.
   * Returns null when this version is already stored (someone else converted it first).
   */
  async store(modelId: number, file: Omit<RegisterFragmentRequest, 'sizeBytes'>, bytes: Uint8Array): Promise<ModelFragmentInfo | null> {
    let upload: FragmentUpload;
    try {
      upload = await this.send<FragmentUpload>(`/api/models/${modelId}/fragments`, json('POST', { ...file, sizeBytes: bytes.length }));
    } catch (e) {
      if (e instanceof ModelApiError && e.code === 'model.already_converted') return null;
      throw e;
    }

    const put = await this.fetchFn(upload.uploadUrl, {
      method: upload.method,
      headers: upload.headers,
      body: bytes as BodyInit,
      credentials: 'include',
    });
    if (!put.ok) throw await toError(put, 'the upload');

    return this.send<ModelFragmentInfo>(`/api/models/${modelId}/fragments/${upload.fragmentId}/complete`, { method: 'POST' });
  }

  private async send<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchFn(this.baseUrl + path, {
        ...init,
        credentials: 'include',
        headers: { Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) },
      });
    } catch (e) {
      throw new ModelApiError(`Cannot reach the Void Manager API at ${this.baseUrl} (${String(e)}).`, 0, null);
    }
    if (!response.ok) throw await toError(response, path);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function toError(response: Response, what: string): Promise<ModelApiError> {
  const problem = (await response.json().catch(() => null)) as { detail?: string; title?: string; code?: string } | null;
  return new ModelApiError(problem?.detail ?? problem?.title ?? `API ${response.status} on ${what}`, response.status, problem?.code ?? null);
}
