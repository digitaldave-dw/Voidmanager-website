/** Display text for void fields, shared by the void panel and the detail view. */

import type { VoidRow } from '../../data/VoidRepository';

const mm = (n: number) => `${Math.round(n)}`;

/** "Ø 200 mm" for a circle, "300 × 200 mm" for a rectangle, or null without sizes. */
export function formatSize(row: VoidRow): string | null {
  const { diameter, width, height } = row.sizeMm;
  if (row.type === 'circle') return diameter != null ? `Ø ${mm(diameter)} mm` : null;
  return width != null && height != null ? `${mm(width)} × ${mm(height)} mm` : null;
}

/** Location in metres, to the millimetre. */
export function formatLocation(row: VoidRow): string | null {
  const l = row.location;
  if (!l) return null;
  const m = (n: number) => (n / 1000).toFixed(3);
  return `${m(l.x)}, ${m(l.y)}, ${m(l.z)} m`;
}

/** The fields of a void as label and value pairs; empty values are left out. */
export function voidProperties(row: VoidRow): { label: string; value: string }[] {
  const list: [string, string | null][] = [
    ['Type', row.type === 'circle' ? 'Circle' : 'Rectangle'],
    ['Size', formatSize(row)],
    ['Thickness', row.thicknessMm != null ? `${mm(row.thicknessMm)} mm` : null],
    ['Level', row.story?.name ?? null],
    ['Host', row.host],
    ['Sequence', row.sequenceName],
    ['Assigned to', row.assignedTo],
    ['Location', formatLocation(row)],
    ['External ID', row.externalId],
    ['Closed', row.isClosed ? 'Yes' : null],
  ];
  return list.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}

/** One line under the void title: size, host and level. */
export function voidSubline(row: VoidRow): string {
  return [formatSize(row), row.host, row.story?.name].filter(Boolean).join(' · ');
}
