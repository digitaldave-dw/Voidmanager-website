import { describe, expect, it, vi } from 'vitest';
import type { VoidComment, VoidRepository } from '../../data/VoidRepository';
import { formatCommentTime, markThreadRead } from './CommentThread';
import { withComments } from './useCommentSummary';

describe('formatCommentTime', () => {
  it('writes DD-MM-YYYY HH:mm in local time', () => {
    const iso = '2026-03-04T05:06:00Z';
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(formatCommentTime(iso)).toBe(
      `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
    );
    expect(formatCommentTime(iso)).toMatch(/^\d{2}-\d{2}-\d{4} \d{2}:\d{2}$/);
  });
});

describe('markThreadRead', () => {
  const comment = (id: number): VoidComment => ({
    id,
    voidId: 11,
    author: 'a@example.com',
    authorName: null,
    body: 'x',
    source: 'web',
    createdAt: '2026-12-12T09:00:00Z',
  });

  it('marks up to the newest comment and then reports the count', async () => {
    const markCommentsRead = vi.fn(async () => undefined);
    const onRead = vi.fn();
    markThreadRead({ markCommentsRead } as unknown as VoidRepository, 11, [comment(4), comment(9), comment(7)], onRead);
    await vi.waitFor(() => expect(onRead).toHaveBeenCalledWith(11, 3));
    expect(markCommentsRead).toHaveBeenCalledWith(11, 9);
  });

  it('does nothing for an empty thread or a source without read marks, and keeps the marker when it fails', async () => {
    const markCommentsRead = vi.fn(async () => {
      throw new Error('offline');
    });
    const onRead = vi.fn();
    markThreadRead({ markCommentsRead } as unknown as VoidRepository, 11, [], onRead);
    markThreadRead({} as VoidRepository, 11, [comment(1)], onRead);
    markThreadRead({ markCommentsRead } as unknown as VoidRepository, 11, [comment(1)], onRead);
    await new Promise((r) => setTimeout(r, 0));
    expect(markCommentsRead).toHaveBeenCalledTimes(1);
    expect(onRead).not.toHaveBeenCalled();
  });
});

describe('withComments', () => {
  it('puts the counts on the rows that have comments and keeps the other rows as they are', () => {
    const rows = [{ id: 1 }, { id: 2 }];
    const out = withComments(rows, new Map([[2, { count: 3, newCount: 1 }]]));
    expect(out[0]).toBe(rows[0]);
    expect(out[1]).toEqual({ id: 2, comments: { count: 3, newCount: 1 } });
    expect(withComments(rows, new Map())).toBe(rows);
  });
});
