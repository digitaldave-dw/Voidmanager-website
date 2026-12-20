/**
 * FormaPicker — choose IFC models from Forma (Autodesk Docs) for the 3D viewer.
 *
 * Steps: connect Forma (sign in with Autodesk) → hub → project → folders → tick .ifc files → "Load".
 * Ticked files are kept while browsing other folders, so models from several folders federate.
 * The models last loaded for the current Void Manager project can be loaded again in one click.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FormaApiError,
  isIfc,
  markResumeAfterSignIn,
  recallModels,
  type FormaApi,
  type FormaEntry,
  type FormaHub,
  type FormaModelRef,
  type FormaProject,
  type FormaSession,
} from '../../data/FormaApi';
import styles from './FormaPicker.module.css';

export interface FormaPickerProps {
  api: FormaApi;
  /** Void Manager project the models are for (remembered per project); null = all projects. */
  project: string | null;
  onClose(): void;
  onLoad(models: FormaModelRef[]): void;
  /** Text of the footer button for `count` ticked files; default "Load model" / "Load N models". */
  actionLabel?: (count: number) => string;
  /** Offer the models last loaded for the project again (default true). */
  offerRemembered?: boolean;
}

const loadLabel = (count: number) => (count <= 1 ? 'Load model' : `Load ${count} models`);

type Level =
  | { tag: 'hubs' }
  | { tag: 'projects'; hub: FormaHub }
  | { tag: 'folder'; hub: FormaHub; project: FormaProject; path: { id: string; name: string }[] };

type Listing =
  | { tag: 'loading' }
  | { tag: 'error'; message: string }
  | { tag: 'hubs'; hubs: FormaHub[] }
  | { tag: 'projects'; projects: FormaProject[] }
  | { tag: 'entries'; entries: FormaEntry[] };

const HUB_KEY = 'vm.forma.lastHub';

export default function FormaPicker({ api, project, onClose, onLoad, actionLabel = loadLabel, offerRemembered = true }: FormaPickerProps) {
  const [session, setSession] = useState<FormaSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [level, setLevel] = useState<Level>({ tag: 'hubs' });
  const [listing, setListing] = useState<Listing>({ tag: 'loading' });
  const [picked, setPicked] = useState<Map<string, FormaModelRef>>(() => new Map());
  const [remembered] = useState(() => (offerRemembered ? recallModels(project) : []));
  const dialogRef = useRef<HTMLDivElement>(null);
  const autoOpenedHub = useRef(false);

  // Session first: it decides between "sign in" and browsing.
  useEffect(() => {
    let cancelled = false;
    api.session().then(
      (s) => !cancelled && setSession(s),
      (e: unknown) => !cancelled && setSessionError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  const signedOut = useCallback(() => {
    setSession((s) => (s ? { ...s, connected: false, name: null, email: null } : s));
  }, []);

  // Load whatever the current level lists.
  useEffect(() => {
    if (!session?.connected) return;
    let cancelled = false;
    setListing({ tag: 'loading' });

    const load = async (): Promise<Listing> => {
      switch (level.tag) {
        case 'hubs':
          return { tag: 'hubs', hubs: await api.hubs() };
        case 'projects':
          return { tag: 'projects', projects: await api.projects(level.hub) };
        case 'folder': {
          const last = level.path.at(-1);
          const entries = last
            ? await api.folder(level.project.id, last.id, level.hub.region)
            : await api.topFolders(level.hub, level.project);
          return { tag: 'entries', entries: sortEntries(entries) };
        }
      }
    };

    load().then(
      (result) => {
        if (cancelled) return;
        // First time only: go straight to the only hub, or the one used last time.
        // (Later, the "Hubs" crumb must show the list.)
        if (result.tag === 'hubs' && !autoOpenedHub.current) {
          autoOpenedHub.current = true;
          const lastHub = localStorageGet(HUB_KEY);
          const hub = result.hubs.length === 1 ? result.hubs[0] : result.hubs.find((h) => h.id === lastHub);
          if (hub) {
            setLevel({ tag: 'projects', hub });
            return;
          }
        }
        setListing(result);
      },
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof FormaApiError && e.signedOut) signedOut();
        setListing({ tag: 'error', message: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, level, session?.connected, signedOut]);

  // Escape closes; focus the dialog so the keyboard works at once.
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function connect() {
    markResumeAfterSignIn({ project });
    window.location.assign(api.connectUrl(window.location.href));
  }

  async function disconnect() {
    await api.disconnect().catch(() => undefined);
    signedOut();
  }

  function openHub(hub: FormaHub) {
    localStorageSet(HUB_KEY, hub.id);
    setLevel({ tag: 'projects', hub });
  }

  function toggle(entry: FormaEntry) {
    if (level.tag !== 'folder') return;
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(entry.id)) {
        next.delete(entry.id);
      } else {
        next.set(entry.id, {
          hubId: level.hub.id,
          projectId: level.project.id,
          itemId: entry.id,
          name: entry.name,
          region: level.hub.region,
        });
      }
      return next;
    });
  }

  // -------------------------------------------------------------------------

  function renderBreadcrumb() {
    const crumbs: { label: string; go?: () => void }[] = [
      { label: 'Hubs', go: level.tag === 'hubs' ? undefined : () => setLevel({ tag: 'hubs' }) },
    ];
    if (level.tag === 'projects' || level.tag === 'folder') {
      const hub = level.hub;
      crumbs.push({ label: hub.name, go: level.tag === 'projects' ? undefined : () => setLevel({ tag: 'projects', hub }) });
    }
    if (level.tag === 'folder') {
      const { hub, project: p, path } = level;
      crumbs.push({ label: p.name, go: path.length === 0 ? undefined : () => setLevel({ tag: 'folder', hub, project: p, path: [] }) });
      path.forEach((folder, i) => {
        const isLast = i === path.length - 1;
        crumbs.push({
          label: folder.name,
          go: isLast ? undefined : () => setLevel({ tag: 'folder', hub, project: p, path: path.slice(0, i + 1) }),
        });
      });
    }

    return (
      <nav className={styles.breadcrumb} aria-label="Forma location">
        {crumbs.map((c, i) => (
          <span key={i} className={styles.crumb}>
            {i > 0 && <span className={styles.crumbSep} aria-hidden="true">/</span>}
            {c.go ? (
              <button type="button" className={styles.crumbLink} onClick={c.go}>
                {c.label}
              </button>
            ) : (
              <span aria-current="location">{c.label}</span>
            )}
          </span>
        ))}
      </nav>
    );
  }

  function renderListing() {
    switch (listing.tag) {
      case 'loading':
        return <p className={styles.hint}>Loading…</p>;
      case 'error':
        return <p className={styles.error} role="alert">{listing.message}</p>;
      case 'hubs':
        return listing.hubs.length === 0 ? (
          <p className={styles.hint}>Your Autodesk account is not a member of any hub.</p>
        ) : (
          <ul className={styles.list}>
            {listing.hubs.map((hub) => (
              <li key={hub.id}>
                <button type="button" className={styles.row} onClick={() => openHub(hub)}>
                  <span className={styles.icon} aria-hidden="true">▣</span>
                  <span className={styles.name}>{hub.name}</span>
                  <span className={styles.meta}>{[hub.kind === 'acc' ? 'ACC' : hub.kind, hub.region].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        );
      case 'projects':
        return listing.projects.length === 0 ? (
          <p className={styles.hint}>No projects you can open in this hub.</p>
        ) : (
          <ul className={styles.list}>
            {listing.projects.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={styles.row}
                  onClick={() => level.tag === 'projects' && setLevel({ tag: 'folder', hub: level.hub, project: p, path: [] })}
                >
                  <span className={styles.icon} aria-hidden="true">◧</span>
                  <span className={styles.name}>{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        );
      case 'entries':
        return listing.entries.length === 0 ? (
          <p className={styles.hint}>This folder is empty.</p>
        ) : (
          <ul className={styles.list}>
            {listing.entries.map((entry) => (entry.kind === 'folder' ? renderFolder(entry) : renderFile(entry)))}
          </ul>
        );
    }
  }

  function renderFolder(entry: FormaEntry) {
    return (
      <li key={entry.id}>
        <button
          type="button"
          className={styles.row}
          onClick={() =>
            level.tag === 'folder' &&
            setLevel({ ...level, path: [...level.path, { id: entry.id, name: entry.name }] })
          }
        >
          <span className={styles.icon} aria-hidden="true">▸</span>
          <span className={styles.name}>{entry.name}</span>
        </button>
      </li>
    );
  }

  function renderFile(entry: FormaEntry) {
    const ifc = isIfc(entry);
    const meta = [
      entry.versionNumber ? `v${entry.versionNumber}` : null,
      entry.sizeBytes ? formatSize(entry.sizeBytes) : null,
      entry.lastModified ? new Date(entry.lastModified).toLocaleDateString() : null,
      entry.lastModifiedBy,
    ].filter(Boolean).join(' · ');

    return (
      <li key={entry.id}>
        <label className={`${styles.row} ${ifc ? '' : styles.rowDisabled}`} title={ifc ? undefined : 'Only IFC files can be loaded'}>
          <input
            type="checkbox"
            disabled={!ifc}
            checked={picked.has(entry.id)}
            onChange={() => toggle(entry)}
            data-testid="forma-file-checkbox"
          />
          <span className={styles.name}>{entry.name}</span>
          <span className={styles.meta}>{meta}</span>
        </label>
      </li>
    );
  }

  function renderBody() {
    if (sessionError) {
      return <p className={styles.error} role="alert">{sessionError}</p>;
    }
    if (!session) {
      return <p className={styles.hint}>Checking your Forma connection…</p>;
    }
    if (!session.configured) {
      return (
        <p className={styles.hint}>
          Forma is not set up on this Void Manager server yet: it needs an Autodesk app ID and secret.
        </p>
      );
    }
    if (!session.connected) {
      return (
        <div className={styles.signIn}>
          <p>Connect Forma with your Autodesk account to open models from your Forma projects. You see exactly what Forma lets you see.</p>
          <button type="button" className={styles.primary} onClick={connect} data-testid="forma-sign-in">
            Connect Forma
          </button>
        </div>
      );
    }
    return (
      <>
        {renderBreadcrumb()}
        <div className={styles.listing}>{renderListing()}</div>
      </>
    );
  }

  const canBrowse = session?.connected === true;

  return (
    <div className={styles.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="forma-picker-title"
        tabIndex={-1}
        data-testid="forma-picker"
      >
        <header className={styles.header}>
          <h2 id="forma-picker-title" className={styles.title}>Models from Forma</h2>
          {canBrowse && session.name && (
            <span className={styles.user}>
              {session.name}
              <button type="button" className={styles.linkBtn} onClick={() => void disconnect()}>
                Disconnect
              </button>
            </span>
          )}
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        {canBrowse && remembered.length > 0 && (
          <div className={styles.remembered}>
            <span>
              Last loaded{project ? ` for ${project}` : ''}: {remembered.map((m) => m.name).join(', ')}
            </span>
            <button type="button" className={styles.secondary} onClick={() => onLoad(remembered)} data-testid="forma-load-again">
              Load latest versions
            </button>
          </div>
        )}

        <div className={styles.body}>{renderBody()}</div>

        {canBrowse && (
          <footer className={styles.footer}>
            <span className={styles.hint}>
              {picked.size === 0
                ? 'Tick IFC files; you can pick from several folders.'
                : [...picked.values()].map((m) => m.name).join(', ')}
            </span>
            <button
              type="button"
              className={styles.primary}
              disabled={picked.size === 0}
              onClick={() => onLoad([...picked.values()])}
              data-testid="forma-load"
            >
              {actionLabel(picked.size)}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}

function sortEntries(entries: FormaEntry[]): FormaEntry[] {
  // Folders first, then IFC files, then the rest; each by name.
  const rank = (e: FormaEntry) => (e.kind === 'folder' ? 0 : isIfc(e) ? 1 : 2);
  return [...entries].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function localStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function localStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Convenience only.
  }
}
