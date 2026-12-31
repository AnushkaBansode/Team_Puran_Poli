"""Pydantic v2 API request & response schemas for Extension 03 (/api/department-tasks).

Strict ``extra="forbid"`` on all mutating payloads blocks spoofed actor identities.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.department_task_models import (
    DepartmentTaskOut,
    DisputeResolutionDecision,
    EffectiveTaskStatus,
    HandoffEscalationOut,
    ProgressMilestoneType,
    TaskPlanItemInput,
    TaskTransferRecordOut,
)


class CreateTaskPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_namespace: str | None = Field(default=None, max_length=40)
    tasks: list[TaskPlanItemInput] = Field(min_length=1, max_length=25)


class AddDependencyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prerequisite_task_id: str = Field(min_length=2, max_length=64)
    dependent_task_id: str = Field(min_length=2, max_length=64)


class RecordProgressRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    milestone_type: ProgressMilestoneType
    evidence_summary: str = Field(min_length=10, max_length=500)
    independently_verified: bool = False


class CompleteTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    completion_note: str | None = Field(default=None, max_length=500)


class ReopenTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=5, max_length=400)


class CancelTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=5, max_length=400)


class TransferTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    to_department_id: str = Field(min_length=1, max_length=16)
    to_owner_staff_id: str | None = Field(default=None, max_length=36)
    reason: str = Field(min_length=5, max_length=400)


class ResolveHandoffDisputeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: DisputeResolutionDecision
    winning_department_id: str | None = Field(default=None, max_length=16)
    winning_owner_staff_id: str | None = Field(default=None, max_length=36)
    reason: str = Field(min_length=5, max_length=400)


class TaskListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    grievance_id: str | None = None
    items: list[DepartmentTaskOut]
    total: int = Field(ge=0)
    limit: int = Field(ge=1, le=100)
    offset: int = Field(ge=0)
    has_more: bool


class HandoffEscalationDetailOut(BaseModel):
    """Escalation detail including immutable transfer history for senior-officer review."""

    model_config = ConfigDict(extra="forbid")

    escalation: HandoffEscalationOut
    task_title: str
    current_department_id: str
    handoff_frozen: bool
    transfer_history: list[TaskTransferRecordOut]


class HandoffEscalationListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[HandoffEscalationDetailOut]
    total: int = Field(ge=0)


class DisputeResolutionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task: DepartmentTaskOut
    escalation: HandoffEscalationOut
    resolution_transfer: TaskTransferRecordOut


class CitizenTaskProgressItem(BaseModel):
    """Privacy-safe citizen task view: NO internal disputes, notes, staff IDs, or AI logs."""

    model_config = ConfigDict(extra="forbid")

    department_name: str
    title: str
    public_status: EffectiveTaskStatus
    is_required: bool
    updated_at: datetime


class CitizenGrievanceTaskProgressOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    public_reference: str
    has_linked_tasks: bool
    total_task_count: int = Field(ge=0)
    completed_task_count: int = Field(ge=0)
    items: list[CitizenTaskProgressItem]


class AiSuggestedTaskItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_key: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=3, max_length=200)
    description: str = Field(default="", max_length=500)
    department_id: str = Field(min_length=1, max_length=16)
    prerequisite_keys: list[str] = Field(default_factory=list)
    is_required: bool = True


class AiTaskPlanGeminiPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tasks: list[AiSuggestedTaskItem] = Field(min_length=1, max_length=10)


class AiTaskPlanSuggestionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    grievance_id: str
    source: Literal["GEMINI_VALIDATED", "DETERMINISTIC_FALLBACK"]
    advisory_only: Literal[True] = True
    requires_authorized_approval: Literal[True] = True
    persisted: Literal[False] = False
    suggested_tasks: list[AiSuggestedTaskItem]
    rejected_reason: str | None = None
