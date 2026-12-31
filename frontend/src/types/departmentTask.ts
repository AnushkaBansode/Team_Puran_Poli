/**
 * TypeScript contracts for Extension 03: Department Dependencies & Hand-off Loops.
 *
 * Strictly mirrors Phase 3 FastAPI Pydantic schemas in:
 * - backend/app/schemas/department_task_models.py
 * - backend/app/schemas/department_task_api_models.py
 * - backend/app/api/department_task_routes.py
 */

import type { ActorType } from './grievance';

export const DEPARTMENT_TASK_API_PATHS = {
  myTasks: '/api/department-tasks/my-tasks',
  grievanceTasks: (idOrRef: string) =>
    `/api/department-tasks/grievances/${encodeURIComponent(idOrRef)}/tasks`,
  grievanceDependencies: (idOrRef: string) =>
    `/api/department-tasks/grievances/${encodeURIComponent(idOrRef)}/dependencies`,
  suggestPlan: (idOrRef: string) =>
    `/api/department-tasks/grievances/${encodeURIComponent(idOrRef)}/suggest-plan`,
  citizenProgress: (idOrRef: string) =>
    `/api/department-tasks/grievances/${encodeURIComponent(idOrRef)}/citizen-progress`,
  taskStart: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/start`,
  taskProgress: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/progress`,
  taskComplete: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/complete`,
  taskReopen: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/reopen`,
  taskCancel: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/cancel`,
  taskTransfer: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/transfer`,
  taskTransfers: (taskId: string) =>
    `/api/department-tasks/tasks/${encodeURIComponent(taskId)}/transfers`,
  handoffEscalations: '/api/department-tasks/handoff-escalations',
  resolveEscalation: (escalationId: string) =>
    `/api/department-tasks/handoff-escalations/${encodeURIComponent(escalationId)}/resolve`,
} as const;

export type StoredTaskStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'ON_HOLD_DISPUTE'
  | 'CANCELLED';

export type EffectiveTaskStatus =
  | 'READY'
  | 'BLOCKED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'ON_HOLD_DISPUTE'
  | 'CANCELLED';

export type TransferOutcome =
  | 'TRANSFERRED'
  | 'BLOCKED_LOOP_DETECTED'
  | 'RESOLVED_BY_SENIOR_OFFICER';

export type ProgressMilestoneType =
  | 'SITE_INSPECTION_RECORDED'
  | 'WORK_ORDER_ISSUED'
  | 'MATERIAL_DEPLOYED'
  | 'REPAIR_PROGRESS_LOGGED'
  | 'FIELD_VERIFICATION_RECORDED'
  | 'TESTING_COMPLETED';

export type DisputeResolutionDecision =
  | 'REASSIGN_AND_UNFREEZE'
  | 'CONFIRM_CURRENT_OWNER'
  | 'CANCEL_TASK';

export interface TaskPlanItemInput {
  client_key: string;
  title: string;
  description?: string;
  department_id: string;
  owner_staff_id?: string | null;
  deadline_at?: string | null;
  is_required?: boolean;
  prerequisite_keys?: string[];
}

export interface CreateTaskPlanRequest {
  plan_namespace?: string | null;
  tasks: TaskPlanItemInput[];
}

export interface AddDependencyRequest {
  prerequisite_task_id: string;
  dependent_task_id: string;
}

export interface RecordProgressRequest {
  milestone_type: ProgressMilestoneType;
  evidence_summary: string;
  independently_verified?: boolean;
}

export interface CompleteTaskRequest {
  completion_note?: string | null;
}

export interface ReopenTaskRequest {
  reason: string;
}

export interface CancelTaskRequest {
  reason: string;
}

export interface TransferTaskRequest {
  to_department_id: string;
  to_owner_staff_id?: string | null;
  reason: string;
}

export interface ResolveHandoffDisputeRequest {
  decision: DisputeResolutionDecision;
  winning_department_id?: string | null;
  winning_owner_staff_id?: string | null;
  reason: string;
}

export interface DepartmentTaskOut {
  task_id: string;
  grievance_id: string;
  plan_key: string | null;
  title: string;
  description: string;
  department_id: string;
  owner_staff_id: string | null;
  deadline_at: string | null;
  stored_status: StoredTaskStatus;
  effective_status: EffectiveTaskStatus;
  is_required: boolean;
  cancellation_approved_by_admin: boolean;
  progress_epoch: number;
  work_evidence_count: number;
  latest_milestone_type: string | null;
  latest_evidence_summary: string | null;
  latest_evidence_verified: boolean;
  handoff_frozen: boolean;
  prerequisite_task_ids: string[];
  unmet_prerequisite_ids: string[];
  dependent_task_ids: string[];
  completed_at: string | null;
  created_by_actor_id: string;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface TaskDependencyEdgeOut {
  id: string;
  grievance_id: string;
  prerequisite_task_id: string;
  dependent_task_id: string;
  created_by_actor_id: string;
  created_at: string;
}

export interface TaskTransferRecordOut {
  transfer_id: string;
  task_id: string;
  grievance_id: string;
  seq_num: number;
  from_department_id: string;
  to_department_id: string;
  from_owner_staff_id: string | null;
  to_owner_staff_id: string | null;
  reason: string;
  progress_epoch_at_transfer: number;
  outcome: TransferOutcome;
  actor_type: string;
  actor_id: string;
  created_at: string;
}

export interface HandoffEscalationOut {
  escalation_id: string;
  task_id: string;
  grievance_id: string;
  cycle_path: string[];
  progress_epoch_at_loop: number;
  status: 'OPEN' | 'RESOLVED';
  assigned_senior_actor_id: string | null;
  assignment_pending: boolean;
  resolution_decision: DisputeResolutionDecision | null;
  resolution_department_id: string | null;
  resolution_owner_staff_id: string | null;
  resolution_reason: string | null;
  resolved_by_actor_id: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface TaskTransferAttemptResult {
  transferred: boolean;
  loop_detected: boolean;
  already_frozen: boolean;
  task: DepartmentTaskOut;
  transfer_record: TaskTransferRecordOut | null;
  escalation: HandoffEscalationOut | null;
  message: string;
}

export interface TaskListResponse {
  grievance_id: string | null;
  items: DepartmentTaskOut[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface HandoffEscalationDetailOut {
  escalation: HandoffEscalationOut;
  task_title: string;
  current_department_id: string;
  handoff_frozen: boolean;
  transfer_history: TaskTransferRecordOut[];
}

export interface HandoffEscalationListResponse {
  items: HandoffEscalationDetailOut[];
  total: number;
}

export interface DisputeResolutionResponse {
  task: DepartmentTaskOut;
  escalation: HandoffEscalationOut;
  resolution_transfer: TaskTransferRecordOut;
}

/** Strictly public-safe view returned to owning citizen sessions only. */
export interface CitizenTaskProgressItem {
  department_name: string;
  title: string;
  public_status: EffectiveTaskStatus;
  is_required: boolean;
  updated_at: string;
}

export interface CitizenGrievanceTaskProgressOut {
  public_reference: string;
  has_linked_tasks: boolean;
  total_task_count: number;
  completed_task_count: number;
  items: CitizenTaskProgressItem[];
}

export interface AiSuggestedTaskItem {
  client_key: string;
  title: string;
  description: string;
  department_id: string;
  prerequisite_keys: string[];
  is_required: boolean;
}

export interface AiTaskPlanSuggestionOut {
  grievance_id: string;
  source: 'GEMINI_VALIDATED' | 'DETERMINISTIC_FALLBACK';
  advisory_only: true;
  requires_authorized_approval: true;
  persisted: false;
  suggested_tasks: AiSuggestedTaskItem[];
  rejected_reason?: string | null;
}

export interface DepartmentOption {
  department_id: string;
  department_name: string;
}

export interface StaffOwnerOption {
  staff_id: string;
  full_name: string;
  department_id: string;
  username?: string;
}

/** UI presentation permissions; backend remains strictly authoritative. */
export interface TaskActorCapabilities {
  actorType: ActorType;
  departmentId: string | null;
  isDistrictAdmin: boolean;
  canCreatePlan: boolean;
  canManageCrossDepartment: boolean;
  canStartTask: boolean;
  canRecordProgress: boolean;
  canCompleteTask: boolean;
  canTransferTask: boolean;
  canReopenOrCancel: boolean;
  canResolveEscalations: boolean;
}

export type AsyncLoadState = 'idle' | 'loading' | 'ready' | 'empty' | 'forbidden' | 'error';

export interface ListMyTasksParams {
  status?: StoredTaskStatus | '';
  limit?: number;
  offset?: number;
}

export interface DepartmentTaskDataProvider {
  listMyTasks(params?: ListMyTasksParams, signal?: AbortSignal): Promise<TaskListResponse>;
  listGrievanceTasks(
    idOrRef: string,
    params?: { limit?: number; offset?: number },
    signal?: AbortSignal
  ): Promise<TaskListResponse>;
  createTaskPlan(idOrRef: string, payload: CreateTaskPlanRequest): Promise<TaskListResponse>;
  addDependency(idOrRef: string, payload: AddDependencyRequest): Promise<TaskDependencyEdgeOut>;
  suggestTaskPlan(idOrRef: string, signal?: AbortSignal): Promise<AiTaskPlanSuggestionOut>;
  startTask(taskId: string): Promise<DepartmentTaskOut>;
  recordProgress(taskId: string, payload: RecordProgressRequest): Promise<DepartmentTaskOut>;
  completeTask(taskId: string, payload?: CompleteTaskRequest): Promise<DepartmentTaskOut>;
  reopenTask(taskId: string, payload: ReopenTaskRequest): Promise<DepartmentTaskOut>;
  cancelTask(taskId: string, payload: CancelTaskRequest): Promise<DepartmentTaskOut>;
  transferTask(taskId: string, payload: TransferTaskRequest): Promise<TaskTransferAttemptResult>;
  listTaskTransfers(taskId: string, signal?: AbortSignal): Promise<TaskTransferRecordOut[]>;
  listHandoffEscalations(
    params?: { status?: 'OPEN' | 'RESOLVED' | ''; limit?: number },
    signal?: AbortSignal
  ): Promise<HandoffEscalationListResponse>;
  resolveHandoffEscalation(
    escalationId: string,
    payload: ResolveHandoffDisputeRequest
  ): Promise<DisputeResolutionResponse>;
  getCitizenProgress(
    idOrRef: string,
    signal?: AbortSignal
  ): Promise<CitizenGrievanceTaskProgressOut>;
}
