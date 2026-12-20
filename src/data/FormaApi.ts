/**
 * FormaApi — browse the signed-in user's Forma (Autodesk Docs) projects through the Void Manager API
 * and download IFC models from them.
 *
 * Forma is an optional connection after the Microsoft sign-in ("Connect Forma"). The API holds the
 * Autodesk tokens in its own Forma cookie, so every call sends credentials and the browser never sees a
 * token. Connecting is a full-page redirect: `/auth/forma/connect?returnUrl=<this page>`.
 *
 * Calls (digitaldave-dw/VoidManagerWeb, Features/Forma):
 *   GET  /api/forma/session                                   → FormaSession
 *   GET  /api/forma/hubs                                      → FormaHub[]
 *   GET  /api/forma/hubs/{hub}/projects?region=               → FormaProject[]
 *   GET  /api/forma/hubs/{hub}/projects/{p}/top-folders       → FormaEntry[]
 *   GET  /api/forma/projects/{p}/folders/{f}/contents         → FormaEntry[]
 *   GET  /api/forma/projects/{p}/items/{i}/download           → FormaDownload (10-minute link)
 *   GET  /api/forma/projects/{p}/items/{i}/content            → the file, through the API
 *   POST /auth/forma/disconnect
 */

export interface FormaSession {
  configured: boolean;
  /** Whether this browser has connected Forma (signed in with Autodesk). */
  connected: boolean;
  name: string | null;
  email: string | null;
}

export interface FormaHub {
  id: string;
  name: string;
  region: string | null;
  kind: 'acc' | 'team' | 'personal';
}

export interface FormaProject {
  id: string;
  name: string;
  hubId: string;
}

export interface FormaEntry {
  kind: 'folder' | 'file';
  id: string;
  name: string;
  fileType?: string | null;
  versionNumber?: number | null;
  versionId?: string | null;
  sizeBytes?: number | null;
  lastModified?: string | null;
  lastModifiedBy?: string | null;
}

export interface FormaDownload {
  url: string;
  fileName: string;
  versionNumber: number | null;
  versionId: string;
  sizeBytes: number | null;
  expiresAt: string;
}

/** A Forma file picked for the viewer; enough to download its latest version again later. */
export interface FormaModelRef {
  hubId: string;
  projectId: string;
  itemId: string;
  name: string;
  region: string | null;
}

export interface DownloadedModel {
  bytes: Uint8Array;
  fileName: string;
  versionNumber: number | null;
  /** The Forma version URN, when known (not for files Forma only streams through the API). */
  versionId: string | null;
}

/** The latest version of a Forma file, without a download link. */
export interface FormaVersion {
  versionId: string;
  versionNumber: number | null;
  fileName: string;
  sizeBytes: number | null;
}

/** An API error with the ProblemDetails `code`, e.g. `forma.not_connected`. */
export class FormaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'FormaApiError';
  }

  get signedOut(): boolean {
    return this.status === 401;
  }
}

export function isIfc(entry: FormaEntry): boolean {
  return entry.kind === 'file' && (entry.fileType === 'ifc' || /\.ifc$/i.test(entry.name));
}

export class FormaApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  session(): Promise<FormaSession> {
    return this.get('/api/forma/session');
  }

  hubs(): Promise<FormaHub[]> {
    return this.get('/api/forma/hubs');
  }

  projects(hub: FormaHub): Promise<FormaProject[]> {
    return this.get(`/api/forma/hubs/${seg(hub.id)}/projects${region(hub.region)}`);
  }

  topFolders(hub: FormaHub, project: FormaProject): Promise<FormaEntry[]> {
    return this.get(`/api/forma/hubs/${seg(hub.id)}/projects/${seg(project.id)}/top-folders${region(hub.region)}`);
  }

  folder(projectId: string, folderId: string, hubRegion: string | null): Promise<FormaEntry[]> {
    return this.get(`/api/forma/projects/${seg(projectId)}/folders/${seg(folderId)}/contents${region(hubRegion)}`);
  }

  /**
   * Where to send the browser to connect Forma; Autodesk brings it back to `returnUrl`. The API signs in
   * with Microsoft first when nobody is signed in yet.
   */
  connectUrl(returnUrl: string): string {
    return `${this.baseUrl}/auth/forma/connect?returnUrl=${encodeURIComponent(returnUrl)}`;
  }

  /** Forgets the Autodesk sign-in; the Void Manager sign-in stays. */
  async disconnect(): Promise<void> {
    await this.fetchFn(`${this.baseUrl}/auth/forma/disconnect`, { method: 'POST', credentials: 'include' });
  }

  /** The latest version of a Forma file (id and number), to tell whether a converted copy is still current. */
  latestVersion(model: FormaModelRef): Promise<FormaVersion> {
    return this.get(`/api/forma/projects/${seg(model.projectId)}/items/${seg(model.itemId)}/latest${region(model.region)}`);
  }

  /**
   * Downloads the latest version of a Forma file. Tries the short-lived direct link first (no load
   * on the API); if the browser may not read it (CORS) or Forma only serves it through the API,
   * streams it through the API instead. `onProgress` gets 0–100 when the size is known.
   */
  async download(model: FormaModelRef, onProgress?: (percent: number) => void): Promise<DownloadedModel> {
    const item = `/api/forma/projects/${seg(model.projectId)}/items/${seg(model.itemId)}`;
    let link: FormaDownload | null = null;
    try {
      link = await this.get<FormaDownload>(`${item}/download${region(model.region)}`);
    } catch (e) {
      // 409 forma.proxy_only: Forma serves this file only with the user's token, i.e. through the API.
      if (!(e instanceof FormaApiError && e.code === 'forma.proxy_only')) throw e;
    }

    if (link) {
      try {
        const response = await this.fetchFn(link.url);
        if (response.ok) {
          const bytes = await readAll(response, link.sizeBytes, onProgress);
          return { bytes, fileName: link.fileName, versionNumber: link.versionNumber, versionId: link.versionId };
        }
      } catch {
        // Blocked by CORS or the network: fall through to the API.
      }
    }

    const url = `${this.baseUrl}${item}/content${region(model.region)}`;
    const response = await this.fetchFn(url, { credentials: 'include' });
    if (!response.ok) throw await toError(response, `${item}/content`);
    const bytes = await readAll(response, link?.sizeBytes ?? null, onProgress);
    return {
      bytes,
      fileName: link?.fileName ?? fileNameOf(response) ?? model.name,
      versionNumber: link?.versionNumber ?? null,
      versionId: link?.versionId ?? null,
    };
  }

  private async get<T>(path: string): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchFn(this.baseUrl + path, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
    } catch (e) {
      throw new FormaApiError(`Cannot reach the Void Manager API at ${this.baseUrl} (${String(e)}).`, 0, null);
    }
    if (!response.ok) throw await toError(response, path);
    return (await response.json()) as T;
  }
}

// ---------------------------------------------------------------------------
// Models picked per Void Manager project, so "load these again" is one click.
// (Until the API can store them in web.ProjectModel.)
// ---------------------------------------------------------------------------

const MODELS_KEY = 'vm.forma.models:';

export function rememberModels(project: string | null, models: FormaModelRef[]): void {
  try {
    localStorage.setItem(MODELS_KEY + (project ?? '*'), JSON.stringify(models));
  } catch {
    // Storage full or blocked: remembering is a convenience only.
  }
}

export function recallModels(project: string | null): FormaModelRef[] {
  try {
    const raw = localStorage.getItem(MODELS_KEY + (project ?? '*'));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isModelRef) : [];
  } catch {
    return [];
  }
}

function isModelRef(value: unknown): value is FormaModelRef {
  const v = value as Partial<FormaModelRef> | null;
  return typeof v?.hubId === 'string' && typeof v.projectId === 'string' && typeof v.itemId === 'string' && typeof v.name === 'string';
}

// ---------------------------------------------------------------------------
// Coming back from Autodesk sign-in (full-page redirect)
// ---------------------------------------------------------------------------

const RESUME_KEY = 'vm.forma.resume';

export interface FormaResume {
  /** Void Manager project selected before signing in. */
  project: string | null;
  /** Which dialog to reopen: the Forma picker (default) or the project's models. */
  dialog?: 'forma' | 'models';
}

/** Remember to reopen the Forma picker after the sign-in redirect. */
export function markResumeAfterSignIn(resume: FormaResume): void {
  try {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify(resume));
  } catch {
    // Without storage the user just opens the picker again.
  }
}

/** Reads (and clears) the resume marker, and whether connecting Forma failed (`?forma=signin-failed`). */
export function takeSignInResult(location: Location = window.location): { resume: FormaResume | null; failed: boolean } {
  let resume: FormaResume | null = null;
  try {
    const raw = sessionStorage.getItem(RESUME_KEY);
    sessionStorage.removeItem(RESUME_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<FormaResume>) : null;
    if (parsed) {
      resume = { project: typeof parsed.project === 'string' ? parsed.project : null };
      if (parsed.dialog === 'models') resume.dialog = 'models';
    }
  } catch {
    resume = null;
  }

  const params = new URLSearchParams(location.search);
  const failed = params.get('forma') === 'signin-failed';
  if (params.has('forma')) {
    params.delete('forma');
    const query = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  }
  return { resume, failed };
}

// ---------------------------------------------------------------------------

function seg(value: string): string {
  return encodeURIComponent(value);
}

function region(value: string | null): string {
  return value ? `?region=${encodeURIComponent(value)}` : '';
}

async function toError(response: Response, path: string): Promise<FormaApiError> {
  const problem = (await response.json().catch(() => null)) as { detail?: string; title?: string; code?: string } | null;
  return new FormaApiError(
    problem?.detail ?? problem?.title ?? `API ${response.status} on ${path}`,
    response.status,
    problem?.code ?? null,
  );
}

function fileNameOf(response: Response): string | null {
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1] : null;
}

/** Reads a response body, reporting progress against `expected` bytes (or Content-Length). */
async function readAll(response: Response, expected: number | null, onProgress?: (percent: number) => void): Promise<Uint8Array> {
  const total = expected ?? (Number(response.headers.get('Content-Length')) || null);
  if (!response.body || !onProgress || !total) {
    return new Uint8Array(await response.arrayBuffer());
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(100, (received / total) * 100));
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
