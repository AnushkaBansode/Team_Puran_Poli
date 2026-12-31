import { useCallback, useEffect, useRef, useState } from 'react';
import { STAFF_AUTH_CHANGED_EVENT } from '../../services/apiClient';
import {
  classifyTaskLoadError,
  formatSafeTaskApiError,
  isAbortError,
} from '../../services/departmentTaskService';
import type {
  AsyncLoadState,
  CompleteTaskRequest,
  CreateTaskPlanRequest,
  DepartmentOption,
  DepartmentTaskDataProvider,
  DepartmentTaskOut,
  RecordProgressRequest,
  StaffOwnerOption,
  TaskActorCapabilities,
  TaskTransferAttemptResult,
  TaskTransferRecordOut,
  TransferTaskRequest,
} from '../../types/departmentTask';
import { GrievanceTasksPanel } from './GrievanceTasksPanel';

export interface ConnectedGrievanceTasksPanelProps {
  grievanceIdOrRef: string;
  grievanceStatus?: string;
  provider: DepartmentTaskDataProvider;
  capabilities: TaskActorCapabilities;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  /** Optional callback triggered after every authoritative task refresh from the backend. */
  onTasksLoaded?: (tasks: DepartmentTaskOut[]) => void;
}

/**
 * Reusable Phase 5A API-connected wrapper for GrievanceTasksPanel.
 * - Cancels in-flight reads on unmount or grievance switch.
 * - Clears state immediately on STAFF_AUTH_CHANGED_EVENT (account switch / logout).
 * - Always refreshes authoritative backend task state after every mutation — including
 *   HTTP 409 hand-off loop detection responses from POST /tasks/{id}/transfer.
 */
export function ConnectedGrievanceTasksPanel({
  grievanceIdOrRef,
  grievanceStatus,
  provider,
  capabilities,
  departments,
  staffOwners,
  onTasksLoaded,
}: ConnectedGrievanceTasksPanelProps) {
  const [tasks, setTasks] = useState<DepartmentTaskOut[]>([]);
  const [loadState, setLoadState] = useState<AsyncLoadState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transferHistoryByTask, setTransferHistoryByTask] = useState<
    Record<string, TaskTransferRecordOut[]>
  >({});

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadTasks = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoadState('loading');
    setErrorMessage(null);
    try {
      const resp = await provider.listGrievanceTasks(
        grievanceIdOrRef,
        { limit: 100, offset: 0 },
        controller.signal
      );
      if (seq !== reqSeqRef.current) return;
      setTasks(resp.items);
      setLoadState(resp.items.length === 0 ? 'empty' : 'ready');
      onTasksLoaded?.(resp.items);
    } catch (err) {
      if (isAbortError(err) || seq !== reqSeqRef.current) return;
      setTasks([]);
      setLoadState(classifyTaskLoadError(err));
      setErrorMessage(formatSafeTaskApiError(err));
    }
  }, [grievanceIdOrRef, provider, onTasksLoaded]);

  useEffect(() => {
    void loadTasks();
    return () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
    };
  }, [loadTasks]);

  useEffect(() => {
    const handleAuthChange = () => {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
      setTasks([]);
      setTransferHistoryByTask({});
      setErrorMessage(null);
      setLoadState('forbidden');
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, handleAuthChange);
  }, []);

  const refreshHistory = useCallback(
    async (taskId: string) => {
      const history = await provider.listTaskTransfers(taskId);
      setTransferHistoryByTask((prev) => ({ ...prev, [taskId]: history }));
    },
    [provider]
  );

  const handleStart = async (taskId: string) => {
    await provider.startTask(taskId);
    await loadTasks();
  };

  const handleProgress = async (taskId: string, payload: RecordProgressRequest) => {
    await provider.recordProgress(taskId, payload);
    await loadTasks();
  };

  const handleComplete = async (taskId: string, payload: CompleteTaskRequest) => {
    await provider.completeTask(taskId, payload);
    await loadTasks();
  };

  const handleCreatePlan = async (payload: CreateTaskPlanRequest) => {
    await provider.createTaskPlan(grievanceIdOrRef, payload);
    await loadTasks();
  };

  const handleTransfer = async (
    taskId: string,
    payload: TransferTaskRequest
  ): Promise<TaskTransferAttemptResult> => {
    const result = await provider.transferTask(taskId, payload);
    // Refresh authoritative task state AND transfer history even on HTTP 409 loop freeze.
    await loadTasks();
    try {
      await refreshHistory(taskId);
    } catch {
      // Cross-department transfer may revoke caller access to the new owner's history; safe to ignore.
    }
    return result;
  };

  return (
    <GrievanceTasksPanel
      grievanceReference={grievanceIdOrRef}
      grievanceStatus={grievanceStatus}
      tasks={tasks}
      loadState={loadState}
      errorMessage={errorMessage}
      capabilities={capabilities}
      departments={departments}
      staffOwners={staffOwners}
      transferHistoryByTask={transferHistoryByTask}
      onRetry={() => void loadTasks()}
      onStartTask={handleStart}
      onRecordProgress={handleProgress}
      onCompleteTask={handleComplete}
      onTransferTask={handleTransfer}
      onLoadTransferHistory={refreshHistory}
      onCreateTaskPlan={handleCreatePlan}
      onRequestAiSuggestion={() => provider.suggestTaskPlan(grievanceIdOrRef)}
    />
  );
}
