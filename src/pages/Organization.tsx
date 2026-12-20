/**
 * Organization page: members and their roles, requests to join, invitations by email and the projects of the
 * organization. Owner and admins manage; members see the lists. A user without an organization gets the
 * onboarding (Welcome) instead. Needs the Void Manager API (VITE_API_URL).
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Shell from '../components/PageShell';
import { ApiError, errorText as message } from '../data/ApiRepository';
import {
  ASSIGNABLE_ROLES,
  OrganizationApi,
  canManage,
  formatDate,
  invitationLink,
  startAddress,
  type AssignableRole,
  type CreatedInvitation,
  type Me,
  type MyOrganization,
  type OrganizationDetail,
  type VisibleProject,
} from '../data/OrganizationApi';
import { JoinableOrganizations, MyInvitations, Welcome } from '../features/start/Onboarding';
import SignInScreen from '../features/start/SignInScreen';
import { ConnectionError, NoServer } from '../features/start/StartCard';
import styles from './Organization.module.css';

const API_URL: string | undefined = import.meta.env.VITE_API_URL || undefined;

function initials(text: string): string {
  const words = text.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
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
        <NoServer />
      </Shell>
    );
  }
  return <OrganizationScreen api={api} />;
}

function OrganizationScreen({ api }: { api: OrganizationApi }) {
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get('org')) || null;
  const [load, setLoad] = useState<Load>({ tag: 'loading' });
  const [notice, setNotice] = useState<NoticeText | null>(null);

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
        <SignInScreen apiUrl={API_URL ?? ''} />
      </Shell>
    );
  }
  if (load.tag === 'error') {
    return (
      <Shell>
        <ConnectionError
          message={load.message}
          onRetry={() => {
            setLoad({ tag: 'loading' });
            void reload();
          }}
        />
      </Shell>
    );
  }

  const { me, detail, projects } = load;

  /** Shows the organization the user just joined or created. */
  const open = (organization: Pick<MyOrganization, 'id' | 'name'>, done: string) => {
    setNotice({ kind: 'ok', text: done });
    if (requested === organization.id) void reload();
    else setParams({ org: String(organization.id) });
  };
  const joined = (o: MyOrganization) => open(o, `You joined ${o.name} as ${o.role}.`);

  if (!detail) {
    return (
      <Shell>
        {notice && <Notice notice={notice} />}
        <Welcome api={api} me={me} onJoined={joined} onCreated={(o) => open(o, `${o.name} was created.`)} />
      </Shell>
    );
  }
  return (
    <Shell>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title} data-testid="org-name">
            {detail.name}
          </h1>
          <p className={styles.subtitle}>
            Signed in as {me.name ?? me.email}
            {' · your role: '}
            <span data-testid="org-my-role">{detail.myRole}</span>
          </p>
        </div>
        <div className={styles.stats}>
          <span><b>{detail.members.length}</b> {detail.members.length === 1 ? 'member' : 'members'}</span>
          {detail.invitations && <span><b>{detail.invitations.length}</b> open invitations</span>}
          <span><b>{detail.projects.length}</b> projects</span>
        </div>
        {me.organizations.length > 1 && (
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

      {notice && <Notice notice={notice} />}

      <MyInvitations api={api} invitations={me.invitations} onJoined={joined} />
      <NextSteps detail={detail} />
      <JoinRequests api={api} detail={detail} act={act} />
      <Members api={api} detail={detail} me={me} act={act} />
      {detail.invitations && <Invitations api={api} detail={detail} act={act} />}
      <Projects api={api} detail={detail} visible={projects} act={act} />
      <JoinableOrganizations api={api} organizations={me.joinableOrganizations} />
    </Shell>
  );
}

interface NoticeText {
  kind: 'ok' | 'error';
  text: string;
}

function Notice({ notice }: { notice: NoticeText }) {
  return (
    <p className={notice.kind === 'ok' ? styles.ok : styles.error} role="status" data-testid="org-notice" data-kind={notice.kind}>
      {notice.text}
    </p>
  );
}

/** What a new organization still needs, for its owner and admins; gone once both are done. */
function NextSteps({ detail }: { detail: OrganizationDetail }) {
  if (!canManage(detail.myRole)) return null;
  const alone = detail.members.length === 1 && (detail.invitations ?? []).length === 0;
  const empty = detail.projects.length === 0;
  if (!alone && !empty) return null;
  return (
    <section className={styles.section} data-testid="org-next-steps">
      <h2 className={styles.sectionTitle}>Next steps</h2>
      <ul className={styles.steps}>
        {alone && <li>Invite your team by email address, under Invitations.</li>}
        {empty && <li>Create your projects, or add the ones from Revit, under Projects. Every member then sees them in the viewer.</li>}
      </ul>
    </section>
  );
}

/** Colleagues who asked to join (null for plain members); approving makes them a member. */
function JoinRequests({ api, detail, act }: { api: OrganizationApi; detail: OrganizationDetail; act: Act }) {
  const requests = detail.joinRequests ?? [];
  if (requests.length === 0) return null;
  return (
    <section className={styles.section} data-testid="org-join-requests">
      <h2 className={styles.sectionTitle}>Requests to join ({requests.length})</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Requested</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => (
            <tr key={r.id} data-testid="org-join-request" data-email={r.email}>
              <td>{r.name ?? '–'}</td>
              <td className={styles.mono}>{r.email}</td>
              <td>{formatDate(r.requestedAt)}</td>
              <td className={styles.actions}>
                <button
                  type="button"
                  className={styles.primary}
                  data-testid="join-request-approve"
                  onClick={() => void act(() => api.approveJoinRequest(detail.id, r.id), `${r.name ?? r.email} is now a member.`)}
                >
                  Approve
                </button>{' '}
                <ConfirmButton
                  testId="join-request-decline"
                  label="Decline"
                  confirm="Confirm decline"
                  onConfirm={() =>
                    void act(() => api.declineJoinRequest(detail.id, r.id), `The request of ${r.name ?? r.email} was declined.`)
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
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
  const invitations = detail.invitations ?? [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    let result: CreatedInvitation | null = null;
    const ok = await act(async () => {
      result = await api.invite(detail.id, email.trim(), role);
    });
    if (ok) {
      setCreated(result);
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
            Now tell <strong>{created.email}</strong> to sign in here with that address; the invitation is then waiting
            for them until {formatDate(created.expiresAt)}. No email is sent.
          </p>
          <CopyField value={startAddress()} label="Website address" testId="invite-address" />
          <details>
            <summary>They do not see the invitation? Send a personal link</summary>
            <p className={styles.hint}>It works once, for that email address only, and is shown only now.</p>
            <CopyField value={link} label="Invitation link" testId="invite-link" />
          </details>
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

/** A read-only value with a Copy button. */
function CopyField({ value, label, testId }: { value: string; label: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.inline}>
      <input readOnly value={value} className={styles.mono} aria-label={label} data-testid={testId} />
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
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
  const [name, setName] = useState('');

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
              <th>From</th>
              <th>Added</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {detail.projects.map((p) => (
              <tr key={p.name} data-testid="org-project" data-project-id={p.projectId ?? ''}>
                <td>
                  {p.projectId === null ? p.name : <Link to={`/viewer?project=${p.projectId}`}>{p.name}</Link>}
                  {p.projectId === null && <span className={styles.hint}> (not in Void Manager right now)</span>}
                </td>
                <td>{p.isWebProject ? 'Website' : 'Revit add-in'}</td>
                <td>{formatDate(p.addedAt)}</td>
                <td className={styles.actions}>
                  {manager && p.projectId !== null && (
                    <ConfirmButton
                      testId="project-remove"
                      label={p.isWebProject ? 'Delete' : 'Remove'}
                      confirm={p.isWebProject ? 'Confirm delete' : 'Confirm remove'}
                      onConfirm={() =>
                        void act(
                          () => api.removeProject(detail.id, p.projectId!),
                          p.isWebProject ? `${p.name} is deleted.` : `${p.name} is no longer part of ${detail.name}.`,
                        )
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
            const wanted = name.trim();
            if (!wanted) return;
            void act(() => api.createProject(detail.id, wanted), `${wanted} is created. Open it to add models.`).then(
              (ok) => ok && setName(''),
            );
          }}
        >
          <input
            type="text"
            aria-label="Name of the new project"
            data-testid="project-create-name"
            placeholder="Name of the new project"
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className={styles.primary} data-testid="project-create" disabled={!name.trim()}>
            Create project
          </button>
          <span className={styles.hint}>
            Use the name the project has, or will have, in the Revit add-in: adding that project later joins the two.
          </span>
        </form>
      )}

      {manager && candidates.length === 0 && (
        <p className={styles.hint} data-testid="project-add-hint">
          Projects from the Revit add-in can be added by someone with a role in them there. You have no role in another
          project; invite its owner or administrator as admin, and they can add it here.
        </p>
      )}

      {manager && candidates.length > 0 && (
        <form
          className={styles.inline}
          onSubmit={(e) => {
            e.preventDefault();
            const id = Number(pick);
            if (!id) return;
            const added = candidates.find((c) => c.id === id)?.name ?? `Project ${id}`;
            void act(() => api.addProject(detail.id, id), `${added} added to ${detail.name}.`).then((ok) => ok && setPick(''));
          }}
        >
          <select aria-label="Project to add" data-testid="project-add-select" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add a project from Revit…</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button type="submit" className={styles.primary} data-testid="project-add" disabled={!pick}>
            Add
          </button>
          <span className={styles.hint}>
            A project can be added when its owner or administrator in the Revit add-in is a member.
          </span>
        </form>
      )}
    </section>
  );
}
