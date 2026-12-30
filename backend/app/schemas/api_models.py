from datetime import date, datetime
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.silent_citizen_models import CitizenFollowUpOut
from app.services.input_security_service import SecurityWarningOut

from app.core.security import ActorRole, StaffRole, StaffTier

_EMAIL_FORMAT_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_STAFF_USERNAME_RE = re.compile(r"^[A-Za-z0-9._@-]{3,80}$")


def validate_password_strength_rules(password: str) -> str:
    """Enforce consistent minimum citizen password strength across registration and resets."""
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters.")
    if (
        not any(ch.isupper() for ch in password)
        or not any(ch.islower() for ch in password)
        or not any(ch.isdigit() for ch in password)
    ):
        raise ValueError("Password must include at least one uppercase letter, one lowercase letter, and one digit.")
    return password


class TokenRequest(BaseModel):
    actor_type: ActorRole
    actor_id: str = Field(min_length=2, max_length=80)
    department_id: str | None = None
    session_id: str | None = None


class StaffLoginRequest(BaseModel):
    username: str = Field(min_length=2, max_length=80)
    password: str = Field(min_length=1, max_length=256)
    role: StaffRole
    department_id: str | None = Field(default=None, max_length=16)


class StaffProvisionRequest(BaseModel):
    """Authorized staff account provisioning payload (never exposes public registration)."""

    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=3, max_length=80)
    full_name: str = Field(min_length=2, max_length=120)
    staff_tier: StaffTier
    department_id: str | None = Field(default=None, max_length=16)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("username")
    @classmethod
    def _validate_staff_username(cls, value: str) -> str:
        cleaned = value.strip()
        if not _STAFF_USERNAME_RE.match(cleaned):
            raise ValueError(
                "Username must be 3-80 characters using letters, digits, '.', '_', '@', or '-'."
            )
        return cleaned

    @field_validator("full_name")
    @classmethod
    def _validate_staff_full_name(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("password")
    @classmethod
    def _validate_staff_password(cls, value: str) -> str:
        return validate_password_strength_rules(value)

    @model_validator(mode="after")
    def _validate_department_assignment(self) -> "StaffProvisionRequest":
        dept = (self.department_id or "").strip() or None
        self.department_id = dept
        if self.staff_tier in {"DEPARTMENT_OFFICER", "DEPARTMENT_SUPERVISOR"}:
            if not dept:
                raise ValueError(
                    f"department_id is required when provisioning {self.staff_tier}."
                )
        elif dept is not None:
            raise ValueError(
                f"department_id must be omitted for {self.staff_tier}."
            )
        return self


class StaffProvisionResponse(BaseModel):
    staff_id: str
    username: str
    full_name: str
    role: StaffRole
    staff_tier: StaffTier
    department_id: str | None
    is_active: bool
    provisioned_by: str
    created_at: datetime


class CitizenSessionRequest(BaseModel):
    language_hint: Literal["en", "mr", "hi"] | None = None


class CitizenLoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=256)
    language_hint: Literal["en", "mr", "hi"] | None = None

    @field_validator("email")
    @classmethod
    def _validate_normalized_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not _EMAIL_FORMAT_RE.match(normalized):
            raise ValueError("Invalid email address format.")
        return normalized


class CitizenRegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=254)
    mobile_number: str | None = Field(default=None, max_length=20)
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str | None = Field(default=None, max_length=128)
    preferred_language: Literal["en", "mr", "hi"] = "en"
    privacy_consent: bool

    @model_validator(mode="after")
    def _validate_passwords_match(self) -> "CitizenRegisterRequest":
        if self.confirm_password is not None and self.confirm_password != self.password:
            raise ValueError("Password and confirm password do not match.")
        return self

    @field_validator("full_name")
    @classmethod
    def _validate_full_name(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def _validate_register_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not _EMAIL_FORMAT_RE.match(normalized):
            raise ValueError("Invalid email address format.")
        return normalized

    @field_validator("mobile_number")
    @classmethod
    def _validate_mobile(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not re.match(r"^\d{10}$", cleaned):
            raise ValueError("Mobile number must be a valid 10-digit number.")
        return cleaned

    @field_validator("password")
    @classmethod
    def _validate_password_strength(cls, value: str) -> str:
        return validate_password_strength_rules(value)

    @field_validator("privacy_consent")
    @classmethod
    def _validate_consent(cls, value: bool) -> bool:
        if value is not True:
            raise ValueError("Privacy policy consent is required to register.")
        return True


class ForgotPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=2, max_length=254)
    role_hint: str = Field(default="CITIZEN", max_length=40)
    language_hint: Literal["en", "mr", "hi"] | None = None

    @model_validator(mode="after")
    def _validate_email_for_citizen(self) -> "ForgotPasswordRequest":
        normalized_role = (self.role_hint or "CITIZEN").strip().upper()
        self.role_hint = normalized_role
        cleaned_email = self.email.strip().lower()
        self.email = cleaned_email
        if normalized_role == "CITIZEN" and not _EMAIL_FORMAT_RE.match(cleaned_email):
            raise ValueError("Invalid email address format.")
        return self


class ForgotPasswordResponse(BaseModel):
    accepted: bool = True
    delivery_configured: bool
    delivery_status: Literal["sent", "pending_external_provider"]
    provider: Literal["smtp", "none"]
    expires_in_seconds: int
    message: str


class ResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(min_length=16, max_length=512)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str | None = Field(default=None, max_length=128)

    @field_validator("token")
    @classmethod
    def _clean_token(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 16:
            raise ValueError("Invalid password reset token.")
        return cleaned

    @field_validator("new_password")
    @classmethod
    def _validate_new_password_strength(cls, value: str) -> str:
        return validate_password_strength_rules(value)

    @model_validator(mode="after")
    def _validate_confirm_match(self) -> "ResetPasswordRequest":
        if self.confirm_password is not None and self.confirm_password != self.new_password:
            raise ValueError("New password and confirm password do not match.")
        return self


class ResetPasswordResponse(BaseModel):
    reset_completed: bool = True
    actor_type: Literal["CITIZEN"] = "CITIZEN"
    verification_required: bool
    message: str


class CitizenRegisterResponse(BaseModel):
    account_id: str
    actor_id: str
    actor_type: Literal["CITIZEN"] = "CITIZEN"
    citizen_session_id: str
    preferred_language: Literal["en", "mr", "hi"]
    is_active: bool
    is_verified: bool
    verification_status: Literal["PENDING_VERIFICATION", "VERIFIED"]
    verification_required: bool
    verification_provider: Literal["none"] = "none"
    consent_accepted_at: datetime
    message: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    actor_type: ActorRole
    actor_id: str
    department_id: str | None = None
    session_id: str | None = None
    expires_in_seconds: int = 3600
    auth_kind: Literal["anonymous", "registered", "staff"] | None = None
    preferred_language: Literal["en", "mr", "hi"] | None = None


class ActorIdentityOut(BaseModel):
    actor_type: ActorRole
    actor_id: str
    department_id: str | None = None
    session_id: str | None = None


class DepartmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    department_id: str
    department_name: str
    service_scope: str
    jurisdiction_type: str
    jurisdiction_mapping: str
    contact_email_demo: str
    contact_channel: str
    mock_webhook_id: str
    is_real_contact: bool
    notes: str


class CategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    category_id: str
    category: str
    subcategory: str
    responsible_department_id: str
    responsible_department: str
    default_assignee: str
    sla_days: int
    sensitive: bool
    identity_hiding: bool
    default_priority: str
    auto_resolution_allowed: bool
    policy_note: str
    required_fields: str | None = None
    evidence_mode: str | None = None
    escalation_hours: str | None = None


class HistoricalGrievanceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    grievance_id: str
    complaint_text: str
    category_id: str
    category: str
    subcategory: str
    department_id: str
    broad_location_taluka: str
    broad_location_locality: str
    submission_date: date
    resolution_date: date | None
    status: str
    resolution_text: str | None
    citizen_feedback: str
    priority: str
    sla_days: int
    sensitive: bool
    identity_hiding: bool
    resolution_actor: str
    ai_auto_closed: bool
    data_origin: str


class CreateGrievanceRequest(BaseModel):
    citizen_session_id: str = Field(min_length=2, max_length=64)
    original_text: str = Field(min_length=3)
    normalised_text: str = Field(min_length=3)
    language: Literal["en", "mr", "hi"] = "en"
    category_id: str | None = None
    broad_location_taluka: str = Field(min_length=2, max_length=80)
    broad_location_locality: str = Field(min_length=2, max_length=120)
    urgency: Literal["low", "medium", "high"] = "medium"
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    citizen_confirmed: bool
    ai_summary: str | None = None
    agent_name: str | None = None
    model_version: str | None = None
    answers: dict[str, Any] = Field(default_factory=dict)


class AssignGrievanceRequest(BaseModel):
    department_id: str = Field(min_length=2, max_length=16)
    assignee_id: str | None = Field(default=None, max_length=160)
    reason: str = Field(min_length=3)
    agent_name: str | None = None
    model_version: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    expected_version: int | None = Field(default=None, ge=1)


class UpdateStatusRequest(BaseModel):
    status: Literal[
        "SUBMITTED",
        "TRIAGED",
        "ASSIGNED",
        "IN_PROGRESS",
        "WAITING_FOR_CITIZEN",
        "HUMAN_REVIEW",
        "RESOLVED",
        "CLOSED",
    ]
    reason: str = Field(min_length=3)
    agent_name: str | None = None
    model_version: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    expected_version: int | None = Field(default=None, ge=1)


class LinkIncidentRequest(BaseModel):
    primary_id_or_ref: str = Field(min_length=3)
    duplicate_id_or_ref: str = Field(min_length=3)
    similarity_score: float = Field(ge=0.0, le=1.0)
    explanation: str = Field(min_length=3)


class HumanReviewDecisionRequest(BaseModel):
    decision: Literal["APPROVED", "REASSIGNED", "INFO_REQUESTED"]
    reason: str = Field(min_length=3)
    expected_version: int | None = Field(default=None, ge=1)


class StatusHistoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    from_status: str | None
    to_status: str
    actor_type: str
    actor_id: str
    note: str
    created_at: datetime


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    notification_id: str
    grievance_id: str | None = None
    channel: str
    payload_redacted: str
    simulated_status: str
    created_at: datetime
    event_type: str = "STATUS_CHANGED"
    recipient_role: str = "CITIZEN"
    public_reference: str | None = None
    is_simulated: bool = True


class AuditEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    event_id: str
    actor_type: str
    actor_id: str
    agent_name: str | None
    model_version: str | None
    action: str
    entity_type: str
    entity_id: str
    confidence: float | None
    reasoning_summary: str
    policy_rule: str | None
    input_ref: str | None
    output_ref: str | None
    result: str
    timestamp: datetime


class GrievanceDetailOut(BaseModel):
    grievance_id: str
    public_reference: str
    citizen_session_display: str
    original_text: str
    normalised_text: str
    ai_summary: str | None
    language: str
    category_id: str | None
    category_label: str = ""
    subcategory_label: str = ""
    department_id: str | None
    department_name: str = ""
    assignee_id: str | None
    broad_location_taluka: str
    broad_location_locality: str
    urgency: str
    status: str
    confidence: float
    sensitive: bool
    identity_hiding: bool
    policy_decision: str
    policy_reason_codes: list[str]
    auto_close_blocked: bool
    root_incident_id: str | None
    created_at: datetime
    due_at: datetime | None
    original_due_at: datetime | None = None
    resolved_at: datetime | None
    resolution_note: str | None = None
    escalation_level: str = "DUTY_OFFICER"
    reopened_count: int = 0
    human_intervention_required: bool = False
    policy_version_number: int = 1
    policy_history: list[dict[str, Any]] = Field(default_factory=list)
    answers: dict[str, Any] = Field(default_factory=dict)
    missing_required_fields: list[dict[str, Any]] = Field(default_factory=list)
    evidence_mode: str | None = None
    escalation_hours: str | None = None
    waiting_for_citizen_since: datetime | None = None
    citizen_last_responded_at: datetime | None = None
    follow_up_stage: int = 0
    next_follow_up_at: datetime | None = None
    silence_status: str = "NONE"
    follow_ups: list[CitizenFollowUpOut] = Field(default_factory=list)
    disputes: list["GrievanceDisputeOut"] = Field(default_factory=list)
    escalation_events: list["EscalationEventOut"] = Field(default_factory=list)
    status_history: list[StatusHistoryOut]
    notifications: list[NotificationOut]
    precedents: list[dict[str, Any]] = Field(default_factory=list)
    duplicate_candidates: list[dict[str, Any]] = Field(default_factory=list)
    sla_prediction: dict[str, Any] | None = None


class CitizenResponseOut(BaseModel):
    """Response payload for citizen clarification submission / offline response replay."""

    grievance: GrievanceDetailOut
    follow_up: CitizenFollowUpOut | None = None
    replayed: bool = False
    previous_status: str
    new_status: str
    resumed: bool
    security_warnings: list[SecurityWarningOut] = Field(default_factory=list)


class GrievanceDisputeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dispute_reason: str = Field(min_length=3, max_length=64)
    explanation: str = Field(min_length=5, max_length=2000)
    evidence_reference: str | None = Field(default=None, max_length=500)


class DisputeReviewDecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=3, max_length=1000)
    allow_policy_exception: bool = False


class GrievanceDisputeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    dispute_id: str
    grievance_id: str
    public_reference: str | None = None
    department_id: str | None = None
    grievance_status: str | None = None
    escalation_level: str | None = None
    reopened_count: int | None = None
    dispute_reason: str
    explanation: str
    evidence_reference: str | None = None
    previous_resolved_at: datetime | None = None
    previous_resolution_note: str | None = None
    status: str
    review_decision_note: str | None = None
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    created_at: datetime


class EscalationEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    grievance_id: str
    public_reference: str | None = None
    trigger_id: str
    trigger_type: str
    from_level: str
    to_level: str
    from_status: str
    to_status: str
    previous_officer_id: str | None = None
    new_officer_id: str | None = None
    previous_deadline: datetime | None = None
    new_deadline: datetime | None = None
    assignment_pending: bool = False
    reason: str
    actor_type: str
    actor_id: str
    created_at: datetime


class EscalationOverviewOut(BaseModel):
    reopened_count: int
    active_escalations_count: int
    duty_officer_pending: int
    supervisor_pending: int
    senior_officer_pending: int
    human_intervention_required_count: int
    overdue_count: int
    pending_disputes_count: int = 0
    recent_escalation_events: list[EscalationEventOut] = Field(default_factory=list)


class HumanReviewOut(BaseModel):
    review_id: str
    grievance_id: str
    public_reference: str
    reason_codes: list[str]
    sensitive: bool
    identity_hiding: bool
    auto_close_blocked: bool
    masked_complainant_label: str
    decision: str
    reviewer_id: str | None
    reason: str | None
    reviewed_at: datetime | None
    created_at: datetime


class IncidentOut(BaseModel):
    incident_id: str
    incident_title: str
    broad_location_taluka: str
    broad_location_locality: str
    status: str
    first_seen_at: datetime
    last_seen_at: datetime
    linked_references: list[str]


class DepartmentWorkloadOut(BaseModel):
    department_id: str
    department_name: str
    open_cases: int
    at_risk_cases: int
    overdue_cases: int
    human_review_cases: int


class IncidentClusterOut(BaseModel):
    root_incident_id: str
    title: str
    locality: str
    linked_references: list[str]
    first_seen_at: datetime
    last_seen_at: datetime
    status: str


class EscalationAlertOut(BaseModel):
    escalation_id: str
    grievance_id: str
    public_reference: str
    department_name: str
    risk_band: str
    predicted_risk: float
    remaining_hours: float
    due_at: datetime | None
    drivers: list[str]
    recommended_action: str
    created_at: datetime
    acknowledged: bool


class SupervisorDashboardOut(BaseModel):
    workloads: list[DepartmentWorkloadOut]
    escalations: list[EscalationAlertOut]
    incidents: list[IncidentClusterOut]


class SlaSweepSummaryOut(BaseModel):
    scanned_count: int
    warning_count: int
    escalated_count: int
    new_escalations_created: int
    overdue_count: int
    errors_count: int
    completed_at: datetime
