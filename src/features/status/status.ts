/**
 * Status display helpers shared by the void list, the void panel and the void detail view.
 */

import type { CSSProperties } from 'react';
import { APPROVAL_STATUSES, type ApprovalStatus } from '../../data/schema';

/** CSS token suffix per status (global.css --st-* and --sw-*). */
export const STATUS_KEY: Record<ApprovalStatus, string> = {
  concept: 'concept',
  'open for review': 'open',
  approved: 'approved',
  rejected: 'rejected',
  'released for execution': 'released',
  executed: 'executed',
};

/** Short label for chips and buttons; the stored value stays the long one. */
export const STATUS_LABEL: Record<ApprovalStatus, string> = {
  concept: 'Concept',
  'open for review': 'Open for review',
  approved: 'Approved',
  rejected: 'Rejected',
  'released for execution': 'Released',
  executed: 'Executed',
};

/** The normal review flow, as the step row on the detail view shows it. Rejected branches off it. */
export const STATUS_FLOW: readonly ApprovalStatus[] = [
  'concept',
  'open for review',
  'approved',
  'released for execution',
  'executed',
];

/** The next status in the normal flow; a rejected void goes back for review. Null at the end. */
export function nextInFlow(status: ApprovalStatus): ApprovalStatus | null {
  if (status === 'rejected') return 'open for review';
  const i = STATUS_FLOW.indexOf(status);
  return i >= 0 && i < STATUS_FLOW.length - 1 ? STATUS_FLOW[i + 1] : null;
}

/** A status the user may choose now, with the server's warning when it leaves the normal flow. */
export interface StatusChoice {
  status: ApprovalStatus;
  warning: string | null;
}

/**
 * The main action and the other choices for a void.
 * `allowed` is what the server says the user may choose (null when the source does not say:
 * a local .db, where every other status is offered). The main action is the next status in the
 * normal flow when it is allowed; otherwise there is none and every choice is listed under "Other".
 */
export function planNextStep(
  status: ApprovalStatus,
  allowed: StatusChoice[] | null,
): { primary: StatusChoice | null; others: StatusChoice[] } {
  const choices: StatusChoice[] =
    allowed ?? APPROVAL_STATUSES.filter((s) => s !== status).map((s) => ({ status: s, warning: null }));
  const next = nextInFlow(status);
  const primary = choices.find((c) => c.status === next) ?? null;
  return { primary, others: choices.filter((c) => c !== primary) };
}

/** What a void may be given from the list: the statuses the source allows, without the one it has. */
export function listChoices(row: { status: ApprovalStatus; allowedStatuses?: ApprovalStatus[] }): ApprovalStatus[] {
  const allowed = row.allowedStatuses ?? APPROVAL_STATUSES;
  return APPROVAL_STATUSES.filter((s) => s !== row.status && allowed.includes(s));
}

/**
 * What "Set status for selected…" offers: the statuses allowed for every selected void
 * (a void that has the status already is left as it is). Every status when nothing is selected.
 */
export function bulkChoices(rows: { allowedStatuses?: ApprovalStatus[] }[]): ApprovalStatus[] {
  return APPROVAL_STATUSES.filter((s) => rows.every((r) => (r.allowedStatuses ?? APPROVAL_STATUSES).includes(s)));
}

export function statusVars(status: ApprovalStatus): CSSProperties {
  const key = STATUS_KEY[status];
  return { '--chip-fg': `var(--st-${key})`, '--chip-sw': `var(--sw-${key})` } as CSSProperties;
}
