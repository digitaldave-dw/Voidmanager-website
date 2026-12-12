/**
 * Filter bar of the void list: search, status chips with counts, and value filters per field
 * (shown as tokens, edited in a menu with a search box and counts).
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { VoidRow } from '../../data/VoidRepository';
import { APPROVAL_STATUSES } from '../../data/schema';
import { STATUS_KEY, STATUS_LABEL, statusVars } from '../status/status';
import {
  EMPTY_FILTERS,
  FILTER_FIELDS,
  fieldOptions,
  isFiltered,
  matchesFilters,
  newCommentsCount,
  setField,
  statusCounts,
  toggleStatus,
  type FilterField,
  type VoidFilterState,
} from './filterState';
import styles from './VoidFilters.module.css';

/** Which menu is open: the field list ("add"), the values of one field, or none. */
export type FilterMenu = 'add' | FilterField | null;

/** Where a menu opened from a column header should appear (viewport coordinates of the header icon). */
export interface MenuAnchor {
  left: number;
  bottom: number;
}

export interface VoidFiltersProps {
  rows: VoidRow[];
  value: VoidFilterState;
  onChange: (next: VoidFilterState) => void;
  /** The open menu; the grid opens a field's menu from its column header too. */
  menu: FilterMenu;
  /** Set when the menu was opened from a column header, so it shows under that column. */
  anchor?: MenuAnchor | null;
  onMenuChange: (menu: FilterMenu) => void;
  /** Offer the "New comments" filter: only sources with comment threads (the API). */
  commentsFilter?: boolean;
}

const MENU_WIDTH = 300;

const labelOf = (field: FilterField) => FILTER_FIELDS.find((f) => f.field === field)?.label ?? field;

export default function VoidFilters({
  rows,
  value,
  onChange,
  menu,
  anchor,
  onMenuChange: setMenu,
  commentsFilter = false,
}: VoidFiltersProps) {
  const counts = useMemo(() => statusCounts(rows, value), [rows, value]);
  const newComments = useMemo(() => (commentsFilter ? newCommentsCount(rows, value) : 0), [commentsFilter, rows, value]);
  const barRef = useRef<HTMLDivElement>(null);

  // A menu opened from a column header sits under that header; otherwise under the filter bar.
  const [menuPos, setMenuPos] = useState<CSSProperties | undefined>(undefined);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!anchor || !bar) {
      setMenuPos(undefined);
      return;
    }
    const box = bar.getBoundingClientRect();
    const maxLeft = Math.max(12, box.width - MENU_WIDTH - 12);
    setMenuPos({ left: Math.min(Math.max(12, anchor.left - box.left - 8), maxLeft), top: anchor.bottom - box.top + 4 });
  }, [anchor, menu]);

  // When the menu would run off the bottom of the screen (the list docked under the 3D view),
  // it opens upwards from the top of the filter bar instead.
  const [flipUp, setFlipUp] = useState(false);
  useLayoutEffect(() => {
    setFlipUp(false);
  }, [anchor, menu]);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (flipUp || !menu || !bar) return;
    const el = bar.querySelector<HTMLElement>(`.${styles.menu}`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8 && bar.getBoundingClientRect().top - r.height > 8) setFlipUp(true);
  });
  const placed: CSSProperties | undefined = flipUp
    ? { left: menuPos?.left, top: 'auto', bottom: 'calc(100% + 4px)' }
    : menuPos;

  // Close the menu on Escape or a click outside the filter bar.
  useEffect(() => {
    if (menu === null) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    const onDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setMenu(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [menu, setMenu]);

  const activeFields = FILTER_FIELDS.filter(({ field }) => value.fields[field] !== undefined);
  const unusedFields = FILTER_FIELDS.filter(({ field }) => value.fields[field] === undefined);

  return (
    <div className={styles.bar} ref={barRef} data-testid="void-filters">
      <div className={styles.searchRow}>
        <svg className={styles.searchIcon} viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="m16 16 4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          className={styles.search}
          placeholder="Search ID, host, level, sequence…"
          aria-label="Search voids"
          data-testid="void-search"
          value={value.search}
          onChange={(e) => onChange({ ...value, search: e.target.value })}
        />
      </div>

      <div className={styles.chips} role="group" aria-label="Filter by status">
        {APPROVAL_STATUSES.map((s) => {
          const on = value.statuses.includes(s);
          return (
            <button
              key={s}
              type="button"
              className={on ? `${styles.statusChip} ${styles.statusChipOn}` : styles.statusChip}
              style={statusVars(s)}
              aria-pressed={on}
              data-testid={`status-filter-${STATUS_KEY[s]}`}
              onClick={() => onChange(toggleStatus(value, s))}
              title={on ? `Stop filtering on ${s}` : `Show ${s} voids`}
            >
              <span className={styles.swatch} aria-hidden="true" />
              {STATUS_LABEL[s]}
              <span className={styles.count}>{counts[s]}</span>
            </button>
          );
        })}
      </div>

      <div className={styles.tokens}>
        {commentsFilter && (
          <button
            type="button"
            className={value.newComments ? `${styles.commentChip} ${styles.commentChipOn}` : styles.commentChip}
            aria-pressed={value.newComments === true}
            data-testid="new-comments-filter"
            onClick={() => onChange({ ...value, newComments: !value.newComments })}
            title={value.newComments ? 'Show voids with and without new comments' : 'Show only voids with comments you have not read'}
          >
            <CommentIcon />
            New comments
            <span className={styles.count}>{newComments}</span>
          </button>
        )}
        {activeFields.map(({ field, label }) => {
          const values = value.fields[field] ?? [];
          return (
            <span key={field} className={styles.token} data-testid="filter-token" data-field={field}>
              <button
                type="button"
                className={styles.tokenBody}
                onClick={() => setMenu(menu === field ? null : field)}
                aria-expanded={menu === field}
                title={`${label}: ${values.join(', ')}`}
              >
                <span className={styles.tokenLabel}>{label}:</span> {values[0]}
                {values.length > 1 && <span className={styles.more}> +{values.length - 1}</span>}
              </button>
              <button
                type="button"
                className={styles.tokenRemove}
                aria-label={`Remove the ${label} filter`}
                onClick={() => onChange(setField(value, field, []))}
              >
                ×
              </button>
            </span>
          );
        })}
        {unusedFields.length > 0 && (
          <button
            type="button"
            className={styles.addFilter}
            onClick={() => setMenu(menu === 'add' ? null : 'add')}
            aria-expanded={menu === 'add'}
            aria-haspopup="menu"
            data-testid="add-filter"
          >
            + Add filter
          </button>
        )}
        {isFiltered(value) && (
          <button type="button" className={styles.clearAll} onClick={() => onChange(EMPTY_FILTERS)} data-testid="clear-filters">
            Clear all
          </button>
        )}
      </div>

      {menu === 'add' && (
        <div className={styles.menu} style={placed} role="menu" aria-label="Add a filter">
          {unusedFields.map(({ field, label }) => (
            <button key={field} type="button" role="menuitem" className={styles.menuItem} onClick={() => setMenu(field)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {menu !== null && menu !== 'add' && (
        <FieldMenu
          key={menu}
          style={placed}
          rows={rows}
          filters={value}
          field={menu}
          onApply={(values) => {
            onChange(setField(value, menu, values));
            setMenu(null);
          }}
          onCancel={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function FieldMenu({
  style,
  rows,
  filters,
  field,
  onApply,
  onCancel,
}: {
  style?: CSSProperties;
  rows: VoidRow[];
  filters: VoidFilterState;
  field: FilterField;
  onApply: (values: string[]) => void;
  onCancel: () => void;
}) {
  const options = useMemo(() => fieldOptions(rows, filters, field), [rows, filters, field]);
  const [picked, setPicked] = useState<string[]>(() => filters.fields[field] ?? []);
  const [query, setQuery] = useState('');
  const label = labelOf(field);
  const q = query.trim().toLowerCase();
  const shown = q === '' ? options : options.filter((o) => o.value.toLowerCase().includes(q));
  // How many voids the list shows after applying, so the button can say it.
  const preview = useMemo(() => {
    const next = setField(filters, field, picked);
    return rows.filter((r) => matchesFilters(r, next)).length;
  }, [rows, filters, field, picked]);

  return (
    <div className={styles.menu} style={style} role="dialog" aria-label={`Filter by ${label}`} data-testid="filter-menu">
      <div className={styles.menuTitle}>{label}</div>
      <input
        type="search"
        className={styles.menuSearch}
        placeholder={`Search ${label.toLowerCase()}…`}
        aria-label={`Search ${label.toLowerCase()} values`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoFocus
      />
      <div className={styles.options}>
        {shown.length === 0 && <p className={styles.empty}>No values match.</p>}
        {shown.map((o) => (
          <label key={o.value} className={styles.option}>
            <input
              type="checkbox"
              checked={picked.includes(o.value)}
              onChange={(e) =>
                setPicked((p) => (e.target.checked ? [...p, o.value] : p.filter((v) => v !== o.value)))
              }
            />
            <span className={styles.optionValue}>{o.value}</span>
            <span className={styles.count}>{o.count}</span>
          </label>
        ))}
      </div>
      <div className={styles.menuActions}>
        <button type="button" className={styles.ghost} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={styles.primary} onClick={() => onApply(picked)} data-testid="filter-apply">
          {picked.length === 0 ? 'Show all' : `Show ${preview} ${preview === 1 ? 'void' : 'voids'}`}
        </button>
      </div>
    </div>
  );
}

/** A speech bubble, as in the Comments column of the list. */
export function CommentIcon({ size = 12 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
      <path
        d="M2.5 3.5h11a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7l-3 2.5v-2.5H2.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
