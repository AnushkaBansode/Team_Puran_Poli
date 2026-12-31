import { useCallback, useEffect, useRef, useState } from 'react';
import { STAFF_AUTH_CHANGED_EVENT } from '../../services/apiClient';
import {
  classifyTaskLoadError,
  formatSafeTaskApiError,
  isAbortError,
} from '../../services/departmentTaskService';
import type {
  AsyncLoadState,
  DepartmentOption,
  DepartmentTaskDataProvider,
  HandoffEscalationDetailOut,
  ResolveHandoffDisputeRequest,
  StaffOwnerOption,
} from '../../types/departmentTask';
import { HandoffEscalationsPanel } from './HandoffEscalationsPanel';

export interface ConnectedHandoffEscalationsPanelProps {
  provider: DepartmentTaskDataProvider;
  canResolve: boolean;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  grievanceReferences?: Record<string, string>;
  limit?: number;
  onResolved?: () => void;
}

/**
 * Reusable Phase 5A API-connected wrapper for HandoffEscalationsPanel.
 * Waits for backend confirmation before refreshing resolved disputes and transfer history.
 */
export function ConnectedHandoffEscalationsPanel({
  provider,
  canResolve,
  departments,
  staffOwners,
  grievanceReferences,
  limit = 50,
  onResolved,
}: ConnectedHandoffEscalationsPanelProps) {
  const [escalations, setEscalations] = useState<HandoffEscalationDetailOut[]>([]);
  const [loadState, setLoadState] = useState<AsyncLoadState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadEscalations = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoadState('loading');
    setErrorMessage(null);
    try {
      const resp = await provider.listHandoffEscalations({ limit }, controller.signal);
      if (seq !== reqSeqRef.current) return;
      setEscalations(resp.items);
      setLoadState(resp.items.length === 0 ? 'empty' : 'ready');
    } catch (err) {
      if (isAbortError(err) || seq !== reqSeqRef.current) return;
      setEscalations([]);
      setLoadState(classifyTaskLoadError(err));
      setErrorMessage(formatSafeTaskApiError(err));
    }
  }, [limit, provider]);

  useEffect(() => {
    void loadEscalations();
    return () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
    };
  }, [loadEscalations]);

  useEffect(() => {
    const handleAuthChange = () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
      setEscalations([]);
      setErrorMessage(null);
      setLoadState('forbidden');
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
  }, []);

  const handleResolve = async (
    escalationId: string,
    payload: ResolveHandoffDisputeRequest
  ) => {
    await provider.resolveHandoffEscalation(escalationId, payload);
    await loadEscalations();
    onResolved?.();
  };

  return (
    <HandoffEscalationsPanel
      escalations={escalations}
      loadState={loadState}
      errorMessage={errorMessage}
      canResolve={canResolve}
      departments={departments}
      staffOwners={staffOwners}
      grievanceReferences={grievanceReferences}
      onRetry={() => void loadEscalations()}
      onResolve={canResolve ? handleResolve : undefined}
    />
  );
}
