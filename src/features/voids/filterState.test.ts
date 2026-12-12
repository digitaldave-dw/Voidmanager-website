import { describe, expect, it } from 'vitest';
import type { VoidRow } from '../../data/VoidRepository';
import {
  EMPTY_FILTERS,
  fieldOptions,
  isFiltered,
  matchesFilters,
  newCommentsCount,
  NO_VALUE,
  setField,
  statusCounts,
  toggleStatus,
} from './filterState';

const row = (id: number, extra: Partial<VoidRow> = {}): VoidRow => ({
  id,
  externalId: `ext-${id}`,
  type: 'rectangle',
  status: 'open for review',
  assignedTo: null,
  story: { name: 'Level 1', elevation: 0 },
  host: 'Wall A',
  sizeMm: { width: 300, height: 200 },
  thicknessMm: 200,
  location: null,
  direction: null,
  sequenceName: 'S1',
  isClosed: false,
  ...extra,
});

const rows = [
  row(1),
  row(2, { status: 'approved', host: 'Wall B' }),
  row(3, { status: 'approved', host: 'Floor 1', story: { name: 'Level 2', elevation: 3600 } }),
  row(4, { host: null }),
];

describe('void filters', () => {
  it('passes every row without filters', () => {
    expect(rows.filter((r) => matchesFilters(r, EMPTY_FILTERS))).toHaveLength(4);
    expect(isFiltered(EMPTY_FILTERS)).toBe(false);
  });

  it('filters by status and counts statuses over the other filters', () => {
    const f = toggleStatus(EMPTY_FILTERS, 'approved');
    expect(rows.filter((r) => matchesFilters(r, f)).map((r) => r.id)).toEqual([2, 3]);
    // The status chips still count the statuses that are not selected.
    expect(statusCounts(rows, f)['open for review']).toBe(2);
    expect(toggleStatus(f, 'approved').statuses).toEqual([]);
  });

  it('filters by field values and lists options with counts, empty values included', () => {
    const f = setField(toggleStatus(EMPTY_FILTERS, 'approved'), 'host', ['Wall B']);
    expect(rows.filter((r) => matchesFilters(r, f)).map((r) => r.id)).toEqual([2]);
    expect(fieldOptions(rows, f, 'host')).toEqual([
      { value: 'Floor 1', count: 1 },
      { value: 'Wall B', count: 1 },
    ]);
    expect(fieldOptions(rows, EMPTY_FILTERS, 'host').map((o) => o.value)).toContain(NO_VALUE);
    expect(setField(f, 'host', []).fields).toEqual({});
  });

  it('searches id, host, level and sequence', () => {
    const f = { ...EMPTY_FILTERS, search: 'floor' };
    expect(rows.filter((r) => matchesFilters(r, f)).map((r) => r.id)).toEqual([3]);
    expect(rows.filter((r) => matchesFilters(r, { ...EMPTY_FILTERS, search: '4' })).map((r) => r.id)).toEqual([4]);
  });

  it('keeps only voids with new comments, and counts them under the other filters', () => {
    const withComments = [
      row(1, { comments: { count: 2, newCount: 1 } }),
      row(2, { status: 'approved', comments: { count: 3, newCount: 0 } }),
      row(3, { status: 'approved', comments: { count: 1, newCount: 1 } }),
      row(4),
    ];
    const f = { ...EMPTY_FILTERS, newComments: true };

    expect(isFiltered(f)).toBe(true);
    expect(withComments.filter((r) => matchesFilters(r, f)).map((r) => r.id)).toEqual([1, 3]);
    expect(newCommentsCount(withComments, EMPTY_FILTERS)).toBe(2);
    expect(newCommentsCount(withComments, { ...f, statuses: ['approved'] })).toBe(1);
    expect(statusCounts(withComments, f)['open for review']).toBe(1);
  });
});
