/**
 * How a signed-in user gets into an organization: accept an invitation, ask to join the organization of
 * their company, or set up a new one. `Welcome` shows all three to a user without an organization; the
 * Organization page shows the first two to members as well.
 */

import { useState, type FormEvent } from 'react';
import { errorText } from '../../data/ApiRepository';
import {
  companyFromEmail,
  formatDate,
  type JoinableOrganization,
  type Me,
  type MyInvitation,
  type MyOrganization,
  type OrganizationApi,
} from '../../data/OrganizationApi';
import styles from '../../pages/Organization.module.css';

/** A new organization, as far as the pages need it to open it. */
type CreatedOrganization = Pick<MyOrganization, 'id' | 'name'>;

/** One call at a time, with the server's reason when it is refused. */
function useCall() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<T>(call: () => Promise<T>, done: (result: T) => void) {
    setBusy(true);
    setError(null);
    try {
      done(await call());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function CallError({ text }: { text: string | null }) {
  return text === null ? null : (
    <p className={styles.error} role="alert" data-testid="onboarding-error">
      {text}
    </p>
  );
}

export function MyInvitations({
  api,
  invitations,
  onJoined,
}: {
  api: OrganizationApi;
  invitations: MyInvitation[];
  onJoined: (organization: MyOrganization) => void;
}) {
  const { busy, error, run } = useCall();
  if (invitations.length === 0) return null;
  return (
    <section className={styles.section} data-testid="my-invitations">
      <h2 className={styles.sectionTitle}>You are invited</h2>
      {invitations.map((i) => (
        <div key={i.id} className={styles.offer} data-testid="my-invitation">
          <div>
            <strong>{i.organizationName}</strong>
            <p className={styles.hint}>
              {i.invitedBy ? `${i.invitedBy} invited you` : 'You were invited'} as {i.role}. Open until{' '}
              {formatDate(i.expiresAt)}.
            </p>
          </div>
          <button
            type="button"
            className={styles.primary}
            data-testid="my-invitation-accept"
            disabled={busy}
            onClick={() => void run(() => api.acceptOwnInvitation(i.id), onJoined)}
          >
            Join
          </button>
        </div>
      ))}
      <CallError text={error} />
    </section>
  );
}

export function JoinableOrganizations({ api, organizations }: { api: OrganizationApi; organizations: JoinableOrganization[] }) {
  const { busy, error, run } = useCall();
  const [asked, setAsked] = useState<number[]>([]);
  if (organizations.length === 0) return null;
  return (
    <section className={styles.section} data-testid="joinable-organizations">
      <h2 className={styles.sectionTitle}>Your company is already here</h2>
      {organizations.map((o) => {
        const requested = o.requested || asked.includes(o.id);
        return (
          <div key={o.id} className={styles.offer} data-testid="joinable-organization">
            <div>
              <strong>{o.name}</strong>
              <p className={styles.hint}>
                {requested
                  ? 'Requested. The owner or an admin approves it on their Organization page. No email is sent, so let them know.'
                  : 'Ask to join; its owner or an admin decides.'}
              </p>
            </div>
            {requested ? (
              <span className={styles.hint} data-testid="join-requested">
                Waiting for approval
              </span>
            ) : (
              <button
                type="button"
                className={styles.primary}
                data-testid="join-request"
                disabled={busy}
                onClick={() => void run(() => api.requestToJoin(o.id), () => setAsked((ids) => [...ids, o.id]))}
              >
                Request to join
              </button>
            )}
          </div>
        );
      })}
      <CallError text={error} />
    </section>
  );
}

function CreateOrganization({
  api,
  email,
  alternative,
  onCreated,
}: {
  api: OrganizationApi;
  email: string;
  /** There is something to join above, so this is the second choice. */
  alternative: boolean;
  onCreated: (organization: CreatedOrganization) => void;
}) {
  const { busy, error, run } = useCall();
  const [name, setName] = useState(() => companyFromEmail(email));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim() !== '') void run(() => api.createOrganization(name.trim()), onCreated);
  }

  return (
    <section className={styles.section} data-testid="org-create">
      <h2 className={styles.sectionTitle}>{alternative ? 'Or set up a new organization' : 'Set up your organization'}</h2>
      <p className={styles.hint}>You become its owner. Next you invite your team and add your projects.</p>
      <form className={styles.inline} onSubmit={submit}>
        <input
          required
          maxLength={200}
          placeholder="Company name"
          aria-label="Organization name"
          data-testid="org-create-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="submit"
          className={alternative ? undefined : styles.primary}
          data-testid="org-create-submit"
          disabled={busy || name.trim() === ''}
        >
          Create organization
        </button>
      </form>
      <CallError text={error} />
    </section>
  );
}

export function Welcome({
  api,
  me,
  onJoined,
  onCreated,
}: {
  api: OrganizationApi;
  me: Me;
  onJoined: (organization: MyOrganization) => void;
  onCreated: (organization: CreatedOrganization) => void;
}) {
  const alternative = me.invitations.length > 0 || me.joinableOrganizations.length > 0;
  return (
    <div data-testid="welcome">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Welcome{me.name ? `, ${me.name}` : ''}</h1>
          <p className={styles.subtitle}>
            In Void Manager, a team shares its projects through an organization. You are not in one yet.
          </p>
        </div>
      </header>
      <MyInvitations api={api} invitations={me.invitations} onJoined={onJoined} />
      <JoinableOrganizations api={api} organizations={me.joinableOrganizations} />
      <CreateOrganization api={api} email={me.email} alternative={alternative} onCreated={onCreated} />
      {me.invitations.length === 0 && (
        <p className={styles.hint} data-testid="welcome-no-invitation">
          {me.emailVerified
            ? `Expecting an invitation? There is none for ${me.email}. Ask your admin to invite exactly that address, then reload this page.`
            : `Expecting an invitation? Microsoft does not confirm ${me.email} as your address, so it cannot be shown here. Ask your admin for the invitation link.`}
        </p>
      )}
    </div>
  );
}
