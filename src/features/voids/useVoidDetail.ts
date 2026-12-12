/**
 * The detail of one void from the API: its history and the statuses the user may choose now.
 * Fetched again when the void's status changes, so the choices and the history stay current.
 * Sources without details (a local .db) give null.
 */

import { useEffect, useState } from 'react';
import type { VoidDetail, VoidRepository } from '../../data/VoidRepository';
import { ApiError } from '../../data/ApiRepository';
import type { ApprovalStatus } from '../../data/schema';

export interface VoidDetailState {
  detail: VoidDetail | null;
  loading: boolean;
  error: string | null;
}

export function useVoidDetail(repo: VoidRepository, voidId: number | null, status: ApprovalStatus | null): VoidDetailState {
  const [state, setState] = useState<VoidDetailState>({ detail: null, loading: false, error: null });

  useEffect(() => {
    if (voidId === null || !repo.getVoidDetail) {
      setState({ detail: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState((s) => ({ detail: s.detail?.void.id === voidId ? s.detail : null, loading: true, error: null }));
    repo.getVoidDetail(voidId).then(
      (detail) => !cancelled && setState({ detail, loading: false, error: null }),
      (e: unknown) =>
        !cancelled &&
        setState({
          detail: null,
          loading: false,
          error: e instanceof ApiError ? e.detail : e instanceof Error ? e.message : String(e),
        }),
    );
    return () => {
      cancelled = true;
    };
  }, [repo, voidId, status]);

  return state;
}
