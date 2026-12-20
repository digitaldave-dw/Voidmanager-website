// The approval statuses of Void Manager. These values live here only (per CLAUDE.md).

/**
 * The six approval status values, in display order.
 *
 * CRITICAL: case-sensitive, lowercase with spaces. These must match the VoidManager
 * Revit add-in and Core exactly, or the API refuses them.
 */
export const APPROVAL_STATUSES = [
  'concept',
  'open for review',
  'approved',
  'rejected',
  'released for execution',
  'executed',
] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export function isApprovalStatus(value: string): value is ApprovalStatus {
  return (APPROVAL_STATUSES as readonly string[]).includes(value);
}
