/**
 * ThreeDViewer — React component wrapping the OBC 3D world.
 *
 * Responsibilities:
 * - Mount/unmount the Three.js canvas cleanly (no duplicate canvases on hot-reload).
 * - Expose a "Load IFC" button and a hidden (but reachable) file input
 *   for Playwright E2E testing.
 * - Show load progress + error states.
 * - Report element count via data-testid="ifc-status" for E2E assertions.
 * - Accept `voids`/`selectedVoidIds` props; forward to WorldController.
 * - Expose imperative handle (ThreeDViewerHandle) via forwardRef for M6
 *   config save/restore: exportModels(), loadFragments(), hasModels().
 */

import { useEffect, useRef, useState, useCallback, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import { createWorldController, type WorldController, type LoadedModel } from './world';
import type { VoidRow } from '../../data/VoidRepository';
import { useSelection, setSelection, toggle, clear } from '../../store/selectionStore';
import ModelBrowser from '../browser/ModelBrowser';
import PropertyBrowser from '../browser/PropertyBrowser';
import { normalizeSpatialStructure, type TreeNode } from '../browser/spatialTree';
import FormaPicker from '../forma/FormaPicker';
import { rememberModels, type FormaApi, type FormaModelRef } from '../../data/FormaApi';
import type { ModelApi, ProjectModel } from '../../data/ModelApi';
import ModelsDialog from '../models/ModelsDialog';
import { openModel, OpenModelError } from '../models/openModel';
import { SCENE_BACKGROUND, useTheme } from '../../theme/theme';
import styles from './ThreeDViewer.module.css';
import type { SavedModel } from '../config/configStore';
import type { ProjectOrigin } from '../../lib/ifcOrigin';

/** localStorage key remembering whether the side panel is open. */
const PANEL_KEY = 'vm.viewer.sidePanel';
const MODEL_KEY = 'vm.viewer.modelSection';
const XRAY_KEY = 'vm.viewer.voidXray';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ViewerStatus =
  | { tag: 'idle' }
  | { tag: 'initializing' }
  | { tag: 'ready' }
  | { tag: 'loading'; percent: number; step?: string; label?: string; indeterminate?: boolean }
  | { tag: 'loaded'; model: LoadedModel }
  | { tag: 'error'; message: string };

// ---------------------------------------------------------------------------
// Imperative handle (M6 config caching)
// ---------------------------------------------------------------------------

export interface ThreeDViewerHandle {
  /** Serialize all loaded fragment models, each with the project origin read from its IFC. */
  exportModels(): Promise<SavedModel[]>;
  /** Load a pre-converted fragments buffer (no IFC re-parse), with its IFC's project origin. */
  loadFragments(id: string, bytes: Uint8Array, origin?: ProjectOrigin | null): Promise<void>;
  /** True if at least one fragment model is currently loaded. */
  hasModels(): boolean;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface ThreeDViewerProps {
  /**
   * All void rows currently loaded from the DB.
   * When this array changes (DB load / project filter), void meshes are
   * rebuilt in the scene.
   */
  voids?: VoidRow[];
  /**
   * Models from Forma (Autodesk Docs) through the Void Manager API. Omitted when the viewer
   * works from a local .db: then there is no API to sign in with.
   */
  forma?: {
    api: FormaApi;
    /** Void Manager project the models belong to; the last models are remembered per project. */
    project: string | null;
    /** Open the picker at once (coming back from Autodesk sign-in). */
    openOnMount?: boolean;
  };
  /**
   * The selected project's shared models (web.ProjectModel), with their stored converted files.
   * When given, "Models…" replaces "Forma…": models are added from Forma inside that dialog.
   */
  projectModels?: {
    api: ModelApi;
    projectId: number;
    projectName: string;
    /** Open the dialog at once (coming back from Autodesk sign-in). */
    openOnMount?: boolean;
  };
  /**
   * The selected void (status, next step, properties, comments), shown at the top of the side
   * panel above the model tree.
   */
  inspector?: ReactNode;
  /** Shown over the canvas, bottom right: the status legend. */
  overlay?: ReactNode;
  /** Voids left out by the list's filters: hidden in 3D. Null or empty: all shown. */
  hiddenVoidIds?: ReadonlySet<number> | null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const ThreeDViewer = forwardRef<ThreeDViewerHandle, ThreeDViewerProps>(
  function ThreeDViewer({ voids = [], forma, projectModels, inspector, overlay, hiddenVoidIds = null }, ref) {
    // Unified selection store (any source: grid / viewer / browser).
    const selection = useSelection();

    const containerRef = useRef<HTMLDivElement>(null);
    const controllerRef = useRef<WorldController | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [status, setStatus] = useState<ViewerStatus>({ tag: 'idle' });
    const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem(PANEL_KEY) !== 'closed');
    useEffect(() => {
      localStorage.setItem(PANEL_KEY, panelOpen ? 'open' : 'closed');
    }, [panelOpen]);

    // X-ray: voids drawn through the model (on by default — they sit inside their hosts).
    const [voidXray, setVoidXray] = useState(() => localStorage.getItem(XRAY_KEY) !== 'off');
    const initPromiseRef = useRef<Promise<void> | null>(null);
    const [voidMeshCount, setVoidMeshCount] = useState(0);
    // Tracks whether the WorldController is ready to accept setVoids calls.
    const [worldReady, setWorldReady] = useState(false);
    useEffect(() => {
      localStorage.setItem(XRAY_KEY, voidXray ? 'on' : 'off');
      if (worldReady) controllerRef.current?.setVoidXray(voidXray);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [voidXray, worldReady]);

    // The scene background follows the light or dark theme.
    const theme = useTheme();
    useEffect(() => {
      if (worldReady) controllerRef.current?.setBackground(SCENE_BACKGROUND[theme]);
    }, [theme, worldReady]);

    // The model tree and the properties fold away, so the void panel gets the room.
    const [modelOpen, setModelOpen] = useState(() => localStorage.getItem(MODEL_KEY) !== 'closed');
    useEffect(() => {
      localStorage.setItem(MODEL_KEY, modelOpen ? 'open' : 'closed');
    }, [modelOpen]);

    // M13: model browser tree.
    const [trees, setTrees] = useState<TreeNode[]>([]);

    // Property browser: fetched attributes for the selected element.
    const [elementProperties, setElementProperties] = useState<Record<string, string> | null>(null);
    const [propertiesLoading, setPropertiesLoading] = useState(false);
    const [sectionActive, setSectionActive] = useState(false);

    // Forma picker, and the names of loaded models (a model loaded twice would be duplicated).
    const [formaOpen, setFormaOpen] = useState(forma?.openOnMount === true && !projectModels);
    const [modelsOpen, setModelsOpen] = useState(projectModels?.openOnMount === true);
    const loadedNamesRef = useRef(new Set<string>());

    // -------------------------------------------------------------------------
    // Imperative handle — M6 config caching
    // -------------------------------------------------------------------------
    useImperativeHandle(ref, () => ({
      async exportModels() {
        const ctrl = controllerRef.current;
        if (!ctrl) return [];
        return ctrl.exportLoadedModels();
      },
      async loadFragments(id: string, bytes: Uint8Array, origin?: ProjectOrigin | null) {
        // World init is async; if a restore fires before it finishes, wait for it
        // rather than silently dropping the model (no setTimeout race).
        if (!controllerRef.current && initPromiseRef.current) {
          await initPromiseRef.current;
        }
        const ctrl = controllerRef.current;
        if (!ctrl) return;
        setStatus({ tag: 'loading', percent: 100 });
        try {
          const model = await ctrl.loadFragmentModel(id, bytes, origin);
          loadedNamesRef.current.add(id);
          setStatus({ tag: 'loaded', model });
        } catch (e) {
          console.error('[ThreeDViewer] loadFragments failed', e);
          setStatus({ tag: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      },
      hasModels() {
        return controllerRef.current?.hasModels() ?? false;
      },
    }), []);

    // -------------------------------------------------------------------------
    // Initialize OBC world on mount, dispose on unmount
    // -------------------------------------------------------------------------
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      // StrictMode (dev) double-mounts: the effect runs, is cleaned up, then runs
      // again. createWorldController is async, so a naive guard leaves the FIRST
      // controller's canvas orphaned (two stacked canvases). We instead track a
      // `cancelled` flag and dispose whichever controller belongs to a cancelled
      // mount — guaranteeing exactly one live controller + canvas.
      let cancelled = false;
      let localCtrl: WorldController | null = null;
      setStatus({ tag: 'initializing' });

      const p = (async () => {
        try {
          const ctrl = await createWorldController(container);
          if (cancelled) {
            ctrl.dispose(); // this mount was torn down mid-init — drop the orphan
            return;
          }
          localCtrl = ctrl;
          controllerRef.current = ctrl;
          setWorldReady(true);
          setStatus({ tag: 'ready' });
        } catch (e) {
          if (cancelled) return;
          console.error('[ThreeDViewer] init failed', e);
          setStatus({ tag: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      })();
      initPromiseRef.current = p;

      return () => {
        cancelled = true;
        if (localCtrl) {
          localCtrl.dispose();
          if (controllerRef.current === localCtrl) controllerRef.current = null;
        }
        initPromiseRef.current = null;
        setWorldReady(false);
      };
      // Run only once on mount — container ref is stable
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // -------------------------------------------------------------------------
    // Sync voids → world when voids change OR when world first becomes ready
    // -------------------------------------------------------------------------
    useEffect(() => {
      if (!worldReady) return;
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      void (async () => {
        try {
          await ctrl.setVoids(voids);
          setVoidMeshCount(ctrl.getVoidMeshCount());
        } catch (e) {
          console.warn('[ThreeDViewer] setVoids failed', e);
        }
      })();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [voids, worldReady]);

    // Voids filtered out of the list are hidden in 3D too (after setVoids, which rebuilds them).
    useEffect(() => {
      if (!worldReady) return;
      controllerRef.current?.setHiddenVoids(hiddenVoidIds ?? new Set());
    }, [hiddenVoidIds, voidMeshCount, voids, worldReady]);

    // -------------------------------------------------------------------------
    // Sync the unified selection → world highlight (handles voids + elements)
    // -------------------------------------------------------------------------
    useEffect(() => {
      if (!worldReady) return;
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      void (async () => {
        try {
          await ctrl.setSelection([...selection.refs]);
          // A row picked in the list (or "Show in 3D"): fly to it so it can be found in the model.
          if ((selection.source === 'grid' || selection.source === 'api') && selection.refs.length > 0) {
            await ctrl.zoomToSelection();
          }
        } catch (e) {
          console.warn('[ThreeDViewer] setSelection failed', e);
        }
      })();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selection, worldReady]);

    // -------------------------------------------------------------------------
    // Click-to-pick in the 3D scene → write the unified selection (source 'viewer')
    // -------------------------------------------------------------------------
    const handleCanvasClick = useCallback(async (e: React.MouseEvent<HTMLDivElement>) => {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      try {
        const ref = await ctrl.pickAt(e.clientX, e.clientY);
        if (ref) {
          if (additive) toggle(ref, 'viewer');
          else setSelection([ref], 'viewer');
        } else if (!additive) {
          clear('viewer');
        }
      } catch (err) {
        console.warn('[ThreeDViewer] pick failed', err);
      }
    }, []);

    // Zoom toolbar actions.
    const handleZoomToSelection = useCallback(() => {
      void controllerRef.current?.zoomToSelection();
    }, []);
    const handleZoomToFit = useCallback(() => {
      void controllerRef.current?.zoomToFit();
    }, []);

    // Section plane toolbar actions.
    const selectedVoidIds = selection.refs
      .filter((r): r is { kind: 'void'; voidId: number } => r.kind === 'void')
      .map((r) => r.voidId);

    function handleSection() {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      ctrl.sectionToVoidTops(selectedVoidIds);
      setSectionActive(true);
    }

    function handleClearSection() {
      controllerRef.current?.clearSectionPlane();
      setSectionActive(false);
    }

    // -------------------------------------------------------------------------
    // M13: refresh the model-browser tree whenever a model finishes loading.
    // -------------------------------------------------------------------------
    const refreshTrees = useCallback(async () => {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      try {
        const structs = await ctrl.getSpatialStructures();
        setTrees(structs.map((s) => normalizeSpatialStructure(s.structure, s.modelId, s.names, s.name)));
      } catch (e) {
        console.warn('[ThreeDViewer] refreshTrees failed', e);
      }
    }, []);

    useEffect(() => {
      if (status.tag === 'loaded') void refreshTrees();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status.tag]);

    // -------------------------------------------------------------------------
    // Fetch IFC element properties whenever the selection gains an element ref.
    // -------------------------------------------------------------------------
    useEffect(() => {
      const ctrl = controllerRef.current;
      if (!ctrl || !worldReady) { setElementProperties(null); return; }

      const elementRef = selection.refs.find(
        (r): r is { kind: 'element'; modelId: string; localId: number } => r.kind === 'element',
      );
      if (!elementRef) { setElementProperties(null); return; }

      // A lookup still running when the selection changes must not overwrite the panel.
      let stale = false;
      setPropertiesLoading(true);
      void ctrl.getElementProperties(elementRef.modelId, elementRef.localId).then((props) => {
        if (stale) return;
        setElementProperties(props);
        setPropertiesLoading(false);
      });
      return () => {
        stale = true;
        setPropertiesLoading(false);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selection, worldReady]);

    // -------------------------------------------------------------------------
    // Dev-only deterministic pick hook for Playwright (WebGL clicks aren't
    // addressable by element otherwise). Writes the picked ref to the store.
    // -------------------------------------------------------------------------
    useEffect(() => {
      if (!import.meta.env.DEV || !worldReady) return;
      const w = window as unknown as {
        __pickAt?: (x: number, y: number) => Promise<unknown>;
        __pickRaw?: (x: number, y: number) => Promise<unknown>;
        __debug?: () => unknown;
        __diagVoidPick?: () => unknown;
      };
      w.__pickAt = async (x: number, y: number) => {
        const ref = await controllerRef.current?.pickAt(x, y);
        if (ref) setSelection([ref], 'viewer');
        else clear('viewer');
        return ref ?? null;
      };
      // Raw pick (no store write) for diagnostics.
      w.__pickRaw = async (x: number, y: number) =>
        (await controllerRef.current?.pickAt(x, y)) ?? null;
      w.__debug = () => controllerRef.current?.debugInfo() ?? null;
      w.__diagVoidPick = () => controllerRef.current?.diagVoidPick() ?? null;
      return () => {
        delete w.__pickAt;
        delete w.__pickRaw;
        delete w.__debug;
        delete w.__diagVoidPick;
      };
    }, [worldReady]);

    // -------------------------------------------------------------------------
    // Load IFC handler (shared by button and file input)
    // -------------------------------------------------------------------------
    /** Load one IFC; `step` (e.g. "2/3") labels the progress when several files load in a row. Returns success. */
    const handleFileBytes = useCallback(async (bytes: Uint8Array, name: string, step?: string): Promise<boolean> => {
      const ctrl = controllerRef.current;
      if (!ctrl) return false;

      setStatus({ tag: 'loading', percent: 0, step });
      try {
        const model = await ctrl.loadIfc(bytes, name, ({ percent, phase, indeterminate }) => {
          setStatus({ tag: 'loading', percent, step, label: phase, indeterminate });
        });
        loadedNamesRef.current.add(name);
        setStatus({ tag: 'loaded', model });
        return true;
      } catch (e) {
        console.error('[ThreeDViewer] IFC load failed', e);
        setStatus({ tag: 'error', message: `${name}: ${e instanceof Error ? e.message : String(e)}` });
        return false;
      }
    }, []);

    // -------------------------------------------------------------------------
    // Models from Forma: download each (latest version) and load it, one after another
    // -------------------------------------------------------------------------
    const loadFromForma = useCallback(async (api: FormaApi, project: string | null, models: FormaModelRef[]) => {
      setFormaOpen(false);
      rememberModels(project, models);
      if (!controllerRef.current && initPromiseRef.current) await initPromiseRef.current;

      const toLoad = models.filter((m) => !loadedNamesRef.current.has(modelName(m.name)));
      if (toLoad.length === 0) {
        setStatus({ tag: 'error', message: 'These models are already loaded. Reload the page to load newer versions.' });
        return;
      }
      for (const [i, model] of toLoad.entries()) {
        const step = toLoad.length > 1 ? `${i + 1}/${toLoad.length}` : undefined;
        const label = `Downloading ${model.name}`;
        setStatus({ tag: 'loading', percent: 0, step, label });
        let file;
        try {
          file = await api.download(model, (percent) => setStatus({ tag: 'loading', percent, step, label }));
        } catch (e) {
          console.error('[ThreeDViewer] Forma download failed', e);
          setStatus({ tag: 'error', message: `${model.name}: ${e instanceof Error ? e.message : String(e)}` });
          return;
        }
        if (!(await handleFileBytes(file.bytes, modelName(model.name), step))) return;
      }
    }, [handleFileBytes]);

    // -------------------------------------------------------------------------
    // Project models: open each from its stored converted file, or convert its Forma file and
    // store the result for the next person. One after another (the first fixes the shared offset).
    // -------------------------------------------------------------------------
    const openProjectModels = useCallback(async (api: ModelApi, toOpen: ProjectModel[]) => {
      setModelsOpen(false);
      if (!controllerRef.current && initPromiseRef.current) await initPromiseRef.current;
      const ctrl = controllerRef.current;
      if (!ctrl) return;

      const failedToStore: string[] = [];
      for (const [i, model] of toOpen.entries()) {
        if (loadedNamesRef.current.has(model.name)) continue;
        const step = toOpen.length > 1 ? `${i + 1}/${toOpen.length}` : undefined;
        let loaded: LoadedModel | null = null;
        try {
          const opened = await openModel(model, {
            models: api,
            forma: forma?.api ?? null,
            onProgress: ({ label, percent, indeterminate }) => setStatus({ tag: 'loading', percent, step, label, indeterminate }),
            loader: {
              loadIfc: async (bytes, id, onProgress) => {
                loaded = await ctrl.loadIfc(bytes, id, ({ percent, phase, indeterminate }) => onProgress({ label: phase ?? 'Converting', percent, indeterminate }));
                return loaded;
              },
              loadFragments: async (id, bytes, origin) => {
                loaded = await ctrl.loadFragmentModel(id, bytes, origin);
              },
            },
            onStoreFailed: (e) => {
              console.warn(`[ThreeDViewer] storing the converted ${model.name} failed`, e);
              failedToStore.push(model.name);
            },
          });
          loadedNamesRef.current.add(model.name);
          if (loaded) setStatus({ tag: 'loaded', model: loaded });
          if (!opened.checked && model.formaItemId) console.info(`[ThreeDViewer] ${model.name}: opened the stored file without checking Forma (signed out)`);
          void opened.saved;
        } catch (e) {
          console.error('[ThreeDViewer] opening a project model failed', e);
          const hint = e instanceof OpenModelError && e.signInNeeded ? ' (Models… → Sign in with Autodesk)' : '';
          setStatus({ tag: 'error', message: `${model.name}: ${e instanceof Error ? e.message : String(e)}${hint}` });
          return;
        }
      }
      if (failedToStore.length > 0) {
        console.warn(`[ThreeDViewer] opened, but not stored for others: ${failedToStore.join(', ')}`);
      }
    }, [forma]);

    // -------------------------------------------------------------------------
    // File input change handler
    // -------------------------------------------------------------------------
    async function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
      const input = e.target;
      const files = [...(input.files ?? [])];
      // Load one after another, not in parallel: the first model fixes the shared coordinate
      // offset that every later model (and the void meshes) is aligned to.
      for (const [i, file] of files.entries()) {
        const step = files.length > 1 ? `${i + 1}/${files.length}` : undefined;
        // Reading a large file takes a while; without this the status says "Loaded" in between files.
        setStatus({ tag: 'loading', percent: 0, step, label: 'Reading file', indeterminate: true });
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!(await handleFileBytes(bytes, file.name.replace(/\.ifc$/i, ''), step))) break;
      }
      // Reset input so the same files can be re-loaded
      input.value = '';
    }

    // -------------------------------------------------------------------------
    // "Load IFC" button handler — triggers the hidden file input
    // -------------------------------------------------------------------------
    function handleLoadButtonClick() {
      fileInputRef.current?.click();
    }

    // -------------------------------------------------------------------------
    // Status text for data-testid="ifc-status"
    // -------------------------------------------------------------------------
    function statusText(): string {
      switch (status.tag) {
        case 'idle':
          return 'Viewer idle';
        case 'initializing':
          return 'Initializing 3D viewer…';
        case 'ready':
          return 'Ready · no IFC model loaded';
        case 'loading':
          return `${status.label ?? 'Loading IFC'}${status.step ? ` ${status.step}` : ''}…${status.indeterminate ? '' : ` ${status.percent.toFixed(0)}%`}`;
        case 'loaded':
          return `Loaded ${status.model.elementCount} elements`;
        case 'error':
          return `Error: ${status.message}`;
      }
    }

    const isLoading = status.tag === 'loading' || status.tag === 'initializing';
    const canLoad = status.tag === 'ready' || status.tag === 'loaded' || status.tag === 'error';

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------
    return (
      <div className={styles.viewerWrapper}>
        {/* Canvas column — fills the space left of the side panel */}
        <div className={styles.canvasColumn}>
          {/* IFC load progress bar */}
          {status.tag === 'loading' && (
            <div className={styles.loadingBar} aria-hidden="true">
              <div
                className={`${styles.loadingBarFill}${status.percent === 0 || status.indeterminate ? ` ${styles.loadingBarIndeterminate}` : ''}`}
                style={status.percent > 0 && !status.indeterminate ? { width: `${status.percent}%` } : undefined}
              />
            </div>
          )}

          {/* Three.js will append a <canvas> here. Clicks pick void meshes / IFC elements. */}
          <div
            ref={containerRef}
            className={styles.canvas}
            onClick={(e) => void handleCanvasClick(e)}
          />

          {/* Toolbar floats over the canvas column: load · camera · X-ray · section (one line at 1366 px) */}
          <div className={styles.toolbar} role="toolbar" aria-label="3D view">
            <div className={styles.group}>
              <button
                type="button"
                className={styles.loadBtn}
                onClick={handleLoadButtonClick}
                disabled={isLoading || !canLoad}
                title="Load one or more local .ifc files into the 3D viewer (select several to federate them)"
              >
                {status.tag === 'loading' ? 'Loading…' : 'Load IFC'}
              </button>
              {projectModels ? (
                <button
                  type="button"
                  className={styles.loadBtn}
                  onClick={() => setModelsOpen(true)}
                  disabled={isLoading || !canLoad}
                  data-testid="models-open-dialog"
                  title={`The models of ${projectModels.projectName}, shared with everyone on the project`}
                >
                  Models…
                </button>
              ) : forma && (
                <button
                  type="button"
                  className={styles.loadBtn}
                  onClick={() => setFormaOpen(true)}
                  disabled={isLoading || !canLoad}
                  data-testid="forma-open"
                  title="Open IFC models from your Forma (Autodesk Docs) projects; signs in with Autodesk"
                >
                  Forma…
                </button>
              )}
            </div>

            {/* Visible, reachable file input for Playwright E2E + non-button access */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".ifc"
              multiple
              data-testid="ifc-file-input"
              className={styles.fileInput}
              onChange={(e) => void handleFileInputChange(e)}
              aria-label="Select IFC file"
            />

            {/* Camera framing */}
            <div className={styles.group}>
              <button
                type="button"
                className={styles.loadBtn}
                onClick={handleZoomToSelection}
                disabled={selection.refs.length === 0}
                data-testid="zoom-to-selection"
                title="Fit the camera to the selection"
              >
                Fit selection
              </button>
              <button
                type="button"
                className={styles.loadBtn}
                onClick={handleZoomToFit}
                data-testid="zoom-to-fit"
                title="Fit the camera to everything that is shown"
              >
                Fit all
              </button>
            </div>

            <div className={styles.group}>
              <button
                type="button"
                className={`${styles.loadBtn} ${voidXray ? styles.toggleOn : ''}`}
                onClick={() => setVoidXray((on) => !on)}
                aria-pressed={voidXray}
                data-testid="void-xray"
                title="X-ray: show voids through the model instead of hidden inside their slabs and walls"
              >
                X-ray
              </button>
              {/* Section plane: one toggle; on clips at the top of the selected voids, off removes it */}
              <button
                type="button"
                className={`${styles.loadBtn} ${sectionActive ? styles.toggleOn : ''}`}
                onClick={sectionActive ? handleClearSection : handleSection}
                disabled={!sectionActive && selectedVoidIds.length === 0}
                aria-pressed={sectionActive}
                data-testid="section-plane"
                title={
                  sectionActive
                    ? 'Remove the section plane'
                    : 'Clip to a horizontal plane at the top of the selected voids'
                }
              >
                Section
              </button>
            </div>
          </div>

          {/* Prompt while no model is loaded: the voids alone float in empty space */}
          {status.tag === 'ready' && (
            <div className={styles.emptyPrompt} data-testid="viewer-empty">
              <p>Load the project's IFC models to see the voids in context.</p>
              <div className={styles.emptyActions}>
                <button type="button" className={styles.primaryBtn} onClick={handleLoadButtonClick}>
                  Load IFC files
                </button>
                {projectModels ? (
                  <button type="button" className={styles.loadBtn} onClick={() => setModelsOpen(true)}>
                    Project models…
                  </button>
                ) : forma && (
                  <button type="button" className={styles.loadBtn} onClick={() => setFormaOpen(true)}>
                    From Forma…
                  </button>
                )}
              </div>
            </div>
          )}

          {overlay}

          {/* Status line at the bottom of the canvas (also read by the E2E tests) */}
          <div className={styles.statusStrip}>
            <span
              className={`${styles.statusBadge} ${status.tag === 'error' ? styles.statusError : ''}`}
              data-testid="ifc-status"
            >
              {statusText()}
            </span>

            {/* Counters for the E2E tests: in the page, but not shown */}
            <span className={styles.srOnly} data-testid="void-mesh-status">
              {`voids: ${voidMeshCount} · selected: ${selection.refs.length}`}
            </span>
            <span className={styles.srOnly} data-testid="selection-status">
              {`sel: ${selection.refs.length} (v:${
                selection.refs.filter((r) => r.kind === 'void').length
              } e:${selection.refs.filter((r) => r.kind === 'element').length})`}
            </span>
          </div>

          {forma && formaOpen && (
            <FormaPicker
              api={forma.api}
              project={forma.project}
              onClose={() => setFormaOpen(false)}
              onLoad={(models) => void loadFromForma(forma.api, forma.project, models)}
            />
          )}

          {projectModels && modelsOpen && (
            <ModelsDialog
              models={projectModels.api}
              forma={forma?.api ?? null}
              projectId={projectModels.projectId}
              projectName={projectModels.projectName}
              loadedNames={new Set(loadedNamesRef.current)}
              onClose={() => setModelsOpen(false)}
              onOpen={(list) => void openProjectModels(projectModels.api, list)}
            />
          )}

          {/* Error overlay (in addition to status badge) */}
          {status.tag === 'error' && (
            <div className={styles.errorOverlay}>
              <span>{status.message}</span>
            </div>
          )}
        </div>

        {/* Side panel (right): the selected void on top, the model tree and properties below.
            Stays mounted when hidden so the tree keeps its expanded nodes; the renderer resizes
            via its ResizeObserver. */}
        <aside className={styles.sidePanel} hidden={!panelOpen} data-testid="side-panel">
          <button
            type="button"
            className={styles.panelToggle}
            onClick={() => setPanelOpen(false)}
            aria-label="Hide side panel"
            title="Hide panel"
          >
            ›
          </button>
          {inspector !== undefined && <div className={styles.inspectorSection}>{inspector}</div>}
          <div className={modelOpen ? `${styles.modelArea} ${styles.modelAreaOpen}` : styles.modelArea}>
            <button
              type="button"
              className={styles.panelHeader}
              onClick={() => setModelOpen((o) => !o)}
              aria-expanded={modelOpen}
            >
              <span className={styles.chevron} aria-hidden="true">{modelOpen ? '▾' : '▸'}</span>
              Model and properties
            </button>
            <div className={styles.modelBody} hidden={!modelOpen}>
              <div className={styles.browserSection} data-testid="model-browser-drawer">
                <ModelBrowser trees={trees} />
              </div>
              <div className={styles.subHeader}>Properties</div>
              <div className={styles.propertySection} data-testid="property-browser-drawer">
                <PropertyBrowser
                  properties={elementProperties}
                  loading={propertiesLoading}
                  elementLabel={elementProperties?.Name}
                />
              </div>
            </div>
          </div>
        </aside>
        {!panelOpen && (
          <button
            type="button"
            className={styles.panelReopen}
            onClick={() => setPanelOpen(true)}
            aria-label="Show side panel"
            data-testid="side-panel-show"
          >
            ‹ Panel
          </button>
        )}
      </div>
    );
  }
);

/** Model name as the viewer keys it: the file name without .ifc. */
function modelName(fileName: string): string {
  return fileName.replace(/\.ifc$/i, '');
}

export default ThreeDViewer;
