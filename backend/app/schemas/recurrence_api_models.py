"""API request/response and Gemini structured-output schemas for Extension 6 (Phase 3).

Strict conventions:
- Gemini response_schema models use ConfigDict(extra="ignore") because Google
  Gemini rejects JSON Schema additionalProperties fields.
- Public API request/response models use ConfigDict(extra="forbid").
- Advisory-only flags are explicit literals so AI output can never imply
  automated dispatch, closure, transfer, or verified causality.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.recurrence_models import (
    CrossCategoryAssociation,
    EvidenceQuality,
    ExcludedRecordsSummary,
    GeoCoordinates,
    HotspotEvidenceSummary,
    IncidentEpisode,
    RecurrenceStatus,
    RecurrenceStrengthIndicator,
    RecurringHotspotResult,
)


AnalysisStatus = Literal["AI_GENERATED", "DEGRADED_FALLBACK"]
AnalysisSource = Literal["GEMINI_STRUCTURED", "DETERMINISTIC_FALLBACK"]


# ---------------------------------------------------------------------------
# Gemini Structured Output Schemas (extra="ignore" required by google-genai)
# ---------------------------------------------------------------------------

class GeminiRootCauseHypothesis(BaseModel):
    """Single advisory root-cause hypothesis returned by Gemini."""

    model_config = ConfigDict(extra="ignore")

    hypothesis: str = Field(min_length=5, max_length=600)
    supporting_grievance_refs: list[str] = Field(default_factory=list, max_length=25)
    uncertainty_note: str = Field(default="", max_length=400)


class GeminiRootCausePayload(BaseModel):
    """Structured JSON schema validated from Gemini response_schema output."""

    model_config = ConfigDict(extra="ignore")

    observed_recurring_pattern: str = Field(min_length=5, max_length=800)
    possible_root_causes: list[GeminiRootCauseHypothesis] = Field(default_factory=list, max_length=5)
    recommended_preventive_inspection: str = Field(min_length=5, max_length=800)
    relevant_department_ids: list[str] = Field(default_factory=list, max_length=10)
    uncertainty_explanation: str = Field(min_length=5, max_length=800)
    verification_items: list[str] = Field(default_factory=list, max_length=8)


# ---------------------------------------------------------------------------
# Protected Backend API Schemas
# ---------------------------------------------------------------------------

class HotspotSummaryOut(BaseModel):
    """Compact summary record returned by GET /api/recurrence/hotspots."""

    model_config = ConfigDict(extra="forbid")

    hotspot_id: str
    display_taluka: str
    display_locality: str
    normalized_taluka: str
    normalized_locality: str
    coordinates: GeoCoordinates | None = None
    primary_category_id: str
    primary_category_label: str
    related_categories: list[str] = Field(default_factory=list)
    departments_involved: list[str] = Field(default_factory=list)
    total_grievance_count: int = Field(ge=1)
    distinct_incident_count: int = Field(ge=1)
    same_incident_duplicate_count: int = Field(ge=0)
    previous_resolution_count: int = Field(ge=0)
    post_resolution_recurrence_count: int = Field(ge=0)
    reopened_grievance_count: int = Field(ge=0)
    negative_feedback_count: int = Field(ge=0)
    median_return_days: float | None = None
    first_incident_date: datetime
    most_recent_incident_date: datetime
    recurrence_status: RecurrenceStatus
    is_recurring_hotspot: bool
    recurrence_strength_indicator: RecurrenceStrengthIndicator
    evidence_quality: EvidenceQuality
    explanation: str
    data_origins: list[str] = Field(default_factory=list)
    supporting_grievance_refs: list[str] = Field(default_factory=list)
    supporting_incident_refs: list[str] = Field(default_factory=list)
    uncertainty_flags: list[str] = Field(default_factory=list)
    has_cross_category_associations: bool = False
    requires_authorized_human_review: Literal[True] = True


class HotspotListResponse(BaseModel):
    """Paginated response envelope for GET /api/recurrence/hotspots."""

    model_config = ConfigDict(extra="forbid")

    as_of: datetime
    lookback_days: int | None
    department_scope: str | None = None
    total_records_evaluated: int = 0
    live_records_evaluated: int = 0
    historical_records_evaluated: int = 0
    excluded_summary: ExcludedRecordsSummary
    total_matching: int = 0
    recurring_count: int = 0
    single_incident_cluster_count: int = 0
    limit: int
    offset: int
    has_more: bool
    items: list[HotspotSummaryOut] = Field(default_factory=list)
    parameters_used: dict[str, object] = Field(default_factory=dict)
    advisory_notice: str


class HotspotDetailResponse(BaseModel):
    """Full chronological evidence payload for GET /api/recurrence/hotspots/{hotspot_id}."""

    model_config = ConfigDict(extra="forbid")

    as_of: datetime
    department_scope: str | None = None
    hotspot: RecurringHotspotResult
    advisory_only: Literal[True] = True
    requires_authorized_officer_review: Literal[True] = True
    automated_actions_taken: Literal[False] = False


class HotspotAnalysisRequest(BaseModel):
    """Optional request parameters for POST /api/recurrence/hotspots/{hotspot_id}/analyze."""

    model_config = ConfigDict(extra="forbid")

    lookback_days: int | None = Field(default=1095, ge=1, le=3650)
    min_distinct_incidents: int = Field(default=2, ge=2, le=20)
    include_historical: bool = True
    include_live: bool = True
    force_refresh: bool = False


class RootCauseHypothesisOut(BaseModel):
    """Grounded, citation-verified possible root cause hypothesis."""

    model_config = ConfigDict(extra="forbid")

    hypothesis: str
    supporting_grievance_refs: list[str] = Field(default_factory=list)
    uncertainty_note: str
    confirmed_fact: Literal[False] = False
    requires_authorized_officer_review: Literal[True] = True


class HotspotRootCauseAnalysisOut(BaseModel):
    """Complete advisory intelligence response for POST .../analyze."""

    model_config = ConfigDict(extra="forbid")

    hotspot_id: str
    analysis_status: AnalysisStatus
    analysis_source: AnalysisSource
    ai_available: bool
    degraded_reason: str | None = None
    cache_hit: bool = False
    model_name: str | None = None
    analyzed_at: datetime
    observed_recurring_pattern: str
    possible_root_causes: list[RootCauseHypothesisOut] = Field(default_factory=list)
    recommended_preventive_inspection: str
    relevant_department_ids: list[str] = Field(default_factory=list)
    uncertainty_explanation: str
    verification_items: list[str] = Field(default_factory=list)
    all_supporting_grievance_refs: list[str] = Field(default_factory=list)
    rejected_fabricated_refs: list[str] = Field(default_factory=list)
    advisory_only: Literal[True] = True
    requires_authorized_officer_review: Literal[True] = True
    automated_actions_taken: Literal[False] = False
    hotspot: RecurringHotspotResult
