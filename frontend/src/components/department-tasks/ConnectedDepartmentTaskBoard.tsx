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
  DepartmentTaskOut,
  StaffOwnerOption,
} from '../../types/departmentTask';
import { DepartmentTaskBoard } from './DepartmentTaskBoard';

export interface ConnectedDepartmentTaskBoardProps {
  provider: DepartmentTaskDataProvider;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  grievanceReferences?: Record<string, string>;
  limit?: number;
  onInspectGrievance?: (grievanceId: string) => void;
}

/**
 * Reusable Phase 5A API-connected wrapper for DepartmentTaskBoard.
 * Queries GET /api/department-tasks/my-tasks strictly within the caller's authorized scope.
 */
export function ConnectedDepartmentTaskBoard({
  provider,
  departments,
  staffOwners,
  grievanceReferences,
  limit = 50,
  onInspectGrievance,
}: ConnectedDepartmentTaskBoardProps) {
  const [tasks, setTasks] = useState<DepartmentTaskOut[]>([]);
  const [totalAvailable, setTotalAvailable] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadState, setLoadState] = useState<AsyncLoadState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadBoard = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoadState('loading');
    setErrorMessage(null);
    try {
      const resp = await provider.listMyTasks({ limit, offset: 0 }, controller.signal);
      if (seq !== reqSeqRef.current) return;
      setTasks(resp.items);
      setTotalAvailable(resp.total);
      setHasMore(resp.has_more);
      setLoadState(resp.items.length === 0 ? 'empty' : 'ready');
    } catch (err) {
      if (isAbortError(err) || seq !== reqSeqRef.current) return;
      setTasks([]);
      setTotalAvailable(0);
      setHasMore(false);
      setLoadState(classifyTaskLoadError(err));
      setErrorMessage(formatSafeTaskApiError(err));
    }
  }, [limit, provider]);

  useEffect(() => {
    void loadBoard();
    return () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
    };
  }, [loadBoard]);

  useEffect(() => {
    const handleAuthChange = () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
      setTasks([]);
      setTotalAvailable(0);
      setHasMore(false);
      setErrorMessage(null);
      setLoadState('forbidden');
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
  }, []);

  return (
    <DepartmentTaskBoard
      tasks={tasks}
      totalAvailable={totalAvailable}
      hasMore={hasMore}
      loadState={loadState}
      errorMessage={errorMessage}
      departments={departments}
      staffOwners={staffOwners}
      grievanceReferences={grievanceReferences}
      onRetry={() => void loadBoard()}
      onInspectGrievance={onInspectGrievance}
    />
  );
}
