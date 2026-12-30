"""Independent Pydantic schemas for Extension 04 — Field Verification and Anti-Spoofing.

Designed to stay decoupled from shared ORM models and Alembic migrations until the team
approves the migration revision/parent against develop (0010) vs main (0011).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

EvidenceRole = Literal["BEFORE", "AFTER"]
EvidenceMode = Literal["before_after", "officer_note", "legacy_optional"]
VerificationOutcome = Literal[
    "PLAUSIBLE_EVIDENCE",
    "ADDITIONAL_EVIDENCE_REQUIRED",
    "HUMAN_REVIEW_REQUIRED",
]
FindingSeverity = Literal["INFO", "WARNING", "SUSPICIOUS", "UNCERTAIN"]
ImageFormatName = Literal["PNG", "JPEG", "WEBP", "BMP"]


class GrievancePolicySnapshot(BaseModel):
    """Snapshot of active policy rules relevant to Extension 04 (E01 V2/V3/V4 compatible)."""

    model_config = ConfigDict(extra="forbid")

    policy_version: str = "V1"
    category_id: str | None = None
    department_id: str | None = None
    evidence_mode: EvidenceMode = "before_after"
    sensitive: bool = False
    identity_hiding: bool = False
    auto_resolution_allowed: bool = True
    require_review: bool = False
    broad_location_taluka: str = ""
    broad_location_locality: str = ""
    submitted_at: datetime | None = None
    reference_lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    reference_lon: float | None = Field(default=None, ge=-180.0, le=180.0)


class ActorRef(BaseModel):
    """Minimal actor metadata compatible with both develop and main hierarchical RBAC."""

    model_config = ConfigDict(extra="forbid")

    actor_type: str
    actor_id: str
    department_id: str | None = None

    @property
    def is_district_admin(self) -> bool:
        return self.actor_type == "SUPERVISOR" and not (self.department_id or "").strip()

    @property
    def is_privileged_reviewer(self) -> bool:
        return self.actor_type == "HUMAN_REVIEWER" or self.is_district_admin


class ImageQualityMetrics(BaseModel):
    """Measurable indicators of image sufficiency (indicators only, never proof of cheating)."""

    model_config = ConfigDict(extra="forbid")

    width: int = Field(ge=0)
    height: int = Field(ge=0)
    pixel_count: int = Field(ge=0)
    pixels_decoded: bool = True
    blur_score: float | None = None
    brightness_mean: float | None = None
    dark_pixel_ratio: float | None = None
    bright_pixel_ratio: float | None = None
    texture_variance: float | None = None
    is_too_small: bool = False
    is_blurry: bool = False
    is_too_dark: bool = False
    is_overexposed: bool = False
    quality_issues: list[str] = Field(default_factory=list)


class ExifMetadata(BaseModel):
    """Sanitized EXIF metadata extracted locally; treated as supporting evidence only."""

    model_config = ConfigDict(extra="forbid")

    has_exif: bool = False
    has_timestamp: bool = False
    captured_at: datetime | None = None
    timestamp_source: str | None = None  # DateTimeOriginal | DateTimeDigitized | DateTime
    has_gps: bool = False
    gps_lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    gps_lon: float | None = Field(default=None, ge=-180.0, le=180.0)
    orientation: int | None = None
    camera_hint: str | None = None  # Sanitized Make/Model truncated; never raw MakerNote
    parse_warnings: list[str] = Field(default_factory=list)


class ImageFingerprints(BaseModel):
    """Cryptographic, perceptual, and region-based fingerprints for anti-spoofing."""

    model_config = ConfigDict(extra="forbid")

    sha256_hash: str
    dhash_64: str | None = None
    phash_64: str | None = None
    subcrop_dhashes: dict[str, str] = Field(default_factory=dict)
    subcrop_phashes: dict[str, str] = Field(default_factory=dict)
    thumbnail_gray_b64: str | None = None  # 48x48 float/uint8 grayscale for crop NCC
    thumbnail_width: int = 0
    thumbnail_height: int = 0
    fingerprint_version: str = "e04-forensics-v1"


class EvidenceRecord(BaseModel):
    """Internal persisted evidence record (never serialize storage_key directly to public APIs)."""

    model_config = ConfigDict(extra="forbid")

    evidence_id: str
    grievance_id: str
    public_reference: str
    evidence_role: EvidenceRole
    evidence_version: int = Field(ge=1)
    is_active: bool = True
    uploaded_by_actor_type: str
    uploaded_by_actor_id: str
    uploaded_by_department_id: str | None = None
    uploaded_at: datetime
    idempotency_key: str | None = None
    original_filename_sanitized: str
    mime_type: str
    image_format: ImageFormatName
    file_size_bytes: int = Field(ge=1)
    storage_key: str  # Server-generated UUID path; strictly internal
    sha256_hash: str
    fingerprints: ImageFingerprints
    quality: ImageQualityMetrics
    exif: ExifMetadata
    sensitive: bool = False
    identity_hiding: bool = False
    decoder_used: str = "stdlib"


class EvidencePublicOut(BaseModel):
    """Safe API representation hiding storage paths and masking protected metadata."""

    model_config = ConfigDict(extra="forbid")

    evidence_id: str
    grievance_id: str
    public_reference: str
    evidence_role: EvidenceRole
    evidence_version: int
    is_active: bool
    uploaded_by_actor_type: str
    uploaded_at: datetime
    mime_type: str
    image_format: ImageFormatName
    file_size_bytes: int
    width: int
    height: int
    sha256_prefix: str
    has_capture_timestamp: bool
    captured_at: datetime | None = None
    has_gps: bool
    gps_lat: float | None = None
    gps_lon: float | None = None
    quality_issues: list[str] = Field(default_factory=list)
    metadata_masked: bool = False
    content_endpoint: str  # Authenticated API path; never a public disk URL


class SimilarityMatch(BaseModel):
    """Explainable duplicate, near-duplicate, or potential cropped-copy match."""

    model_config = ConfigDict(extra="forbid")

    match_kind: Literal[
        "EXACT_SHA256",
        "NEAR_DUPLICATE_HASH",
        "POTENTIAL_CROP_SUBHASH",
        "POTENTIAL_CROP_NCC",
        "BEFORE_AFTER_IDENTICAL",
        "BEFORE_AFTER_UNCHANGED",
    ]
    matched_evidence_id: str | None = None
    matched_grievance_ref: str  # Redacted when cross-department or sensitive
    matched_role: EvidenceRole | None = None
    same_grievance: bool = False
    is_redacted: bool = False
    similarity_score: float = Field(ge=0.0, le=1.0)
    hamming_distance: int | None = None
    ncc_score: float | None = None
    matched_region: str | None = None
    explanation: str


class VerificationFinding(BaseModel):
    """Single explainable finding item."""

    model_config = ConfigDict(extra="forbid")

    code: str
    category: Literal["MATCHED", "CHANGED", "SUSPICIOUS", "UNCERTAIN", "MISSING_EVIDENCE"]
    severity: FindingSeverity
    summary: str
    details: dict[str, Any] = Field(default_factory=dict)


class GeminiVisualComparisonResult(BaseModel):
    """Structured response contract for multimodal comparison (uses extra='ignore' for Gemini).

    Treats all text in complaint descriptions or inside images as untrusted data (E02).
    """

    model_config = ConfigDict(extra="ignore")

    same_issue_or_location: bool | None = None
    change_consistent_with_repair: bool | None = None
    relevant_to_complaint: bool | None = None
    image_clarity_sufficient: bool | None = None
    observed_changes: str = Field(default="", max_length=1500)
    suspicious_observations: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    prompt_injection_detected: bool = False
    advisory_confidence: float = Field(default=0.0, ge=0.0, le=1.0)


class FieldVerificationResult(BaseModel):
    """Full structured, explainable Extension 04 assessment linked to exact evidence versions."""

    model_config = ConfigDict(extra="forbid")

    verification_id: str
    grievance_id: str
    public_reference: str
    policy_version: str
    evidence_mode: EvidenceMode
    before_evidence_id: str | None = None
    before_evidence_version: int | None = None
    after_evidence_id: str | None = None
    after_evidence_version: int | None = None
    idempotency_key: str | None = None
    outcome: VerificationOutcome
    human_review_required: bool
    additional_evidence_required: bool
    ai_assessment_status: Literal[
        "NOT_INVOKED",
        "MOCKED",
        "COMPLETED",
        "BLOCKED_PRIVACY",
        "UNAVAILABLE_FALLBACK",
        "FAILED_FALLBACK",
    ] = "NOT_INVOKED"
    linked_review_id: str | None = None
    matched: list[VerificationFinding] = Field(default_factory=list)
    appeared_changed: list[VerificationFinding] = Field(default_factory=list)
    suspicious: list[VerificationFinding] = Field(default_factory=list)
    uncertain: list[VerificationFinding] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)
    supporting_reasons: list[str] = Field(default_factory=list)
    similarity_matches: list[SimilarityMatch] = Field(default_factory=list)
    distance_km_before_after: float | None = None
    distance_km_from_reference: float | None = None
    recommended_next_action: str
    advisory_disclaimer: str = (
        "AI and automated forensic checks are advisory only and cannot independently prove or "
        "certify that a physical repair occurred. Missing metadata or unclear images indicate "
        "uncertainty requiring more evidence, not proof of misconduct."
    )
    created_by_actor_id: str
    created_at: datetime


class ReviewApprovalRecord(BaseModel):
    """Approval pinned strictly to one evidence version pair & verification_id."""

    model_config = ConfigDict(extra="forbid")

    approval_id: str
    grievance_id: str
    verification_id: str
    linked_review_id: str | None = None
    before_evidence_id: str | None = None
    before_evidence_version: int | None = None
    after_evidence_id: str | None = None
    after_evidence_version: int | None = None
    reviewer_actor_id: str
    decision: Literal["APPROVED", "REASSIGNED", "INFO_REQUESTED", "REJECTED"]
    reason: str
    decided_at: datetime


class ResolutionGateEvaluation(BaseModel):
    """Result of checking whether a grievance may proceed to RESOLVED/CLOSED."""

    model_config = ConfigDict(extra="forbid")

    allowed: bool
    blocking_reason_code: str | None = None
    message: str
    requires_human_review: bool = False
    approval_invalidated_by_new_evidence: bool = False
    active_verification_id: str | None = None
    active_evidence_versions: dict[str, int | None] = Field(default_factory=dict)
    latest_review_decision: Literal["APPROVED", "REASSIGNED", "INFO_REQUESTED", "REJECTED"] | None = None
    latest_review_reason: str | None = None
    latest_review_actor_id: str | None = None
    latest_review_decided_at: datetime | None = None
