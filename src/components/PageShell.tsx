import type { ReactNode } from 'react';
import TopBar from './TopBar';
import styles from '../pages/Organization.module.css';

/** The top bar with a scrolling, centred column under it: the pages without a 3D view. */
export default function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.page}>
      <TopBar />
      <div className={styles.content}>{children}</div>
    </div>
  );
}
