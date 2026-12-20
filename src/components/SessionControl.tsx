import { useEffect, useMemo, useState } from 'react';
import { SessionApi, markSignInStarted, takeSignInFailure, takeSignInStarted, type Session } from '../data/SessionApi';
import styles from './TopBar.module.css';

/** "Sign in with Microsoft", or who is signed in with "Sign out". Hidden while the API has no Microsoft app. */
export default function SessionControl({ apiUrl }: { apiUrl: string }) {
  const api = useMemo(() => new SessionApi(apiUrl), [apiUrl]);
  const [session, setSession] = useState<Session | null>(null);
  const [failed] = useState(() => takeSignInFailure());

  useEffect(() => {
    let live = true;
    api
      .session()
      .then((s) => {
        if (!live) return;
        if (s.signedIn) takeSignInStarted();
        setSession(s);
      })
      .catch(() => live && setSession(null));
    return () => {
      live = false;
    };
  }, [api]);

  async function signOut() {
    await api.signOut().catch(() => undefined);
    window.location.reload();
  }

  if (!session?.configured) return null;
  if (!session.signedIn) {
    return (
      <span className={styles.session}>
        {failed && (
          <span className={styles.sessionError} role="alert" data-testid="signin-failed">
            Sign-in did not complete
          </span>
        )}
        <a className={styles.signIn} href={api.signInUrl(window.location.href)} onClick={markSignInStarted} data-testid="sign-in">
          Sign in with Microsoft
        </a>
      </span>
    );
  }
  return (
    <span className={styles.session} data-testid="session-user">
      <span className={styles.sessionName} title={session.email ?? undefined}>
        {session.name ?? session.email}
      </span>
      <button type="button" className={styles.signOut} onClick={() => void signOut()} data-testid="sign-out">
        Sign out
      </button>
    </span>
  );
}
