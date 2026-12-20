import type { ReactNode } from 'react';
import BrandMark from '../../components/BrandMark';
import styles from './StartCard.module.css';

/** The centred card of the screens before the viewer: sign in, or why that is not possible. */
export default function StartCard({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <div className={`${styles.loader} ${styles.blueprint}`} data-testid={testId}>
      <div className={styles.card}>
        {/* Concentric-void-ring watermark (decorative) */}
        <svg className={styles.ringMark} viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="78" className={styles.ringDash} />
          <circle cx="100" cy="100" r="54" className={styles.ringDashSlow} />
          <circle cx="100" cy="100" r="30" className={styles.ringSolid} />
        </svg>
        <div className={styles.cardBody}>
          <span className={styles.glyphBadge}>
            <BrandMark size={26} />
          </span>
          <span className={styles.eyebrow}>Void Manager</span>
          <h2 className={styles.title}>{title}</h2>
          {children}
        </div>
      </div>
    </div>
  );
}

/** The API did not answer, or answered with an error that is not about signing in. */
export function ConnectionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <StartCard title="Void Manager cannot be reached" testId="connection-error">
      <p className={styles.desc}>The server may still be starting up: the first visit of the day can take a minute.</p>
      <button type="button" className={styles.connectBtn} onClick={onRetry} data-testid="connection-retry">
        Try again
      </button>
      <p className={styles.errorMsg} role="alert">
        {message}
      </p>
    </StartCard>
  );
}

/** A build without VITE_API_URL has no projects to show. */
export function NoServer() {
  return (
    <StartCard title="No server is set" testId="no-server">
      <p className={styles.desc}>
        This copy of the website does not know where the Void Manager API is. Set VITE_API_URL when building it, or in
        .env.local during development.
      </p>
    </StartCard>
  );
}
