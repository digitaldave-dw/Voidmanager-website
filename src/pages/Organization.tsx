/**
 * Organization page (plan step 5): members and their roles, invitations by email and the projects of the
 * organization. Owner and admins manage; members see the lists. Needs the Void Manager API (VITE_API_URL).
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import TopBar from '../components/TopBar';
import { signInUrl } from '../data/SessionApi';
import { ApiError } from '../data/ApiRepository';
import {
  ASSIGNABLE_ROLES,
  OrganizationApi,
  canManage,
  formatDate,
  invitationLink,
  type AssignableRole,
  type CreatedInvitation,
  type Me,
  type OrganizationDetail,
  type VisibleProject,
} from '../data/OrganizationApi';
import styles from './Organization.module.css';

const API_URL: string | undefined = import.meta.env.VITE_API_URL || undefined;

function initials(text: string): string {
  const words = text.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

function message(e: unknown): string {
  return e instanceof ApiError ? e.detail : e instanceof Error ? e.message : String(e);
}

type Load =
  | { tag: 'loading' }
  | { tag: 'signedOut' }
  | { tag: 'error'; message: string }
  | { tag: 'ready'; me: Me; detail: OrganizationDetail | null; projects: VisibleProject[] };

export default function Organization() {
  const api = useMemo(() => (API_URL ? new OrganizationApi(API_URL) : null), []);
  if (!api) {
    return (
      <Shell>
        <p className={styles.notice}>The organization page needs the Void Manager API; set VITE_API_URL in .env.local.</p>
      </Shell>
    );
  }
  return <OrganizationScreen api={api} />;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <TopBar />
      <div className={styles.content}>{children}</div>
    </div>
  );
}

function OrganizationScreen({ api }: { api: OrganizationApi }) {
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get('org')) || null;
  const [load, setLoad] = useState<Load>({ tag: 'loading' });
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const me = await api.getMe();
      const current = me.organizations.find((o) => o.id === requested) ?? me.organizations[0];
      const [detail, projects] = await Promise.all([
        current ? api.getOrganization(current.id) : Promise.resolve(null),
        api.listProjects().catch(() => [] as VisibleProject[]),
      ]);
      setLoad({ tag: 'ready', me, detail, projects });
    } catch (e) {
      setLoad(e instanceof ApiError && e.status === 401 ? { tag: 'signedOut' } : { tag: 'error', message: message(e) });
    }
  }, [api, requested]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Runs a change, then reloads; shows the server's reason when it is refused. */
  const act = useCallback(
    async (change: () => Promise<unknown>, done?: string) => {
      setNotice(null);
      try {
        await change();
        if (done) setNotice({ kind: 'ok', text: done });
        await reload();
        return true;
      } catch (e) {
        setNotice({ kind: 'error', text: message(e) });
        return false;
      }
    },
    [reload],
  );

  if (load.tag === 'loading') {
    return (
      <Shell>
        <p className={styles.notice}>Loading…</p>
      </Shell>
    );
  }
  if (load.tag === 'signedOut') {
    return (
      <Shell>
        <p className={styles.notice} data-testid="org-signed-out">
          Sign in with Microsoft to see your organization.{' '}
          <a href={signInUrl(API_URL ?? '', window.location.href)}>Sign in</a>
        </p>
      </Shell>
    );
  }
  if (load.tag === 'error') {
    return (
      <Shell>
        <p className={styles.error} role="alert" data-testid="org-error">
          {load.message}
        </p>
      </Shell>
    );
  }

  const { me, detail, projects } = load;
  return (
    <Shell>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title} data-testid="org-name">
            {detail?.name ?? 'Organization'}
          </h1>
          <p className={styles.subtitle}>
            Signed in as {me.name ?? me.email}
            {detail && <> · your role: <span data-testid="org-my-role">{detail.myRole}</span></>}
          </p>
        </div>
        {detail && (
          <div className={styles.stats}>
            <span><b>{detail.members.length}</b> members</span>
            {detail.invitations && <span><b>{detail.invitations.length}</b> open invitations</span>}
            <span><b>{detail.projects.length}</b> projects</span>
          </div>
        )}
        {me.organizations.length > 1 && detail && (
          <label className={styles.switcher}>
            Organization
            <select
              data-testid="org-switch"
              value={detail.id}
              onChange={(e) => setParams({ org: e.target.value })}
            >
              {me.organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {!me.emailVerified && (
        <p className={styles.notice} data-testid="org-unverified">
          Microsoft does not confirm {me.email} as your address, so your project roles in Void Manager do not count
          here: you see the projects of your organizations only. Ask your IT admin to verify the email domain in
          Microsoft Entra.
        </p>
      )}

      {notice && (
        <p className={notice.kind === 'ok' ? styles.ok : styles.error} role="status" data-testid="org-notice" data-kind={notice.kind}>
          {notice.text}
        </p>
      )}

      {detail ? (
        <>
          <Members api={api} detail={detail} me={me} act={act} />
          {detail.invitations && <Invitations api={api} detail={detail} act={act} />}
          <Projects api={api} detail={detail} visible={projects} act={act} />
        </>
      ) : (
        <CreateOrganization api={api} act={act} />
      )}
    </Shell>
  );
}

type Act = (change: () => Promise<unknown>, done?: string) => Promise<boolean>;

/** A button that asks once more before a removal: the first click arms it, the second confirms. */
function ConfirmButton({ label, confirm, onConfirm, testId }: { label: string; confirm: string; onConfirm: () => void; testId: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? styles.danger : styles.quiet}
      data-testid={testId}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
    >
      {armed ? confirm : label}
    </button>
  );
}

function Members({ api, detail, me, act }: { api: OrganizationApi; detail: OrganizationDetail; me: Me; act: Act }) {
  const manager = canManage(detail.myRole);
  return (
    <section className={styles.section} data-testid="org-members">
      <h2 className={styles.sectionTitle}>Members ({detail.members.length})</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Joined</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {detail.members.map((m) => {
            const self = m.userId === me.id;
            const owner = m.role === 'owner';
            return (
              <tr key={m.userId} data-testid="org-member" data-email={m.email}>
                <td>
                  <span className={styles.person}>
                    <span className={styles.avatar} aria-hidden="true">
                      {initials(m.name ?? m.email)}
                    </span>
                    {m.name ?? '–'}
                  </span>
                </td>
                <td className={styles.mono}>{m.email}</td>
                <td>
                  {manager && !owner ? (
                    <select
                      aria-label={`Role of ${m.email}`}
                      data-testid="member-role"
                      value={m.role}
                      onChange={(e) =>
                        void act(
                          () => api.changeRole(detail.id, m.userId, e.target.value as AssignableRole),
                          `${m.email} is now ${e.target.value}.`,
                        )
                      }
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className={owner ? styles.ownerBadge : undefined}>{m.role}</span>
                  )}
                </td>
                <td>{formatDate(m.joinedAt)}</td>
                <td className={styles.actions}>
                  {!owner && (manager || self) && (
                    <ConfirmButton
                      testId="member-remove"
                      label={self ? 'Leave' : 'Remove'}
                      confirm={self ? 'Really leave?' : 'Confirm remove'}
                      onConfirm={() =>
                        void act(
                          () => api.removeMember(detail.id, m.userId),
                          self ? `You left ${detail.name}.` : `${m.email} was removed.`,
                        )
                      }
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!manager && <p className={styles.hint}>Only the owner and admins can change roles, invite people and manage projects.</p>}
    </section>
  );
}

function Invitations({ api, detail, act }: { api: OrganizationApi; detail: OrganizationDetail; act: Act }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AssignableRole>('member');
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [copied, setCopied] = useState(false);
  const invitations = detail.invitations ?? [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    let result: CreatedInvitation | null = null;
    const ok = await act(async () => {
      result = await api.invite(detail.id, email.trim(), role);
    });
    if (ok) {
      setCreated(result);
      setCopied(false);
      setEmail('');
    }
  }

  const link = created ? invitationLink(created.token) : '';

  return (
    <section className={styles.section} data-testid="org-invitations">
      <h2 className={styles.sectionTitle}>Invitations</h2>
      <form className={styles.inline} onSubmit={(e) => void submit(e)}>
        <input
          type="email"
          required
          placeholder="name@company.nl"
          aria-label="Email address to invite"
          data-testid="invite-email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <select aria-label="Role" data-testid="invite-role" value={role} onChange={(e) => setRole(e.target.value as AssignableRole)}>
          {ASSIGNABLE_ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <button type="submit" className={styles.primary} data-testid="invite-submit">
          Invite
        </button>
      </form>

      {created && (
        <div className={styles.created} data-testid="invite-created">
          <p>
            Send this link to <strong>{created.email}</strong>. It works once, for that email address, until{' '}
            {formatDate(created.expiresAt)}. It is shown only now.
          </p>
          <div className={styles.inline}>
            <input readOnly value={link} className={styles.mono} aria-label="Invitation link" data-testid="invite-link" />
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard?.writeText(link).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {invitations.length === 0 ? (
        <p className={styles.hint}>No open invitations.</p>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Email</th>
              <th>Role</th>
              <th>Sent</th>
              <th>Expires</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {invitations.map((i) => (
              <tr key={i.id} data-testid="org-invitation" data-email={i.email}>
                <td className={styles.mono}>{i.email}</td>
                <td>{i.role}</td>
                <td>{formatDate(i.createdAt)}</td>
                <td>{formatDate(i.expiresAt)}</td>
                <td className={styles.actions}>
                  <ConfirmButton
                    testId="invitation-revoke"
                    label="Revoke"
                    confirm="Confirm revoke"
                    onConfirm={() => void act(() => api.revokeInvitation(detail.id, i.id), `The invitation for ${i.email} was revoked.`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Projects({
  api,
  detail,
  visible,
  act,
}: {
  api: OrganizationApi;
  detail: OrganizationDetail;
  visible: VisibleProject[];
  act: Act;
}) {
  const manager = canManage(detail.myRole);
  const inOrganization = new Set(detail.projects.map((p) => p.projectId));
  const candidates = visible.filter((p) => !inOrganization.has(p.id));
  const [pick, setPick] = useState('');

  return (
    <section className={styles.section} data-testid="org-projects">
      <h2 className={styles.sectionTitle}>Projects ({detail.projects.length})</h2>
      {detail.projects.length === 0 ? (
        <p className={styles.hint}>No projects yet. Members see the projects of their organization in the viewer.</p>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Project</th>
              <th>Added</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {detail.projects.map((p) => (
              <tr key={p.name} data-testid="org-project" data-project-id={p.projectId ?? ''}>
                <td>
                  {p.name}
                  {p.projectId === null && <span className={styles.hint}> (not in Void Manager right now)</span>}
                </td>
                <td>{formatDate(p.addedAt)}</td>
                <td className={styles.actions}>
                  {manager && p.projectId !== null && (
                    <ConfirmButton
                      testId="project-remove"
                      label="Remove"
                      confirm="Confirm remove"
                      onConfirm={() =>
                        void act(() => api.removeProject(detail.id, p.projectId!), `${p.name} is no longer part of ${detail.name}.`)
                      }
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {manager && (
        <form
          className={styles.inline}
          onSubmit={(e) => {
            e.preventDefault();
            const id = Number(pick);
            if (!id) return;
            const name = candidates.find((c) => c.id === id)?.name ?? `Project ${id}`;
            void act(() => api.addProject(detail.id, id), `${name} added to ${detail.name}.`).then((ok) => ok && setPick(''));
          }}
        >
          <select aria-label="Project to add" data-testid="project-add-select" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{candidates.length === 0 ? 'No other projects you can see' : 'Add a project…'}</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button type="submit" className={styles.primary} data-testid="project-add" disabled={!pick}>
            Add
          </button>
          <span className={styles.hint}>A project can be added when its owner or administrator in Void Manager is a member.</span>
        </form>
      )}
    </section>
  );
}

function CreateOrganization({ api, act }: { api: OrganizationApi; act: Act }) {
  const [name, setName] = useState('');
  return (
    <section className={styles.section} data-testid="org-create">
      <h2 className={styles.sectionTitle}>Create an organization</h2>
      <p className={styles.hint}>
        You are not in an organization yet. Create one for your company, or ask its admin for an invitation.
      </p>
      <form
        className={styles.inline}
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api.createOrganization(name.trim()), `${name.trim()} was created.`);
        }}
      >
        <input
          required
          maxLength={200}
          placeholder="Company name"
          aria-label="Organization name"
          data-testid="org-create-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className={styles.primary} data-testid="org-create-submit">
          Create
        </button>
      </form>
    </section>
  );
}
