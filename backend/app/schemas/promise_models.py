"""Pydantic schemas for Civic Promise Tracker (API, Gemini structured output, and monitoring)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, field_validator

from app.services.input_security_service import SecurityWarningOut


def _serialize_utc_iso(value: datetime) -> str:
    """Serialize any UTC/naive-UTC datetime with explicit 'Z' suffix so clients never parse as local time."""
    if value.tzinfo is None:
        utc_val = value.replace(tzinfo=timezone.utc)
    else:
        utc_val = value.astimezone(timezone.utc)
    return utc_val.isoformat().replace("+00:00", "Z")


# Guarantees timezone-aware UTC ISO-8601 output even on SQLite (which returns naive datetimes).
UtcDateTime = Annotated[datetime, PlainSerializer(_serialize_utc_iso, return_type=str)]

PromiseStoredStatus = Literal["PENDING", "FULFILLED", "CANCELLED"]
PromiseDisplayStatus = Literal[
    "PENDING",
    "APPROACHING_DEADLINE",
    "OVERDUE",
    "FULFILLED",
    "CANCELLED",
]
PromiseSourceMethod = Literal["GEMINI_EXTRACTED", "DETERMINISTIC_FALLBACK", "MANUAL"]
PromiseEventType = Literal[
    "CONFIRMED",
    "DEADLINE_REVISED",
    "FULFILLED",
    "CANCELLED",
    "ALERT_APPROACHING",
    "ALERT_OVERDUE",
]
CandidateKind = Literal["ACTIONABLE", "VAGUE"]

REPEATED_REVISION_THRESHOLD = 2
PROMISE_APPROACHING_WINDOW_HOURS = 24.0


# ---------------------------------------------------------------------------
# Gemini Structured Output Schemas (extra="ignore" required by google-genai)
# ---------------------------------------------------------------------------

class GeminiPromiseCandidate(BaseModel):
    """Single commitment extracted by Gemini (never authoritative until validated and confirmed)."""

    model_config = ConfigDict(extra="ignore")

    action_text: str = Field(default="", max_length=400)
    source_quote: str = Field(default="", max_length=500)
    deadline_phrase: str | None = Field(default=None, max_length=160)
    suggested_authority_text: str | None = Field(default=None, max_length=160)
    is_vague: bool = False
    clarification_prompt: str | None = Field(default=None, max_length=300)


class GeminiPromiseExtractionPayload(BaseModel):
    """Container schema for Gemini structured promise extraction."""

    model_config = ConfigDict(extra="ignore")

    candidates: list[GeminiPromiseCandidate] = Field(default_factory=list, max_length=12)


# ---------------------------------------------------------------------------
# Extraction API Schemas
# ---------------------------------------------------------------------------

class ExtractPromisesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    response_text: str = Field(min_length=5, max_length=4000)
    language_hint: Literal["en", "hi", "mr"] | None = None
    reference_timestamp: datetime | None = None

    @field_validator("response_text")
    @classmethod
    def _strip_response_text(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("response_text must be at least 5 characters.")
        return cleaned


class ExtractedPromiseCandidateOut(BaseModel):
    """Validated advisory candidate ready for officer review before official confirmation."""

    temp_id: str
    kind: CandidateKind
    action_text: str
    source_quote: str
    deadline_phrase: str | None = None
    proposed_due_at: UtcDateTime | None = None
    proposed_due_at_ist: str | None = None
    deadline_interpretation: str | None = None
    responsible_authority: str
    department_id: str | None = None
    assigned_staff_id: str | None = None
    needs_clarification: bool = False
    clarification_prompt: str | None = None
    validation_flags: list[str] = Field(default_factory=list)


class RejectedCandidateSummary(BaseModel):
    """Safe diagnostic note explaining why an ungrounded AI suggestion was rejected."""

    reason_code: str
    summary: str


class ExtractPromisesResponse(BaseModel):
    grievance_id: str
    public_reference: str
    extraction_source: Literal["GEMINI_EXTRACTED", "DETERMINISTIC_FALLBACK"]
    ai_available: bool
    fallback_reason: str | None = None
    privacy_mode_local_only: bool = False
    reference_timestamp: UtcDateTime
    timezone_used: str = "Asia/Kolkata"
    candidates: list[ExtractedPromiseCandidateOut] = Field(default_factory=list)
    rejected_count: int = 0
    rejected_items: list[RejectedCandidateSummary] = Field(default_factory=list)
    security_warnings: list[SecurityWarningOut] = Field(default_factory=list)
    advisory_notice: str = (
        "Extracted commitments are advisory drafts only and become official solely after "
        "explicit confirmation by an authorized officer."
    )


# ---------------------------------------------------------------------------
# Confirmation & Mutation API Schemas
# ---------------------------------------------------------------------------

class ConfirmPromiseItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action_text: str = Field(min_length=5, max_length=500)
    source_quote: str = Field(min_length=3, max_length=600)
    deadline_phrase: str | None = Field(default=None, max_length=160)
    due_at: datetime
    responsible_authority: str | None = Field(default=None, max_length=160)
    assigned_staff_id: str | None = Field(default=None, max_length=36)
    source_method: PromiseSourceMethod = "GEMINI_EXTRACTED"
    source_status_history_id: str | None = Field(default=None, max_length=36)

    @field_validator("action_text", "source_quote")
    @classmethod
    def _clean_required(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if len(cleaned) < 3:
            raise ValueError("Field cannot be blank or whitespace only.")
        return cleaned


class ConfirmPromisesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[ConfirmPromiseItem] = Field(min_length=1, max_length=10)
    reference_timestamp: datetime | None = None
    extraction_batch_id: str | None = Field(default=None, max_length=36)
    officer_confirmed: bool = True


class RevisePromiseDeadlineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    new_due_at: datetime
    reason: str = Field(min_length=10, max_length=1000)
    expected_version: int | None = Field(default=None, ge=1)

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 10:
            raise ValueError("Revision reason must be at least 10 characters.")
        return cleaned


class FulfillPromiseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    completion_note: str = Field(min_length=5, max_length=1500)
    evidence_reference: str | None = Field(default=None, max_length=500)
    expected_version: int | None = Field(default=None, ge=1)

    @field_validator("completion_note")
    @classmethod
    def _clean_note(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Completion note must be at least 5 characters.")
        return cleaned

    @field_validator("evidence_reference")
    @classmethod
    def _clean_evidence(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class CancelPromiseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=10, max_length=1000)
    expected_version: int | None = Field(default=None, ge=1)

    @field_validator("reason")
    @classmethod
    def _clean_cancel_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 10:
            raise ValueError("Cancellation reason must be at least 10 characters.")
        return cleaned


# ---------------------------------------------------------------------------
# Read / Accountability Output Schemas
# ---------------------------------------------------------------------------

class PromiseEventOut(BaseModel):
    event_id: str
    promise_id: str
    grievance_id: str
    event_type: str
    previous_status: str | None = None
    new_status: str
    previous_due_at: UtcDateTime | None = None
    new_due_at: UtcDateTime | None = None
    reason: str
    evidence_reference: str | None = None
    evidence_verified: bool = False
    actor_type: str
    actor_id: str
    created_at: UtcDateTime


class PromiseIntelligenceIndicators(BaseModel):
    """Deterministic explainable accountability indicators (zero arbitrary risk scores)."""

    overdue_within_grievance_sla: bool = False
    original_deadline_missed: bool = False
    original_missed_despite_revision: bool = False
    repeated_revisions: bool = False
    repeated_revision_threshold: int = REPEATED_REVISION_THRESHOLD
    hours_remaining: float | None = None
    grievance_due_at: UtcDateTime | None = None
    grievance_original_due_at: UtcDateTime | None = None
    grievance_status: str
    grievance_within_sla: bool = False
    explanation: list[str] = Field(default_factory=list)


class CivicPromiseOut(BaseModel):
    promise_id: str
    grievance_id: str
    public_reference: str
    department_id: str | None = None
    department_name: str
    action_text: str
    source_quote: str
    deadline_phrase: str | None = None
    responsible_authority: str
    assigned_staff_id: str | None = None
    status: PromiseStoredStatus
    display_status: PromiseDisplayStatus
    original_due_at: UtcDateTime
    due_at: UtcDateTime
    revision_count: int
    source_method: str
    reference_timestamp: UtcDateTime | None = None
    confirmed_by: str
    confirmed_at: UtcDateTime
    fulfilled_at: UtcDateTime | None = None
    fulfilled_by: str | None = None
    completion_note: str | None = None
    evidence_reference: str | None = None
    evidence_reference_note: str | None = None
    cancelled_at: UtcDateTime | None = None
    cancelled_by: str | None = None
    cancellation_reason: str | None = None
    first_overdue_at: UtcDateTime | None = None
    policy_version_number: int
    version: int
    created_at: UtcDateTime
    updated_at: UtcDateTime
    indicators: PromiseIntelligenceIndicators
    events: list[PromiseEventOut] = Field(default_factory=list)


class GrievancePromisesListResponse(BaseModel):
    grievance_id: str
    public_reference: str
    grievance_status: str
    grievance_due_at: UtcDateTime | None = None
    grievance_original_due_at: UtcDateTime | None = None
    grievance_within_sla: bool = False
    total_confirmed: int
    promises: list[CivicPromiseOut] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Monitoring & Governance Statistics Schemas
# ---------------------------------------------------------------------------

class PromiseMetricDefinitions(BaseModel):
    """Explicit formulas and denominators for governance statistics transparency."""

    fulfilment_rate_formula: str = "fulfilled / (total_confirmed - cancelled) * 100"
    original_deadline_compliance_formula: str = (
        "original_on_time_count / (fulfilled + overdue_open + cancelled_after_miss) * 100 "
        "where missed original deadlines are never hidden by revisions or cancellations"
    )
    current_deadline_compliance_formula: str = (
        "current_on_time_count / (fulfilled + overdue_open) * 100"
    )
    repeated_revision_threshold: int = REPEATED_REVISION_THRESHOLD
    approaching_window_hours: float = PROMISE_APPROACHING_WINDOW_HOURS


class PromiseStatsSummaryOut(BaseModel):
    total_confirmed: int = 0
    pending_count: int = 0
    approaching_count: int = 0
    overdue_count: int = 0
    fulfilled_count: int = 0
    revised_count: int = 0
    repeated_revision_count: int = 0
    cancelled_count: int = 0
    original_deadline_missed_count: int = 0
    original_missed_despite_revision_count: int = 0
    overdue_within_grievance_sla_count: int = 0
    fulfilment_rate_pct: float | None = None
    original_deadline_compliance_pct: float | None = None
    current_deadline_compliance_pct: float | None = None
    fulfilment_denominator: int = 0
    original_compliance_denominator: int = 0
    current_compliance_denominator: int = 0


class DepartmentPromiseBreakdownOut(BaseModel):
    department_id: str
    department_name: str
    stats: PromiseStatsSummaryOut


class PromiseMonitoringResponse(BaseModel):
    scope: Literal["department", "district"]
    department_id: str | None = None
    generated_at: UtcDateTime
    stats: PromiseStatsSummaryOut
    definitions: PromiseMetricDefinitions = Field(default_factory=PromiseMetricDefinitions)
    department_breakdown: list[DepartmentPromiseBreakdownOut] = Field(default_factory=list)
    attention_queue: list[CivicPromiseOut] = Field(default_factory=list)
    has_more_queue: bool = False


class PromiseSweepSummaryOut(BaseModel):
    scanned_count: int = 0
    approaching_alerts_created: int = 0
    overdue_alerts_created: int = 0
    skipped_already_alerted: int = 0
    errors_count: int = 0
    delivery_mode: Literal["SIMULATED_ONLY"] = "SIMULATED_ONLY"
    completed_at: UtcDateTime
