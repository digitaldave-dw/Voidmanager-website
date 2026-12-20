/**
 * OrganizationApi: organizations, members, invitations and projects through the Void Manager API
 * (`/api/me`, `/api/organizations/...`, `/api/invitations/...`). Every call acts as the signed-in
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

/** An open invitation for the signed-in user's own email address; accepted without its link. */
export interface MyInvitation {
  id: number;
  organizationId: number;
  organizationName: string;
  role: AssignableRole;
  /** Name of the inviter, or their email address. */
  invitedBy: string | null;
  expiresAt: string;
}

/** An organization of the user's own company (same Microsoft tenant as its owner) they are not in yet. */
export interface JoinableOrganization {
  id: number;
  name: string;
  /** The user asked to join and nobody has decided yet. */
  requested: boolean;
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
  /** Empty while the email address is not verified: those invitations need their link. */
  invitations: MyInvitation[];
  joinableOrganizations: JoinableOrganization[];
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
  /** Created on the website and not in the Revit add-in; removing it deletes it. */
  isWebProject: boolean;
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

/** Someone of the owner's company who asked to join. */
export interface JoinRequest {
  id: number;
  email: string;
  name: string | null;
  requestedAt: string;
}

export interface OrganizationDetail {
  id: number;
  name: string;
  myRole: OrganizationRole;
  members: OrganizationMember[];
  projects: OrganizationProject[];
  /** Open invitations; null unless the caller is owner or admin. */
  invitations: Invitation[] | null;
  /** Open requests to join; null unless the caller is owner or admin. */
  joinRequests: JoinRequest[] | null;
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

  /** Accepts an invitation from `Me.invitations`, so without its token. */
  acceptOwnInvitation(invitationId: number): Promise<MyOrganization> {
    return this.send(`/api/invitations/${invitationId}/accept`, { method: 'POST' });
  }

  requestToJoin(organizationId: number): Promise<JoinableOrganization> {
    return this.send(`/api/organizations/${organizationId}/join-requests`, { method: 'POST' });
  }

  /** The person who asked becomes a member. */
  approveJoinRequest(organizationId: number, requestId: number): Promise<OrganizationMember> {
    return this.send(`/api/organizations/${organizationId}/join-requests/${requestId}/approve`, { method: 'POST' });
  }

  declineJoinRequest(organizationId: number, requestId: number): Promise<void> {
    return this.send(`/api/organizations/${organizationId}/join-requests/${requestId}`, { method: 'DELETE' });
  }

  changeRole(organizationId: number, userId: number, role: AssignableRole): Promise<OrganizationMember> {
    return this.send(`/api/organizations/${organizationId}/members/${userId}`, { method: 'PUT', body: { role } });
  }

  removeMember(organizationId: number, userId: number): Promise<void> {
    return this.send(`/api/organizations/${organizationId}/members/${userId}`, { method: 'DELETE' });
  }

  /** A project that is not in the Revit add-in (yet). */
  createProject(organizationId: number, name: string): Promise<OrganizationProject> {
    return this.send(`/api/organizations/${organizationId}/projects`, { method: 'POST', body: { name } });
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

/** Where a new user starts: the viewer asks them to sign in and then shows their invitations. */
export function startAddress(location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}#/viewer`;
}

/** The link an invitee opens to join: this site's invitation page with the token. */
export function invitationLink(token: string, location: { origin: string; pathname: string } = window.location): string {
  return `${location.origin}${location.pathname}#/invitation?token=${encodeURIComponent(token)}`;
}

/** Mail providers: an address there says nothing about the company. */
const MAIL_PROVIDERS = new Set(['gmail', 'googlemail', 'outlook', 'hotmail', 'live', 'msn', 'icloud', 'me', 'yahoo', 'proton', 'protonmail', 'ziggo', 'kpnmail']);

/** A first guess for the organization's name from the email domain ("ann@acme.nl" gives "Acme"), or ''. */
export function companyFromEmail(email: string): string {
  const labels = (email.split('@')[1] ?? '').toLowerCase().split('.').filter(Boolean);
  // The label before the public suffix: acme.nl, mail.acme.nl and acme.co.uk all give acme.
  const suffix = labels.length > 2 && /^(co|com|org|net|onmicrosoft)$/.test(labels[labels.length - 2]) ? 2 : 1;
  const name = labels[labels.length - suffix - 1] ?? '';
  return MAIL_PROVIDERS.has(name) ? '' : name.charAt(0).toUpperCase() + name.slice(1);
}

/** DD-MM-YYYY in the viewer's time zone. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}
