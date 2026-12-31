"""Pydantic v2 API request & response envelopes for Zero-Complaint Civic Alerts (Phase 3).

Strict ``extra="forbid"`` on all mutating requests blocks client-supplied identity
fields (e.g. ``citizen_id``, ``session_id``, ``actor_id``, ``approved_by``).
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.civic_alert_models import (
    AlertLifecycleStatus,
    AlertPublicProgressStatus,
    CivicAlertStaffOut,
    CivicIncidentEligibilityResult,
    LocalitySubscriptionOut,
    PublicCivicAlertOut,
)


class LocalitySubscriptionCreateRequest(BaseModel):
    """Explicit citizen locality subscription input — never requires GPS."""

    model_config = ConfigDict(extra="forbid")

    taluka: str = Field(min_length=2, max_length=80)
    locality: str = Field(min_length=2, max_length=120)


class PublicAlertListResponse(BaseModel):
    """Bounded, paginated citizen advisory list envelope."""

    model_config = ConfigDict(extra="forbid")

    items: list[PublicCivicAlertOut]
    total: int = Field(ge=0)
    limit: int = Field(ge=1, le=50)
    offset: int = Field(ge=0)
    has_more: bool
    subscription_required: bool
    advisory_notice: str = (
        "Only verified, approved advisories for your subscribed locality are shown. "
        "You retain the right to submit an individual grievance at any time."
    )


class DraftCivicAlertRequest(BaseModel):
    """Authorized staff request to draft a public advisory for an eligible incident."""

    model_config = ConfigDict(extra="forbid")

    incident_id: str = Field(min_length=2, max_length=64)
    public_title: str | None = Field(default=None, min_length=5, max_length=180)
    public_summary: str | None = Field(default=None, min_length=15, max_length=450)
    submit_for_approval: bool = True
    expires_at: datetime | None = None
    use_ai_draft: bool = False


class ApproveCivicAlertRequest(BaseModel):
    """Authorized supervisor approval & publication payload."""

    model_config = ConfigDict(extra="forbid")

    public_title: str | None = Field(default=None, min_length=5, max_length=180)
    public_summary: str | None = Field(default=None, min_length=15, max_length=450)
    expires_at: datetime | None = None


class UpdateCivicAlertProgressRequest(BaseModel):
    """Authorized staff verified public progress update payload."""

    model_config = ConfigDict(extra="forbid")

    public_progress_status: Literal["INVESTIGATING", "WORK_IN_PROGRESS", "RESOLVED"]
    public_message: str = Field(min_length=5, max_length=400)
    physical_repair_verified: bool = False


class WithdrawCivicAlertRequest(BaseModel):
    """Authorized supervisor withdrawal payload."""

    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=5, max_length=300)


class AffectedRegistrationRequest(BaseModel):
    """Optional empty body for POST /affected; strictly forbids client-supplied identities."""

    model_config = ConfigDict(extra="forbid")


class EligibleIncidentListResponse(BaseModel):
    """Department-scoped eligible incident candidates for authorized staff."""

    model_config = ConfigDict(extra="forbid")

    items: list[CivicIncidentEligibilityResult]
    total: int = Field(ge=0)


class StaffAlertListResponse(BaseModel):
    """Paginated staff review & oversight queue for civic advisories."""

    model_config = ConfigDict(extra="forbid")

    items: list[CivicAlertStaffOut]
    total: int = Field(ge=0)
    limit: int = Field(ge=1, le=100)
    offset: int = Field(ge=0)
    has_more: bool
    department_scope: str | None = None


class SubscriptionListResponse(BaseModel):
    """Citizen's own active locality subscriptions."""

    model_config = ConfigDict(extra="forbid")

    items: list[LocalitySubscriptionOut]
    total: int = Field(ge=0)


class DraftAlertResponse(BaseModel):
    """Draft creation outcome indicating whether a new draft or existing alert was returned."""

    model_config = ConfigDict(extra="forbid")

    alert: CivicAlertStaffOut
    created: bool
