/**
 * CommentThread: the comments under one void, oldest first so the newest is at the bottom,
 * with a box to add one. Comments come from the web and from Revit (web.usp_AddVoidComment);
 * a merged void's thread includes the comments of the voids merged into it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommentThread as Thread, VoidComment, VoidRepository } from '../../data/VoidRepository';
import { ApiError } from '../../data/ApiRepository';
import styles from './CommentThread.module.css';

export interface CommentThreadProps {
  repo: VoidRepository;
  voidId: number;
  /** Called once the shown thread is marked read, with its number of comments. */
  onRead?: (voidId: number, count: number) => void;
}

/**
 * Marks the thread read up to its newest comment, for sources that keep read marks (the API).
 * A failed mark is not shown: the void then just stays marked as having new comments.
 */
export function markThreadRead(
  repo: VoidRepository,
  voidId: number,
  comments: VoidComment[],
  onRead?: (voidId: number, count: number) => void,
): void {
  if (!repo.markCommentsRead || comments.length === 0) return;
  const upTo = Math.max(...comments.map((c) => c.id));
  repo.markCommentsRead(voidId, upTo).then(
    () => onRead?.(voidId, comments.length),
    () => undefined,
  );
}

const MAX_LENGTH = 4000;

/** DD-MM-YYYY HH:mm in the viewer's time zone. */
export function formatCommentTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function message(e: unknown): string {
  return e instanceof ApiError ? e.detail : e instanceof Error ? e.message : String(e);
}

export default function CommentThread({ repo, voidId, onRead }: CommentThreadProps) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  useEffect(() => {
    let cancelled = false;
    setThread(null);
    setLoadError(null);
    setSendError(null);
    repo.getComments(voidId).then(
      (t) => {
        if (cancelled) return;
        setThread(t);
        markThreadRead(repo, voidId, t.comments, onReadRef.current);
      },
      (e: unknown) => !cancelled && setLoadError(message(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [repo, voidId]);

  // Keep the newest comment in view.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [thread]);

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (body === '' || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const added = await repo.addComment(voidId, body);
      setThread((t) => (t ? { ...t, comments: [...t.comments, added] } : t));
      markThreadRead(repo, voidId, [...(thread?.comments ?? []), added], onRead);
      setDraft('');
    } catch (e) {
      setSendError(message(e));
    } finally {
      setSending(false);
    }
  }, [draft, sending, repo, voidId, thread, onRead]);

  if (loadError) {
    return (
      <div className={styles.wrap} data-testid="comment-thread">
        <p className={styles.error} role="alert" data-testid="comment-error">
          {loadError}
        </p>
      </div>
    );
  }

  if (!thread) {
    return (
      <div className={styles.wrap} data-testid="comment-thread">
        <span className={styles.hint}>Loading comments…</span>
      </div>
    );
  }

  return (
    <div className={styles.wrap} data-testid="comment-thread" data-void-id={voidId}>
      {thread.comments.length === 0 ? (
        <span className={styles.hint}>No comments on void {voidId} yet.</span>
      ) : (
        <ol className={styles.list} ref={listRef}>
          {thread.comments.map((c) => (
            <li key={c.id} className={styles.item} data-testid="comment-item">
              <div className={styles.meta}>
                <span className={styles.author} title={c.author}>
                  {c.authorName ?? c.author}
                </span>
                <span className={c.source === 'revit' ? styles.sourceRevit : styles.sourceWeb}>
                  {c.source === 'revit' ? 'Revit' : 'Web'}
                </span>
                <time dateTime={c.createdAt}>{formatCommentTime(c.createdAt)}</time>
              </div>
              {c.voidId !== voidId && <div className={styles.merged}>On void {c.voidId}, merged into this one</div>}
              <p className={styles.body}>{c.body}</p>
            </li>
          ))}
        </ol>
      )}

      {thread.canComment ? (
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <textarea
            data-testid="comment-input"
            aria-label={`Comment on void ${voidId}`}
            placeholder="Write a comment; Revit users see it after a pull"
            value={draft}
            maxLength={MAX_LENGTH}
            rows={2}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <button type="submit" data-testid="comment-submit" disabled={sending || draft.trim() === ''}>
            {sending ? 'Sending…' : 'Comment'}
          </button>
        </form>
      ) : (
        <p className={styles.hint} data-testid="comment-readonly">
          {thread.cannotComment}
        </p>
      )}
      {sendError && (
        <p className={styles.error} role="alert" data-testid="comment-error">
          {sendError}
        </p>
      )}
    </div>
  );
}
