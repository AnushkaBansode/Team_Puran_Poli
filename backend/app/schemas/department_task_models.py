"""Pydantic v2 schemas for Extension 03: Department Dependencies & Hand-off Loops."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

StoredTaskStatus = Literal[
    "PENDING",
    "IN_PROGRESS",
    "COMPLETED",
    "ON_HOLD_DISPUTE",
    "CANCELLED",
]

EffectiveTaskStatus = Literal[
    "READY",
    "BLOCKED",
    "IN_PROGRESS",
    "COMPLETED",
    "ON_HOLD_DISPUTE",
    "CANCELLED",
]

TransferOutcome = Literal[
    "TRANSFERRED",
    "BLOCKED_LOOP_DETECTED",
    "RESOLVED_BY_SENIOR_OFFICER",
]

ProgressMilestoneType = Literal[
    "SITE_INSPECTION_RECORDED",
    "WORK_ORDER_ISSUED",
    "MATERIAL_DEPLOYED",
    "REPAIR_PROGRESS_LOGGED",
    "FIELD_VERIFICATION_RECORDED",
    "TESTING_COMPLETED",
]

DisputeResolutionDecision = Literal[
    "REASSIGN_AND_UNFREEZE",
    "CONFIRM_CURRENT_OWNER",
    "CANCEL_TASK",
]


class TaskPlanItemInput(BaseModel):
    """Input definition for one task within an atomic task plan."""

    model_config = ConfigDict(extra="forbid")

    client_key: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=3, max_length=200)
    description: str = Field(default="", max_length=1000)
    department_id: str = Field(min_length=1, max_length=16)
    owner_staff_id: str | None = Field(default=None, max_length=36)
    deadline_at: datetime | None = None
    is_required: bool = True
    prerequisite_keys: list[str] = Field(default_factory=list)


class DepartmentTaskOut(BaseModel):
    """Server-authoritative task view including derived READY/BLOCKED state."""

    model_config = ConfigDict(extra="forbid")

    task_id: str
    grievance_id: str
    plan_key: str | None
    title: str
    description: str
    department_id: str
    owner_staff_id: str | None
    deadline_at: datetime | None
    stored_status: StoredTaskStatus
    effective_status: EffectiveTaskStatus
    is_required: bool
    cancellation_approved_by_admin: bool
    progress_epoch: int
    work_evidence_count: int
    latest_milestone_type: str | None
    latest_evidence_summary: str | None
    latest_evidence_verified: bool
    handoff_frozen: bool
    prerequisite_task_ids: list[str]
    unmet_prerequisite_ids: list[str]
    dependent_task_ids: list[str]
    completed_at: datetime | None
    created_by_actor_id: str
    created_at: datetime
    updated_at: datetime
    version: int


class TaskDependencyEdgeOut(BaseModel):
    """Persisted DAG dependency edge."""

    model_config = ConfigDict(extra="forbid")

    id: str
    grievance_id: str
    prerequisite_task_id: str
    dependent_task_id: str
    created_by_actor_id: str
    created_at: datetime


class TaskTransferRecordOut(BaseModel):
    """Immutable transfer history entry."""

    model_config = ConfigDict(extra="forbid")

    transfer_id: str
    task_id: str
    grievance_id: str
    seq_num: int
    from_department_id: str
    to_department_id: str
    from_owner_staff_id: str | None
    to_owner_staff_id: str | None
    reason: str
    progress_epoch_at_transfer: int
    outcome: TransferOutcome
    actor_type: str
    actor_id: str
    created_at: datetime


class HandoffEscalationOut(BaseModel):
    """Ownership-dispute escalation raised on unchanged transfer loop."""

    model_config = ConfigDict(extra="forbid")

    escalation_id: str
    task_id: str
    grievance_id: str
    cycle_path: list[str]
    progress_epoch_at_loop: int
    status: Literal["OPEN", "RESOLVED"]
    assigned_senior_actor_id: str | None
    assignment_pending: bool
    resolution_decision: DisputeResolutionDecision | None
    resolution_department_id: str | None
    resolution_owner_staff_id: str | None
    resolution_reason: str | None
    resolved_by_actor_id: str | None
    resolved_at: datetime | None
    created_at: datetime


class TaskTransferAttemptResult(BaseModel):
    """Returned after committing transfer OR loop-detection freeze+escalation atomically."""

    model_config = ConfigDict(extra="forbid")

    transferred: bool
    loop_detected: bool
    already_frozen: bool
    task: DepartmentTaskOut
    transfer_record: TaskTransferRecordOut | None = None
    escalation: HandoffEscalationOut | None = None
    message: str


class IncompleteRequiredTaskInfo(BaseModel):
    """Details of one required task blocking parent grievance closure."""

    model_config = ConfigDict(extra="forbid")

    task_id: str
    title: str
    department_id: str
    effective_status: EffectiveTaskStatus
    handoff_frozen: bool
    unmet_prerequisite_ids: list[str]


class GrievanceClosureCheckOut(BaseModel):
    """Independent closure-readiness verdict consumed by grievance_service in Phase 3."""

    model_config = ConfigDict(extra="forbid")

    grievance_id: str
    has_linked_tasks: bool
    can_close: bool
    total_task_count: int
    required_task_count: int
    completed_required_count: int
    incomplete_required_tasks: list[IncompleteRequiredTaskInfo]
    reason: str
