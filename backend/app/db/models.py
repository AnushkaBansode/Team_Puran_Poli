from datetime import date, datetime, timezone
from uuid import uuid4

from sqlalchemy import BigInteger, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Department(Base):
    """Master table seeded verbatim from department_directory.csv."""

    __tablename__ = "departments"

    department_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    department_name: Mapped[str] = mapped_column(String(120), nullable=False)
    service_scope: Mapped[str] = mapped_column(Text, nullable=False)
    jurisdiction_type: Mapped[str] = mapped_column(String(64), nullable=False)
    jurisdiction_mapping: Mapped[str] = mapped_column(Text, nullable=False)
    contact_email_demo: Mapped[str] = mapped_column(String(160), nullable=False)
    contact_channel: Mapped[str] = mapped_column(String(120), nullable=False)
    mock_webhook_id: Mapped[str] = mapped_column(String(64), nullable=False)
    is_real_contact: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False)

    categories: Mapped[list["CategoryMaster"]] = relationship(back_populates="department")


class CategoryMaster(Base):
    """Authoritative policy & SLA configuration from grievance_category_master.csv."""

    __tablename__ = "categories"

    category_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    category: Mapped[str] = mapped_column(String(120), nullable=False)
    subcategory: Mapped[str] = mapped_column(String(160), nullable=False)
    responsible_department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id"), nullable=False, index=True
    )
    responsible_department: Mapped[str] = mapped_column(String(120), nullable=False)
    default_assignee: Mapped[str] = mapped_column(String(160), nullable=False)
    sla_days: Mapped[int] = mapped_column(Integer, nullable=False)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    default_priority: Mapped[str] = mapped_column(String(32), nullable=False)
    auto_resolution_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    policy_note: Mapped[str] = mapped_column(Text, nullable=False)
    required_fields: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    escalation_hours: Mapped[str | None] = mapped_column(String(32), nullable=True)

    department: Mapped[Department] = relationship(back_populates="categories")


class HistoricalGrievance(Base):
    """Synthetic historical grievances imported from mock_grievance_history.csv."""

    __tablename__ = "historical_grievances"

    grievance_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    complaint_text: Mapped[str] = mapped_column(Text, nullable=False)
    category_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("categories.category_id"), nullable=False, index=True
    )
    category: Mapped[str] = mapped_column(String(120), nullable=False)
    subcategory: Mapped[str] = mapped_column(String(160), nullable=False)
    department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id"), nullable=False, index=True
    )
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    broad_location_locality: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    submission_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    resolution_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    resolution_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    citizen_feedback: Mapped[str] = mapped_column(String(64), nullable=False)
    priority: Mapped[str] = mapped_column(String(32), nullable=False)
    sla_days: Mapped[int] = mapped_column(Integer, nullable=False)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    resolution_actor: Mapped[str] = mapped_column(String(32), nullable=False)
    ai_auto_closed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    data_origin: Mapped[str] = mapped_column(String(32), nullable=False)


class Incident(Base):
    """Root incident clusters linking duplicate/related grievances without merging tickets."""

    __tablename__ = "incidents"
    __table_args__ = (
        Index("ix_incidents_last_seen_at", "last_seen_at"),
    )

    incident_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    incident_title: Mapped[str] = mapped_column(String(200), nullable=False)
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    broad_location_locality: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="ACTIVE")
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class Grievance(Base):
    """Live citizen grievance records created only after explicit citizen confirmation."""

    __tablename__ = "grievances"
    __table_args__ = (
        Index("ix_grievances_created_at", "created_at"),
        Index("ix_grievances_status_created_at", "status", "created_at"),
        Index("ix_grievances_dept_created_at", "department_id", "created_at"),
        Index("ix_grievances_dept_status_created_at", "department_id", "status", "created_at"),
        Index("ix_grievances_status_due_at", "status", "due_at"),
        Index("ix_grievances_dup_scan", "sensitive", "identity_hiding", "created_at"),
        Index("ix_grievances_silence_followup", "status", "silence_status", "next_follow_up_at"),
    )

    grievance_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    public_reference: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    citizen_session_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    original_text: Mapped[str] = mapped_column(Text, nullable=False)
    normalised_text: Mapped[str] = mapped_column(Text, nullable=False)
    ai_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    category_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("categories.category_id"), nullable=True, index=True
    )
    department_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("departments.department_id"), nullable=True, index=True
    )
    assignee_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    broad_location_locality: Mapped[str] = mapped_column(String(120), nullable=False)
    urgency: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="SUBMITTED", index=True)
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    policy_decision: Mapped[str] = mapped_column(String(32), nullable=False, default="HUMAN_REVIEW")
    policy_reason_codes_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    citizen_confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    original_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    escalation_level: Mapped[str] = mapped_column(
        String(32), nullable=False, default="DUTY_OFFICER", server_default="DUTY_OFFICER", index=True
    )
    reopened_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    human_intervention_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false", index=True
    )
    root_incident_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("incidents.incident_id"), nullable=True, index=True
    )
    policy_version_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    policy_history_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    answers_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    missing_required_fields_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    escalation_hours: Mapped[str | None] = mapped_column(String(32), nullable=True)
    waiting_for_citizen_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    citizen_last_responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    follow_up_stage: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    next_follow_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    silence_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="NONE", server_default="NONE", index=True
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")


class StatusHistory(Base):
    """Per-grievance status history preserved independently even when linked to an incident."""

    __tablename__ = "status_history"
    __table_args__ = (
        Index("ix_status_history_grievance_created_at", "grievance_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    from_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    to_status: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    note: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class CaseLink(Base):
    """Explainable duplicate/related ticket linkage preserving individual complaint records."""

    __tablename__ = "case_links"
    __table_args__ = (
        Index("ix_case_links_related_grievance_id", "related_grievance_id"),
        Index("ix_case_links_root_incident_id", "root_incident_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True)
    related_grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False)
    root_incident_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("incidents.incident_id"), nullable=True)
    similarity_score: Mapped[float] = mapped_column(Float, nullable=False)
    link_type: Mapped[str] = mapped_column(String(32), nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class PrecedentLink(Base):
    """Advisory RAG citations linking a live grievance to historical cases."""

    __tablename__ = "precedent_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True)
    historical_case_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("historical_grievances.grievance_id"), nullable=False
    )
    similarity_score: Mapped[float] = mapped_column(Float, nullable=False)
    evidence_summary: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class SlaPrediction(Base):
    """Explainable SLA risk assessment records."""

    __tablename__ = "sla_predictions"
    __table_args__ = (
        Index("ix_sla_predictions_grievance_created_at", "grievance_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True)
    predicted_risk: Mapped[float] = mapped_column(Float, nullable=False)
    risk_band: Mapped[str] = mapped_column(String(16), nullable=False)
    predicted_resolution_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    model_version: Mapped[str] = mapped_column(String(64), nullable=False)
    drivers_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class Escalation(Base):
    """Proactive pre-deadline SLA escalation alerts for supervisors."""

    __tablename__ = "escalations"
    __table_args__ = (
        Index("ix_escalations_grievance_created_at", "grievance_id", "created_at"),
        Index("ix_escalations_ack_created_at", "acknowledged", "created_at"),
    )

    escalation_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True)
    risk_band: Mapped[str] = mapped_column(String(16), nullable=False)
    reason_summary: Mapped[str] = mapped_column(Text, nullable=False)
    acknowledged: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class HumanReview(Base):
    """Restricted human-in-the-loop review tasks for sensitive, masked, or uncertain cases."""

    __tablename__ = "human_reviews"
    __table_args__ = (
        Index("ix_human_reviews_created_at", "created_at"),
        Index("ix_human_reviews_decision_created_at", "decision", "created_at"),
    )

    review_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True)
    reason_codes_json: Mapped[str] = mapped_column(Text, nullable=False)
    reviewer_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    decision: Mapped[str] = mapped_column(String(32), nullable=False, default="PENDING", index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")


class Notification(Base):
    """Mock notification sink records with redacted payloads for identity-hiding compliance."""

    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_created_at", "created_at"),
        Index("ix_notifications_grievance_created_at", "grievance_id", "created_at"),
    )

    notification_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True)
    channel: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_redacted: Mapped[str] = mapped_column(Text, nullable=False)
    simulated_status: Mapped[str] = mapped_column(String(32), nullable=False, default="SIMULATED_DELIVERED")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class AuditEvent(Base):
    """Immutable audit trail for AI_SYSTEM and human actor state transitions."""

    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_events_entity_timestamp", "entity_id", "timestamp"),
        Index("ix_audit_events_action_entity", "action", "entity_id"),
        Index("ix_audit_events_actor_type_timestamp", "actor_type", "timestamp"),
    )

    event_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    agent_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    reasoning_summary: Mapped[str] = mapped_column(Text, nullable=False)
    policy_rule: Mapped[str | None] = mapped_column(String(64), nullable=True)
    input_ref: Mapped[str | None] = mapped_column(String(128), nullable=True)
    output_ref: Mapped[str | None] = mapped_column(String(128), nullable=True)
    result: Mapped[str] = mapped_column(String(32), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow, index=True)


class IntakeSession(Base):
    """Server-owned mapping between intake workflow threads and verified citizen sessions."""

    __tablename__ = "intake_sessions"
    __table_args__ = (
        Index("ix_intake_sessions_expires_at", "expires_at"),
        Index("ix_intake_sessions_lease_expires_at", "lease_expires_at"),
    )

    request_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    citizen_session_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    owner_actor_id: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    intake_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="text")
    language_hint: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="INITIALIZED", index=True)
    clarification_round: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    external_tracing_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    lease_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_owner: Mapped[str | None] = mapped_column(String(128), nullable=True)
    prior_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    grievance_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), unique=True, nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CitizenAccount(Base):
    """Registered citizen credentials isolated from anonymous citizen sessions and staff accounts."""

    __tablename__ = "citizen_accounts"

    account_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    actor_id: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    citizen_session_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    email: Mapped[str] = mapped_column(String(254), unique=True, nullable=False, index=True)
    mobile_number: Mapped[str | None] = mapped_column(String(20), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    preferred_language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    verification_status: Mapped[str] = mapped_column(String(32), nullable=False, default="VERIFIED")
    consent_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class CitizenPasswordResetToken(Base):
    """Single-use SHA-256 hashed password reset tokens linked to CitizenAccount."""

    __tablename__ = "citizen_password_reset_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    citizen_account_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("citizen_accounts.account_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StaffAccount(Base):
    """Provisioned government staff credentials isolated from citizen self-registration."""

    __tablename__ = "staff_accounts"

    staff_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    username: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    role: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    staff_tier: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    department_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("departments.department_id"), nullable=True, index=True
    )
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    provisioned_by: Mapped[str] = mapped_column(String(80), nullable=False, default="system")
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class SchedulerLease(Base):
    """Database-backed distributed coordination lease with fencing token for periodic jobs."""

    __tablename__ = "scheduler_leases"
    __table_args__ = (
        Index("ix_scheduler_leases_expires_at", "lease_expires_at"),
        Index("ix_scheduler_leases_owner_token", "owner_id", "fencing_token"),
    )

    lease_name: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    fencing_token: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer(), "sqlite"),
        nullable=False,
        default=0,
        server_default="0",
    )
    lease_acquired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    execution_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="IDLE",
        server_default="IDLE",
    )
    last_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_processed_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_error_summary: Mapped[str | None] = mapped_column(String(500), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class RateLimitCounter(Base):
    """Privacy-safe shared atomic rate-limit counter buckets across workers."""

    __tablename__ = "rate_limit_counters"
    __table_args__ = (
        Index("ix_rate_limit_counters_expires_at", "expires_at"),
    )

    bucket_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    window_start_epoch: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer(), "sqlite"),
        primary_key=True,
    )
    request_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class CacheVersion(Base):
    """Lightweight cross-worker cache invalidation epoch registry."""

    __tablename__ = "cache_versions"

    namespace: Mapped[str] = mapped_column(String(64), primary_key=True)
    version: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer(), "sqlite"),
        nullable=False,
        default=1,
        server_default="1",
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


# ---------------------------------------------------------------------------
# Extension 04: Field Verification and Anti-Spoofing (additive tables)
# ---------------------------------------------------------------------------


class GrievanceEvidence(Base):
    """Immutable versioned BEFORE/AFTER photo evidence stored privately by opaque key."""

    __tablename__ = "grievance_evidence"
    __table_args__ = (
        UniqueConstraint("grievance_id", "idempotency_key", name="uq_fv_evidence_grv_idem"),
        UniqueConstraint("grievance_id", "evidence_role", "evidence_version", name="uq_fv_evidence_role_ver"),
        Index("ix_fv_evidence_grv_role_active", "grievance_id", "evidence_role", "is_active"),
        Index("ix_fv_evidence_sha256", "sha256_hash"),
        Index("ix_fv_evidence_dhash", "dhash_64"),
        Index("ix_fv_evidence_phash", "phash_64"),
        Index("ix_fv_evidence_uploaded_at", "uploaded_at"),
    )

    evidence_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    public_reference: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    evidence_role: Mapped[str] = mapped_column(String(16), nullable=False)
    evidence_version: Mapped[int] = mapped_column(Integer, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    uploaded_by_actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    uploaded_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    uploaded_by_department_id: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    original_filename_sanitized: Mapped[str] = mapped_column(String(120), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(32), nullable=False)
    image_format: Mapped[str] = mapped_column(String(16), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    storage_key: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    sha256_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    dhash_64: Mapped[str | None] = mapped_column(String(16), nullable=True)
    phash_64: Mapped[str | None] = mapped_column(String(16), nullable=True)
    fingerprints_json: Mapped[str] = mapped_column(Text, nullable=False)
    quality_json: Mapped[str] = mapped_column(Text, nullable=False)
    exif_json: Mapped[str] = mapped_column(Text, nullable=False)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    decoder_used: Mapped[str] = mapped_column(String(32), nullable=False, default="pillow")


class FieldVerification(Base):
    """Structured Extension 04 assessment pinned to exact BEFORE/AFTER evidence versions."""

    __tablename__ = "field_verifications"
    __table_args__ = (
        UniqueConstraint("grievance_id", "idempotency_key", name="uq_fv_result_grv_idem"),
        Index("ix_fv_verifications_grv_created", "grievance_id", "created_at"),
        Index("ix_fv_verifications_outcome", "outcome"),
    )

    verification_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    public_reference: Mapped[str] = mapped_column(String(32), nullable=False)
    policy_version: Mapped[str] = mapped_column(String(32), nullable=False)
    evidence_mode: Mapped[str] = mapped_column(String(32), nullable=False)
    before_evidence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("grievance_evidence.evidence_id"), nullable=True
    )
    before_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    after_evidence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("grievance_evidence.evidence_id"), nullable=True
    )
    after_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    human_review_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    additional_evidence_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ai_assessment_status: Mapped[str] = mapped_column(String(32), nullable=False, default="NOT_INVOKED")
    linked_review_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("human_reviews.review_id"), nullable=True, index=True
    )
    matched_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    appeared_changed_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    suspicious_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    uncertain_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    missing_evidence_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    supporting_reasons_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    similarity_matches_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    distance_km_before_after: Mapped[float | None] = mapped_column(Float, nullable=True)
    distance_km_from_reference: Mapped[float | None] = mapped_column(Float, nullable=True)
    recommended_next_action: Mapped[str] = mapped_column(Text, nullable=False)
    advisory_disclaimer: Mapped[str] = mapped_column(Text, nullable=False)
    created_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class FieldEvidenceApproval(Base):
    """Authorized reviewer decision pinned strictly to one verification & evidence-version pair."""

    __tablename__ = "field_evidence_approvals"
    __table_args__ = (
        Index("ix_fv_approvals_grv_decided", "grievance_id", "decided_at"),
        Index("ix_fv_approvals_verification", "verification_id"),
    )

    approval_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    verification_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("field_verifications.verification_id"), nullable=False
    )
    linked_review_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("human_reviews.review_id"), nullable=True, index=True
    )
    before_evidence_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    before_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    after_evidence_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    after_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reviewer_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    decision: Mapped[str] = mapped_column(String(32), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


# ---------------------------------------------------------------------------
# Extension 07: Grievance Reopening and Escalation Workflow (additive tables)
# ---------------------------------------------------------------------------


class GrievanceDispute(Base):
    """Citizen dispute records against resolved/closed grievances requiring review before reopening."""

    __tablename__ = "grievance_disputes"
    __table_args__ = (
        Index("ix_grievance_disputes_grievance_created", "grievance_id", "created_at"),
        Index("ix_grievance_disputes_status_created", "status", "created_at"),
    )

    dispute_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    citizen_session_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    dispute_reason: Mapped[str] = mapped_column(String(64), nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    previous_resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    previous_resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="PENDING", server_default="PENDING", index=True)
    review_decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(80), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class EscalationEvent(Base):
    """Immutable, exactly-once progressive escalation and dispute-reopening transition history."""

    __tablename__ = "escalation_events"
    __table_args__ = (
        Index("ix_escalation_events_grievance_created", "grievance_id", "created_at"),
        Index("ix_escalation_events_level_created", "to_level", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    trigger_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    trigger_type: Mapped[str] = mapped_column(String(32), nullable=False)
    from_level: Mapped[str] = mapped_column(String(32), nullable=False)
    to_level: Mapped[str] = mapped_column(String(32), nullable=False)
    from_status: Mapped[str] = mapped_column(String(32), nullable=False)
    to_status: Mapped[str] = mapped_column(String(32), nullable=False)
    previous_officer_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    new_officer_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    previous_deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    new_deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    assignment_pending: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class PolicyVersion(Base):
    """Sequential, auditable policy & schema version snapshots for Extension 01."""

    __tablename__ = "policy_versions"
    __table_args__ = (
        Index("ix_policy_versions_status_created", "status", "created_at"),
    )

    version_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    version_number: Mapped[int] = mapped_column(Integer, nullable=False, unique=True, index=True)
    version_label: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, default="DATASET")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="ACTIVE", index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false", index=True)
    snapshot_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    snapshot_json: Mapped[str] = mapped_column(Text, nullable=False)
    re_evaluated_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    error_detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    activated_by: Mapped[str] = mapped_column(String(80), nullable=False)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class PolicyFieldDefinition(Base):
    """Dynamic citizen registration form field definitions sourced from active policy."""

    __tablename__ = "policy_field_definitions"

    field_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    prompt: Mapped[str] = mapped_column(String(240), nullable=False)
    field_type: Mapped[str] = mapped_column(String(32), nullable=False)
    constraint_spec: Mapped[str | None] = mapped_column(String(255), nullable=True)
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    active_version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")


class PolicyLocalRule(Base):
    """Taluka-level category policy overrides (department, SLA days, mandatory review)."""

    __tablename__ = "policy_local_rules"
    __table_args__ = (
        Index("ix_policy_local_rules_cat_taluka", "category_id", "taluka", unique=True),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    category_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("categories.category_id"), nullable=False, index=True
    )
    taluka: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id"), nullable=False, index=True
    )
    sla_days: Mapped[int] = mapped_column(Integer, nullable=False)
    require_review: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")


class CivicPromise(Base):
    """Individually trackable, officer-confirmed commitments extracted from grievance responses."""

    __tablename__ = "civic_promises"
    __table_args__ = (
        Index("ix_civic_promises_grievance_status", "grievance_id", "status"),
        Index("ix_civic_promises_dept_status_due", "department_id", "status", "due_at"),
        Index("ix_civic_promises_status_due", "status", "due_at"),
    )

    promise_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    department_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("departments.department_id"), nullable=True, index=True
    )
    source_status_history_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("status_history.id"), nullable=True
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    extraction_batch_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    action_text: Mapped[str] = mapped_column(Text, nullable=False)
    source_quote: Mapped[str] = mapped_column(Text, nullable=False)
    deadline_phrase: Mapped[str | None] = mapped_column(String(160), nullable=True)
    responsible_authority: Mapped[str] = mapped_column(String(160), nullable=False)
    assigned_staff_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("staff_accounts.staff_id"), nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="PENDING", server_default="PENDING", index=True
    )
    original_due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    revision_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    source_method: Mapped[str] = mapped_column(
        String(32), nullable=False, default="MANUAL", server_default="MANUAL"
    )
    reference_timestamp: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    confirmed_by: Mapped[str] = mapped_column(String(80), nullable=False)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    fulfilled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    fulfilled_by: Mapped[str | None] = mapped_column(String(80), nullable=True)
    completion_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_by: Mapped[str | None] = mapped_column(String(80), nullable=True)
    cancellation_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    first_overdue_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_alert_state: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_alert_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    policy_version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class CivicPromiseEvent(Base):
    """Append-only accountability event history for confirmed civic promises."""

    __tablename__ = "civic_promise_events"
    __table_args__ = (
        Index("ix_civic_promise_events_promise_created", "promise_id", "created_at"),
        Index("ix_civic_promise_events_grievance_created", "grievance_id", "created_at"),
    )

    event_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    promise_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("civic_promises.promise_id"), nullable=False, index=True
    )
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    previous_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    new_status: Mapped[str] = mapped_column(String(24), nullable=False)
    previous_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    new_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    dedup_key: Mapped[str | None] = mapped_column(String(160), unique=True, nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


# ---------------------------------------------------------------------------
# Extension 05: Silent Citizens and Poor Connectivity (additive table)
# ---------------------------------------------------------------------------


class CitizenFollowUp(Base):
    """Auditable follow-up reminders and citizen response records for WAITING_FOR_CITIZEN cases."""

    __tablename__ = "citizen_follow_ups"
    __table_args__ = (
        UniqueConstraint("grievance_id", "idempotency_key", name="uq_citizen_follow_ups_grv_idem"),
        Index("ix_citizen_follow_ups_grievance_stage", "grievance_id", "reminder_stage", "created_at"),
        Index("ix_citizen_follow_ups_delivery_status", "delivery_status", "created_at"),
        Index("ix_citizen_follow_ups_notified_at", "notified_at"),
    )

    follow_up_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("grievances.grievance_id"), nullable=False, index=True
    )
    public_reference: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    reminder_stage: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    event_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default="REMINDER_SCHEDULED", server_default="REMINDER_SCHEDULED"
    )
    notification_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("notifications.notification_id"), nullable=True, index=True
    )
    notification_channel: Mapped[str] = mapped_column(
        String(64), nullable=False, default="SIMULATED_PORTAL_SINK", server_default="SIMULATED_PORTAL_SINK"
    )
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    citizen_responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delivery_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="PENDING", server_default="PENDING"
    )
    status_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
