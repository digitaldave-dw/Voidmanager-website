import type { ApprovalStatus } from '../../data/schema';
import { statusVars } from './status';
import styles from './StatusChip.module.css';

/** A status as a coloured chip; the swatch is the void's colour in the 3D view. */
export default function StatusChip({ status, size = 'md' }: { status: ApprovalStatus; size?: 'sm' | 'md' }) {
  return (
    <span className={size === 'sm' ? `${styles.chip} ${styles.sm}` : styles.chip} style={statusVars(status)} data-status={status}>
      <span className={styles.swatch} aria-hidden="true" />
      {/* The stored value, so it reads the same as in Revit; CSS capitalizes the first letter. */}
      <span className={styles.label}>{status}</span>
    </span>
  );
}
