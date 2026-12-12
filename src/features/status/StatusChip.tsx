import type { ApprovalStatus } from '../../data/schema';
import { STATUS_LABEL, statusVars } from './status';
import styles from './StatusChip.module.css';

/**
 * A status as a coloured chip; the swatch is the void's colour in the 3D view.
 * By default it shows the stored value, so it reads the same as in Revit (CSS capitalizes the
 * first letter). `short` shows the short label instead ("Released"), for narrow places such as
 * the list; the stored value is then in the tooltip.
 */
export default function StatusChip({
  status,
  size = 'md',
  short = false,
}: {
  status: ApprovalStatus;
  size?: 'sm' | 'md';
  short?: boolean;
}) {
  return (
    <span
      className={size === 'sm' ? `${styles.chip} ${styles.sm}` : styles.chip}
      style={statusVars(status)}
      data-status={status}
      title={short && STATUS_LABEL[status].toLowerCase() !== status ? status : undefined}
    >
      <span className={styles.swatch} aria-hidden="true" />
      <span className={styles.label}>{short ? STATUS_LABEL[status] : status}</span>
    </span>
  );
}
