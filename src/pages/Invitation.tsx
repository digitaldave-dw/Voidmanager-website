/**
 * Invitation page: the link an admin sends (`#/invitation?token=...`). The signed-in user accepts it and
 * joins the organization; the API checks that the invitation is for their email address.
 */

import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import TopBar from '../components/TopBar';
import { markSignInStarted, signInUrl } from '../data/SessionApi';
import { ApiError } from '../data/ApiRepository';
import { OrganizationApi, type MyOrganization } from '../data/OrganizationApi';
import styles from './Organization.module.css';

const API_URL: string | undefined = import.meta.env.VITE_API_URL || undefined;

export default function Invitation() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const api = useMemo(() => (API_URL ? new OrganizationApi(API_URL) : null), []);
  const [state, setState] = useState<
    { tag: 'idle' } | { tag: 'busy' } | { tag: 'joined'; organization: MyOrganization } | { tag: 'error'; text: string; signIn: boolean }
  >({ tag: 'idle' });

  async function accept() {
    if (!api) return;
    setState({ tag: 'busy' });
    try {
      setState({ tag: 'joined', organization: await api.acceptInvitation(token) });
    } catch (e) {
      const signIn = e instanceof ApiError && e.status === 401;
      setState({ tag: 'error', text: e instanceof ApiError ? e.detail : String(e), signIn });
    }
  }

  return (
    <div className={styles.page}>
      <TopBar />
      <div className={styles.content}>
        <section className={styles.section} data-testid="invitation">
          <h1 className={styles.title}>Invitation</h1>
          {!api || !token ? (
            <p className={styles.error}>This invitation link is incomplete.</p>
          ) : state.tag === 'joined' ? (
            <p className={styles.ok} data-testid="invitation-joined">
              You joined {state.organization.name} as {state.organization.role}.{' '}
              <Link to={`/organization?org=${state.organization.id}`}>Open the organization</Link>
            </p>
          ) : (
            <>
              <p className={styles.hint}>You were invited to an organization in Void Manager. Accept to see its projects.</p>
              <button type="button" className={styles.primary} data-testid="invitation-accept" disabled={state.tag === 'busy'} onClick={() => void accept()}>
                Accept the invitation
              </button>
              {state.tag === 'error' && (
                <p className={styles.error} role="alert" data-testid="invitation-error">
                  {state.text}{' '}
                  {state.signIn && (
                    <a href={signInUrl(API_URL ?? '', window.location.href)} onClick={markSignInStarted}>Sign in with Microsoft</a>
                  )}
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
