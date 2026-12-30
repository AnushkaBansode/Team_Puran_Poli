/**
 * Phase 5A authenticated API service for Extension 03 (/api/department-tasks).
 *
 * Strictly reuses apiClient.ts (configured base URL, JWT auth, token refresh,
 * error parsing, and dev-preview blocking) without modifying apiClient.ts or
 * any shared service.
 *
 * Guarantees:
 * - Zero hardcoded localhost/production URLs.
 * - Zero synthetic fallbacks in production or on API failure.
 * - Runtime payload shape validation so malformed responses never fake success.
 * - Preserves structured HTTP 409 JSON returned by POST /tasks/{id}/transfer on loop detection.
 */

import {
  ApiError,
  apiRequest,
  clearRoleAuthToken,
  ensureRoleAuthToken,
  getApiBaseUrl,
  isDevStaffPreviewActive,
  type StoredStaffSession,
} from './apiClient';
import type { ActorType, DepartmentRecord, StaffAccountRecord } from '../types/grievance';
import {
  DEPARTMENT_TASK_API_PATHS,
  type AddDependencyRequest,
  type AiTaskPlanSuggestionOut,
  type CancelTaskRequest,
  type CitizenGrievanceTaskProgressOut,
  type CompleteTaskRequest,
  type CreateTaskPlanRequest,
  type DepartmentOption,
  type DepartmentTaskDataProvider,
  type DepartmentTaskOut,
  type DisputeResolutionResponse,
  type HandoffEscalationListResponse,
  type ListMyTasksParams,
  type RecordProgressRequest,
  type ReopenTaskRequest,
  type ResolveHandoffDisputeRequest,
  type StaffOwnerOption,
  type TaskActorCapabilities,
  type TaskDependencyEdgeOut,
  type TaskListResponse,
  type TaskTransferAttemptResult,
  type TaskTransferRecordOut,
  type TransferTaskRequest,
} from '../types/departmentTask';

function buildQuery(entries: Record<string, string | number | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      qs.set(key, String(value));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function invalidResponse(label: string): ApiError {
  return new ApiError(502, `Invalid ${label} response received from the server.`);
}

export function assertTaskOut(payload: unknown): DepartmentTaskOut {
  if (
    !isObject(payload) ||
    typeof payload.task_id !== 'string' ||
    typeof payload.grievance_id !== 'string' ||
    typeof payload.title !== 'string' ||
    typeof payload.department_id !== 'string' ||
    typeof payload.stored_status !== 'string' ||
    typeof payload.effective_status !== 'string' ||
    typeof payload.handoff_frozen !== 'boolean' ||
    !Array.isArray(payload.prerequisite_task_ids) ||
    !Array.isArray(payload.unmet_prerequisite_ids)
  ) {
    throw invalidResponse('department task');
  }
  return payload as unknown as DepartmentTaskOut;
}

export function assertTaskListResponse(payload: unknown): TaskListResponse {
  if (
    !isObject(payload) ||
    !Array.isArray(payload.items) ||
    typeof payload.total !== 'number' ||
    typeof payload.has_more !== 'boolean'
  ) {
    throw invalidResponse('department task list');
  }
  payload.items.forEach(assertTaskOut);
  return payload as unknown as TaskListResponse;
}

export function assertTransferAttemptResult(payload: unknown): TaskTransferAttemptResult {
  if (
    !isObject(payload) ||
    typeof payload.transferred !== 'boolean' ||
    typeof payload.loop_detected !== 'boolean' ||
    typeof payload.already_frozen !== 'boolean' ||
    typeof payload.message !== 'string'
  ) {
    throw invalidResponse('task transfer');
  }
  assertTaskOut(payload.task);
  return payload as unknown as TaskTransferAttemptResult;
}

function isTransferAttemptResult(payload: unknown): payload is TaskTransferAttemptResult {
  if (!isObject(payload)) return false;
  return (
    typeof payload.transferred === 'boolean' &&
    typeof payload.loop_detected === 'boolean' &&
    typeof payload.already_frozen === 'boolean' &&
    isObject(payload.task) &&
    typeof payload.task.task_id === 'string'
  );
}

export function assertTransferHistoryList(payload: unknown): TaskTransferRecordOut[] {
  if (!Array.isArray(payload)) {
    throw invalidResponse('transfer history');
  }
  for (const row of payload) {
    if (
      !isObject(row) ||
      typeof row.transfer_id !== 'string' ||
      typeof row.seq_num !== 'number' ||
      typeof row.from_department_id !== 'string' ||
      typeof row.to_department_id !== 'string' ||
      typeof row.outcome !== 'string'
    ) {
      throw invalidResponse('transfer history item');
    }
  }
  return payload as unknown as TaskTransferRecordOut[];
}

export function assertEscalationListResponse(payload: unknown): HandoffEscalationListResponse {
  if (!isObject(payload) || !Array.isArray(payload.items) || typeof payload.total !== 'number') {
    throw invalidResponse('hand-off escalations');
  }
  for (const item of payload.items) {
    if (
      !isObject(item) ||
      !isObject(item.escalation) ||
      typeof item.escalation.escalation_id !== 'string' ||
      typeof item.escalation.status !== 'string' ||
      !Array.isArray(item.escalation.cycle_path) ||
      typeof item.task_title !== 'string' ||
      typeof item.handoff_frozen !== 'boolean' ||
      !Array.isArray(item.transfer_history)
    ) {
      throw invalidResponse('hand-off escalation item');
    }
  }
  return payload as unknown as HandoffEscalationListResponse;
}

export function assertDisputeResolutionResponse(payload: unknown): DisputeResolutionResponse {
  if (!isObject(payload) || !isObject(payload.escalation) || !isObject(payload.resolution_transfer)) {
    throw invalidResponse('dispute resolution');
  }
  assertTaskOut(payload.task);
  return payload as unknown as DisputeResolutionResponse;
}

export function assertCitizenProgressOut(payload: unknown): CitizenGrievanceTaskProgressOut {
  if (
    !isObject(payload) ||
    typeof payload.public_reference !== 'string' ||
    typeof payload.has_linked_tasks !== 'boolean' ||
    typeof payload.total_task_count !== 'number' ||
    typeof payload.completed_task_count !== 'number' ||
    !Array.isArray(payload.items)
  ) {
    throw invalidResponse('citizen task progress');
  }
  return payload as unknown as CitizenGrievanceTaskProgressOut;
}

export function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { name?: string }).name === 'AbortError'
  );
}

/**
 * Convert API/network errors into safe, user-facing messages without exposing
 * internal stack traces, secrets, or raw SQL/backend internals.
 */
export function formatSafeTaskApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'Authentication required or session expired. Please sign in again.';
    }
    if (error.status === 403) {
      return error.detail && !error.detail.startsWith('HTTP ')
        ? error.detail.slice(0, 220)
        : 'You are not authorized to access or modify these department tasks.';
    }
    if (error.status === 404) {
      return 'The requested grievance, task, or escalation record was not found.';
    }
    if (error.status === 429) {
      return 'Too many requests. Please wait a moment and try again.';
    }
    if (error.status >= 500) {
      return 'The server could not complete this request right now. Please try again.';
    }
    if (error.detail && error.detail.trim()) {
      return error.detail.slice(0, 260);
    }
    return `Request failed (HTTP ${error.status}).`;
  }
  if (error instanceof Error && error.message.trim()) {
    return 'Unable to reach the server. Please check connectivity and retry.';
  }
  return 'Unable to complete the department task request.';
}

export function classifyTaskLoadError(error: unknown): 'forbidden' | 'error' {
  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
    return 'forbidden';
  }
  return 'error';
}

/**
 * Derive UI presentation capabilities strictly from the verified backend session.
 * Note: The FastAPI backend always remains strictly authoritative for authorization.
 */
export function deriveTaskActorCapabilities(
  session: StoredStaffSession | null,
  citizenAuthenticated = false
): TaskActorCapabilities {
  if (session) {
    const isDistrictAdmin = session.role === 'SUPERVISOR' && !session.departmentId;
    const isDeptSupervisor = session.role === 'SUPERVISOR' && Boolean(session.departmentId);
    const isOfficer = session.role === 'OFFICER' && Boolean(session.departmentId);
    return {
      actorType: session.role,
      departmentId: session.departmentId ?? null,
      isDistrictAdmin,
      canCreatePlan: isDistrictAdmin || isDeptSupervisor || isOfficer,
      canManageCrossDepartment: isDistrictAdmin,
      canStartTask: isDistrictAdmin || isDeptSupervisor || isOfficer,
      canRecordProgress: isDistrictAdmin || isDeptSupervisor || isOfficer,
      canCompleteTask: isDistrictAdmin || isDeptSupervisor || isOfficer,
      canTransferTask: isDistrictAdmin || isDeptSupervisor || isOfficer,
      canReopenOrCancel: isDistrictAdmin || isDeptSupervisor,
      canResolveEscalations: isDistrictAdmin,
    };
  }
  return {
    actorType: citizenAuthenticated ? 'CITIZEN' : 'CITIZEN',
    departmentId: null,
    isDistrictAdmin: false,
    canCreatePlan: false,
    canManageCrossDepartment: false,
    canStartTask: false,
    canRecordProgress: false,
    canCompleteTask: false,
    canTransferTask: false,
    canReopenOrCancel: false,
    canResolveEscalations: false,
  };
}

/**
 * Fetch authoritative departments directly from GET /api/departments with NO synthetic fallback.
 */
export async function listAuthoritativeDepartments(
  signal?: AbortSignal
): Promise<DepartmentOption[]> {
  const rows = await apiRequest<DepartmentRecord[]>('/api/departments', {
    method: 'GET',
    signal,
  });
  if (!Array.isArray(rows)) {
    throw invalidResponse('departments');
  }
  return rows.map((d) => ({
    department_id: d.department_id,
    department_name: d.department_name,
  }));
}

/**
 * Fetch authorized staff owners for task assignment/resolution.
 * Currently GET /api/auth/staff is authorized only for SUPERVISOR sessions;
 * officers receive an empty list rather than fabricating staff identities.
 */
export async function listAuthoritativeStaffOwners(
  session: StoredStaffSession | null,
  signal?: AbortSignal
): Promise<StaffOwnerOption[]> {
  if (!session || session.role !== 'SUPERVISOR') {
    return [];
  }
  const rows = await apiRequest<StaffAccountRecord[]>('/api/auth/staff', {
    method: 'GET',
    requiresAuth: true,
    authRole: 'SUPERVISOR',
    signal,
  });
  if (!Array.isArray(rows)) {
    throw invalidResponse('staff accounts');
  }
  return rows
    .filter((s) => s.is_active && s.department_id)
    .map((s) => ({
      staff_id: s.staff_id,
      full_name: s.full_name,
      department_id: s.department_id!,
      username: s.username,
    }));
}

/**
 * Create a typed backend data provider scoped to an authenticated actor role.
 * Never falls back to synthetic fixtures.
 */
export function createDepartmentTaskApiProvider(
  staffAuthRole: Exclude<ActorType, 'CITIZEN' | 'AI_SYSTEM'> = 'OFFICER'
): DepartmentTaskDataProvider {
  return {
    async listMyTasks(
      params: ListMyTasksParams = {},
      signal?: AbortSignal
    ): Promise<TaskListResponse> {
      const query = buildQuery({
        status: params.status || undefined,
        limit: params.limit,
        offset: params.offset,
      });
      const data = await apiRequest<unknown>(`${DEPARTMENT_TASK_API_PATHS.myTasks}${query}`, {
        method: 'GET',
        requiresAuth: true,
        authRole: staffAuthRole,
        signal,
      });
      return assertTaskListResponse(data);
    },

    async listGrievanceTasks(
      idOrRef: string,
      params: { limit?: number; offset?: number } = {},
      signal?: AbortSignal
    ): Promise<TaskListResponse> {
      const query = buildQuery({ limit: params.limit, offset: params.offset });
      const data = await apiRequest<unknown>(
        `${DEPARTMENT_TASK_API_PATHS.grievanceTasks(idOrRef)}${query}`,
        {
          method: 'GET',
          requiresAuth: true,
          authRole: staffAuthRole,
          signal,
        }
      );
      return assertTaskListResponse(data);
    },

    async createTaskPlan(
      idOrRef: string,
      payload: CreateTaskPlanRequest
    ): Promise<TaskListResponse> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.grievanceTasks(idOrRef), {
        method: 'POST',
        requiresAuth: true,
        authRole: staffAuthRole,
        body: JSON.stringify(payload),
      });
      return assertTaskListResponse(data);
    },

    async addDependency(
      idOrRef: string,
      payload: AddDependencyRequest
    ): Promise<TaskDependencyEdgeOut> {
      return apiRequest<TaskDependencyEdgeOut>(
        DEPARTMENT_TASK_API_PATHS.grievanceDependencies(idOrRef),
        {
          method: 'POST',
          requiresAuth: true,
          authRole: 'SUPERVISOR',
          body: JSON.stringify(payload),
        }
      );
    },

    async suggestTaskPlan(
      idOrRef: string,
      signal?: AbortSignal
    ): Promise<AiTaskPlanSuggestionOut> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.suggestPlan(idOrRef), {
        method: 'POST',
        requiresAuth: true,
        authRole: staffAuthRole,
        signal,
      });
      if (!isObject(data) || !Array.isArray(data.suggested_tasks) || data.persisted !== false) {
        throw invalidResponse('AI task-plan suggestion');
      }
      return data as unknown as AiTaskPlanSuggestionOut;
    },

    async startTask(taskId: string): Promise<DepartmentTaskOut> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.taskStart(taskId), {
        method: 'POST',
        requiresAuth: true,
        authRole: staffAuthRole,
      });
      return assertTaskOut(data);
    },

    async recordProgress(
      taskId: string,
      payload: RecordProgressRequest
    ): Promise<DepartmentTaskOut> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.taskProgress(taskId), {
        method: 'POST',
        requiresAuth: true,
        authRole: staffAuthRole,
        body: JSON.stringify(payload),
      });
      return assertTaskOut(data);
    },

    async completeTask(
      taskId: string,
      payload: CompleteTaskRequest = {}
    ): Promise<DepartmentTaskOut> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.taskComplete(taskId), {
        method: 'POST',
        requiresAuth: true,
        authRole: staffAuthRole,
        body: JSON.stringify(payload),
      });
      return assertTaskOut(data);
    },

    async reopenTask(taskId: string, payload: ReopenTaskRequest): Promise<DepartmentTaskOut> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.taskReopen(taskId), {
        method: 'POST',
        requiresAuth: true,
        authRole: 'SUPERVISOR',
        body: JSON.stringify(payload),
      });
      return assertTaskOut(data);
    },

    async cancelTask(taskId: string, payload: CancelTaskRequest): Promise<DepartmentTaskOut> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.taskCancel(taskId), {
        method: 'POST',
        requiresAuth: true,
        authRole: 'SUPERVISOR',
        body: JSON.stringify(payload),
      });
      return assertTaskOut(data);
    },

    /**
     * Special handling for POST /tasks/{id}/transfer:
     * When a hand-off loop is detected, the backend commits the freeze, blocked transfer
     * history row, and OPEN escalation FIRST, then returns HTTP 409 JSON matching
     * TaskTransferAttemptResult. Parse and return that structured result instead of
     * discarding it inside a generic ApiError.
     */
    async transferTask(
      taskId: string,
      payload: TransferTaskRequest
    ): Promise<TaskTransferAttemptResult> {
      if (isDevStaffPreviewActive()) {
        throw new Error('Development visual preview mode uses local sample preview data.');
      }

      const url = `${getApiBaseUrl()}${DEPARTMENT_TASK_API_PATHS.taskTransfer(taskId)}`;
      const send = async (forceRefresh: boolean) => {
        const token = await ensureRoleAuthToken(staffAuthRole, forceRefresh);
        return fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
      };

      let response = await send(false);
      if (response.status === 401) {
        clearRoleAuthToken(staffAuthRole);
        response = await send(true);
      }

      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }

      if (response.ok) {
        return assertTransferAttemptResult(parsed);
      }

      if (response.status === 409 && isTransferAttemptResult(parsed)) {
        return assertTransferAttemptResult(parsed);
      }

      const detail =
        isObject(parsed) && typeof parsed.detail === 'string' && parsed.detail.trim()
          ? parsed.detail
          : `HTTP ${response.status}`;
      throw new ApiError(response.status, detail);
    },

    async listTaskTransfers(
      taskId: string,
      signal?: AbortSignal
    ): Promise<TaskTransferRecordOut[]> {
      const data = await apiRequest<unknown>(DEPARTMENT_TASK_API_PATHS.taskTransfers(taskId), {
        method: 'GET',
        requiresAuth: true,
        authRole: staffAuthRole,
        signal,
      });
      return assertTransferHistoryList(data);
    },

    async listHandoffEscalations(
      params: { status?: 'OPEN' | 'RESOLVED' | ''; limit?: number } = {},
      signal?: AbortSignal
    ): Promise<HandoffEscalationListResponse> {
      const query = buildQuery({
        status: params.status || undefined,
        limit: params.limit,
      });
      const data = await apiRequest<unknown>(
        `${DEPARTMENT_TASK_API_PATHS.handoffEscalations}${query}`,
        {
          method: 'GET',
          requiresAuth: true,
          authRole: 'SUPERVISOR',
          signal,
        }
      );
      return assertEscalationListResponse(data);
    },

    async resolveHandoffEscalation(
      escalationId: string,
      payload: ResolveHandoffDisputeRequest
    ): Promise<DisputeResolutionResponse> {
      const data = await apiRequest<unknown>(
        DEPARTMENT_TASK_API_PATHS.resolveEscalation(escalationId),
        {
          method: 'POST',
          requiresAuth: true,
          authRole: 'SUPERVISOR',
          body: JSON.stringify(payload),
        }
      );
      return assertDisputeResolutionResponse(data);
    },

    async getCitizenProgress(
      idOrRef: string,
      signal?: AbortSignal
    ): Promise<CitizenGrievanceTaskProgressOut> {
      const data = await apiRequest<unknown>(
        DEPARTMENT_TASK_API_PATHS.citizenProgress(idOrRef),
        {
          method: 'GET',
          requiresAuth: true,
          authRole: 'CITIZEN',
          signal,
        }
      );
      return assertCitizenProgressOut(data);
    },
  };
}

/**
 * Narrow, read-only citizen provider exposing ONLY GET /citizen-progress.
 * Prevents citizen pages from referencing staff task mutation helpers.
 */
export function createCitizenTaskProgressProvider(): Pick<
  DepartmentTaskDataProvider,
  'getCitizenProgress'
> {
  return {
    async getCitizenProgress(
      idOrRef: string,
      signal?: AbortSignal
    ): Promise<CitizenGrievanceTaskProgressOut> {
      const data = await apiRequest<unknown>(
        DEPARTMENT_TASK_API_PATHS.citizenProgress(idOrRef),
        {
          method: 'GET',
          requiresAuth: true,
          authRole: 'CITIZEN',
          signal,
        }
      );
      return assertCitizenProgressOut(data);
    },
  };
}
