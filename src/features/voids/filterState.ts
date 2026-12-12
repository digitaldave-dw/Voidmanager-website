/**
 * Filters of the void list: a text search, status chips and value filters per field.
 * Pure functions, so the counts on the chips and in the menus are easy to test.
 */

import type { VoidRow } from '../../data/VoidRepository';
import { APPROVAL_STATUSES, type ApprovalStatus } from '../../data/schema';

export type FilterField = 'level' | 'host' | 'sequenceName' | 'assignedTo' | 'type';

export const FILTER_FIELDS: { field: FilterField; label: string }[] = [
  { field: 'level', label: 'Level' },
  { field: 'host', label: 'Host' },
  { field: 'sequenceName', label: 'Sequence' },
  { field: 'assignedTo', label: 'Assigned to' },
  { field: 'type', label: 'Type' },
];

/** Shown for a void without a value in the field. */
export const NO_VALUE = '(none)';

export interface VoidFilterState {
  search: string;
  /** Empty: every status. */
  statuses: ApprovalStatus[];
  /** Per field the values to keep; a field without an entry is not filtered. */
  fields: Partial<Record<FilterField, string[]>>;
  /** Only voids with comments that are new for the signed-in user. */
  newComments?: boolean;
}

export const EMPTY_FILTERS: VoidFilterState = { search: '', statuses: [], fields: {} };

export function fieldValue(row: VoidRow, field: FilterField): string {
  switch (field) {
    case 'level':
      return row.story?.name ?? NO_VALUE;
    case 'host':
      return row.host ?? NO_VALUE;
    case 'sequenceName':
      return row.sequenceName ?? NO_VALUE;
    case 'assignedTo':
      return row.assignedTo ?? NO_VALUE;
    case 'type':
      return row.type === 'circle' ? 'Circle' : 'Rectangle';
  }
}

function matchesSearch(row: VoidRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (q === '') return true;
  return [String(row.id), row.externalId, row.sequenceName, row.host, row.story?.name, row.assignedTo, row.status].some(
    (v) => v != null && v.toLowerCase().includes(q),
  );
}

/** True when the row passes every filter, leaving out `except` (to count the options of that filter). */
export function matchesFilters(
  row: VoidRow,
  f: VoidFilterState,
  except?: 'status' | 'newComments' | FilterField,
): boolean {
  if (!matchesSearch(row, f.search)) return false;
  if (except !== 'newComments' && f.newComments && !hasNewComments(row)) return false;
  if (except !== 'status' && f.statuses.length > 0 && !f.statuses.includes(row.status)) return false;
  for (const { field } of FILTER_FIELDS) {
    if (field === except) continue;
    const keep = f.fields[field];
    if (keep && !keep.includes(fieldValue(row, field))) return false;
  }
  return true;
}

export function isFiltered(f: VoidFilterState): boolean {
  return (
    f.search.trim() !== '' ||
    f.statuses.length > 0 ||
    f.newComments === true ||
    Object.values(f.fields).some((v) => v !== undefined)
  );
}

/** Voids per status among the rows that pass the other filters. */
export function statusCounts(rows: VoidRow[], f: VoidFilterState): Record<ApprovalStatus, number> {
  const counts = Object.fromEntries(APPROVAL_STATUSES.map((s) => [s, 0])) as Record<ApprovalStatus, number>;
  for (const r of rows) if (matchesFilters(r, f, 'status')) counts[r.status] += 1;
  return counts;
}

export function hasNewComments(row: VoidRow): boolean {
  return (row.comments?.newCount ?? 0) > 0;
}

/** Voids with new comments among the rows that pass the other filters. */
export function newCommentsCount(rows: VoidRow[], f: VoidFilterState): number {
  return rows.filter((r) => hasNewComments(r) && matchesFilters(r, f, 'newComments')).length;
}

/** The values of a field with their counts among the rows that pass the other filters, most common first. */
export function fieldOptions(rows: VoidRow[], f: VoidFilterState, field: FilterField): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (!matchesFilters(r, f, field)) continue;
    const v = fieldValue(r, field);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  // Values kept by the filter stay listed even when the other filters leave none of them.
  for (const v of f.fields[field] ?? []) if (!counts.has(v)) counts.set(v, 0);
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, undefined, { numeric: true }));
}

export function toggleStatus(f: VoidFilterState, status: ApprovalStatus): VoidFilterState {
  const statuses = f.statuses.includes(status) ? f.statuses.filter((s) => s !== status) : [...f.statuses, status];
  return { ...f, statuses };
}

/** Sets the values to keep for a field; an empty list removes the filter. */
export function setField(f: VoidFilterState, field: FilterField, values: string[]): VoidFilterState {
  const fields = { ...f.fields };
  if (values.length === 0) delete fields[field];
  else fields[field] = values;
  return { ...f, fields };
}
