"""Isolated SQLAlchemy 2.0 ORM models for Extension 03: Department Dependencies & Hand-off Loops.

Shares ``app.db.base.Base`` without modifying ``backend/app/db/models.py`` or any
existing table. Alembic migration (parent: ``0013_reconcile_ext07_disputes``) is
deferred until coordinated with Anushka.

Tables:
- ``department_tasks``: Linked tasks under a single parent Grievance.
- ``department_task_dependencies``: Directed prerequisite -> dependent DAG edges.
- ``department_task_transfers``: Append-only immutable transfer history.
- ``department_task_handoff_escalations``: Ownership-dispute escalations with a
  database-level UNIQUE ``active_dispute_key`` preventing duplicate OPEN escalations
  on both PostgreSQL and SQLite.
"""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DepartmentTask(Base):
    """A departmental work task linked to one parent Grievance (never a duplicate ticket)."""

    __tablename__ = "department_tasks"
    __table_args__ = (
        UniqueConstraint("grievance_id", "plan_key", name="uq_dept_tasks_grievance_plan_key"),
        Index("ix_dept_tasks_grievance_status", "grievance_id", "status"),
        Index("ix_dept_tasks_dept_status", "department_id", "status"),
        Index("ix_dept_tasks_owner_status", "owner_staff_id", "status"),
        Index("ix_dept_tasks_deadline_at", "deadline_at"),
    )

    task_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grievances.grievance_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Optional deterministic idempotency/plan key per grievance to prevent duplicate task plans.
    plan_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    department_id: Mapped[str] = mapped_column(
        String(16),
        ForeignKey("departments.department_id"),
        nullable=False,
        index=True,
    )
    owner_staff_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("staff_accounts.staff_id"),
        nullable=True,
        index=True,
    )
    deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Stored workflow status: PENDING | IN_PROGRESS | COMPLETED | ON_HOLD_DISPUTE | CANCELLED
    # (READY and BLOCKED are deterministically derived server-side from prerequisite edges.)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="PENDING", index=True)
    is_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Only set True when an authorized DISTRICT_ADMIN explicitly waives a required task with reason.
    cancellation_approved_by_admin: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    cancellation_reason: Mapped[str | None] = mapped_column(String(400), nullable=True)
    # Incremented ONLY on validated meaningful work progress (never timestamps/cosmetic edits/notes).
    progress_epoch: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    work_evidence_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    latest_milestone_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    latest_evidence_summary: Mapped[str | None] = mapped_column(String(500), nullable=True)
    latest_evidence_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Transfer sequence baseline reset after authorized senior-officer dispute resolution.
    loop_reset_transfer_seq: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    handoff_frozen: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")


class DepartmentTaskDependency(Base):
    """Directed DAG dependency edge: ``prerequisite_task_id`` must complete before ``dependent_task_id``."""

    __tablename__ = "department_task_dependencies"
    __table_args__ = (
        UniqueConstraint(
            "prerequisite_task_id",
            "dependent_task_id",
            name="uq_dept_task_dep_edge",
        ),
        CheckConstraint(
            "prerequisite_task_id <> dependent_task_id",
            name="ck_dept_task_dep_no_self",
        ),
        Index("ix_dept_task_deps_grievance", "grievance_id"),
        Index("ix_dept_task_deps_dependent", "dependent_task_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    grievance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grievances.grievance_id", ondelete="CASCADE"),
        nullable=False,
    )
    prerequisite_task_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("department_tasks.task_id", ondelete="CASCADE"),
        nullable=False,
    )
    dependent_task_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("department_tasks.task_id", ondelete="CASCADE"),
        nullable=False,
    )
    created_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class DepartmentTaskTransfer(Base):
    """Append-only immutable transfer history for a DepartmentTask."""

    __tablename__ = "department_task_transfers"
    __table_args__ = (
        UniqueConstraint("task_id", "seq_num", name="uq_dept_task_transfer_seq"),
        Index("ix_dept_task_transfers_grievance", "grievance_id"),
        Index("ix_dept_task_transfers_task_seq", "task_id", "seq_num"),
    )

    transfer_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    task_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("department_tasks.task_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    grievance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grievances.grievance_id", ondelete="CASCADE"),
        nullable=False,
    )
    seq_num: Mapped[int] = mapped_column(Integer, nullable=False)
    from_department_id: Mapped[str] = mapped_column(
        String(16),
        ForeignKey("departments.department_id"),
        nullable=False,
    )
    to_department_id: Mapped[str] = mapped_column(
        String(16),
        ForeignKey("departments.department_id"),
        nullable=False,
    )
    from_owner_staff_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    to_owner_staff_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reason: Mapped[str] = mapped_column(String(400), nullable=False)
    progress_epoch_at_transfer: Mapped[int] = mapped_column(Integer, nullable=False)
    # TRANSFERRED | BLOCKED_LOOP_DETECTED | RESOLVED_BY_SENIOR_OFFICER
    outcome: Mapped[str] = mapped_column(String(40), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class DepartmentTaskHandoffEscalation(Base):
    """Ownership-dispute escalation raised when an unchanged task enters a hand-off loop."""

    __tablename__ = "department_task_handoff_escalations"
    __table_args__ = (
        UniqueConstraint(
            "active_dispute_key",
            name="uq_dept_task_active_handoff_esc",
        ),
        Index("ix_dept_task_esc_status_senior", "status", "assigned_senior_actor_id"),
        Index("ix_dept_task_esc_grievance", "grievance_id"),
    )

    escalation_id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    task_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("department_tasks.task_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    grievance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("grievances.grievance_id", ondelete="CASCADE"),
        nullable=False,
    )
    # Set equal to task_id while status == "OPEN", cleared to NULL on RESOLVED.
    # Guarantees at most one active OPEN escalation per task on BOTH PostgreSQL and SQLite.
    active_dispute_key: Mapped[str | None] = mapped_column(String(36), nullable=True)
    cycle_path_json: Mapped[str] = mapped_column(Text, nullable=False)
    progress_epoch_at_loop: Mapped[int] = mapped_column(Integer, nullable=False)
    # OPEN | RESOLVED
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="OPEN", index=True)
    assigned_senior_actor_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    assignment_pending: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    resolution_decision: Mapped[str | None] = mapped_column(String(40), nullable=True)
    resolution_department_id: Mapped[str | None] = mapped_column(
        String(16),
        ForeignKey("departments.department_id"),
        nullable=True,
    )
    resolution_owner_staff_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("staff_accounts.staff_id"),
        nullable=True,
    )
    resolution_reason: Mapped[str | None] = mapped_column(String(400), nullable=True)
    resolved_by_actor_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
