/**
 * ApiRepository — VoidRepository over the Void Manager web API (digitaldave-dw/VoidManagerWeb).
 *
 * Calls:
 *   GET /api/projects                                   → ProjectSummary[] (+ company, counts)
 *   GET /api/projects/{id}/voids?includeClosed=<bool>   → VoidItem[]
 *   GET /api/projects/{id}/status-targets               → statuses the user's project roles allow
 *   GET /api/voids/{id}                                 → VoidDetail (void, history, allowed statuses)
 *   PATCH /api/voids/{id}/status                        → VoidDetail (void + Core's warning)
 *
 * The API returns voids per project ID; the UI filters by project name, so names are mapped
 * to IDs from the last listProjects() call (a second project of the same name is listed as "name (2)"). Without a project, voids of all projects are fetched.
 * Sizes and coordinates arrive in Revit internal mm.
 *
 * Status changes are saved by the API, which checks Core's rules and the user's project role.
 * Requests carry the sign-in cookie (credentials: 'include'); the API allows this origin with credentials.
 */

import { isApprovalStatus, type ApprovalStatus } from './schema';
import type {
  ListVoidsOptions,
  ProjectSummary,
  StatusChangeInput,
  StatusChangeResult,
  CommentThread,
  VoidComment,
  VoidCommentSummary,
  VoidDetail,
  VoidHistoryEntry,
  VoidRepository,
  VoidRow,
} from './VoidRepository';

interface ApiPoint {
  x: number;
  y: number;
  z: number;
}

interface ApiProject {
  id: number;
  name: string;
  company: string | null;
}

interface ApiVoid {
  id: number;
  externalId: string | null;
  type: string;
  status: string;
  assignedTo: string | null;
  story: { name: string; elevationMm: number | null } | null;
  host: string | null;
  sizeMm: { diameter: number | null; width: number | null; height: number | null };
  thicknessMm: number | null;
  location: ApiPoint | null;
  direction: ApiPoint | null;
  sequenceName: string | null;
  isClosed: boolean;
}

/** A refused API call. `detail` is the server's explanation, fit to show to the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly detail: string,
  ) {
    super(`API ${status} on ${path}: ${detail}`);
    this.name = 'ApiError';
  }
}

/** What to show for a failed call: the server's reason when there is one. */
export function errorText(e: unknown): string {
  return e instanceof ApiError ? e.detail : e instanceof Error ? e.message : String(e);
}

interface ApiVoidDetail {
  projectId: number;
  void: ApiVoid;
  history?: VoidHistoryEntry[];
  statusOptions?: { status: string; warning: string | null }[];
  warning: string | null;
}

export class ApiRepository implements VoidRepository {
  private projectIds = new Map<string, number>();
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const projects = await this.get<ApiProject[]>('/api/projects');
    this.projectIds = new Map();
    // Two companies can each have a project of the same name, and one person can see both.
    const names = new Set(projects.map((p) => p.name));
    for (const p of projects) {
      let name = p.name;
      for (let n = 2; this.projectIds.has(name); n++) {
        const candidate = `${p.name} (${n})`;
        if (!names.has(candidate)) name = candidate;
      }
      this.projectIds.set(name, p.id);
    }
    return [...this.projectIds].map(([name, id]) => ({ id, name }));
  }

  async listVoids(opts: ListVoidsOptions = {}): Promise<VoidRow[]> {
    if (this.projectIds.size === 0) await this.listProjects();

    let ids: number[];
    if (opts.projectName === undefined) {
      ids = [...this.projectIds.values()];
    } else {
      const id = this.projectIds.get(opts.projectName);
      if (id === undefined) throw new Error(`[ApiRepository] Unknown project "${opts.projectName}".`);
      ids = [id];
    }

    const query = `includeClosed=${opts.includeClosed ? 'true' : 'false'}`;
    const perProject = await Promise.all(
      ids.map(async (id) => {
        const [voids, allowed] = await Promise.all([
          this.get<ApiVoid[]>(`/api/projects/${id}/voids?${query}`),
          this.statusTargets(id),
        ]);
        return voids.map((v) => withAllowed(toVoidRow(v), allowed));
      }),
    );
    return perProject.flat();
  }

  /**
   * The statuses the user's roles allow in a project, so the list offers only those.
   * Undefined from an API without the endpoint (404): every status is offered and the API refuses
   * what the role may not do, as before.
   */
  private async statusTargets(projectId: number): Promise<ApprovalStatus[] | undefined> {
    try {
      const statuses = await this.get<string[]>(`/api/projects/${projectId}/status-targets`);
      // Core knows more statuses (on hold, cancelled…) than the web app shows; leave those out.
      return statuses.filter(isApprovalStatus);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return undefined;
      throw e;
    }
  }

  async updateVoidStatus(voidId: number, status: ApprovalStatus, input: StatusChangeInput = {}): Promise<StatusChangeResult> {
    const detail = await this.send<ApiVoidDetail>(`/api/voids/${voidId}/status`, {
      method: 'PATCH',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status,
        expectedStatus: input.expectedStatus ?? null,
        reason: input.reason ?? null,
      }),
    });
    return { status: toVoidRow(detail.void).status, warning: detail.warning ?? null };
  }

  async getVoidDetail(voidId: number): Promise<VoidDetail> {
    const d = await this.get<ApiVoidDetail>(`/api/voids/${voidId}`);
    return {
      projectId: d.projectId,
      void: toVoidRow(d.void),
      history: d.history ?? [],
      // Core knows more statuses (on hold, cancelled…) than the web app shows; leave those out.
      statusOptions: (d.statusOptions ?? []).flatMap((o) =>
        isApprovalStatus(o.status) ? [{ status: o.status, warning: o.warning ?? null }] : [],
      ),
    };
  }

  readonly hasComments = true;

  getComments(voidId: number): Promise<CommentThread> {
    return this.get<CommentThread>(`/api/voids/${voidId}/comments`);
  }

  addComment(voidId: number, body: string): Promise<VoidComment> {
    return this.send<VoidComment>(`/api/voids/${voidId}/comments`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    });
  }

  getCommentSummary(projectId: number): Promise<VoidCommentSummary[]> {
    return this.get<VoidCommentSummary[]>(`/api/projects/${projectId}/comment-summary`);
  }

  async markCommentsRead(voidId: number, upToCommentId: number): Promise<void> {
    await this.send<void>(`/api/voids/${voidId}/comments/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upToCommentId }),
    });
  }

  private get<T>(path: string): Promise<T> {
    return this.send<T>(path, { headers: { Accept: 'application/json' } });
  }

  private async send<T>(path: string, init: RequestInit): Promise<T> {
    const url = this.baseUrl + path;
    let response: Response;
    try {
      response = await this.fetchFn(url, { ...init, credentials: 'include' });
    } catch (e) {
      throw new Error(`Cannot reach the Void Manager API at ${this.baseUrl} (${String(e)}).`);
    }
    if (!response.ok) {
      // ProblemDetails: { title, detail, code }
      const problem = (await response.json().catch(() => null)) as { detail?: string; title?: string } | null;
      throw new ApiError(response.status, path, problem?.detail ?? problem?.title ?? response.statusText);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}

/** A closed void can't change status, whatever the role allows. */
function withAllowed(row: VoidRow, allowed: ApprovalStatus[] | undefined): VoidRow {
  if (allowed === undefined) return row;
  return { ...row, allowedStatuses: row.isClosed ? [] : allowed };
}

function toVoidRow(v: ApiVoid): VoidRow {
  if (!isApprovalStatus(v.status)) {
    throw new Error(`[ApiRepository] Void ${v.id} has unknown status "${v.status}".`);
  }
  if (v.type !== 'circle' && v.type !== 'rectangle') {
    throw new Error(`[ApiRepository] Void ${v.id} has unknown type "${v.type}".`);
  }
  const size = v.sizeMm;
  return {
    id: v.id,
    externalId: v.externalId,
    type: v.type,
    status: v.status,
    assignedTo: v.assignedTo,
    story: v.story ? { name: v.story.name, elevation: v.story.elevationMm } : null,
    host: v.host,
    sizeMm: v.type === 'circle'
      ? { diameter: size.diameter ?? undefined }
      : { width: size.width ?? undefined, height: size.height ?? undefined },
    thicknessMm: v.thicknessMm,
    location: v.location,
    direction: v.direction,
    sequenceName: v.sequenceName,
    isClosed: v.isClosed,
  };
}
