/**
 * OrganizationApi: organizations, members, invitations and projects through the Void Manager API
 * (`/api/me`, `/api/organizations/...`, `/api/invitations/accept`). Every call acts as the signed-in
 * user (Microsoft sign-in cookie, `credentials: 'include'`); refusals throw ApiError with the server's reason.
 */

import { ApiError } from './ApiRepository';

export type OrganizationRole = 'owner' | 'admin' | 'member';

/** Roles that can be given by invitation or role change; ownership is not handed over this way. */
export const ASSIGNABLE_ROLES = ['admin', 'member'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export function canManage(role: OrganizationRole): boolean {
  return role === 'owner' || role === 'admin';
}

export interface MyOrganization {
  id: number;
  name: string;
  role: OrganizationRole;
}

export interface Me {
  id: number;
  email: string;
  name: string | null;
  /**
   * Whether Microsoft vouches for the email address. Without it, Core's project roles do not count: the
   * user sees only the projects of their organizations.
   */
  emailVerified: boolean;
  organizations: MyOrganization[];
}

export interface OrganizationMember {
  /** Web user ID (web.AppUser), not a Core user ID. */
  userId: number;
  email: string;
  name: string | null;
  role: OrganizationRole;
  joinedAt: string;
}

export interface OrganizationProject {
  name: string;
  /** Null while Core has no valid project of that name. */
  projectId: number | null;
  addedAt: string;
}

export interface Invitation {
  id: number;
  email: string;
  role: AssignableRole;
  createdAt: string;
  expiresAt: string;
}

export interface CreatedInvitation {
  id: number;
  email: string;
  role: AssignableRole;
  expiresAt: string;
  /** Shown only once; the database keeps a hash. */
  token: string;
}

export interface OrganizationDetail {
  id: number;
  name: string;
  myRole: OrganizationRole;
  members: OrganizationMember[];
  projects: OrganizationProject[];
  /** Open invitations; null unless the caller is owner or admin. */
  invitations: Invitation[] | null;
}

/** A project the signed-in user can see (GET /api/projects). */
export interface VisibleProject {
  id: number;
  name: string;
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export class OrganizationApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  getMe(): Promise<Me> {
    return this.send('/api/me');
  }

  getOrganization(id: number): Promise<OrganizationDetail> {
    return this.send(`/api/organizations/${id}`);
  }

  createOrganization(name: string): Promise<OrganizationDetail> {
    return this.send('/api/organizations', { method: 'POST', body: { name } });
  }

  invite(organizationId: number, email: string, role: AssignableRole): Promise<CreatedInvitation> {
    return this.send(`/api/organizations/${organizationId}/invitations`, { method: 'POST', body: { email, role } });
  }

  revokeInvitation(organizationId: number, invitationId: number): Promise<void> {
    return this.send(`/api/organizations/${organizationId}/invitations/${invitationId}`, { method: 'DELETE' });
  }

  acceptInvitation(token: string): Promise<MyOrganization> {
    return this.send('/api/invitations/accept', { method: 'POST', body: { token } });
  }

  changeRole(organizationId: number, userId: number, role: AssignableRole): Promise<OrganizationMember> {
    return this.send(`/api/organizations/${organizationId}/members/${userId}`, { method: 'PUT', body: { role } });
  }

  removeMember(organizationId: number, userId: number): Promise<void> {
    return this.send(`/api/organizations/${organizationId}/members/${userId}`, { method: 'DELETE' });
  }

  addProject(organizationId: number, projectId: number): Promise<OrganizationProject> {
    return this.send(`/api/organizations/${organizationId}/projects/${projectId}`, { method: 'PUT' });
  }

  removeProject(organizationId: number, projectId: number): Promise<void> {
    return this.send(`/api/organizations/${organizationId}/projects/${projectId}`, { method: 'DELETE' });
  }

  listProjects(): Promise<VisibleProject[]> {
    return this.send('/api/projects');
  }

  private async send<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchFn(this.baseUrl + path, {
        method: options.method ?? 'GET',
        headers: options.body === undefined ? { Accept: 'application/json' } : JSON_HEADERS,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        credentials: 'include',
      });
    } catch (e) {
      throw new Error(`Cannot reach the Void Manager API at ${this.baseUrl} (${String(e)}).`);
    }
    if (!response.ok) {
      const problem = (await response.json().catch(() => null)) as { detail?: string; title?: string } | null;
      throw new ApiError(response.status, path, problem?.detail ?? problem?.title ?? response.statusText);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
}

/** The link an invitee opens to join: this site's invitation page with the token. */
export function invitationLink(token: string, location: { origin: string; pathname: string } = window.location): string {
  return `${location.origin}${location.pathname}#/invitation?token=${encodeURIComponent(token)}`;
}

/** DD-MM-YYYY in the viewer's time zone. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}
