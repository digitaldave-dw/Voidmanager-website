/**
 * ModelsDialog: the models of a Void Manager project, shared by everyone on the project.
 *
 * Lists each model with what opening it will do (open the stored converted file, or convert the
 * Forma file's latest version), opens the ticked ones, adds models from Forma and removes them.
 * Adding and removing need the project administrator or BIM coordinator role; the API says so if not.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { FormaApiError, markResumeAfterSignIn, type FormaApi, type FormaModelRef } from '../../data/FormaApi';
import { ModelApiError, type ModelApi, type ProjectModel } from '../../data/ModelApi';
import FormaPicker from '../forma/FormaPicker';
import base from '../forma/FormaPicker.module.css';
import styles from './ModelsDialog.module.css';
import { modelState, suggestedName, type FormaCheck } from './modelState';

export interface ModelsDialogProps {
  models: ModelApi;
  /** Null when the server has no Forma access. */
  forma: FormaApi | null;
  projectId: number;
  projectName: string;
  /** Models already open in the viewer (by name). */
  loadedNames: ReadonlySet<string>;
  onOpen(models: ProjectModel[]): void;
  onClose(): void;
}

type Listing = { tag: 'loading' } | { tag: 'error'; message: string } | { tag: 'ready'; models: ProjectModel[] };

interface Draft {
  ref: FormaModelRef;
  name: string;
  revitModelName: string;
  discipline: string;
}

export default function ModelsDialog({ models, forma, projectId, projectName, loadedNames, onOpen, onClose }: ModelsDialogProps) {
  const [listing, setListing] = useState<Listing>({ tag: 'loading' });
  const [checks, setChecks] = useState<Map<number, FormaCheck>>(() => new Map());
  const [ticked, setTicked] = useState<Set<number>>(() => new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const generation = useRef(0);

  /** Lists the models, then asks Forma for the latest version of each (in parallel). */
  const refresh = useCallback(async () => {
    const run = ++generation.current;
    setListing((l) => (l.tag === 'ready' ? l : { tag: 'loading' }));
    let list: ProjectModel[];
    try {
      list = await models.list(projectId);
    } catch (e) {
      if (run === generation.current) setListing({ tag: 'error', message: messageOf(e) });
      return;
    }
    if (run !== generation.current) return;
    setListing({ tag: 'ready', models: list });
    setTicked((t) => new Set([...t].filter((id) => list.some((m) => m.id === id))));

    const linked = list.filter((m) => m.formaProjectId && m.formaItemId);
    if (!forma) return;
    setChecks(new Map(linked.map((m) => [m.id, { tag: 'checking' }])));
    await Promise.all(
      linked.map(async (m) => {
        let check: FormaCheck;
        try {
          const version = await forma.latestVersion({ hubId: '', projectId: m.formaProjectId!, itemId: m.formaItemId!, name: m.name, region: m.formaRegion });
          check = { tag: 'latest', version };
        } catch (e) {
          check = e instanceof FormaApiError && e.signedOut ? { tag: 'signedOut' } : { tag: 'error', message: messageOf(e) };
        }
        if (run === generation.current) setChecks((c) => new Map(c).set(m.id, check));
      }),
    );
  }, [models, forma, projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Escape closes (the Forma picker handles its own); focus the dialog so the keyboard works at once.
  useEffect(() => {
    if (pickerOpen) return;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pickerOpen]);

  const list = listing.tag === 'ready' ? listing.models : [];
  const signedOut = [...checks.values()].some((c) => c.tag === 'signedOut');
  const openable = list.filter((m) => !loadedNames.has(m.name));

  function toggle(id: number) {
    setTicked((t) => {
      const next = new Set(t);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function connect() {
    if (!forma) return;
    markResumeAfterSignIn({ project: projectName, dialog: 'models' });
    window.location.assign(forma.connectUrl(window.location.href));
  }

  function picked(refs: FormaModelRef[]) {
    setPickerOpen(false);
    const known = new Set(list.map((m) => m.formaItemId));
    const fresh = refs.filter((r) => !known.has(r.itemId));
    if (fresh.length < refs.length) setNotice('Files already in the project were left out.');
    if (fresh.length > 0) {
      setDrafts(fresh.map((ref) => ({ ref, name: suggestedName(ref.name), revitModelName: '', discipline: '' })));
    }
  }

  async function addDrafts() {
    if (!drafts) return;
    setBusy(true);
    setNotice(null);
    const failed: Draft[] = [];
    const messages: string[] = [];
    for (const d of drafts) {
      try {
        await models.add(projectId, {
          name: d.name.trim(),
          revitModelName: d.revitModelName.trim() || null,
          discipline: d.discipline.trim() || null,
          formaProjectId: d.ref.projectId,
          formaItemId: d.ref.itemId,
          formaRegion: d.ref.region,
        });
      } catch (e) {
        failed.push(d);
        messages.push(`${d.name}: ${messageOf(e)}`);
      }
    }
    setBusy(false);
    setDrafts(failed.length > 0 ? failed : null);
    if (messages.length > 0) setNotice(messages.join(' '));
    await refresh();
  }

  async function remove(model: ProjectModel) {
    setConfirmRemove(null);
    setBusy(true);
    setNotice(null);
    try {
      await models.remove(model.id);
    } catch (e) {
      setNotice(`${model.name}: ${messageOf(e)}`);
    }
    setBusy(false);
    await refresh();
  }

  function renderRow(model: ProjectModel) {
    const loaded = loadedNames.has(model.name);
    const state = loaded ? { tone: 'ready' as const, text: 'Open in the viewer' } : modelState(model, checks.get(model.id) ?? null);
    const details = [model.discipline, model.revitModelName && `Revit: ${model.revitModelName}`].filter(Boolean).join(' · ');
    return (
      <li key={model.id} className={styles.item}>
        <label className={`${base.row} ${loaded ? base.rowDisabled : ''}`}>
          <input
            type="checkbox"
            disabled={loaded}
            checked={loaded || ticked.has(model.id)}
            onChange={() => toggle(model.id)}
            data-testid="model-checkbox"
          />
          <span className={styles.nameCol}>
            <span className={base.name}>{model.name}</span>
            {details && <span className={base.meta}>{details}</span>}
          </span>
          <span className={`${styles.state} ${styles[state.tone]}`} data-testid="model-state">
            {state.text}
          </span>
        </label>
        {confirmRemove === model.id ? (
          <span className={styles.confirm}>
            Remove from the project?
            <button type="button" className={styles.danger} disabled={busy} onClick={() => void remove(model)}>
              Remove
            </button>
            <button type="button" className={base.linkBtn} onClick={() => setConfirmRemove(null)}>
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            className={styles.removeBtn}
            disabled={busy}
            onClick={() => setConfirmRemove(model.id)}
            aria-label={`Remove ${model.name}`}
            title="Remove from the project"
          >
            ✕
          </button>
        )}
      </li>
    );
  }

  function renderDrafts(list: Draft[]) {
    const valid = list.every((d) => d.name.trim().length > 0 && d.name.trim().length <= 200);
    const update = (i: number, patch: Partial<Draft>) => setDrafts(list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
    return (
      <form
        className={styles.drafts}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void addDrafts();
        }}
      >
        <p className={styles.lead}>Add to {projectName}. The Revit model name is how the add-in knows the model, to match its voids.</p>
        <div className={styles.draftHead} aria-hidden="true">
          <span>Name</span>
          <span>Revit model name</span>
          <span>Discipline</span>
        </div>
        {list.map((d, i) => (
          <div key={d.ref.itemId} className={styles.draftRow}>
            <input aria-label={`Name for ${d.ref.name}`} value={d.name} maxLength={200} required onChange={(e) => update(i, { name: e.target.value })} />
            <input
              aria-label={`Revit model name for ${d.ref.name}`}
              value={d.revitModelName}
              maxLength={200}
              placeholder="Optional"
              onChange={(e) => update(i, { revitModelName: e.target.value })}
            />
            <input
              aria-label={`Discipline for ${d.ref.name}`}
              value={d.discipline}
              maxLength={50}
              placeholder="e.g. Structure"
              list="model-disciplines"
              onChange={(e) => update(i, { discipline: e.target.value })}
            />
          </div>
        ))}
        <datalist id="model-disciplines">
          {['Architecture', 'Structure', 'MEP', 'Plumbing', 'HVAC', 'Electrical'].map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
        <div className={styles.draftActions}>
          <button type="button" className={base.secondary} onClick={() => setDrafts(null)} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={base.primary} disabled={!valid || busy} data-testid="models-add-confirm">
            {list.length === 1 ? 'Add model' : `Add ${list.length} models`}
          </button>
        </div>
      </form>
    );
  }

  function renderBody() {
    if (drafts) return renderDrafts(drafts);
    if (listing.tag === 'loading') return <p className={base.hint}>Loading the project's models…</p>;
    if (listing.tag === 'error') return <p className={base.error} role="alert">{listing.message}</p>;
    if (list.length === 0) {
      return (
        <p className={base.hint}>
          {projectName} has no models yet. Add them from Forma; whoever opens a model first converts it, and everyone
          after that opens the stored copy.
        </p>
      );
    }
    return <ul className={base.list}>{list.map(renderRow)}</ul>;
  }

  const toOpen = list.filter((m) => ticked.has(m.id) && !loadedNames.has(m.name));

  return (
    <>
      <div className={base.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div
          ref={dialogRef}
          className={base.dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby="models-dialog-title"
          tabIndex={-1}
          data-testid="models-dialog"
        >
          <header className={base.header}>
            <h2 id="models-dialog-title" className={base.title}>
              Models · {projectName}
            </h2>
            <button type="button" className={base.linkBtn} onClick={() => void refresh()} disabled={busy} data-testid="models-refresh">
              Refresh
            </button>
            <button type="button" className={base.close} onClick={onClose} aria-label="Close">
              ✕
            </button>
          </header>

          {signedOut && forma && !drafts && (
            <div className={base.remembered}>
              <span>Connect Forma to check for newer versions and to convert models.</span>
              <button type="button" className={base.secondary} onClick={connect}>
                Connect Forma
              </button>
            </div>
          )}
          {notice && (
            <p className={styles.notice} role="status">
              {notice}
            </p>
          )}

          <div className={base.body}>
            <div className={base.listing}>{renderBody()}</div>
          </div>

          {!drafts && (
            <footer className={base.footer}>
              {forma && (
                <button type="button" className={base.secondary} onClick={() => setPickerOpen(true)} disabled={busy} data-testid="models-add">
                  Add from Forma…
                </button>
              )}
              <span className={base.hint} />
              <button
                type="button"
                className={base.secondary}
                disabled={openable.length === 0}
                onClick={() => onOpen(openable)}
                data-testid="models-open-all"
              >
                Open all
              </button>
              <button
                type="button"
                className={base.primary}
                disabled={toOpen.length === 0}
                onClick={() => onOpen(toOpen)}
                data-testid="models-open"
              >
                {toOpen.length <= 1 ? 'Open model' : `Open ${toOpen.length} models`}
              </button>
            </footer>
          )}
        </div>
      </div>

      {pickerOpen && forma && (
        <FormaPicker
          api={forma}
          project={projectName}
          onClose={() => setPickerOpen(false)}
          onLoad={picked}
          actionLabel={(n) => (n <= 1 ? 'Add to project' : `Add ${n} to project`)}
          offerRemembered={false}
        />
      )}
    </>
  );
}

function messageOf(e: unknown): string {
  if (e instanceof ModelApiError && e.code === 'model.role_required') {
    return 'Only a project administrator or BIM coordinator can change the models of this project. In a project created on the website, that is the owner or an admin of the organization.';
  }
  return e instanceof Error ? e.message : String(e);
}
