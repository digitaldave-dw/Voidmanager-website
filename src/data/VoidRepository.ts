/**
 * VoidRepository — backend-agnostic interface for reading VoidManager data.
 *
 * All UI code depends only on this interface. LocalDbRepository implements it
 * over a sql.js Database; a future CloudRepository can swap in behind the same
 * contract without touching any UI.
 *
 * Reads, plus one write: the approval status, which only ApiRepository saves (savesStatus = true).
 */

import type { ApprovalStatus } from './schema';

// ---------------------------------------------------------------------------
// DTO types
// ---------------------------------------------------------------------------

export interface ProjectSummary {
  /** VoidManager internal numeric ID. */
  id: number;
  /** Decoded project name (D_Name value). */
  name: string;
}

/** A single void row as displayed in the datagrid. */
export interface VoidRow {
  /** VoidCircle / VoidRectangle primary key of the current version. */
  id: number;
  /**
   * The statuses the user may give this void, as the source says (the API: by the user's project
   * roles; none for a closed void). Undefined when the source does not say (a local .db): then every
   * status is offered.
   */
  allowedStatuses?: ApprovalStatus[];
  /** Decoded ExternalId string from D_GUID (Revit ElementId int-as-string or GUID). */
  externalId: string | null;
  type: 'circle' | 'rectangle';
  status: ApprovalStatus;
  /** Decoded email address of the assigned user, or null if unresolvable. */
  assignedTo: string | null;
  /**
   * Parent story resolved via HostId → Story.
   * elevation is in Revit internal mm (D_NumericOneDecimal).
   */
  story: { name: string; elevation: number | null } | null;
  /**
   * Name of the primary (super) host element, resolved via
   * SuperSubHostIntersection → HostElementSuper → D_Name.
   * Null when no intersection exists for this void.
   */
  host: string | null;
  /**
   * Decoded sizes in mm (D_NumericOneDecimalUnsigned).
   * circle → diameter; rectangle → width + height.
   */
  sizeMm: {
    diameter?: number;
    width?: number;
    height?: number;
  };
  /** Void thickness in mm (D_NumericOneDecimalUnsigned), or null. */
  thicknessMm: number | null;
  /**
   * Center location in Revit internal mm (X/Y/Z from D_NumericOneDecimal).
   * Null when the Point3D row or its coordinate references are missing.
   */
  location: { x: number; y: number; z: number } | null;
  /**
   * Void extrusion direction (unit vector, Revit internal units) decoded from
   * Vector3D → D_NumericOneDecimal X/Y/Z.
   * Null when the Vector3D row or its coordinate references are missing.
   * Used by Stage B2 to orient fallback void meshes.
   */
  direction: { x: number; y: number; z: number } | null;
  /** Sequence / zone name (D_SequenceName value), or null. */
  sequenceName: string | null;
  /**
   * True when the void is closed (IsClosed FK → D_Boolean.ID=1 → Value=1 → true).
   * False when IsClosed FK → D_Boolean.ID=2 → Value=0 → false.
   */
  isClosed: boolean;
  /**
   * Comments on the void's thread, set by the viewer from the comment summary (the API only);
   * absent when the void has none.
   */
  comments?: { count: number; newCount: number };
}

export interface ListVoidsOptions {
  /**
   * Filter voids to a specific project by name.
   * The HostId→Story→Building→Project chain is walked to resolve project membership.
   * When omitted, voids from ALL projects are returned.
   */
  projectName?: string;
  /**
   * When false (default) only open voids (isClosed=false) are returned.
   * Pass true to include closed voids as well.
   */
  includeClosed?: boolean;
}

/** Extra input for a status change. */
export interface StatusChangeInput {
  /** The status the user saw; the server refuses the change when the void has another one now. */
  expectedStatus?: ApprovalStatus;
  /** Why; required by the API when rejecting. */
  reason?: string;
}

/** What the server made of a status change. */
export interface StatusChangeResult {
  status: ApprovalStatus;
  /** Core's warning when the change leaves the normal review flow, else null. */
  warning: string | null;
}

/** One comment under a void. */
export interface VoidComment {
  id: number;
  /** The void it was written on: in a merged void's thread, possibly a void merged into it. */
  voidId: number;
  /** Email address of the author. */
  author: string;
  /** The author's name when they have signed in on the web; null for Revit-only users. */
  authorName: string | null;
  body: string;
  source: 'web' | 'revit';
  /** ISO 8601, UTC. */
  createdAt: string;
}

/** The thread of a void, oldest comment first. */
export interface CommentThread {
  voidId: number;
  canComment: boolean;
  /** Why the caller can't comment; null when they can. */
  cannotComment: string | null;
  comments: VoidComment[];
}

/** The comments of a void's thread, for the "new comments" marker in the list. */
export interface VoidCommentSummary {
  voidId: number;
  /** Comments in the thread, including those on voids merged into this one. */
  count: number;
  /** Comments someone else wrote after the signed-in user last read the thread or answered in it. */
  newCount: number;
  /** ISO 8601, UTC. */
  lastCommentAt: string;
}

/** One recorded change of a void property (Core's Mutation table), newest first in a list. */
export interface VoidHistoryEntry {
  id: number;
  /** Core's property name, e.g. StatusOfApproval. */
  property: string;
  valueBefore: string | null;
  valueAfter: string | null;
  /** ISO 8601, UTC; null when Core has no time for it. */
  changedAt: string | null;
  /** Email address of the user who made the change. */
  changedBy: string | null;
  /** Core's cause type; changes made on the web have "web". */
  causeType: string | null;
  /** Free text with the change, such as the reason for a rejection. */
  cause: string | null;
}

/** A status the caller may choose now, with Core's warning when it leaves the normal flow. */
export interface StatusOption {
  status: ApprovalStatus;
  warning: string | null;
}

/** One void with its history and the statuses the caller may choose. */
export interface VoidDetail {
  projectId: number;
  void: VoidRow;
  /** Newest first. */
  history: VoidHistoryEntry[];
  /** Empty for a closed void or a user without a project role. */
  statusOptions: StatusOption[];
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface VoidRepository {
  /**
   * List all valid projects in the DB (IsValid=1).
   * Returns at least one entry when a valid DB is loaded.
   */
  listProjects(): Promise<ProjectSummary[]>;

  /**
   * List current void versions with fully decoded fields.
   *
   * "Current version" strategy:
   *   • VoidCircle / VoidRectangle: MAX(ID) per ExternalId (all rows have IsValid=2
   *     regardless of version; the highest PK is the latest mutation).
   *   • Only rows where StatusOfApproval resolves to a known APPROVAL_STATUSES value
   *     are returned (fails loudly if D_StatusOfApproval is missing).
   */
  listVoids(opts?: ListVoidsOptions): Promise<VoidRow[]>;

  /** True when updateVoidStatus saves for real; false for sources whose edits stay in this tab. */
  readonly savesStatus: boolean;

  /**
   * Save a new approval status for a void.
   *
   * ApiRepository saves it through the web API, which checks Core's rules and writes a Mutation.
   * LocalDbRepository throws: the `.db` is a mutation-versioned object store, so a faithful write
   * is not a simple UPDATE (see docs/SCHEMA_FINDINGS.md); its edits stay in memory.
   * Throws with the server's explanation when the change is refused.
   */
  updateVoidStatus(voidId: number, status: ApprovalStatus, input?: StatusChangeInput): Promise<StatusChangeResult>;

  /** True when the source has comment threads (the API); a local .db has none. */
  readonly hasComments: boolean;

  /** The comment thread of a void. Throws for sources without comments. */
  getComments(voidId: number): Promise<CommentThread>;

  /** Adds a comment as the signed-in user; throws with the server's explanation when refused. */
  addComment(voidId: number, body: string): Promise<VoidComment>;

  /** Per void of the project that has comments: how many, and how many are new for the signed-in user. */
  getCommentSummary?(projectId: number): Promise<VoidCommentSummary[]>;

  /** Marks a void's thread read up to a comment, so its comments are no longer new for the signed-in user. */
  markCommentsRead?(voidId: number, upToCommentId: number): Promise<void>;

  /**
   * One void with its history and allowed statuses. Only sources that record history have it
   * (the API); a local .db leaves it out, and the UI then offers every status.
   */
  getVoidDetail?(voidId: number): Promise<VoidDetail>;
}
