/**
 * Viewer page, /viewer route.
 *
 * Layout: the void list on the left (resizable), the 3D view in the middle and the selected
 * void on the right (status, next step, properties, comments). "Detail and history" opens over
 * the viewer, which keeps its state underneath.
 *
 * The page connects to the API by itself. A signed-out visitor gets the sign-in screen; a user without
 * projects and without an organization gets the onboarding (Welcome).
 */

import { useCallback, useMemo, useState, useRef, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import PageShell from '../components/PageShell';
import TopBar from '../components/TopBar';
import { Welcome } from '../features/start/Onboarding';
import SignInScreen from '../features/start/SignInScreen';
import { ConnectionError, NoServer } from '../features/start/StartCard';
import ThreeDViewer from '../features/viewer/ThreeDViewer';
import VoidGrid from '../features/voids/VoidGrid';
import { ApiError, ApiRepository, errorText } from '../data/ApiRepository';
import { FormaApi, takeSignInResult } from '../data/FormaApi';
import { ModelApi } from '../data/ModelApi';
import { OrganizationApi, canManage, type Me } from '../data/OrganizationApi';
import type { VoidRepository, VoidRow, ProjectSummary } from '../data/VoidRepository';
import type { ApprovalStatus } from '../data/schema';
import { clear as clearSelection, setSelection, useSelection } from '../store/selectionStore';
import VoidPanel from '../features/voids/VoidPanel';
import VoidDetailView from '../features/voids/VoidDetailView';
import StatusLegend from '../features/viewer/StatusLegend';
import {
  EMPTY_FILTERS,
  isFiltered,
  matchesFilters,
  statusCounts,
  toggleStatus,
  type VoidFilterState,
} from '../features/voids/filterState';
import { useCommentSummary, withComments } from '../features/comments/useCommentSummary';
import styles from './Viewer.module.css';

/** A status edit waiting to be saved, with the status to go back to if it is refused. */
interface PendingStatus {
  id: number;
  previous: ApprovalStatus;
}

interface StatusNotice {
  kind: 'info' | 'ok' | 'warning' | 'error';
  text: string;
}

function describeVoids(changes: PendingStatus[]): string {
  return changes.length === 1 ? `void ${changes[0].id}` : `${changes.length} voids`;
}

const LAST_PROJECT_KEY = 'vm.lastProject';

/** The project chosen last time in this browser; storage may be unavailable (private mode). */
function readLastProject(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

function rememberLastProject(name: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, name);
  } catch {
    // Not remembered; the first project is shown next time.
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------------------------------------------------------------------------
// Viewer state machine
// ---------------------------------------------------------------------------

/** Void Manager web API base URL (e.g. http://localhost:5080), from .env.local. */
const API_URL: string | undefined = import.meta.env.VITE_API_URL || undefined;

type ViewerPhase =
  | { tag: 'loading' }
  | { tag: 'signedOut' }
  | { tag: 'error'; message: string }
  /** Signed in, but with nothing to show yet: no projects and no organization. */
  | { tag: 'welcome'; me: Me }
  | { tag: 'ready'; repo: VoidRepository; me: Me };

const SPLIT_DEFAULT = { width: 460, height: 340 };

// ---------------------------------------------------------------------------
// Viewer component
// ---------------------------------------------------------------------------

export default function Viewer() {
  if (!API_URL) {
    return (
      <div className={styles.viewerShell}>
        <h1 className={styles.srOnly}>Viewer</h1>
        <TopBar />
        <NoServer />
      </div>
    );
  }
  return <ViewerScreen apiUrl={API_URL} />;
}

function ViewerScreen({ apiUrl }: { apiUrl: string }) {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<ViewerPhase>({ tag: 'loading' });

  // Projects + selected project
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);

  // Voids for the selected project
  const [voids, setVoids] = useState<VoidRow[]>([]);
  const [voidsLoading, setVoidsLoading] = useState(false);
  const [voidsError, setVoidsError] = useState<string | null>(null);

  // Each status edit is saved through the API; the outcome is shown here.
  const [statusNotice, setStatusNotice] = useState<StatusNotice | null>(null);
  // Rejections wait for a reason (the API requires one) before they are saved.
  const [pendingRejects, setPendingRejects] = useState<PendingStatus[]>([]);
  const [rejectReason, setRejectReason] = useState('');

  // The selected voids, shown in the panel on the right; "Detail and history" for one of them.
  const selection = useSelection();
  const selectedVoidIds = selection.refs.flatMap((r) => (r.kind === 'void' ? [r.voidId] : []));
  const [detailId, setDetailId] = useState<number | null>(null);

  const setVoidStatus = useCallback((id: number, status: ApprovalStatus) => {
    // A new object per changed row, so the grid (getRowId) and the 3D view re-render it.
    setVoids((prev) => prev.map((v) => (v.id === id ? { ...v, status } : v)));
  }, []);

  const saveStatus = useCallback(
    async (repo: VoidRepository, changes: PendingStatus[], status: ApprovalStatus, reason?: string) => {
      setStatusNotice({ kind: 'info', text: `Saving ${describeVoids(changes)}…` });
      const warnings: string[] = [];
      const errors: string[] = [];
      for (const change of changes) {
        try {
          const result = await repo.updateVoidStatus(change.id, status, { expectedStatus: change.previous, reason });
          setVoidStatus(change.id, result.status);
          if (result.warning) warnings.push(`Void ${change.id}: ${result.warning}`);
        } catch (e) {
          setVoidStatus(change.id, change.previous);
          errors.push(`Void ${change.id}: ${errorText(e)}`);
        }
      }
      const saved = changes.length - errors.length;
      if (errors.length > 0) {
        const done = saved > 0 ? `${saved} saved as ${status}. ` : '';
        setStatusNotice({ kind: 'error', text: `${done}Not saved: ${errors.join(' ')}` });
      } else if (warnings.length > 0) {
        setStatusNotice({ kind: 'warning', text: `Saved as ${status}, with a warning. ${warnings.join(' ')}` });
      } else {
        setStatusNotice({ kind: 'ok', text: `${capitalize(describeVoids(changes))} saved as ${status}.` });
      }
    },
    [setVoidStatus],
  );

  const handleStatusChange = useCallback(
    (id: number, status: ApprovalStatus, previous: ApprovalStatus) => {
      if (phase.tag !== 'ready') return;
      if (status === 'rejected') {
        setPendingRejects((prev) => [...prev.filter((p) => p.id !== id), { id, previous }]);
        return;
      }
      void saveStatus(phase.repo, [{ id, previous }], status);
    },
    [phase, saveStatus],
  );

  const confirmReject = useCallback(() => {
    if (phase.tag !== 'ready' || pendingRejects.length === 0 || rejectReason.trim() === '') return;
    const changes = pendingRejects;
    setPendingRejects([]);
    setRejectReason('');
    void saveStatus(phase.repo, changes, 'rejected', rejectReason.trim());
  }, [phase, pendingRejects, rejectReason, saveStatus]);

  const cancelReject = useCallback(() => {
    for (const change of pendingRejects) setVoidStatus(change.id, change.previous);
    setPendingRejects([]);
    setRejectReason('');
    setStatusNotice(null);
  }, [pendingRejects, setVoidStatus]);

  // The list filters, shared with the 3D view: filtered-out voids are hidden there too, and the
  // status legend over the 3D view toggles the same status filter as the chips above the list.
  const [filters, setFilters] = useState<VoidFilterState>(EMPTY_FILTERS);

  // Comment counts per void for the list's Comments column and "New comments" filter.
  // They go on the list's rows, not on the 3D view's voids, which would rebuild their meshes.
  const readyRepo = phase.tag === 'ready' ? phase.repo : null;
  const shownProjectIds = useMemo(
    () => (selectedProject === null ? projects : projects.filter((p) => p.name === selectedProject)).map((p) => p.id),
    [projects, selectedProject],
  );
  const { summary: commentSummary, markRead: markCommentsRead } = useCommentSummary(readyRepo, shownProjectIds);
  const listVoids = useMemo(() => withComments(voids, commentSummary), [voids, commentSummary]);

  const legendCounts = useMemo(() => statusCounts(listVoids, filters), [listVoids, filters]);
  const hiddenVoidIds = useMemo(() => {
    if (!isFiltered(filters)) return null;
    return new Set(listVoids.filter((v) => !matchesFilters(v, filters)).map((v) => v.id));
  }, [listVoids, filters]);

  // The list's order (after filter and sort), so the panel can step to the previous or next void.
  const [listOrder, setListOrder] = useState<number[]>([]);
  const stepVoid = useCallback(
    (id: number, delta: 1 | -1) => {
      const i = listOrder.indexOf(id);
      const next = i < 0 ? undefined : listOrder[i + delta];
      if (next !== undefined) setSelection([{ kind: 'void', voidId: next }], 'api');
    },
    [listOrder],
  );

  // Include-closed toggle (lifted here so it can trigger a reload)
  const [includeClosed, setIncludeClosed] = useState(false);

  const selectedProjectId = useMemo(() => projects.find((p) => p.name === selectedProject)?.id ?? null, [projects, selectedProject]);
  // M8: resizable list/3D split: width of the void list in px (the 3D view takes the rest).
  const shellRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('vm.listWidth'));
    return Number.isFinite(saved) && saved >= 300 ? saved : SPLIT_DEFAULT.width;
  });

  // Where the void list is docked: beside the 3D view (left) or under it (bottom).
  const [listDock, setListDock] = useState<ListDock>(() =>
    localStorage.getItem('vm.listDock') === 'bottom' ? 'bottom' : 'side',
  );
  // Height of the list when docked at the bottom.
  const [listHeight, setListHeight] = useState<number>(() => {
    const saved = Number(localStorage.getItem('vm.listHeight'));
    return Number.isFinite(saved) && saved >= 200 ? saved : SPLIT_DEFAULT.height;
  });

  useEffect(() => {
    localStorage.setItem('vm.listWidth', String(Math.round(listWidth)));
  }, [listWidth]);
  useEffect(() => {
    localStorage.setItem('vm.listHeight', String(Math.round(listHeight)));
  }, [listHeight]);
  useEffect(() => {
    localStorage.setItem('vm.listDock', listDock);
  }, [listDock]);

  // Drag the divider: beside the 3D view the list width is the distance from the workspace's
  // left edge to the pointer; at the bottom the list height is the distance from the pointer
  // to the workspace's bottom edge. Both are clamped so neither pane collapses.
  const startSplitDrag = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    const shell = shellRef.current;
    if (!shell) return;
    const bottom = shell.dataset.dock === 'bottom';
    const onMove = (ev: PointerEvent) => {
      const rect = shell.getBoundingClientRect();
      if (bottom) {
        setListHeight(Math.max(200, Math.min(rect.height - 220, rect.bottom - ev.clientY)));
      } else {
        setListWidth(Math.max(300, Math.min(rect.width - 420, ev.clientX - rect.left)));
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, []);

  // -------------------------------------------------------------------------
  // Forma: models from Autodesk Docs, through the API.
  const formaApi = useMemo(() => new FormaApi(apiUrl), [apiUrl]);
  const modelApi = useMemo(() => new ModelApi(apiUrl), [apiUrl]);
  const organizationApi = useMemo(() => new OrganizationApi(apiUrl), [apiUrl]);

  // Coming back from connecting Forma (a full-page redirect): select the project again and reopen
  // the dialog the user came from, or say that it failed.
  const [{ resume, failed }] = useState(() => takeSignInResult());
  const [formaFailed, setFormaFailed] = useState(failed);
  // The Organization page links to a project with ?project=<id>.
  const [params, setParams] = useSearchParams();
  const [linkedProject] = useState(() => Number(params.get('project')) || null);

  // -------------------------------------------------------------------------
  // Load voids for a project
  // -------------------------------------------------------------------------
  async function loadVoids(repo: VoidRepository, projectName: string | null, closed: boolean) {
    // Always one project: voids of different projects in one list and one 3D view would be mixed up.
    if (projectName === null) {
      setVoids([]);
      return;
    }
    setVoidsLoading(true);
    setVoidsError(null);
    try {
      const rows = await repo.listVoids({
        projectName,
        includeClosed: closed,
      });
      setVoids(rows);
    } catch (e) {
      setVoidsError(e instanceof Error ? e.message : String(e));
      setVoids([]);
    } finally {
      setVoidsLoading(false);
    }
  }

  // -------------------------------------------------------------------------
  // Connect: the user's projects and organizations. Runs on arrival, and again after "Try again"
  // or after joining an organization.
  // -------------------------------------------------------------------------
  const [attempt, setAttempt] = useState(0);
  const connectAgain = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setPhase({ tag: 'loading' });
    void (async () => {
      const repo = new ApiRepository(apiUrl);
      try {
        const [projs, me] = await Promise.all([repo.listProjects(), organizationApi.getMe()]);
        if (!live) return;
        setProjects(projs);
        if (projs.length === 0 && me.organizations.length === 0) {
          setPhase({ tag: 'welcome', me });
          return;
        }
        // The project the user comes back to or was linked to, else the one chosen last time, else the first.
        const remembered = readLastProject();
        const project =
          projs.find((p) => (resume ? p.name === resume.project : p.id === linkedProject))?.name ??
          projs.find((p) => p.name === remembered)?.name ??
          projs[0]?.name ??
          null;
        setSelectedProject(project);
        setPhase({ tag: 'ready', repo, me });
        await loadVoids(repo, project, false);
      } catch (e) {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) {
          setPhase({ tag: 'signedOut' });
        } else {
          console.error('[Viewer] API connect failed', e);
          setPhase({ tag: 'error', message: errorText(e) });
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [apiUrl, organizationApi, attempt, resume, linkedProject]);

  // -------------------------------------------------------------------------
  // Project selector change
  // -------------------------------------------------------------------------
  async function handleProjectChange(name: string) {
    const project = name;
    setSelectedProject(project);
    rememberLastProject(project);
    if (params.has('project')) setParams({}, { replace: true });
    // Stale selection from the previous project's voids must not linger.
    clearSelection('api');
    if (phase.tag === 'ready') {
      await loadVoids(phase.repo, project, includeClosed);
    }
  }

  // -------------------------------------------------------------------------
  // Include-closed toggle
  // -------------------------------------------------------------------------
  async function handleIncludeClosedChange(v: boolean) {
    setIncludeClosed(v);
    if (phase.tag === 'ready') {
      await loadVoids(phase.repo, selectedProject, v);
    }
  }

  // -------------------------------------------------------------------------
  // Render helpers
  // -------------------------------------------------------------------------

  if (phase.tag === 'welcome') {
    return (
      <PageShell>
        <Welcome
          api={organizationApi}
          me={phase.me}
          onJoined={connectAgain}
          onCreated={(o) => navigate(`/organization?org=${o.id}`)}
        />
      </PageShell>
    );
  }

  const formaBanner = formaFailed && (
    <div className={styles.errorBannerDismissible} role="alert" data-testid="forma-failed">
      <span>Connecting Forma did not complete. Open the models of a project to try again.</span>
      <button type="button" className={styles.errorDismiss} aria-label="Dismiss error" onClick={() => setFormaFailed(false)}>
        ✕
      </button>
    </div>
  );

  if (phase.tag !== 'ready') {
    return (
      <div className={styles.viewerShell}>
        <h1 className={styles.srOnly}>Viewer</h1>
        <TopBar />
        {formaBanner}
        {phase.tag === 'signedOut' ? (
          <SignInScreen apiUrl={apiUrl} />
        ) : phase.tag === 'error' ? (
          <ConnectionError message={phase.message} onRetry={connectAgain} />
        ) : (
          <div className={styles.loadingOverlay}>
            <span className={styles.spinner} aria-hidden="true" />
            <p className={styles.loadingLabel}>Connecting to Void Manager…</p>
          </div>
        )}
      </div>
    );
  }

  // phase.tag === 'ready'
  const { repo, me } = phase;
  const detailRow = detailId === null ? null : voids.find((v) => v.id === detailId) ?? null;

  // Shown above the list: the reject form and the outcome of the last save.
  const notices =
    pendingRejects.length > 0 || statusNotice ? (
      <>
        {pendingRejects.length > 0 && (
          <form
            className={styles.rejectBar}
            data-testid="reject-form"
            onSubmit={(e) => {
              e.preventDefault();
              confirmReject();
            }}
          >
            <label htmlFor="reject-reason">Why reject {describeVoids(pendingRejects)}?</label>
            <input
              id="reject-reason"
              data-testid="reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason, shown in the history"
              maxLength={255}
              autoFocus
            />
            <div className={styles.rejectActions}>
              <button type="button" className={styles.ghostBtn} data-testid="reject-cancel" onClick={cancelReject}>
                Cancel
              </button>
              <button
                type="submit"
                className={styles.dangerBtn}
                data-testid="reject-confirm"
                disabled={rejectReason.trim() === ''}
              >
                Reject
              </button>
            </div>
          </form>
        )}
        {statusNotice && (
          <div
            className={`${styles.statusNotice} ${styles[`statusNotice_${statusNotice.kind}`]}`}
            data-testid="status-notice"
            data-kind={statusNotice.kind}
            role={statusNotice.kind === 'error' ? 'alert' : 'status'}
          >
            <span>{statusNotice.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setStatusNotice(null)}>
              ×
            </button>
          </div>
        )}
      </>
    ) : null;

  return (
    <div className={styles.viewerShell}>
      {/* Visually-hidden page heading for accessibility and test selectors */}
      <h1 className={styles.srOnly}>Viewer</h1>

      {/* Slim merged bar: brand + nav (left) · project + controls (right) */}
      <TopBar>
        {projects.length > 0 && (
          <label className={styles.projectLabel}>
            <span>Project</span>
            <select
              className={styles.projectSelect}
              data-testid="project-select"
              value={selectedProject ?? ''}
              onChange={(e) => void handleProjectChange(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </TopBar>

      {formaBanner}
      {me.invitations.length > 0 && (
        <div className={styles.infoBanner} role="status" data-testid="invitation-banner">
          <span>
            You are invited to {me.invitations.map((i) => i.organizationName).join(' and ')}.{' '}
            <Link to="/organization">See the invitation</Link>
          </span>
        </div>
      )}

      {/* The list comes first in the DOM in both layouts (CSS puts it under the 3D view when
          docked at the bottom), so switching never remounts the 3D viewer. */}
      <div
        className={listDock === 'bottom' ? `${styles.workspace} ${styles.workspaceBottom}` : styles.workspace}
        ref={shellRef}
        data-dock={listDock}
        data-testid="workspace"
      >
        {/* Void list (resizable width, or height when docked at the bottom) */}
        <div
          className={styles.listPane}
          style={listDock === 'bottom' ? { height: listHeight } : { width: listWidth }}
        >
          {voidsError ? (
            <>
              {notices && <div className={styles.paneNotices}>{notices}</div>}
              <div className={styles.errorBanner}>{voidsError}</div>
            </>
          ) : !voidsLoading && projects.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyTitle}>No projects yet</p>
              <p className={styles.emptyDesc}>
                {me.organizations.some((o) => canManage(o.role))
                  ? 'Create a project, or add one from the Revit add-in, and every member sees it here.'
                  : 'Your organization has no projects yet. Its owner or an admin can add them.'}{' '}
                <Link to="/organization">Open the Organization page</Link>
              </p>
            </div>
          ) : !voidsLoading && voids.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyTitle}>No voids in this project</p>
              <p className={styles.emptyDesc}>
                {selectedProject
                  ? `"${selectedProject}" has no open voids. Voids come from the Revit add-in; you can already add models to the project in the 3D view.`
                  : 'Your projects have no open voids yet. Voids come from the Revit add-in.'}
              </p>
            </div>
          ) : (
            <VoidGrid
              rows={listVoids}
              hasComments={repo.hasComments}
              loading={voidsLoading}
              includeClosed={includeClosed}
              onIncludeClosedChange={(v) => void handleIncludeClosedChange(v)}
              onStatusChange={handleStatusChange}
              notices={notices}
              headerActions={<DockToggle dock={listDock} onChange={setListDock} />}
              wide={listDock === 'bottom'}
              filters={filters}
              onFiltersChange={setFilters}
              onOrderChange={setListOrder}
            />
          )}
        </div>

        {/* Draggable divider: resize the list/3D split */}
        <div
          className={styles.divider}
          role="separator"
          aria-orientation={listDock === 'bottom' ? 'horizontal' : 'vertical'}
          aria-label="Resize the void list and the 3D view"
          data-testid="split-divider"
          title="Drag to resize; double-click to reset"
          onPointerDown={startSplitDrag}
          onDoubleClick={() => {
            if (listDock === 'bottom') setListHeight(SPLIT_DEFAULT.height);
            else setListWidth(SPLIT_DEFAULT.width);
          }}
        />

        {/* 3D view with the selected void in its side panel */}
        <div className={styles.threeDPane}>
          <ThreeDViewer
            voids={voids}
            hiddenVoidIds={hiddenVoidIds}
            overlay={
              voids.length > 0 ? (
                <StatusLegend
                  counts={legendCounts}
                  active={filters.statuses}
                  onToggle={(st) => setFilters((f) => toggleStatus(f, st))}
                  onClear={() => setFilters((f) => ({ ...f, statuses: [] }))}
                />
              ) : undefined
            }
            inspector={
              <VoidPanel
                repo={repo}
                voids={voids}
                selectedIds={selectedVoidIds}
                onStatusChange={handleStatusChange}
                onOpenDetail={repo.getVoidDetail ? setDetailId : undefined}
                onCommentsRead={markCommentsRead}
                onStep={stepVoid}
                stepPosition={(id) => {
                  const i = listOrder.indexOf(id);
                  return i < 0 ? null : { index: i, total: listOrder.length };
                }}
              />
            }
            forma={{ api: formaApi, project: selectedProject, openOnMount: resume != null && resume.dialog !== 'models' }}
            projectModels={
              selectedProjectId !== null && selectedProject !== null
                ? {
                    api: modelApi,
                    projectId: selectedProjectId,
                    projectName: selectedProject,
                    openOnMount: resume?.dialog === 'models',
                  }
                : undefined
            }
          />
        </div>
      </div>

      {detailRow && (
        <VoidDetailView
          repo={repo}
          row={detailRow}
          onCommentsRead={markCommentsRead}
          projectName={selectedProject}
          onStatusChange={handleStatusChange}
          onShowIn3D={(id) => {
            setDetailId(null);
            setSelection([{ kind: 'void', voidId: id }], 'api');
          }}
          onClose={() => setDetailId(null)}
        />
      )}
    </div>
  );
}

type ListDock = 'side' | 'bottom';

/** Two small buttons in the list header: dock the void list beside the 3D view or under it. */
function DockToggle({ dock, onChange }: { dock: ListDock; onChange: (dock: ListDock) => void }) {
  return (
    <div className={styles.dockToggle} role="group" aria-label="Where the void list is shown">
      <button
        type="button"
        className={dock === 'side' ? styles.dockBtnOn : styles.dockBtn}
        aria-pressed={dock === 'side'}
        title="List beside the 3D view"
        aria-label="List beside the 3D view"
        data-testid="dock-side"
        onClick={() => onChange('side')}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" />
          <rect x="2.5" y="3.5" width="4.5" height="9" rx="0.5" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        className={dock === 'bottom' ? styles.dockBtnOn : styles.dockBtn}
        aria-pressed={dock === 'bottom'}
        title="List under the 3D view"
        aria-label="List under the 3D view"
        data-testid="dock-bottom"
        onClick={() => onChange('bottom')}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" />
          <rect x="2.5" y="8" width="11" height="4.5" rx="0.5" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}
