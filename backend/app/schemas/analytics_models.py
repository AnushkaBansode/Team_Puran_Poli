"""Pydantic schemas for the Government Grievance Intelligence & Analytics Module.

Strictly aggregate-only, read-only response contracts:
- Never expose citizen identifiers, session IDs, grievance IDs, public references,
  complaint text, AI summaries, or resolution narratives.
- Keep live operational data and synthetic historical demo data strictly separate.
- Distinguish confirmed SLA overdue breaches from predicted ML SLA risk.
- Use Asia/Kolkata (IST) for reporting boundaries with explicit date-filter semantics.
- Enforce a server-controlled minimum privacy threshold (min_group_size >= 5); callers
  cannot disable or lower cell suppression via query parameters.
"""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

AnalyticsDataset = Literal["live", "synthetic_history"]
AnalyticsDataOrigin = Literal["LIVE", "SYNTHETIC_DEMO"]
AnalyticsExportSection = Literal[
    "summary",
    "departments",
    "statuses",
    "talukas",
    "localities",
    "categories",
    "monthly_trends",
    "sla_performance",
]

ANALYTICS_TIMEZONE = "Asia/Kolkata"

# Actual status definitions from app.schemas.api_models.UpdateStatusRequest
# and app.services.grievance_service.ALLOWED_STATUS_TRANSITIONS (excluding transient DRAFT)
LIVE_PENDING_STATUSES: tuple[str, ...] = (
    "SUBMITTED",
    "TRIAGED",
    "ASSIGNED",
    "IN_PROGRESS",
    "WAITING_FOR_CITIZEN",
    "HUMAN_REVIEW",
)
LIVE_RESOLVED_STATUSES: tuple[str, ...] = (
    "RESOLVED",
    "CLOSED",
)
LIVE_ALL_STATUSES: tuple[str, ...] = LIVE_PENDING_STATUSES + LIVE_RESOLVED_STATUSES

# Actual status definitions from app.schemas.data_models.HistoricalGrievanceCsvRow
HISTORICAL_PENDING_STATUSES: tuple[str, ...] = (
    "Submitted",
    "In Progress",
)
HISTORICAL_RESOLVED_STATUSES: tuple[str, ...] = (
    "Resolved",
    "Closed",
)
HISTORICAL_ALL_STATUSES: tuple[str, ...] = HISTORICAL_PENDING_STATUSES + HISTORICAL_RESOLVED_STATUSES

UNASSIGNED_DEPARTMENT_ID = "UNASSIGNED"
UNASSIGNED_DEPARTMENT_NAME = "Unassigned (Pending Human Review)"
UNRESOLVED_CATEGORY_ID = "UNRESOLVED"
UNRESOLVED_CATEGORY_NAME = "Unresolved (Pending Human Review)"
PROTECTED_LOCATION_LABEL = "Protected (Identity Masked)"

# Server-controlled privacy threshold — callers cannot lower or disable suppression.
MIN_PRIVACY_GROUP_SIZE = 5
DEFAULT_MIN_GROUP_SIZE = MIN_PRIVACY_GROUP_SIZE

EXCLUDED_PII_FIELDS: tuple[str, ...] = (
    "grievance_id",
    "public_reference",
    "idempotency_key",
    "citizen_session_id",
    "original_text",
    "normalised_text",
    "ai_summary",
    "complaint_text",
    "resolution_text",
    "citizen_feedback",
    "assignee_id",
)


def _clean_optional_str(value: object) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        stripped = value.strip()
        return stripped if stripped else None
    raise ValueError("Expected a string or null filter value.")


class AnalyticsFilterParams(BaseModel):
    """Caller-supplied filter parameters for grievance analytics.

    Note: Privacy threshold (min_group_size) is intentionally excluded from this schema
    so callers cannot bypass small-group suppression via query parameters.
    """

    model_config = ConfigDict(extra="forbid")

    dataset: AnalyticsDataset = "live"
    date_from: date | None = None
    date_to: date | None = None
    department_id: str | None = Field(default=None, max_length=32)
    category_id: str | None = Field(default=None, max_length=32)
    taluka: str | None = Field(default=None, max_length=80)
    locality: str | None = Field(default=None, max_length=120)
    status: str | None = Field(default=None, max_length=32)

    @field_validator("department_id", "category_id", "taluka", "locality", "status", mode="before")
    @classmethod
    def normalize_blank_filters(cls, value: object) -> str | None:
        return _clean_optional_str(value)

    @model_validator(mode="after")
    def validate_filter_consistency(self) -> "AnalyticsFilterParams":
        if self.date_from is not None and self.date_to is not None and self.date_from > self.date_to:
            raise ValueError("date_from must be on or before date_to.")

        if self.status is not None:
            valid_statuses = LIVE_ALL_STATUSES if self.dataset == "live" else HISTORICAL_ALL_STATUSES
            if self.status not in valid_statuses:
                raise ValueError(
                    f"Invalid status '{self.status}' for dataset '{self.dataset}'. "
                    f"Allowed values: {', '.join(valid_statuses)}."
                )
        return self


class AnalyticsAppliedFiltersOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: AnalyticsDataset
    date_from: date | None = None
    date_to: date | None = None
    department_id: str | None = None
    enforced_department_id: str | None = None
    category_id: str | None = None
    taluka: str | None = None
    locality: str | None = None
    status: str | None = None
    timezone: str = ANALYTICS_TIMEZONE


class StatusCountOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str
    status_group: Literal["pending", "resolved", "other"]
    count: int | None = Field(default=None, ge=0)
    display_count: str
    share_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    suppressed: bool = False


class StatusSummaryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    total_count: int | None = Field(default=None, ge=0)
    display_total_count: str
    pending_count: int | None = Field(default=None, ge=0)
    pending_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    resolved_count: int | None = Field(default=None, ge=0)
    resolved_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    other_count: int | None = Field(default=None, ge=0)
    other_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    exact_statuses: list[StatusCountOut]
    grouping_note: str
    suppressed: bool = False


class DepartmentStatOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    department_id: str
    department_name: str
    total_count: int | None = Field(default=None, ge=0)
    display_total_count: str
    pending_count: int | None = Field(default=None, ge=0)
    resolved_count: int | None = Field(default=None, ge=0)
    other_count: int | None = Field(default=None, ge=0)
    share_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    status_breakdown: dict[str, int | None]
    confirmed_overdue_open_count: int | None = None
    confirmed_overdue_resolved_count: int | None = None
    predicted_at_risk_open_count: int | None = None
    human_review_count: int | None = None
    suppressed: bool = False


class LocationDistributionItemOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    taluka: str
    locality: str | None = None
    count: int | None = Field(default=None, ge=0)
    display_count: str
    pending_count: int | None = Field(default=None, ge=0)
    resolved_count: int | None = Field(default=None, ge=0)
    other_count: int | None = Field(default=None, ge=0)
    share_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    suppressed: bool = False
    is_complementary_suppression: bool = False
    is_protected_location: bool = False
    suppression_reason: str | None = None


class CategoryStatOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rank: int = Field(ge=1)
    category_id: str
    category: str
    subcategory: str
    department_id: str | None = None
    count: int | None = Field(default=None, ge=0)
    display_count: str
    pending_count: int | None = Field(default=None, ge=0)
    resolved_count: int | None = Field(default=None, ge=0)
    other_count: int | None = Field(default=None, ge=0)
    share_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    suppressed: bool = False


class MonthlyTrendPointOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    submissions: int | None = Field(default=None, ge=0)
    resolutions: int | None = Field(default=None, ge=0)
    net_change: int | None = None
    suppressed: bool = False


class SlaPerformanceSummaryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sla_evaluation_basis: Literal[
        "live_due_at_and_predictions",
        "historical_resolution_duration_vs_sla_days",
    ]
    # Confirmed breaches (actual deadlines missed)
    confirmed_overdue_open_count: int | None = None
    confirmed_overdue_resolved_count: int | None = None
    resolved_within_sla_count: int | None = None
    resolved_missing_sla_baseline_count: int | None = None
    open_within_deadline_count: int | None = None
    open_missing_due_at_count: int | None = None
    # Predicted risk (strictly separated from confirmed overdue breaches)
    predicted_at_risk_available: bool
    predicted_at_risk_open_non_overdue_count: int | None = None
    predicted_high_risk_open_including_overdue_count: int | None = None
    open_without_prediction_count: int | None = None
    risk_band_counts_open_non_overdue: dict[str, int] | None = None
    model_versions: list[str] = Field(default_factory=list)
    has_fallback_predictions: bool = False
    is_synthetic_model: bool | None = None
    suppressed: bool = False
    disclaimer: str


class PrivacyMetadataOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    min_group_size: int = Field(ge=MIN_PRIVACY_GROUP_SIZE)
    suppression_applied: bool
    complementary_suppression_applied: bool
    narrow_query_suppressed: bool
    has_masked_identity_records: bool
    masked_identity_display_count: str
    suppressed_taluka_groups_count: int = Field(ge=0)
    suppressed_locality_groups_count: int = Field(ge=0)
    small_group_risk_detected: bool
    excluded_fields: list[str] = Field(default_factory=lambda: list(EXCLUDED_PII_FIELDS))
    notices: list[str] = Field(default_factory=list)


class DepartmentOptionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    department_id: str
    department_name: str


class CategoryOptionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: str
    category: str
    subcategory: str
    department_id: str


class AnalyticsFilterOptionsOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    departments: list[DepartmentOptionOut]
    categories: list[CategoryOptionOut]
    talukas: list[str]
    localities: list[str]
    statuses: list[str]


class AnalyticsSummaryOut(BaseModel):
    """Complete read-only, aggregate-only grievance analytics payload."""

    model_config = ConfigDict(extra="forbid")

    data_source: AnalyticsDataOrigin
    is_synthetic_data: bool
    timezone: str = ANALYTICS_TIMEZONE
    date_filter_semantics: str
    as_of: datetime
    as_of_local: str
    applied_filters: AnalyticsAppliedFiltersOut
    status_summary: StatusSummaryOut
    department_stats: list[DepartmentStatOut]
    taluka_distribution: list[LocationDistributionItemOut]
    locality_distribution: list[LocationDistributionItemOut]
    category_distribution: list[CategoryStatOut]
    monthly_trends: list[MonthlyTrendPointOut]
    sla_performance: SlaPerformanceSummaryOut
    privacy: PrivacyMetadataOut
    filter_options: AnalyticsFilterOptionsOut
    warnings: list[str] = Field(default_factory=list)


class AnalyticsExportTableOut(BaseModel):
    """Sanitized aggregate table structure ready for RFC-4180 CSV serialization."""

    model_config = ConfigDict(extra="forbid")

    section: AnalyticsExportSection
    title: str
    data_source: AnalyticsDataOrigin
    timezone: str = ANALYTICS_TIMEZONE
    generated_at: datetime
    columns: list[str]
    rows: list[dict[str, str | int | float | bool | None]]
    metadata_notes: list[str] = Field(default_factory=list)


class AnalyticsExportBundleOut(BaseModel):
    """Complete filtered export bundle excluding all PII and complaint descriptions."""

    model_config = ConfigDict(extra="forbid")

    data_source: AnalyticsDataOrigin
    is_synthetic_data: bool
    timezone: str = ANALYTICS_TIMEZONE
    date_filter_semantics: str
    applied_filters: AnalyticsAppliedFiltersOut
    privacy: PrivacyMetadataOut
    tables: dict[AnalyticsExportSection, AnalyticsExportTableOut]
