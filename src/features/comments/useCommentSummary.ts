/**
 * The "new comments" marker of the void list: per void the number of comments in its thread and
 * how many are new for the signed-in user. Loaded for the shown projects, refreshed every minute
 * while the page is visible (comments from Revit arrive without the page knowing), and cleared
 * for a void as soon as its thread has been shown and marked read.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoidRepository } from '../../data/VoidRepository';

export interface CommentCounts {
  count: number;
  newCount: number;
}

export type CommentSummaryMap = ReadonlyMap<number, CommentCounts>;

const EMPTY: CommentSummaryMap = new Map();

/** How often the summary is loaded again while the page is visible. */
export const REFRESH_MS = 60_000;

function same(a: CommentSummaryMap, b: CommentSummaryMap): boolean {
  if (a.size !== b.size) return false;
  for (const [id, c] of a) {
    const o = b.get(id);
    if (!o || o.count !== c.count || o.newCount !== c.newCount) return false;
  }
  return true;
}

export function useCommentSummary(
  repo: VoidRepository | null,
  projectIds: number[],
): { summary: CommentSummaryMap; markRead: (voidId: number, count: number) => void } {
  const [summary, setSummary] = useState<CommentSummaryMap>(EMPTY);
  // A load that started before a thread was marked read must not bring its marker back.
  const generation = useRef(0);
  const key = projectIds.join(',');

  useEffect(() => {
    const getSummary = repo?.getCommentSummary?.bind(repo);
    const ids = key === '' ? [] : key.split(',').map(Number);
    setSummary(EMPTY);
    if (!getSummary || ids.length === 0) return;

    let cancelled = false;
    const load = async () => {
      const started = generation.current;
      try {
        const lists = await Promise.all(ids.map((id) => getSummary(id)));
        if (cancelled || started !== generation.current) return;
        const next = new Map<number, CommentCounts>();
        for (const s of lists.flat()) next.set(s.voidId, { count: s.count, newCount: s.newCount });
        setSummary((prev) => (same(prev, next) ? prev : next));
      } catch {
        // No marker is better than an error banner for a hint; the next refresh tries again.
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [repo, key]);

  const markRead = useCallback((voidId: number, count: number) => {
    generation.current += 1;
    setSummary((prev) => {
      const old = prev.get(voidId);
      if (old && old.count === count && old.newCount === 0) return prev;
      return new Map(prev).set(voidId, { count, newCount: 0 });
    });
  }, []);

  return { summary, markRead };
}

/** The rows with their comment counts, for the list; rows without comments are left as they are. */
export function withComments<T extends { id: number; comments?: CommentCounts }>(rows: T[], summary: CommentSummaryMap): T[] {
  if (summary.size === 0) return rows;
  return rows.map((r) => {
    const c = summary.get(r.id);
    return c ? { ...r, comments: c } : r;
  });
}
