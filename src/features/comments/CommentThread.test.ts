import { describe, expect, it } from 'vitest';
import { formatCommentTime } from './CommentThread';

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
