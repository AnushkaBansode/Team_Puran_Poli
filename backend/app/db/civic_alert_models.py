"""Isolated SQLAlchemy 2.0 persistence models for Zero-Complaint Civic Alerts.

Shares ``app.db.base.Base`` without modifying ``backend/app/db/models.py`` or any
existing table. Alembic migration revision numbering must be coordinated with the
team before generating a migration after ``0011_staff_accounts``.

Tables introduced:
- ``civic_alerts``: Public-safe civic advisories linked 1:1 to eligible Incidents.
- ``civic_alert_public_updates``: Curated public progress milestones (never raw
  internal StatusHistory notes).
- ``civic_alert_affected_citizens``: Privacy-safe impact registrations with a
  database-level UNIQUE constraint preventing duplicate registrations even under
  concurrent requests.
- ``citizen_locality_subscriptions``: Explicit citizen locality subscriptions
  with a database-level UNIQUE constraint per citizen & normalized locality.
"""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class CivicAlert(Base):
    """Curated, approval-gated public civic advisory for a shared locality incident."""

    __tablename__ = "civic_alerts"
    __table_args__ = (
        UniqueConstraint("incident_id", name="uq_civic_alerts_incident_id"),
        Index(
            "ix_civic_alerts_active_lookup",
            "lifecycle_status",
            "normalized_taluka",
            "normalized_locality",
        ),
        Index("ix_civic_alerts_dept_status", "department_id", "lifecycle_status"),
        Index("ix_civic_alerts_expires_at", "expires_at"),
    )

    alert_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    incident_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("incidents.incident_id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    category_id: Mapped[str] = mapped_column(
        String(16),
        ForeignKey("categories.category_id"),
        nullable=False,
        index=True,
    )
    department_id: Mapped[str] = mapped_column(
        String(16),
        ForeignKey("departments.department_id"),
        nullable=False,
        index=True,
    )
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    broad_location_locality: Mapped[str] = mapped_column(String(120), nullable=False)
    normalized_taluka: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    normalized_locality: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    public_title: Mapped[str] = mapped_column(String(180), nullable=False)
    public_summary: Mapped[str] = mapped_column(Text, nullable=False)
    generation_source: Mapped[str] = mapped_column(String(32), nullable=False, default="DETERMINISTIC")
    lifecycle_status: Mapped[str] = mapped_column(String(32), nullable=False, default="DRAFT", index=True)
    public_progress_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="INVESTIGATING",
    )
    physical_repair_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    proposed_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    approved_by_actor_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    withdrawal_reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolution_public_note: Mapped[str | None] = mapped_column(String(400), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")

    public_updates: Mapped[list["CivicAlertPublicUpdate"]] = relationship(
        back_populates="alert",
        cascade="all, delete-orphan",
        order_by="CivicAlertPublicUpdate.created_at.asc()",
    )


class CivicAlertPublicUpdate(Base):
    """Verified public progress update entries attached to a CivicAlert."""

    __tablename__ = "civic_alert_public_updates"
    __table_args__ = (
        Index("ix_civic_alert_updates_alert_created", "alert_id", "created_at"),
    )

    update_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    alert_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("civic_alerts.alert_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    public_progress_status: Mapped[str] = mapped_column(String(32), nullable=False)
    public_message: Mapped[str] = mapped_column(String(400), nullable=False)
    physical_repair_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    recorded_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    alert: Mapped[CivicAlert] = relationship(back_populates="public_updates")


class CivicAlertAffectedCitizen(Base):
    """Privacy-safe impact registration ('I'm affected') separate from grievances."""

    __tablename__ = "civic_alert_affected_citizens"
    __table_args__ = (
        UniqueConstraint(
            "alert_id",
            "citizen_identity_key",
            name="uq_civic_alert_affected_citizen",
        ),
        Index("ix_civic_alert_affected_alert_active", "alert_id", "is_active"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    alert_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("civic_alerts.alert_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Deterministic SHA-256 hash derived strictly server-side from verified JWT session/actor ID.
    # Raw citizen identifiers are never stored here or returned in public views.
    citizen_identity_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class CitizenLocalitySubscription(Base):
    """Explicit citizen subscription to receive approved civic alerts for a locality."""

    __tablename__ = "citizen_locality_subscriptions"
    __table_args__ = (
        UniqueConstraint(
            "citizen_identity_key",
            "normalized_taluka",
            "normalized_locality",
            name="uq_citizen_locality_subscription",
        ),
        Index(
            "ix_citizen_locality_sub_lookup",
            "normalized_taluka",
            "normalized_locality",
            "is_active",
        ),
    )

    subscription_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    citizen_identity_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    broad_location_locality: Mapped[str] = mapped_column(String(120), nullable=False)
    normalized_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    normalized_locality: Mapped[str] = mapped_column(String(120), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
