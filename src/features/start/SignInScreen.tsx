import { useEffect, useMemo, useState } from 'react';
import { SessionApi, markSignInStarted, takeSignInStarted } from '../../data/SessionApi';
import StartCard from './StartCard';
import styles from './StartCard.module.css';

/** Shown when the API answers 401: sign in, and come back to this page. */
export default function SignInScreen({ apiUrl }: { apiUrl: string }) {
  const api = useMemo(() => new SessionApi(apiUrl), [apiUrl]);
  // The user came back from Microsoft and is still signed out: most likely the cookie was blocked.
  const [cameBack] = useState(takeSignInStarted);
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    let live = true;
    api.session().then(
      (s) => live && setConfigured(s.configured),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api]);

  if (!configured) {
    return (
      <StartCard title="Sign-in is not set up" testId="sign-in-not-configured">
        <p className={styles.desc}>
          The Void Manager server has no Microsoft app yet, so nobody can sign in. Ask its administrator to set it up.
        </p>
      </StartCard>
    );
  }
  return (
    <StartCard title="Sign in to see your voids" testId="sign-in-screen">
      <p className={styles.desc}>
        Use your work account. If a colleague invited you, sign in with the address they invited. New here? You can set
        up your organization next.
      </p>
      <a
        className={styles.connectBtn}
        href={api.signInUrl(window.location.href)}
        onClick={markSignInStarted}
        data-testid="start-sign-in"
      >
        Sign in with Microsoft
        <span className={styles.btnArrow} aria-hidden="true">→</span>
      </a>
      {cameBack && (
        <p className={styles.errorMsg} role="alert" data-testid="sign-in-cookie-hint">
          You are still not signed in. If you did finish signing in at Microsoft, your browser is blocking the sign-in
          cookie: allow third-party cookies for this site, or use another browser, and try again.
        </p>
      )}
    </StartCard>
  );
}
