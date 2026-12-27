/**
 * Legend of the void colours in the 3D view: shape, colour, status and count. Clicking a status
 * shows only voids with that status (several can be on), in the list and in 3D, like the chips above
 * the list: both change the same filter.
 */

import { useEffect, useState } from 'react';
import { APPROVAL_STATUSES, type ApprovalStatus } from '../../data/schema';
import { STATUS_KEY, STATUS_LABEL } from '../status/status';
import { STATUS_MARKER_SHAPE, type MarkerShape } from './voidMeshes';
import styles from './StatusLegend.module.css';

const OPEN_KEY = 'vm.viewer.legend';

export interface StatusLegendProps {
  /** Voids per status among those that pass the other filters. */
  counts: Record<ApprovalStatus, number>;
  /** Statuses filtered on; empty: all shown. */
  active: readonly ApprovalStatus[];
  onToggle: (status: ApprovalStatus) => void;
  onClear: () => void;
}

/** The marker shape as drawn in 3D: the same second cue besides colour. */
export function MarkerIcon({ shape, status }: { shape: MarkerShape; status: ApprovalStatus }) {
  const fill = `var(--sw-${STATUS_KEY[status]})`;
  const rim = 'rgba(40, 40, 40, 0.9)';
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" className={styles.icon}>
      {shape === 'dot' && <circle cx="8" cy="8" r="6" fill={fill} stroke={rim} strokeWidth="1.4" />}
      {shape === 'ring' && <circle cx="8" cy="8" r="5" fill="none" stroke={fill} strokeWidth="3" />}
      {shape === 'cross' && (
        <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke={fill} strokeWidth="3.2" strokeLinecap="round" />
      )}
    </svg>
  );
}

export default function StatusLegend({ counts, active, onToggle, onClear }: StatusLegendProps) {
  // Folded by default, so it does not cover the voids; the chips above the list show the same colours.
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === 'open');
  useEffect(() => {
    localStorage.setItem(OPEN_KEY, open ? 'open' : 'closed');
  }, [open]);

  return (
    <div className={styles.legend} data-testid="status-legend">
      <div className={styles.head}>
        <button
          type="button"
          className={styles.title}
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> Status
        </button>
        {open && active.length > 0 && (
          <button type="button" className={styles.clear} onClick={onClear} data-testid="legend-clear">
            Show all
          </button>
        )}
      </div>
      {open && (
        <ul className={styles.list} role="group" aria-label="Show voids by status">
          {APPROVAL_STATUSES.map((s) => {
            const on = active.includes(s);
            const dimmed = active.length > 0 && !on;
            return (
              <li key={s}>
                <button
                  type="button"
                  className={`${styles.item} ${on ? styles.itemOn : ''} ${dimmed ? styles.itemDim : ''}`}
                  aria-pressed={on}
                  onClick={() => onToggle(s)}
                  title={on ? `Stop filtering on ${STATUS_LABEL[s].toLowerCase()}` : `Show only ${STATUS_LABEL[s].toLowerCase()} voids`}
                  data-testid={`legend-${STATUS_KEY[s]}`}
                >
                  <MarkerIcon shape={STATUS_MARKER_SHAPE[s]} status={s} />
                  <span className={styles.label}>{STATUS_LABEL[s]}</span>
                  <span className={styles.count}>{counts[s]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
