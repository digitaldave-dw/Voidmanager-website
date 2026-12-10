import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import BrandMark from './BrandMark';
import styles from './TopBar.module.css';

/** The Void Manager web API; the Organization page needs it. */
const HAS_API = Boolean(import.meta.env.VITE_API_URL);

/** Brand and nav on the left, the page's own controls (children) on the right. */
export default function TopBar({ children }: { children?: ReactNode }) {
  const link = ({ isActive }: { isActive: boolean }) => (isActive ? styles.navLinkActive : styles.navLink);
  return (
    <div className={styles.topBar}>
      <span className={styles.brand}>
        <BrandMark size={16} className={styles.brandGlyph} />
        Void Manager
      </span>
      <nav className={styles.nav}>
        <NavLink to="/" end className={link}>
          Home
        </NavLink>
        <NavLink to="/viewer" className={link}>
          Viewer
        </NavLink>
        {HAS_API && (
          <NavLink to="/organization" className={link} data-testid="nav-organization">
            Organization
          </NavLink>
        )}
      </nav>
      <span className={styles.barSpacer} />
      {children}
    </div>
  );
}
