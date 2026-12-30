import { useCallback, useEffect, useRef, useState } from 'react';
import { STAFF_AUTH_CHANGED_EVENT } from '../../services/apiClient';
import {
  classifyTaskLoadError,
  formatSafeTaskApiError,
  isAbortError,
} from '../../services/departmentTaskService';
import type {
  AsyncLoadState,
  CitizenGrievanceTaskProgressOut,
  DepartmentTaskDataProvider,
} from '../../types/departmentTask';
import { CitizenTaskProgressSummary } from './CitizenTaskProgressSummary';

export interface ConnectedCitizenTaskProgressSummaryProps {
  grievanceIdOrRef: string;
  grievanceStatus?: string;
  provider: Pick<DepartmentTaskDataProvider, 'getCitizenProgress'>;
}

/**
 * Reusable Phase 5A API-connected wrapper for CitizenTaskProgressSummary.
 * Queries GET /api/department-tasks/grievances/{id_or_ref}/citizen-progress (owning session only).
 */
export function ConnectedCitizenTaskProgressSummary({
  grievanceIdOrRef,
  grievanceStatus,
  provider,
}: ConnectedCitizenTaskProgressSummaryProps) {
  const [progress, setProgress] = useState<CitizenGrievanceTaskProgressOut | null>(null);
  const [loadState, setLoadState] = useState<AsyncLoadState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadProgress = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoadState('loading');
    setErrorMessage(null);
    try {
      const data = await provider.getCitizenProgress(grievanceIdOrRef, controller.signal);
      if (seq !== reqSeqRef.current) return;
      setProgress(data);
      setLoadState(data.has_linked_tasks ? 'ready' : 'empty');
    } catch (err) {
      if (isAbortError(err) || seq !== reqSeqRef.current) return;
      setProgress(null);
      setLoadState(classifyTaskLoadError(err));
      setErrorMessage(formatSafeTaskApiError(err));
    }
  }, [grievanceIdOrRef, provider]);

  useEffect(() => {
    void loadProgress();
    return () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
    };
  }, [loadProgress]);

  useEffect(() => {
    const handleAuthChange = () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
      setProgress(null);
      setErrorMessage(null);
      setLoadState('forbidden');
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
  }, []);

  return (
    <CitizenTaskProgressSummary
      progress={progress}
      grievanceStatus={grievanceStatus}
      loadState={loadState}
      errorMessage={errorMessage}
      onRetry={() => void loadProgress()}
    />
  );
}
