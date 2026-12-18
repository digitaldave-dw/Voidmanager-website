/**
 * VoidGrid — AG Grid Community datagrid rendering VoidRow data.
 *
 * The Status column is the one editable column, and "Set status for selected…" in the footer sets
 * it for every selected row. Both offer only the statuses the source allows (VoidRow.allowedStatuses);
 * the parent saves the change (onStatusChange) or keeps it in this tab.
 *
 * AG Grid 35 setup:
 *  - AllCommunityModule registered once (covers ClientSideRowModel, TextFilter,
 *    NumberFilter, RowSelection, ColumnApi, etc.)
 *  - Theming via themeQuartz.withParams for dark palette
 *  - rowSelection object form: { mode: 'multiRow' }
 *  - Column visibility toggled via gridRef.current.api.applyColumnState()
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AgGridReact } from 'ag-grid-react';
import {
  AllCommunityModule,
  ModuleRegistry,
  themeQuartz,
  type CellPosition,
  type CellValueChangedEvent,
  type ColDef,
  type ColumnMovedEvent,
  type ColumnResizedEvent,
  type GridApi,
  type NavigateToNextCellParams,
  type GetRowIdParams,
  type GridReadyEvent,
  type ICellRendererParams,
  type IHeaderParams,
  type IRowNode,
  type SelectionChangedEvent,
} from 'ag-grid-community';
import type { VoidRow } from '../../data/VoidRepository';
import { APPROVAL_STATUSES, type ApprovalStatus } from '../../data/schema';
import { setSelection, useSelection, type SelectionRef } from '../../store/selectionStore';
import { mergeDirty } from './statusEdit';
import { bulkChoices, listChoices } from '../status/status';
import StatusChip from '../status/StatusChip';
import { useTheme } from '../../theme/theme';
import VoidFilters, { CommentIcon, type FilterMenu, type MenuAnchor } from './VoidFilters';
import {
  EMPTY_FILTERS,
  FILTER_FIELDS,
  isFiltered,
  matchesFilters,
  type FilterField,
  type VoidFilterState,
} from './filterState';
import styles from './VoidGrid.module.css';

// Register all community modules once (safe to call multiple times).
ModuleRegistry.registerModules([AllCommunityModule]);

// ---------------------------------------------------------------------------
// Garbage-size guard: values over 100 000 mm are legacy ProjectStartUp artefacts.
// ---------------------------------------------------------------------------
const MAX_SIZE_MM = 100_000;

/** Locations may be survey coordinates hundreds of km out; same limit as voidMeshes.ts. */
const MAX_LOCATION = 1e10;

function guardCoord(value: number | null | undefined): string {
  if (value == null || !isFinite(value) || Math.abs(value) > MAX_LOCATION) return '—';
  return String(value);
}

// ---------------------------------------------------------------------------
// Grid themes: the same colour tokens as global.css, dark and light.
// ---------------------------------------------------------------------------
const sharedParams = {
  accentColor: '#3278c8', // brand blue: checkboxes, focus, range selection
  fontFamily: '"IBM Plex Sans", system-ui, sans-serif',
  headerFontFamily: '"IBM Plex Sans", system-ui, sans-serif',
  headerFontWeight: 600,
  fontSize: 13,
  headerFontSize: 12,
  rowHeight: 34,
  headerHeight: 34,
  wrapperBorder: false,
  wrapperBorderRadius: 0,
  columnBorder: false,
  cellHorizontalPadding: 10,
} as const;

const darkTheme = themeQuartz.withParams({
  ...sharedParams,
  browserColorScheme: 'dark', // dark native scrollbars and form controls inside the grid
  backgroundColor: '#0e1a28',
  foregroundColor: '#e6edf5',
  borderColor: '#1f3550',
  chromeBackgroundColor: '#0e1a28',
  oddRowBackgroundColor: '#0e1a28',
  rowHoverColor: '#15273b',
  selectedRowBackgroundColor: 'rgba(50, 120, 200, 0.22)',
  headerBackgroundColor: '#0e1a28',
  headerTextColor: '#9fb1c5',
});

const lightTheme = themeQuartz.withParams({
  ...sharedParams,
  browserColorScheme: 'light',
  backgroundColor: '#ffffff',
  foregroundColor: '#14202e',
  borderColor: '#e1e7ee',
  chromeBackgroundColor: '#ffffff',
  oddRowBackgroundColor: '#ffffff',
  rowHoverColor: '#f1f4f8',
  selectedRowBackgroundColor: 'rgba(50, 120, 200, 0.14)',
  headerBackgroundColor: '#ffffff',
  headerTextColor: '#536376',
});

/** Status cell: a chip whose text is the stored value (so the cell reads the same as before). */
function StatusCell({ value }: ICellRendererParams<VoidRow, ApprovalStatus>) {
  return value ? <StatusChip status={value} size="sm" short /> : null;
}

/** "3 comments, 1 new" for the tooltip and screen readers. */
export function describeComments(c: VoidRow['comments']): string | undefined {
  if (!c) return undefined;
  const total = `${c.count} ${c.count === 1 ? 'comment' : 'comments'}`;
  return c.newCount > 0 ? `${total}, ${c.newCount} new` : total;
}

/** The number of comments; highlighted, with the number of new ones, when some are new to the user. */
function CommentsCell({ data }: ICellRendererParams<VoidRow>) {
  const c = data?.comments;
  if (!c) return null;
  const fresh = c.newCount > 0;
  return (
    <span
      className={fresh ? `${styles.comments} ${styles.commentsNew}` : styles.comments}
      aria-label={describeComments(c)}
      data-testid="comment-marker"
      data-new={c.newCount}
    >
      <CommentIcon />
      {fresh ? c.newCount : c.count}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------

/** Columns hidden by default: the list is narrow; the void panel shows the rest. */
const HIDDEN_BY_DEFAULT = new Set(['type', 'assignedTo', 'thickness', 'locX', 'locY', 'locZ', 'externalId']);
/** Columns hidden by default when the list is wide (docked under the 3D view). */
const HIDDEN_WHEN_WIDE = new Set(['type', 'locX', 'locY', 'locZ', 'externalId']);

/** AG Grid's own id of the checkbox column. */
const SELECTION_COL_ID = 'ag-Grid-SelectionColumn';

/** localStorage key of the column choices (visibility, order, width), one per layout. */
function columnStateKey(wide: boolean): string {
  return `vm.grid.columns.${wide ? 'bottom' : 'side'}`;
}

interface SavedColumn {
  colId: string;
  hide?: boolean | null;
  width?: number | null;
}

function loadColumnState(wide: boolean): SavedColumn[] | null {
  try {
    const raw = localStorage.getItem(columnStateKey(wide));
    const state = raw ? (JSON.parse(raw) as SavedColumn[]) : null;
    return Array.isArray(state) && state.every((c) => typeof c.colId === 'string') ? state : null;
  } catch {
    return null;
  }
}

/** "Floor:Concrete 10:670327" (Revit category, type, element id) → "Floor · Concrete 10". */
export function formatHost(host: string | null | undefined): string {
  if (!host) return '—';
  const parts = host.split(':');
  if (parts.length >= 3 && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
  return parts.join(' · ');
}

/** "Ø 270" for a round void, "500 × 400" for a rectangle (mm); "—" when the size is missing or garbage. */
export function formatSize(row: VoidRow): string {
  const ok = (v: number | null | undefined): v is number => v != null && isFinite(v) && v > 0 && v <= MAX_SIZE_MM;
  if (row.type === 'circle') return ok(row.sizeMm.diameter) ? `Ø ${row.sizeMm.diameter}` : '—';
  const { width, height } = row.sizeMm;
  return ok(width) && ok(height) ? `${width} × ${height}` : '—';
}

/** Human-readable label for each column ID (used in column chooser). */
export const COLUMN_LABELS: Record<string, string> = {
  id: 'ID',
  status: 'Status',
  comments: 'Comments',
  size: 'Size',
  level: 'Level',
  host: 'Host',
  sequenceName: 'Sequence',
  assignedTo: 'Assigned To',
  thickness: 'Thickness',
  type: 'Type',
  locX: 'Location X',
  locY: 'Location Y',
  locZ: 'Location Z',
  externalId: 'External ID',
};

// ---------------------------------------------------------------------------
// Column headers: a filter icon on hover that opens the filter bar's menu for that column,
// and a dot after the name while the column is filtered. Filtering lives in the filter bar only.
// ---------------------------------------------------------------------------

interface HeaderFilterApi {
  filters: VoidFilterState;
  open: (field: FilterField, anchor: MenuAnchor) => void;
}

const HeaderFilterContext = createContext<HeaderFilterApi | null>(null);

const FILTERABLE = new Set<string>(FILTER_FIELDS.map((f) => f.field));

function FilterHeader(props: IHeaderParams<VoidRow>) {
  const api = useContext(HeaderFilterContext);
  const colId = props.column.getColId();
  const field = FILTERABLE.has(colId) ? (colId as FilterField) : null;
  const active =
    colId === 'status'
      ? (api?.filters.statuses.length ?? 0) > 0
      : field !== null && api?.filters.fields[field] !== undefined;

  // AG Grid sorts on a click anywhere in the header label, so the icon handles its own native
  // events and stops them before they reach the header (React's handlers run too late for that).
  const buttonRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(api?.open);
  openRef.current = api?.open;
  useEffect(() => {
    const button = buttonRef.current;
    if (!button || !field) return;
    const stop = (e: Event) => e.stopPropagation();
    const click = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const r = button.getBoundingClientRect();
      openRef.current?.(field, { left: r.left, bottom: r.bottom });
    };
    button.addEventListener('pointerdown', stop);
    button.addEventListener('mousedown', stop);
    button.addEventListener('click', click);
    return () => {
      button.removeEventListener('pointerdown', stop);
      button.removeEventListener('mousedown', stop);
      button.removeEventListener('click', click);
    };
  }, [field]);

  return (
    <span className={styles.headerLabel}>
      <span className={styles.headerText}>{props.displayName}</span>
      {active && <span className={styles.headerDot} title="Filtered" data-testid="header-filter-dot" />}
      {field && (
        <button
          ref={buttonRef}
          type="button"
          className={active ? `${styles.headerFilter} ${styles.headerFilterOn}` : styles.headerFilter}
          aria-label={`Filter by ${props.displayName}`}
          title={`Filter by ${props.displayName}`}
          data-testid={`header-filter-${field}`}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path d="M2 3h12l-4.6 5.4V13l-2.8 1.2V8.4z" fill="currentColor" />
          </svg>
        </button>
      )}
    </span>
  );
}

const COMMENTS_COLUMN: ColDef<VoidRow> = {
  colId: 'comments',
  headerName: 'Comments',
  headerTooltip: 'Comments on the void; highlighted with the number of new ones you have not read',
  // A narrow column: the speech bubble says what it is.
  headerComponentParams: { innerHeaderComponent: CommentsHeader },
  width: 64,
  minWidth: 56,
  valueGetter: ({ data }) => data?.comments ?? null,
  cellRenderer: CommentsCell,
  tooltipValueGetter: ({ data }) => describeComments(data?.comments),
  // New ones first, then the most discussed.
  comparator: (_a, _b, nodeA, nodeB) => commentRank(nodeA.data) - commentRank(nodeB.data),
  sortable: true,
};

function CommentsHeader() {
  return (
    <span className={styles.headerLabel} aria-label="Comments">
      <CommentIcon size={13} />
    </span>
  );
}

function commentRank(row: VoidRow | undefined): number {
  const c = row?.comments;
  return c ? c.newCount * 100_000 + c.count : 0;
}

function buildColumnDefs(canEditStatus: boolean, hasComments: boolean): ColDef<VoidRow>[] {
  return [
    {
      colId: 'id',
      headerName: 'ID',
      field: 'id',
      width: 84,
      sortable: true,
      cellClass: styles.idCell,
    },
    {
      colId: 'status',
      headerName: 'Status',
      field: 'status',
      width: 136,
      // M14: the ONLY inline-editable column — a fixed-value select dropdown.
      // Off when nothing can save the change (read-only source).
      // Only the statuses the source allows; a row without any (closed, or the role allows none) can't be edited.
      editable: canEditStatus ? ({ data }) => (data ? listChoices(data).length > 0 : false) : false,
      cellEditor: 'agSelectCellEditor',
      // The current status first, so the editor opens on it; choosing it again changes nothing.
      cellEditorParams: ({ data }: { data?: VoidRow }) => ({
        values: data ? [data.status, ...listChoices(data)] : [...APPROVAL_STATUSES],
      }),
      // Shown as a chip in the 3D colour of the status.
      cellRenderer: StatusCell,
      sortable: true,
    },
    ...(hasComments ? [COMMENTS_COLUMN] : []),
    {
      // Shape and size in one column: "Ø 270" or "500 × 400".
      colId: 'size',
      headerName: 'Size (mm)',
      width: 104,
      valueGetter: ({ data }: { data?: VoidRow }) => (data ? formatSize(data) : '—'),
      tooltipValueGetter: ({ data }) => (data ? (data.type === 'circle' ? 'Round' : 'Rectangular') : undefined),
      comparator: (_a, _b, nodeA, nodeB) => sizeArea(nodeA.data) - sizeArea(nodeB.data),
      sortable: true,
    },
    {
      colId: 'level',
      headerName: 'Level',
      width: 110,
      valueGetter: ({ data }: { data?: VoidRow }) => data?.story?.name ?? null,
      valueFormatter: ({ value }: { value: string | null }) => value ?? '—',
      // The elevation in a tooltip keeps the cell short.
      tooltipValueGetter: ({ data }) => {
        const elevation = data?.story?.elevation;
        if (elevation == null) return undefined;
        return `${data!.story!.name}: ${elevation >= 0 ? '+' : ''}${(elevation / 1000).toFixed(3)} m`;
      },
      sortable: true,
    },
    {
      colId: 'host',
      headerName: 'Host',
      field: 'host',
      valueFormatter: ({ value }: { value: string | null }) => formatHost(value),
      tooltipField: 'host',
      width: 220,
      sortable: true,
    },
    {
      colId: 'sequenceName',
      headerName: 'Sequence',
      field: 'sequenceName',
      valueFormatter: ({ value }: { value: string | null }) => value ?? '—',
      width: 110,
      sortable: true,
    },
    {
      colId: 'assignedTo',
      headerName: 'Assigned To',
      field: 'assignedTo',
      valueFormatter: ({ value }: { value: string | null }) => value ?? '—',
      width: 160,
      sortable: true,
    },
    {
      colId: 'thickness',
      headerName: 'Thickness',
      width: 100,
      valueGetter: ({ data }: { data?: VoidRow }) => {
        if (!data?.thicknessMm) return '—';
        const t = data.thicknessMm;
        return isFinite(t) && t <= MAX_SIZE_MM ? `${t} mm` : '—';
      },
      sortable: true,
    },
    {
      colId: 'type',
      headerName: 'Type',
      field: 'type',
      width: 90,
      valueFormatter: ({ value }: { value: 'circle' | 'rectangle' }) => (value === 'circle' ? 'Round' : 'Rectangular'),
      sortable: true,
    },
    {
      colId: 'locX',
      headerName: 'Location X',
      width: 110,
      valueGetter: ({ data }: { data?: VoidRow }) => guardCoord(data?.location?.x),
      sortable: true,
    },
    {
      colId: 'locY',
      headerName: 'Location Y',
      width: 110,
      valueGetter: ({ data }: { data?: VoidRow }) => guardCoord(data?.location?.y),
      sortable: true,
    },
    {
      colId: 'locZ',
      headerName: 'Location Z',
      width: 110,
      valueGetter: ({ data }: { data?: VoidRow }) => guardCoord(data?.location?.z),
      sortable: true,
    },
    {
      colId: 'externalId',
      headerName: 'External ID',
      field: 'externalId',
      valueFormatter: ({ value }: { value: string | null }) => value ?? '—',
      width: 220,
      hide: true,
      sortable: true,
    },
  ];
}

/** Opening area in mm², to sort the Size column; voids without a size sort first. */
function sizeArea(row: VoidRow | undefined): number {
  if (!row || formatSize(row) === '—') return -1;
  const { diameter, width, height } = row.sizeMm;
  return row.type === 'circle' ? (Math.PI * (diameter ?? 0) ** 2) / 4 : (width ?? 0) * (height ?? 0);
}

// ---------------------------------------------------------------------------
// Summary: voids per status, as the tooltip of the count line
// ---------------------------------------------------------------------------

function buildSummary(rows: VoidRow[]): string {
  const counts = new Map<string, number>();
  for (const v of rows) counts.set(v.status, (counts.get(v.status) ?? 0) + 1);
  return APPROVAL_STATUSES.flatMap((s) => (counts.get(s) ? [`${counts.get(s)} ${s}`] : [])).join(' · ');
}

// ---------------------------------------------------------------------------
// Column chooser dropdown
// ---------------------------------------------------------------------------

interface ColumnChooserProps {
  visibleCols: Set<string>;
  onToggle: (colId: string, visible: boolean) => void;
  includeClosed: boolean;
  onIncludeClosedChange: (v: boolean) => void;
  /** Columns the source has: Comments only with comment threads. */
  hasComments: boolean;
}

function ColumnChooser({ visibleCols, onToggle, includeClosed, onIncludeClosedChange, hasComments }: ColumnChooserProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className={styles.chooserWrapper}>
      <button
        type="button"
        className={styles.chooserBtn}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open ? 'true' : 'false'}
        aria-haspopup="dialog"
        title="Show/hide columns"
      >
        Columns ▾
      </button>
      {open && (
        <div className={styles.chooserDropdown} role="dialog" aria-label="Column chooser">
          <div className={styles.chooserSection}>
            {Object.entries(COLUMN_LABELS)
              .filter(([colId]) => hasComments || colId !== 'comments')
              .map(([colId, label]) => (
              <label key={colId} className={styles.chooserItem}>
                <input
                  type="checkbox"
                  checked={visibleCols.has(colId)}
                  onChange={(e) => onToggle(colId, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
          <div className={styles.chooserDivider} />
          <label className={styles.chooserItem}>
            <input
              type="checkbox"
              checked={includeClosed}
              onChange={(e) => onIncludeClosedChange(e.target.checked)}
            />
            Include closed voids
          </label>
          <button
            type="button"
            className={styles.chooserClose}
            onClick={() => setOpen(false)}
            aria-label="Close column chooser"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface VoidGridProps {
  rows: VoidRow[];
  loading: boolean;
  includeClosed: boolean;
  onIncludeClosedChange: (v: boolean) => void;
  /** Called whenever a void's status is changed in-grid (inline or bulk), with the status it had. */
  onStatusChange?: (id: number, status: ApprovalStatus, previous: ApprovalStatus) => void;
  /**
   * True when the parent saves each change (API source): the grid then does not count
   * unsaved changes or warn before leaving the page.
   */
  savesStatus?: boolean;
  /**
   * Whether statuses may be edited. False for read-only sources: the Status cell
   * and "Set status…" are disabled and `readOnlyReason` explains why.
   */
  canEditStatus?: boolean;
  /** Tooltip on the disabled status controls. */
  readOnlyReason?: string;
  /** Shown between the filters and the grid: the outcome of a save, the reject form. */
  notices?: ReactNode;
  /** Extra controls at the right of the title row, such as where the list is docked. */
  headerActions?: ReactNode;
  /** True when the list spans the full width (docked under the 3D view): more columns are shown. */
  wide?: boolean;
  /** Filters, when the parent shares them (with the 3D view); without them the grid keeps its own. */
  filters?: VoidFilterState;
  onFiltersChange?: (filters: VoidFilterState) => void;
  /** The ids of the shown rows in list order (after filter and sort), for Previous and Next. */
  onOrderChange?: (ids: number[]) => void;
  /** True when the source has comment threads: adds the Comments column and the "New comments" filter. */
  hasComments?: boolean;
}

const DEFAULT_READ_ONLY_REASON = 'Read-only: status changes cannot be saved from this source.';

// ---------------------------------------------------------------------------
// VoidGrid component
// ---------------------------------------------------------------------------

export default function VoidGrid({
  rows,
  loading,
  includeClosed,
  onIncludeClosedChange,
  onStatusChange,
  canEditStatus = true,
  readOnlyReason = DEFAULT_READ_ONLY_REASON,
  savesStatus = false,
  notices,
  headerActions,
  wide = false,
  filters: sharedFilters,
  onFiltersChange,
  onOrderChange,
  hasComments = false,
}: VoidGridProps) {
  const gridRef = useRef<AgGridReact<VoidRow>>(null);
  const theme = useTheme();
  const columnDefs = useMemo(
    () =>
      buildColumnDefs(canEditStatus, hasComments).map((c) => ({
        ...c,
        hide: (wide ? HIDDEN_WHEN_WIDE : HIDDEN_BY_DEFAULT).has(c.colId ?? ''),
        ...(FILTERABLE.has(c.colId ?? '') || c.colId === 'status'
          ? { headerComponentParams: { innerHeaderComponent: FilterHeader } }
          : {}),
      })),
    [canEditStatus, wide, hasComments],
  );
  const summary = useMemo(() => buildSummary(rows), [rows]);

  // Filters of the list (search, status chips, field values), applied as AG Grid's external filter
  // so selection and sorting keep working on the full set of rows.
  const [ownFilters, setOwnFilters] = useState<VoidFilterState>(EMPTY_FILTERS);
  const filters = sharedFilters ?? ownFilters;
  const setFilters = onFiltersChange ?? setOwnFilters;
  const [filterMenu, setFilterMenu] = useState<FilterMenu>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const changeFilterMenu = useCallback((menu: FilterMenu) => {
    setFilterMenu(menu);
    if (menu === null || menu === 'add') setMenuAnchor(null);
  }, []);
  const headerFilterApi = useMemo<HeaderFilterApi>(
    () => ({
      filters,
      open: (field, anchor) => {
        setMenuAnchor(anchor);
        setFilterMenu(field);
      },
    }),
    [filters],
  );
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const [shown, setShown] = useState(rows.length);
  useEffect(() => {
    gridRef.current?.api?.onFilterChanged();
  }, [filters]);
  const isExternalFilterPresent = useCallback(() => isFiltered(filtersRef.current), []);
  const doesExternalFilterPass = useCallback(
    (node: IRowNode<VoidRow>) => (node.data ? matchesFilters(node.data, filtersRef.current) : true),
    [],
  );
  const onOrderChangeRef = useRef(onOrderChange);
  onOrderChangeRef.current = onOrderChange;
  const updateShown = useCallback(() => {
    const api = gridRef.current?.api;
    if (!api) return;
    setShown(api.getDisplayedRowCount());
    if (onOrderChangeRef.current) {
      const ids: number[] = [];
      api.forEachNodeAfterFilterAndSort((node) => {
        if (node.data) ids.push(node.data.id);
      });
      onOrderChangeRef.current(ids);
    }
  }, []);

  // Unified selection store (grid ↔ 3D ↔ browser).
  const selection = useSelection();
  const selectedVoids = selection.refs.filter((r) => r.kind === 'void').length;
  // What "Set status for selected…" offers: the statuses every selected void may be given.
  const bulkStatuses = useMemo(() => {
    const ids = new Set(selection.refs.flatMap((r) => (r.kind === 'void' ? [r.voidId] : [])));
    return bulkChoices(rows.filter((r) => ids.has(r.id)));
  }, [rows, selection]);
  // Guards the grid's selectionChanged handler while we programmatically reflect
  // an external (non-grid) selection, so reflection does not echo back to the store.
  const applyingExternalRef = useRef(false);

  // M14: ids of voids whose status was edited in-memory (not written to the .db).
  const [dirtyIds, setDirtyIds] = useState<Set<number>>(() => new Set());
  // Discard dirty edits when the dataset changes (project switch / reload).
  useEffect(() => {
    setDirtyIds(new Set());
  }, [rows]);

  // Status edits are kept in this tab only: warn before the page is closed or reloaded.
  useEffect(() => {
    if (dirtyIds.size === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirtyIds]);

  // Track which columns are visible for the chooser checkboxes.
  const [visibleCols, setVisibleCols] = useState<Set<string>>(
    () =>
      new Set(
        Object.keys(COLUMN_LABELS).filter((colId) => !(wide ? HIDDEN_WHEN_WIDE : HIDDEN_BY_DEFAULT).has(colId)),
      ),
  );
  // Column choices (visibility, order, width) are remembered per layout in this browser.
  const restoreColumns = useCallback((api: GridApi<VoidRow>, isWide: boolean) => {
    // Nothing saved for this layout: its defaults, in the default order (a column shown again
    // after the other layout would otherwise come back at another place).
    const hidden = isWide ? HIDDEN_WHEN_WIDE : HIDDEN_BY_DEFAULT;
    const state = loadColumnState(isWide) ?? [
      { colId: SELECTION_COL_ID },
      ...Object.keys(COLUMN_LABELS).map((colId) => ({ colId, hide: hidden.has(colId) })),
    ];
    api.applyColumnState({ state, applyOrder: true });
    setVisibleCols(new Set(api.getColumnState().filter((c) => !c.hide).map((c) => c.colId)));
  }, []);
  const saveColumns = useCallback(() => {
    const api = gridRef.current?.api;
    if (!api) return;
    const state: SavedColumn[] = api.getColumnState().map(({ colId, hide, width }) => ({ colId, hide, width }));
    localStorage.setItem(columnStateKey(wideRef.current), JSON.stringify(state));
  }, []);
  const wideRef = useRef(wide);
  wideRef.current = wide;

  // Moving the list between beside and under the 3D view resets the columns to that layout's
  // defaults (the column definitions carry the same "hide", so the grid follows).
  const firstWide = useRef(wide);
  useEffect(() => {
    if (firstWide.current === wide) return;
    firstWide.current = wide;
    const hidden = wide ? HIDDEN_WHEN_WIDE : HIDDEN_BY_DEFAULT;
    setVisibleCols(new Set(Object.keys(COLUMN_LABELS).filter((colId) => !hidden.has(colId))));
    // Then this layout's remembered choices, once the grid has taken the new column definitions.
    const api = gridRef.current?.api;
    if (api) setTimeout(() => restoreColumns(api, wide), 0);
  }, [wide, restoreColumns]);

  const defaultColDef = useMemo<ColDef>(
    () => ({
      resizable: true,
      suppressMovable: false,
      minWidth: 60,
    }),
    [],
  );

  const rowSelection = useMemo(
    // Click a row to select it (and fly to it in 3D); Ctrl/Shift+click to add rows.
    () => ({ mode: 'multiRow' as const, enableClickSelection: true }),
    [],
  );

  const onGridReady = useCallback(
    (params: GridReadyEvent<VoidRow>) => restoreColumns(params.api, wideRef.current),
    [restoreColumns],
  );
  // Moving or resizing a column by hand is a choice to remember (not the changes the grid makes itself).
  const onColumnMoved = useCallback(
    (e: ColumnMovedEvent<VoidRow>) => {
      if (e.finished && e.source.startsWith('ui')) saveColumns();
    },
    [saveColumns],
  );
  const onColumnResized = useCallback(
    (e: ColumnResizedEvent<VoidRow>) => {
      if (e.finished && e.source.startsWith('ui')) saveColumns();
    },
    [saveColumns],
  );

  // Up and Down select the next or previous row (and the 3D view flies to it), so a reviewer can
  // step through the list without the mouse. Shift keeps the grid's own range behaviour.
  const navigateToNextCell = useCallback((params: NavigateToNextCellParams<VoidRow>): CellPosition | null => {
    const next = params.nextCellPosition;
    const key = params.key;
    if (!next || (key !== 'ArrowDown' && key !== 'ArrowUp') || params.event?.shiftKey) return next;
    const node = params.api.getDisplayedRowAtIndex(next.rowIndex);
    if (node?.data) {
      node.setSelected(true, true);
      setSelection([{ kind: 'void', voidId: node.data.id }], 'grid');
    }
    return next;
  }, []);

  const onSelectionChanged = useCallback((event: SelectionChangedEvent<VoidRow>) => {
    // Ignore selection events caused by our own programmatic reflection. AG Grid can
    // fire them after the flag is reset, so also skip every API-driven event: echoing
    // it would replace a 3D element selection with an empty void selection.
    if (applyingExternalRef.current || event.source.startsWith('api')) return;
    const selected = event.api.getSelectedRows();
    const refs: SelectionRef[] = selected.map((r) => ({ kind: 'void', voidId: r.id }));
    setSelection(refs, 'grid');
  }, []);

  // Reflect external (non-grid) selection changes into the grid's row selection.
  // When the change originated in the grid we skip — the grid is already in sync.
  // The store's key-set no-op guard + applyingExternalRef break any feedback loop.
  useEffect(() => {
    const api = gridRef.current?.api;
    if (!api) return;
    if (selection.source === 'grid') return;
    const wanted = new Set<number>();
    for (const ref of selection.refs) {
      if (ref.kind === 'void') wanted.add(ref.voidId);
    }
    applyingExternalRef.current = true;
    let firstWantedNode: IRowNode<VoidRow> | null = null;
    try {
      api.forEachNode((node) => {
        const id = node.data?.id;
        const shouldSelect = id != null && wanted.has(id);
        if (node.isSelected() !== shouldSelect) node.setSelected(shouldSelect);
        if (shouldSelect && !firstWantedNode) firstWantedNode = node;
      });
    } finally {
      queueMicrotask(() => {
        applyingExternalRef.current = false;
      });
    }
    if (firstWantedNode) {
      api.ensureNodeVisible(firstWantedNode, 'middle');
    }
  }, [selection]);

  // M14: mark a void dirty when its status is edited inline; propagate to parent.
  const onCellValueChanged = useCallback((e: CellValueChangedEvent<VoidRow>) => {
    const id = e.data?.id;
    if (id != null && e.newValue !== e.oldValue) {
      if (!savesStatus) setDirtyIds((prev) => mergeDirty(prev, [id]));
      onStatusChange?.(id, e.newValue as ApprovalStatus, e.oldValue as ApprovalStatus);
    }
  }, [onStatusChange, savesStatus]);

  // M14: bulk-apply a status to every selected row (in-memory only).
  const handleBulkStatus = useCallback((status: ApprovalStatus) => {
    const api = gridRef.current?.api;
    if (!api || !canEditStatus) return;
    const ids: number[] = [];
    for (const node of api.getSelectedNodes()) {
      if (node.data) {
        node.setDataValue('status', status);
        ids.push(node.data.id);
      }
    }
    if (ids.length > 0 && !savesStatus) setDirtyIds((prev) => mergeDirty(prev, ids));
  }, [canEditStatus, savesStatus]);

  const handleColumnToggle = useCallback(
    (colId: string, visible: boolean) => {
      const api = gridRef.current?.api;
      if (api) {
        api.applyColumnState({ state: [{ colId, hide: !visible }] });
        saveColumns();
      }
      setVisibleCols((prev) => {
        const next = new Set(prev);
        if (visible) next.add(colId);
        else next.delete(colId);
        return next;
      });
    },
    [saveColumns],
  );

  return (
    <div className={styles.gridWrapper}>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <h2 className={styles.title}>Voids</h2>
          <span className={styles.summary} title={summary} data-testid="void-count">
            {rows.length} in project · {shown} shown
          </span>
          <ColumnChooser
            visibleCols={visibleCols}
            onToggle={handleColumnToggle}
            includeClosed={includeClosed}
            onIncludeClosedChange={onIncludeClosedChange}
            hasComments={hasComments}
          />
          {headerActions}
        </div>
      </div>
      <VoidFilters
        rows={rows}
        value={filters}
        onChange={setFilters}
        menu={filterMenu}
        anchor={menuAnchor}
        onMenuChange={changeFilterMenu}
        commentsFilter={hasComments}
      />

      {notices && <div className={styles.notices}>{notices}</div>}

      {/* AG Grid */}
      <div className={styles.gridContainer}>
        <HeaderFilterContext.Provider value={headerFilterApi}>
          <AgGridReact<VoidRow>
            ref={gridRef}
            theme={theme === 'light' ? lightTheme : darkTheme}
            rowData={rows}
            loading={loading}
            columnDefs={columnDefs}
            defaultColDef={defaultColDef}
            rowSelection={rowSelection}
            getRowId={(p: GetRowIdParams<VoidRow>) => String(p.data.id)}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            navigateToNextCell={navigateToNextCell}
            onColumnMoved={onColumnMoved}
            onColumnResized={onColumnResized}
            tooltipShowDelay={400}
            onCellValueChanged={onCellValueChanged}
            isExternalFilterPresent={isExternalFilterPresent}
            doesExternalFilterPass={doesExternalFilterPass}
            onModelUpdated={updateShown}
            suppressCellFocus={false}
            animateRows={false}
          />
        </HeaderFilterContext.Provider>
      </div>

      {/* Footer: what is selected, and the status for all of it */}
      <div className={styles.footer}>
        <span className={styles.selected} data-testid="selected-count">
          {selectedVoids === 0 ? 'None selected' : `${selectedVoids} selected`}
        </span>
        {dirtyIds.size > 0 && (
          <span
            className={styles.dirtyBadge}
            data-testid="dirty-status"
            role="status"
            title="Saving status changes is not built yet. These changes are lost when you reload the page or switch project."
          >
            {dirtyIds.size} {dirtyIds.size === 1 ? 'change' : 'changes'} not saved
          </span>
        )}
        <select
          className={styles.bulkSelect}
          data-testid="bulk-status-select"
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v) {
              handleBulkStatus(v as ApprovalStatus);
              e.target.value = '';
            }
          }}
          disabled={!canEditStatus || bulkStatuses.length === 0}
          aria-label="Set status for the selected voids"
          title={
            !canEditStatus
              ? readOnlyReason
              : bulkStatuses.length === 0
                ? 'Your project role allows no status that fits all selected voids'
                : 'Set the approval status for all selected rows'
          }
        >
          <option value="">Set status for selected…</option>
          {bulkStatuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
