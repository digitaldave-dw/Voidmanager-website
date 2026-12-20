import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import BrandMark from './BrandMark';
import SessionControl from './SessionControl';
import { toggleTheme, useTheme } from '../theme/theme';
import styles from './TopBar.module.css';

/** The Void Manager web API; the Organization page and the sign-in need it. */
const API_URL: string | undefined = import.meta.env.VITE_API_URL || undefined;
const HAS_API = Boolean(API_URL);

/** Brand and nav on the left, the page's own controls (children), the sign-in, then the theme switch. */
export default function TopBar({ children }: { children?: ReactNode }) {
  const theme = useTheme();
  const link = ({ isActive }: { isActive: boolean }) => (isActive ? styles.navLinkActive : styles.navLink);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <div className={styles.topBar}>
      <span className={styles.brand}>
        <BrandMark size={18} className={styles.brandGlyph} />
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
      {API_URL && <SessionControl apiUrl={API_URL} />}
      <button
        type="button"
        className={styles.themeToggle}
        onClick={toggleTheme}
        aria-label={`Switch to ${next} theme`}
        title={`Switch to ${next} theme`}
        data-testid="theme-toggle"
        data-theme-current={theme}
      >
        {theme === 'dark' ? (
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path
              d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
    </div>
  );
}
