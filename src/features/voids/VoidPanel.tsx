/**
 * The selected void, at the top of the viewer's side panel: what it is, the next step in its
 * review, its properties and its comments. With several voids selected it sums them up; the
 * status for all of them is set from the list.
 */

import { useState } from 'react';
import type { VoidRepository, VoidRow } from '../../data/VoidRepository';
import type { ApprovalStatus } from '../../data/schema';
import CommentThread from '../comments/CommentThread';
import StatusChip from '../status/StatusChip';
import { STATUS_LABEL, planNextStep, statusVars, type StatusChoice } from '../status/status';
import { useVoidDetail } from './useVoidDetail';
import { voidProperties, voidSubline } from './voidFormat';
import styles from './VoidPanel.module.css';

export interface VoidPanelProps {
  repo: VoidRepository;
  /** The voids of the project, with unsaved edits applied. */
  voids: VoidRow[];
  selectedIds: number[];
  canEditStatus: boolean;
  readOnlyReason: string;
  onStatusChange: (id: number, status: ApprovalStatus, previous: ApprovalStatus) => void;
  /** Opens the detail and history view; omitted for sources without history. */
  onOpenDetail?: (id: number) => void;
  /** Selects the previous (-1) or next (1) void in the list's order. */
  onStep?: (id: number, delta: 1 | -1) => void;
  /** Where the void is in the list's order (filtered and sorted); null when it is not shown there. */
  stepPosition?: (id: number) => { index: number; total: number } | null;
  /** Called once the shown void's comments are marked read, with their number. */
  onCommentsRead?: (voidId: number, count: number) => void;
}

/** The text of the button that moves a void to `status`. */
export function actionLabel(from: ApprovalStatus, to: ApprovalStatus): string {
  if (to === 'open for review') return from === 'rejected' ? 'Send back for review' : 'Send for review';
  if (to === 'released for execution') return 'Release for execution';
  if (to === 'executed') return 'Mark as executed';
  if (to === 'rejected') return 'Reject';
  if (to === 'approved') return 'Approve';
  return `Move to ${STATUS_LABEL[to].toLowerCase()}`;
}

export default function VoidPanel(props: VoidPanelProps) {
  const { repo, voids, selectedIds } = props;
  const selected = selectedIds.flatMap((id) => voids.find((v) => v.id === id) ?? []);

  if (selected.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No void selected</p>
        <p className={styles.emptyText}>Pick a void in the list or click one in the 3D view.</p>
        {repo.hasComments && (
          <p className={styles.commentHint} data-testid="comment-hint">
            Select a void to see its comments.
          </p>
        )}
      </div>
    );
  }

  if (selected.length > 1) return <ManySelected voids={selected} hasComments={repo.hasComments} />;

  return <OneSelected {...props} row={selected[0]} />;
}

function ManySelected({ voids, hasComments }: { voids: VoidRow[]; hasComments: boolean }) {
  const counts = new Map<ApprovalStatus, number>();
  for (const v of voids) counts.set(v.status, (counts.get(v.status) ?? 0) + 1);
  return (
    <div className={styles.panel} data-testid="void-panel" data-count={voids.length}>
      <header className={styles.head}>
        <h2 className={styles.title}>{voids.length} voids selected</h2>
      </header>
      <div className={styles.chipRow}>
        {[...counts.entries()].map(([status, n]) => (
          <span key={status} className={styles.countChip}>
            <StatusChip status={status} size="sm" /> {n}
          </span>
        ))}
      </div>
      <p className={styles.note}>Set the status of all of them with “Set status for selected…” under the list.</p>
      {hasComments && (
        <p className={styles.commentHint} data-testid="comment-hint">
          Select one void to see its comments.
        </p>
      )}
    </div>
  );
}

function OneSelected({
  repo,
  row,
  canEditStatus,
  readOnlyReason,
  onStatusChange,
  onOpenDetail,
  onStep,
  stepPosition,
  onCommentsRead,
}: VoidPanelProps & { row: VoidRow }) {
  const position = stepPosition?.(row.id) ?? null;
  const { detail, loading } = useVoidDetail(repo, row.id, row.status);
  // The server says which statuses may be chosen; a local .db does not, so all are offered.
  const allowed: StatusChoice[] | null = repo.getVoidDetail ? (detail?.statusOptions ?? []) : null;
  const waiting = repo.getVoidDetail !== undefined && loading && !detail;
  const { primary, others } = planNextStep(row.status, allowed);
  const [other, setOther] = useState('');
  const otherChoice = others.find((c) => c.status === other) ?? null;

  const choose = (status: ApprovalStatus) => {
    onStatusChange(row.id, status, row.status);
    setOther('');
  };

  return (
    <div className={styles.panel} data-testid="void-panel" data-void-id={row.id}>
      <header className={styles.head}>
        <div className={styles.titleRow}>
          <h2 className={styles.title}>
            Void <span className={styles.mono}>{row.id}</span>
          </h2>
          <StatusChip status={row.status} />
        </div>
        <p className={styles.subline}>{voidSubline(row) || 'No size or host recorded'}</p>
        {onStep && position && (
          <nav className={styles.stepper} aria-label="Step through the list">
            <button
              type="button"
              className={styles.stepBtn}
              onClick={() => onStep(row.id, -1)}
              disabled={position.index === 0}
              data-testid="void-prev"
              title="Previous void in the list (or Up in the list)"
            >
              ‹ Previous
            </button>
            <span className={styles.stepCount}>
              {position.index + 1} of {position.total}
            </span>
            <button
              type="button"
              className={styles.stepBtn}
              onClick={() => onStep(row.id, 1)}
              disabled={position.index >= position.total - 1}
              data-testid="void-next"
              title="Next void in the list (or Down in the list)"
            >
              Next ›
            </button>
          </nav>
        )}
      </header>

      <section className={styles.card} aria-label="Next step" style={statusVars(primary?.status ?? row.status)}>
        <div className={styles.cardLabel}>Next step</div>
        {!canEditStatus ? (
          <p className={styles.note}>{readOnlyReason}</p>
        ) : waiting ? (
          <p className={styles.note}>Checking what you may do…</p>
        ) : (
          <>
            {primary ? (
              <>
                <button
                  type="button"
                  className={styles.primary}
                  onClick={() => choose(primary.status)}
                  data-testid="next-step"
                  data-status={primary.status}
                >
                  {actionLabel(row.status, primary.status)}
                </button>
                {primary.warning && <p className={styles.warning}>{primary.warning}</p>}
              </>
            ) : (
              <p className={styles.note}>
                {row.status === 'executed' ? 'This void is executed: the review is complete.' : 'No next step in the normal flow.'}
              </p>
            )}
            {others.length > 0 && (
              <div className={styles.otherRow}>
                <select
                  className={styles.otherSelect}
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                  aria-label={`Other status for void ${row.id}`}
                  data-testid="other-status"
                >
                  <option value="">Other status…</option>
                  {others.map((c) => (
                    <option key={c.status} value={c.status}>
                      {c.status}
                      {c.warning ? ' (outside the normal flow)' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={otherChoice === null}
                  onClick={() => otherChoice && choose(otherChoice.status)}
                  data-testid="other-status-apply"
                >
                  {otherChoice?.status === 'rejected' ? 'Reject…' : 'Set'}
                </button>
              </div>
            )}
            {otherChoice?.warning && <p className={styles.warning}>{otherChoice.warning}</p>}
          </>
        )}
        {onOpenDetail && (
          <button type="button" className={styles.link} onClick={() => onOpenDetail(row.id)} data-testid="open-detail">
            Detail and history →
          </button>
        )}
      </section>

      <section className={styles.section} aria-label="Properties">
        <h3 className={styles.sectionTitle}>Properties</h3>
        <dl className={styles.props}>
          {voidProperties(row).map((p) => (
            <div key={p.label} className={styles.prop}>
              <dt>{p.label}</dt>
              <dd title={p.value}>{p.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {repo.hasComments && (
        <section className={styles.section} aria-label="Comments">
          <h3 className={styles.sectionTitle}>Comments</h3>
          <div className={styles.comments} data-testid="comment-drawer">
            <CommentThread repo={repo} voidId={row.id} onRead={onCommentsRead} />
          </div>
        </section>
      )}
    </div>
  );
}
