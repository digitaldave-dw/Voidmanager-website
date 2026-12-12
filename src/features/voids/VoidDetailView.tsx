/**
 * Detail and history of one void, over the viewer (which keeps its state underneath): where the
 * void stands in the review flow, its properties and people, and one timeline of status changes,
 * other recorded changes and comments, with a box to add a comment.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { VoidComment, VoidHistoryEntry, VoidRepository, VoidRow } from '../../data/VoidRepository';
import { ApiError } from '../../data/ApiRepository';
import { isApprovalStatus } from '../../data/schema';
import type { ApprovalStatus } from '../../data/schema';
import { formatCommentTime, markThreadRead } from '../comments/CommentThread';
import StatusChip from '../status/StatusChip';
import { STATUS_FLOW, STATUS_LABEL, planNextStep, statusVars } from '../status/status';
import { actionLabel } from './VoidPanel';
import { useVoidDetail } from './useVoidDetail';
import { voidProperties, voidSubline } from './voidFormat';
import styles from './VoidDetailView.module.css';

export interface VoidDetailViewProps {
  repo: VoidRepository;
  row: VoidRow;
  projectName: string | null;
  canEditStatus: boolean;
  onStatusChange: (id: number, status: ApprovalStatus, previous: ApprovalStatus) => void;
  onShowIn3D: (id: number) => void;
  onClose: () => void;
  /** Called once the void's comments are marked read, with their number. */
  onCommentsRead?: (voidId: number, count: number) => void;
}

type TimelineItem =
  | { kind: 'change'; key: string; at: string | null; entry: VoidHistoryEntry }
  | { kind: 'comment'; key: string; at: string; comment: VoidComment };

type TimelineFilter = 'all' | 'status' | 'comments';

const STATUS_PROPERTY = 'StatusOfApproval';

function message(e: unknown): string {
  return e instanceof ApiError ? e.detail : e instanceof Error ? e.message : String(e);
}

/** Core's property names as words: "StatusOfApproval" becomes "Status of approval". */
function propertyLabel(property: string): string {
  const words = property.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default function VoidDetailView({
  repo,
  row,
  projectName,
  canEditStatus,
  onStatusChange,
  onShowIn3D,
  onClose,
  onCommentsRead,
}: VoidDetailViewProps) {
  const { detail, loading, error } = useVoidDetail(repo, row.id, row.status);
  const [comments, setComments] = useState<VoidComment[]>([]);
  const [canComment, setCanComment] = useState(false);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onReadRef = useRef(onCommentsRead);
  onReadRef.current = onCommentsRead;

  // Escape closes; focus moves into the dialog when it opens.
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!repo.hasComments) return;
    let cancelled = false;
    repo.getComments(row.id).then(
      (t) => {
        if (cancelled) return;
        setComments(t.comments);
        setCanComment(t.canComment);
        markThreadRead(repo, row.id, t.comments, onReadRef.current);
      },
      (e: unknown) => !cancelled && setCommentError(message(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [repo, row.id]);

  const timeline = useMemo(() => {
    const items: TimelineItem[] = [
      ...(detail?.history ?? []).map((entry) => ({ kind: 'change' as const, key: `h${entry.id}`, at: entry.changedAt, entry })),
      ...comments.map((comment) => ({ kind: 'comment' as const, key: `c${comment.id}`, at: comment.createdAt, comment })),
    ];
    // Newest first; changes without a time go last.
    items.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
    return items.filter((i) =>
      filter === 'all' ? true : filter === 'comments' ? i.kind === 'comment' : i.kind === 'change' && i.entry.property === STATUS_PROPERTY,
    );
  }, [detail, comments, filter]);

  const allowed = detail?.statusOptions ?? (repo.getVoidDetail ? [] : null);
  const { primary } = planNextStep(row.status, allowed);

  // The people on the void: who it is assigned to, who changed it, who commented.
  const people = useMemo(() => {
    const set = new Map<string, string>();
    if (row.assignedTo) set.set(row.assignedTo, 'Assigned');
    for (const h of detail?.history ?? []) if (h.changedBy && !set.has(h.changedBy)) set.set(h.changedBy, 'Changed it');
    for (const c of comments) if (!set.has(c.author)) set.set(c.author, 'Commented');
    return [...set.entries()];
  }, [row.assignedTo, detail, comments]);

  async function sendComment() {
    const body = draft.trim();
    if (body === '' || sending) return;
    setSending(true);
    setCommentError(null);
    try {
      const added = await repo.addComment(row.id, body);
      setComments((c) => [...c, added]);
      markThreadRead(repo, row.id, [...comments, added], onCommentsRead);
      setDraft('');
    } catch (e) {
      setCommentError(message(e));
    } finally {
      setSending(false);
    }
  }

  const stepIndex = STATUS_FLOW.indexOf(row.status);

  return (
    <div className={styles.backdrop} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="void-detail-title"
        data-testid="void-detail"
        tabIndex={-1}
        ref={dialogRef}
      >
        <header className={styles.header}>
          <nav className={styles.crumbs} aria-label="Where you are">
            <span>{projectName ?? 'All projects'}</span>
            <span aria-hidden="true">/</span>
            <span>Voids</span>
            <span aria-hidden="true">/</span>
            <span className={styles.mono}>{row.id}</span>
          </nav>
          <div className={styles.titleRow}>
            <h2 id="void-detail-title" className={styles.title}>
              Void <span className={styles.mono}>{row.id}</span>
            </h2>
            <StatusChip status={row.status} />
            <span className={styles.spacer} />
            <button type="button" className={styles.secondary} onClick={() => onShowIn3D(row.id)} data-testid="show-in-3d">
              Show in 3D
            </button>
            {canEditStatus && primary && (
              <button
                type="button"
                className={styles.primary}
                style={statusVars(primary.status)}
                onClick={() => onStatusChange(row.id, primary.status, row.status)}
                title={primary.warning ?? undefined}
              >
                {actionLabel(row.status, primary.status)}
              </button>
            )}
            <button type="button" className={styles.close} onClick={onClose} aria-label="Close the detail view" data-testid="void-detail-close">
              ×
            </button>
          </div>
          <p className={styles.subline}>{voidSubline(row)}</p>

          <ol className={styles.steps} aria-label="Review flow">
            {STATUS_FLOW.map((s, i) => {
              const state = row.status === 'rejected' ? (i === 0 ? 'done' : 'todo') : i < stepIndex ? 'done' : i === stepIndex ? 'current' : 'todo';
              return (
                <li key={s} className={styles.step} data-state={state} style={statusVars(s)} aria-current={state === 'current' ? 'step' : undefined}>
                  <span className={styles.stepDot} aria-hidden="true" />
                  {STATUS_LABEL[s]}
                </li>
              );
            })}
          </ol>
          {row.status === 'rejected' && (
            <p className={styles.rejectedNote} style={statusVars('rejected')}>
              Rejected: the next step is to send it back for review.
            </p>
          )}
        </header>

        <div className={styles.body}>
          <aside className={styles.side}>
            <section>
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
            <section>
              <h3 className={styles.sectionTitle}>People</h3>
              {people.length === 0 ? (
                <p className={styles.muted}>Nobody recorded yet.</p>
              ) : (
                <ul className={styles.people}>
                  {people.map(([email, role]) => (
                    <li key={email}>
                      <span className={styles.avatar} aria-hidden="true">
                        {email.charAt(0).toUpperCase()}
                      </span>
                      <span className={styles.personName} title={email}>
                        {email}
                      </span>
                      <span className={styles.muted}>{role}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>

          <section className={styles.history} aria-label="History">
            <div className={styles.historyHead}>
              <h3 className={styles.sectionTitle}>History</h3>
              <div className={styles.segmented} role="group" aria-label="Show in the history">
                {(['all', 'status', 'comments'] as const).map((f) => (
                  <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-testid={`history-filter-${f}`}>
                    {f === 'all' ? 'All' : f === 'status' ? 'Status' : 'Comments'}
                  </button>
                ))}
              </div>
            </div>

            {repo.hasComments && canComment && (
              <form
                className={styles.commentForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendComment();
                }}
              >
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Write a comment; Revit users see it after a pull"
                  aria-label={`Comment on void ${row.id}`}
                  rows={2}
                  maxLength={4000}
                  data-testid="detail-comment-input"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      void sendComment();
                    }
                  }}
                />
                <button type="submit" className={styles.primary} disabled={sending || draft.trim() === ''}>
                  {sending ? 'Sending…' : 'Comment'}
                </button>
              </form>
            )}
            {commentError && (
              <p className={styles.error} role="alert">
                {commentError}
              </p>
            )}
            {error && (
              <p className={styles.error} role="alert">
                History not loaded: {error}
              </p>
            )}

            {loading && !detail ? (
              <p className={styles.muted}>Loading history…</p>
            ) : timeline.length === 0 ? (
              <p className={styles.muted}>
                {filter === 'comments' ? 'No comments yet.' : 'No changes recorded yet. Status changes made here or in Revit show up in this list.'}
              </p>
            ) : (
              <ol className={styles.timeline} data-testid="void-history">
                {timeline.map((item) => (
                  <li key={item.key} className={styles.event} data-kind={item.kind}>
                    {item.kind === 'comment' ? <CommentEvent comment={item.comment} voidId={row.id} /> : <ChangeEvent entry={item.entry} />}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Meta({ who, at, source }: { who: string | null; at: string | null; source: string }) {
  return (
    <div className={styles.meta}>
      <span className={styles.who}>{who ?? 'Unknown'}</span>
      <span className={source === 'Revit' ? styles.sourceRevit : styles.sourceWeb}>{source}</span>
      {at && <time dateTime={at}>{formatCommentTime(at)}</time>}
    </div>
  );
}

function ChangeEvent({ entry }: { entry: VoidHistoryEntry }) {
  const source = entry.causeType === 'web' ? 'Web' : 'Revit';
  if (entry.property === STATUS_PROPERTY) {
    const before = entry.valueBefore && isApprovalStatus(entry.valueBefore) ? entry.valueBefore : null;
    const after = entry.valueAfter && isApprovalStatus(entry.valueAfter) ? entry.valueAfter : null;
    return (
      <>
        <span className={styles.eventDot} style={after ? statusVars(after) : undefined} aria-hidden="true" />
        <Meta who={entry.changedBy} at={entry.changedAt} source={source} />
        <div className={styles.change}>
          Status {before ? <StatusChip status={before} size="sm" /> : <em>{entry.valueBefore ?? 'none'}</em>}
          <span aria-label="to">→</span>
          {after ? <StatusChip status={after} size="sm" /> : <em>{entry.valueAfter ?? 'none'}</em>}
        </div>
        {entry.cause && entry.causeType === 'web' && (
          <blockquote className={after === 'rejected' ? styles.reason : styles.cause}>{entry.cause}</blockquote>
        )}
      </>
    );
  }
  return (
    <>
      <span className={styles.eventDot} aria-hidden="true" />
      <Meta who={entry.changedBy} at={entry.changedAt} source={source} />
      <div className={styles.change}>
        {propertyLabel(entry.property)}: <em>{entry.valueBefore ?? 'none'}</em>
        <span aria-label="to">→</span>
        <em>{entry.valueAfter ?? 'none'}</em>
      </div>
    </>
  );
}

function CommentEvent({ comment, voidId }: { comment: VoidComment; voidId: number }) {
  return (
    <>
      <span className={`${styles.eventDot} ${styles.commentDot}`} aria-hidden="true" />
      <Meta who={comment.authorName ?? comment.author} at={comment.createdAt} source={comment.source === 'revit' ? 'Revit' : 'Web'} />
      {comment.voidId !== voidId && <div className={styles.muted}>On void {comment.voidId}, merged into this one</div>}
      <p className={styles.commentBody}>{comment.body}</p>
    </>
  );
}
