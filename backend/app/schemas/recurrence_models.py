"""Structured Pydantic schemas and configuration models for Extension 6 (Phase 2).

Defines dataset-independent, explainable data contracts for recurring civic
hotspot detection, incident episode separation, supporting case citations,
cross-category associations, and uncertainty reporting.

No API routes, Gemini generation, or database schema changes live here.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


RecurrenceStatus = Literal[
    "RECURRING_AFTER_REPAIR",
    "DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION",
    "SINGLE_INCIDENT_CLUSTER",
    "REOPENED_SINGLE_INCIDENT",
    "UNCERTAIN_BOUNDARY",
    "INSUFFICIENT_EVIDENCE",
]

EvidenceQuality = Literal["HIGH", "MEDIUM", "LOW", "INSUFFICIENT"]

RecurrenceStrengthIndicator = Literal["NONE", "LOW", "MODERATE", "HIGH"]

IncidentLinkSource = Literal[
    "persisted_incident",
    "persisted_case_link",
    "conservative_heuristic_grouped",
    "single_record",
]

DateGranularity = Literal["timestamp", "date_only"]

DataSourceKind = Literal["live", "historical"]


class RelatedCategoryRule(BaseModel):
    """Configurable, validated relationship between two approved Category Master IDs."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    category_a: str = Field(min_length=1, max_length=16)
    category_b: str = Field(min_length=1, max_length=16)
    relationship_label: str = Field(min_length=3, max_length=120)
    rationale: str = Field(min_length=5, max_length=400)


DEFAULT_RELATED_CATEGORY_RULES: tuple[RelatedCategoryRule, ...] = (
    RelatedCategoryRule(
        category_a="C003",
        category_b="C001",
        relationship_label="Pipeline leakage / road surface deterioration",
        rationale=(
            "Water seepage from damaged pipelines may weaken nearby road sub-bases "
            "and coincide with potholes; physical inspection is required."
        ),
    ),
    RelatedCategoryRule(
        category_a="C003",
        category_b="C004",
        relationship_label="Pipeline leakage / irregular water supply",
        rationale=(
            "Distribution leaks may reduce pressure and coincide with irregular water "
            "supply in the same service locality."
        ),
    ),
    RelatedCategoryRule(
        category_a="C003",
        category_b="C005",
        relationship_label="Pipeline leakage / water quality concern",
        rationale=(
            "Damaged pipelines may permit ingress or turbidity issues affecting water "
            "quality; water testing and inspection are required."
        ),
    ),
    RelatedCategoryRule(
        category_a="C004",
        category_b="C005",
        relationship_label="Irregular water supply / water quality concern",
        rationale=(
            "Intermittent pressurization in supply lines can coincide with water "
            "quality complaints in the same area."
        ),
    ),
    RelatedCategoryRule(
        category_a="C008",
        category_b="C001",
        relationship_label="Blocked drainage / road surface damage",
        rationale=(
            "Waterlogging from obstructed drains may accelerate road surface wear; "
            "drainage and road teams should verify jointly."
        ),
    ),
    RelatedCategoryRule(
        category_a="C008",
        category_b="C027",
        relationship_label="Blocked drainage / localised flooding",
        rationale=(
            "Obstructed drains may contribute to localised flooding or storm water "
            "accumulation in the same locality."
        ),
    ),
    RelatedCategoryRule(
        category_a="C007",
        category_b="C008",
        relationship_label="Open dumping / blocked drainage",
        rationale=(
            "Accumulated litter or dumped waste may obstruct nearby stormwater drains "
            "and requires sanitation field verification."
        ),
    ),
    RelatedCategoryRule(
        category_a="C006",
        category_b="C007",
        relationship_label="Missed waste collection / open dumping",
        rationale=(
            "Missed collection cycles may coincide with open dumping or litter "
            "accumulation in the same locality."
        ),
    ),
    RelatedCategoryRule(
        category_a="C006",
        category_b="C012",
        relationship_label="Missed waste collection / unsafe sanitation condition",
        rationale=(
            "Uncollected waste can coincide with deteriorating public sanitation "
            "conditions requiring inspection."
        ),
    ),
    RelatedCategoryRule(
        category_a="C007",
        category_b="C012",
        relationship_label="Open dumping / unsafe sanitation condition",
        rationale=(
            "Open dumping sites may create unsafe public sanitation conditions "
            "requiring joint sanitation and health verification."
        ),
    ),
    RelatedCategoryRule(
        category_a="C008",
        category_b="C012",
        relationship_label="Blocked drainage / unsafe sanitation condition",
        rationale=(
            "Stagnant water from blocked drains may coincide with unsafe public "
            "sanitation reports in the same area."
        ),
    ),
    RelatedCategoryRule(
        category_a="C003",
        category_b="C008",
        relationship_label="Pipeline leakage / blocked drainage",
        rationale=(
            "Continuous pipeline leakage may flow into and stagnate within nearby "
            "roadside drains; not confirmed as a single cause."
        ),
    ),
    RelatedCategoryRule(
        category_a="C001",
        category_b="C002",
        relationship_label="Road damage / footpath damage",
        rationale=(
            "Adjacent carriageway and footpath deterioration may reflect shared "
            "drainage, excavation, or maintenance issues."
        ),
    ),
)


class RecurrenceDetectionConfig(BaseModel):
    """Configurable, documented detection thresholds with conservative defaults."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    lookback_days: int | None = Field(
        default=1095,
        ge=1,
        le=3650,
        description=(
            "Historical analysis window in days relative to as_of (default ~3 years). "
            "Set to None to evaluate all available authorized records."
        ),
    )
    min_distinct_incidents: int = Field(
        default=2,
        ge=2,
        le=20,
        description="Minimum separate incidents required to qualify as a recurring hotspot.",
    )
    duplicate_window_days: float = Field(
        default=14.0,
        ge=0.0,
        le=90.0,
        description=(
            "Temporal window (aligned with DuplicateScoringConfig.temporal_window_days) "
            "for conservative heuristic grouping of unresolved records lacking incident links."
        ),
    )
    geo_similarity_threshold: float = Field(
        default=0.70,
        ge=0.50,
        le=1.0,
        description="Minimum normalized locality similarity within the same taluka.",
    )
    geo_distance_threshold_km: float = Field(
        default=0.5,
        ge=0.05,
        le=25.0,
        description=(
            "Maximum distance in km when BOTH records carry reliable coordinates. "
            "Prepared for future coordinate-bearing datasets."
        ),
    )
    complaint_similarity_threshold: float = Field(
        default=0.32,
        ge=0.10,
        le=1.0,
        description=(
            "Minimum semantic similarity (aligned with DuplicateScoringConfig.min_semantic_threshold) "
            "to collapse unlinked unresolved reports into one candidate incident."
        ),
    )
    cross_category_window_days: float = Field(
        default=90.0,
        ge=1.0,
        le=730.0,
        description="Maximum days between related-category incidents in the same locality.",
    )
    include_historical: bool = Field(
        default=True,
        description="Include HistoricalGrievance rows alongside live Grievance rows.",
    )
    include_live: bool = Field(
        default=True,
        description="Include live Grievance rows in analysis.",
    )
    include_corroborating_repeat_category: bool = Field(
        default=True,
        description=(
            "Allow approved repeat-issue coordination category (e.g. C029) to be surfaced "
            "as a possible association when in the same locality and text matches."
        ),
    )
    corroborating_category_ids: tuple[str, ...] = Field(
        default=("C029",),
        description="Approved Category Master IDs representing explicitly reported repeat issues.",
    )
    conservative_fallback_grouping: bool = Field(
        default=True,
        description=(
            "When persisted incident/CaseLink IDs are absent, collapse unresolved similar "
            "reports inside duplicate_window_days and flag MISSING_INCIDENT_LINKAGE uncertainty."
        ),
    )
    related_category_rules: tuple[RelatedCategoryRule, ...] = Field(
        default=DEFAULT_RELATED_CATEGORY_RULES,
        description="Validated cross-category civic relationship rules using approved IDs.",
    )
    max_records_per_source: int = Field(
        default=5000,
        ge=1,
        le=25000,
        description="Upper bound on rows loaded per source table to keep DB queries bounded.",
    )


class GeoCoordinates(BaseModel):
    """Optional coordinates container (populated only when reliable coordinates exist)."""

    model_config = ConfigDict(extra="forbid")

    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)


class StatusHistoryEvidence(BaseModel):
    """Compact status transition evidence preserved for auditability."""

    model_config = ConfigDict(extra="forbid")

    from_status: str | None = None
    to_status: str
    actor_type: str
    created_at: datetime
    note_excerpt: str


class SupportingCaseReference(BaseModel):
    """Traceable, privacy-minimized citation to an actual grievance record."""

    model_config = ConfigDict(extra="forbid")

    source_kind: DataSourceKind
    grievance_id: str
    public_reference: str
    incident_id: str | None = None
    category_id: str | None = None
    category_label: str
    department_id: str | None = None
    taluka: str
    locality: str
    coordinates: GeoCoordinates | None = None
    submitted_at: datetime
    resolved_at: datetime | None = None
    date_granularity: DateGranularity
    status: str
    resolution_recorded: bool
    resolution_excerpt: str | None = None
    citizen_feedback: str | None = None
    summary_excerpt: str
    data_origin: str
    reopened_count: int = 0
    invalid_chronology: bool = False
    status_history: list[StatusHistoryEvidence] = Field(default_factory=list)


class IncidentEpisode(BaseModel):
    """One distinct real-world incident grouping all duplicate reports of that occurrence."""

    model_config = ConfigDict(extra="forbid")

    episode_number: int = Field(ge=1)
    episode_id: str
    persisted_incident_id: str | None = None
    link_source: IncidentLinkSource
    first_submitted_at: datetime
    latest_submitted_at: datetime
    latest_resolved_at: datetime | None = None
    resolution_recorded: bool
    physical_repair_verified: bool = False
    has_reopened_grievance: bool = False
    reopened_count: int = 0
    grievance_count: int = Field(ge=1)
    duplicate_report_count: int = Field(ge=0)
    has_date_only_records: bool = False
    is_post_resolution_recurrence: bool = False
    is_uncertain_boundary: bool = False
    prior_resolved_incident_ref: str | None = None
    days_since_prior_resolution: float | None = None
    negative_feedback_count: int = 0
    uncertainty_flags: list[str] = Field(default_factory=list)
    grievances: list[SupportingCaseReference] = Field(default_factory=list)


class CrossCategoryAssociation(BaseModel):
    """Possible, unconfirmed association between related civic categories in the same locality."""

    model_config = ConfigDict(extra="forbid")

    related_category_id: str
    related_category_label: str
    related_department_id: str | None = None
    relationship_label: str
    rationale: str
    relationship_status: Literal["POSSIBLE_ASSOCIATION_UNCONFIRMED"] = (
        "POSSIBLE_ASSOCIATION_UNCONFIRMED"
    )
    causality_confirmed: bool = False
    requires_officer_review: bool = True
    supporting_grievance_refs: list[str] = Field(default_factory=list)
    matching_episode_count: int = Field(ge=1)
    min_temporal_gap_days: float = Field(ge=0.0)
    uncertainty_note: str


class HotspotEvidenceSummary(BaseModel):
    """Structured evidence quality and uncertainty assessment (no fake probabilities)."""

    model_config = ConfigDict(extra="forbid")

    evidence_quality: EvidenceQuality
    observed_facts: list[str] = Field(default_factory=list)
    inferred_relationships: list[str] = Field(default_factory=list)
    uncertainty_flags: list[str] = Field(default_factory=list)
    uncertainty_explanations: list[str] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)
    physical_repair_independently_verified: bool = False
    contains_synthetic_data: bool = False
    requires_authorized_human_review: bool = True


class RecurringHotspotResult(BaseModel):
    """Stable, explainable hotspot record ready for Phase 3 API and Gemini grounding."""

    model_config = ConfigDict(extra="forbid")

    hotspot_id: str
    normalized_taluka: str
    normalized_locality: str
    display_taluka: str
    display_locality: str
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
    indicator_basis: str
    explanation: str
    data_origins: list[str] = Field(default_factory=list)
    supporting_grievance_refs: list[str] = Field(default_factory=list)
    supporting_incident_refs: list[str] = Field(default_factory=list)
    chronological_incidents: list[IncidentEpisode] = Field(default_factory=list)
    cross_category_associations: list[CrossCategoryAssociation] = Field(default_factory=list)
    evidence: HotspotEvidenceSummary


class ExcludedRecordsSummary(BaseModel):
    """Aggregate, privacy-safe counts of records excluded before recurrence grouping."""

    model_config = ConfigDict(extra="forbid")

    excluded_sensitive_or_masked: int = 0
    excluded_missing_location: int = 0
    excluded_missing_category: int = 0
    excluded_outside_lookback_window: int = 0
    excluded_draft_status: int = 0
    excluded_invalid_chronology_timestamps: int = 0


class RecurrenceAnalysisResult(BaseModel):
    """Top-level response envelope produced by the Phase 2 recurrence engine."""

    model_config = ConfigDict(extra="forbid")

    as_of: datetime
    lookback_days: int | None
    department_scope: str | None = None
    total_records_evaluated: int = 0
    live_records_evaluated: int = 0
    historical_records_evaluated: int = 0
    excluded_summary: ExcludedRecordsSummary
    hotspots: list[RecurringHotspotResult] = Field(default_factory=list)
    single_incident_clusters: list[RecurringHotspotResult] = Field(default_factory=list)
    other_groups: list[RecurringHotspotResult] = Field(default_factory=list)
    parameters_used: dict[str, object] = Field(default_factory=dict)
    advisory_notice: str = (
        "Heuristic recurrence findings are grounded in recorded complaints and status "
        "timestamps only. Marked resolution does not prove independent physical repair, "
        "and possible root causes/cross-category links require authorized officer review."
    )
