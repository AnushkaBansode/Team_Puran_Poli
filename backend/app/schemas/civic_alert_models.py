"""Pydantic v2 schemas for Zero-Complaint Civic Alerts (Phase 2 backend engine).

Strictly isolated from existing grievance schemas to avoid merge conflicts.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

AlertLifecycleStatus = Literal[
    "DRAFT",
    "PENDING_APPROVAL",
    "PUBLISHED",
    "RESOLVED",
    "WITHDRAWN",
    "EXPIRED",
]

AlertPublicProgressStatus = Literal[
    "INVESTIGATING",
    "WORK_IN_PROGRESS",
    "RESOLVED",
    "WITHDRAWN",
    "EXPIRED",
]

AdvisoryGenerationSource = Literal[
    "DETERMINISTIC",
    "GEMINI_STRUCTURED",
    "DETERMINISTIC_FALLBACK",
]

EligibilityBasis = Literal[
    "MULTI_CITIZEN_INCIDENT",
    "PUBLIC_INFRASTRUCTURE_CATEGORY",
    "BOTH_MULTI_CITIZEN_AND_CATEGORY",
]

ALLOWED_LIFECYCLE_TRANSITIONS: dict[AlertLifecycleStatus, frozenset[AlertLifecycleStatus]] = {
    "DRAFT": frozenset({"PENDING_APPROVAL", "WITHDRAWN"}),
    "PENDING_APPROVAL": frozenset({"PUBLISHED", "WITHDRAWN"}),
    "PUBLISHED": frozenset({"RESOLVED", "WITHDRAWN", "EXPIRED"}),
    "RESOLVED": frozenset({"WITHDRAWN", "EXPIRED"}),
    "WITHDRAWN": frozenset(),
    "EXPIRED": frozenset(),
}


class CivicIncidentEligibilityResult(BaseModel):
    """Structured eligibility verdict for an Incident without exposing private complaint details."""

    model_config = ConfigDict(extra="forbid")

    incident_id: str
    eligible: bool
    reason_code: str
    reason_summary: str
    eligibility_basis: EligibilityBasis | None = None
    category_id: str | None = None
    category_label: str | None = None
    department_id: str | None = None
    department_name: str | None = None
    broad_location_taluka: str | None = None
    broad_location_locality: str | None = None
    normalized_taluka: str | None = None
    normalized_locality: str | None = None
    linked_grievance_count: int = Field(ge=0)
    distinct_citizen_session_count: int = Field(ge=0)
    unresolved_grievance_count: int = Field(ge=0)
    has_existing_alert: bool = False
    existing_alert_id: str | None = None
    requires_authorized_approval: bool = True


class GeminiAdvisoryDraftPayload(BaseModel):
    """Strict schema validated when optional Gemini advisory drafting is used."""

    model_config = ConfigDict(extra="forbid")

    public_title: str = Field(min_length=5, max_length=160)
    public_summary: str = Field(min_length=15, max_length=450)


class CivicAlertStaffOut(BaseModel):
    """Department-scoped advisory representation for authorized officers/supervisors."""

    model_config = ConfigDict(extra="forbid")

    alert_id: str
    incident_id: str | None
    category_id: str
    category_label: str
    department_id: str
    department_name: str
    broad_location_taluka: str
    broad_location_locality: str
    normalized_taluka: str
    normalized_locality: str
    public_title: str
    public_summary: str
    generation_source: AdvisoryGenerationSource
    lifecycle_status: AlertLifecycleStatus
    public_progress_status: AlertPublicProgressStatus
    physical_repair_verified: bool
    proposed_by_actor_id: str
    approved_by_actor_id: str | None
    approved_at: datetime | None
    published_at: datetime | None
    resolved_at: datetime | None
    withdrawn_at: datetime | None
    withdrawal_reason: str | None
    expires_at: datetime | None
    resolution_public_note: str | None
    affected_citizen_count: int = Field(ge=0)
    created_at: datetime
    updated_at: datetime
    version: int = Field(ge=1)


class PublicProgressUpdateOut(BaseModel):
    """Sanitized public progress milestone (never exposes internal StatusHistory notes)."""

    model_config = ConfigDict(extra="forbid")

    update_id: str
    public_progress_status: AlertPublicProgressStatus
    public_message: str
    physical_repair_verified: bool
    created_at: datetime


class PublicCivicAlertOut(BaseModel):
    """Citizen-facing approved advisory card payload — strictly PII-free."""

    model_config = ConfigDict(extra="forbid")

    alert_id: str
    incident_id: str | None
    public_title: str
    public_summary: str
    broad_location_taluka: str
    broad_location_locality: str
    category_id: str
    category_label: str
    department_id: str
    department_name: str
    public_progress_status: AlertPublicProgressStatus
    is_resolved: bool
    physical_repair_verified: bool
    affected_citizen_count: int = Field(ge=0)
    citizen_already_affected: bool = False
    published_at: datetime | None
    updated_at: datetime
    resolved_at: datetime | None
    expires_at: datetime | None
    can_still_file_individual_grievance: Literal[True] = True


class PublicIncidentProgressOut(BaseModel):
    """Privacy-safe public incident tracking payload — zero PII, zero confidential notes."""

    model_config = ConfigDict(extra="forbid")

    alert_id: str
    incident_id: str | None
    public_title: str
    public_summary: str
    broad_location_taluka: str
    broad_location_locality: str
    category_id: str
    category_label: str
    department_id: str
    department_name: str
    public_progress_status: AlertPublicProgressStatus
    physical_repair_verified: bool
    resolution_public_note: str | None
    affected_citizen_count: int = Field(ge=0)
    citizen_already_affected: bool = False
    verified_updates: list[PublicProgressUpdateOut]
    published_at: datetime | None
    updated_at: datetime
    resolved_at: datetime | None
    expires_at: datetime | None
    can_still_file_individual_grievance: Literal[True] = True


class AffectedCitizenRegistrationOut(BaseModel):
    """Idempotent result of registering an authenticated citizen as affected."""

    model_config = ConfigDict(extra="forbid")

    alert_id: str
    incident_id: str | None
    registered: bool
    already_registered: bool
    affected_citizen_count: int = Field(ge=0)
    grievance_created: Literal[False] = False
    sla_modified: Literal[False] = False
    message: str


class LocalitySubscriptionOut(BaseModel):
    """Citizen's own explicit locality subscription entry."""

    model_config = ConfigDict(extra="forbid")

    subscription_id: str
    broad_location_taluka: str
    broad_location_locality: str
    normalized_taluka: str
    normalized_locality: str
    is_active: bool
    created_at: datetime
    updated_at: datetime


class LocalityMatchResult(BaseModel):
    """Conservative locality match evaluation verdict."""

    model_config = ConfigDict(extra="forbid")

    matched: bool
    match_type: Literal["EXACT_NORMALIZED", "VERIFIED_ALIAS", "NO_MATCH", "INVALID_LOCATION"]
    normalized_taluka: str | None = None
    normalized_locality: str | None = None
    reason: str
