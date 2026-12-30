"""Add Extension 07 grievance disputes, reopening metadata, and 3-level escalation history.

Revision ID: 0012_extension07_reopen_esc
Revises: 0011_staff_accounts
Create Date: 2026-12-30 04:05:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0012_extension07_reopen_esc"
down_revision: Union[str, Sequence[str], None] = "0011_staff_accounts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("grievances", sa.Column("original_due_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("grievances", sa.Column("resolution_note", sa.Text(), nullable=True))
    op.add_column(
        "grievances",
        sa.Column("escalation_level", sa.String(length=32), nullable=False, server_default="DUTY_OFFICER"),
    )
    op.add_column(
        "grievances",
        sa.Column("reopened_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "grievances",
        sa.Column("human_intervention_required", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_grievances_escalation_level", "grievances", ["escalation_level"], unique=False)
    op.create_index(
        "ix_grievances_human_intervention_required",
        "grievances",
        ["human_intervention_required"],
        unique=False,
    )

    # Preserve existing original SLA deadlines safely during backward-compatible migration.
    op.execute(
        "UPDATE grievances SET original_due_at = due_at WHERE original_due_at IS NULL AND due_at IS NOT NULL"
    )

    op.create_table(
        "grievance_disputes",
        sa.Column("dispute_id", sa.String(length=36), nullable=False),
        sa.Column("grievance_id", sa.String(length=36), nullable=False),
        sa.Column("citizen_session_id", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
        sa.Column("dispute_reason", sa.String(length=64), nullable=False),
        sa.Column("explanation", sa.Text(), nullable=False),
        sa.Column("evidence_reference", sa.String(length=500), nullable=True),
        sa.Column("previous_resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("previous_resolution_note", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="PENDING"),
        sa.Column("review_decision_note", sa.Text(), nullable=True),
        sa.Column("reviewed_by", sa.String(length=80), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
        sa.PrimaryKeyConstraint("dispute_id"),
    )
    op.create_index("ix_grievance_disputes_grievance_id", "grievance_disputes", ["grievance_id"], unique=False)
    op.create_index(
        "ix_grievance_disputes_citizen_session_id", "grievance_disputes", ["citizen_session_id"], unique=False
    )
    op.create_index(
        "ix_grievance_disputes_idempotency_key", "grievance_disputes", ["idempotency_key"], unique=True
    )
    op.create_index("ix_grievance_disputes_status", "grievance_disputes", ["status"], unique=False)
    op.create_index(
        "ix_grievance_disputes_grievance_created",
        "grievance_disputes",
        ["grievance_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_grievance_disputes_status_created",
        "grievance_disputes",
        ["status", "created_at"],
        unique=False,
    )

    op.create_table(
        "escalation_events",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("grievance_id", sa.String(length=36), nullable=False),
        sa.Column("trigger_id", sa.String(length=128), nullable=False),
        sa.Column("trigger_type", sa.String(length=32), nullable=False),
        sa.Column("from_level", sa.String(length=32), nullable=False),
        sa.Column("to_level", sa.String(length=32), nullable=False),
        sa.Column("from_status", sa.String(length=32), nullable=False),
        sa.Column("to_status", sa.String(length=32), nullable=False),
        sa.Column("previous_officer_id", sa.String(length=160), nullable=True),
        sa.Column("new_officer_id", sa.String(length=160), nullable=True),
        sa.Column("previous_deadline", sa.DateTime(timezone=True), nullable=True),
        sa.Column("new_deadline", sa.DateTime(timezone=True), nullable=True),
        sa.Column("assignment_pending", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("actor_type", sa.String(length=32), nullable=False),
        sa.Column("actor_id", sa.String(length=80), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_escalation_events_grievance_id", "escalation_events", ["grievance_id"], unique=False)
    op.create_index("ix_escalation_events_trigger_id", "escalation_events", ["trigger_id"], unique=True)
    op.create_index(
        "ix_escalation_events_grievance_created",
        "escalation_events",
        ["grievance_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_escalation_events_level_created",
        "escalation_events",
        ["to_level", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_escalation_events_level_created", table_name="escalation_events")
    op.drop_index("ix_escalation_events_grievance_created", table_name="escalation_events")
    op.drop_index("ix_escalation_events_trigger_id", table_name="escalation_events")
    op.drop_index("ix_escalation_events_grievance_id", table_name="escalation_events")
    op.drop_table("escalation_events")

    op.drop_index("ix_grievance_disputes_status_created", table_name="grievance_disputes")
    op.drop_index("ix_grievance_disputes_grievance_created", table_name="grievance_disputes")
    op.drop_index("ix_grievance_disputes_status", table_name="grievance_disputes")
    op.drop_index("ix_grievance_disputes_idempotency_key", table_name="grievance_disputes")
    op.drop_index("ix_grievance_disputes_citizen_session_id", table_name="grievance_disputes")
    op.drop_index("ix_grievance_disputes_grievance_id", table_name="grievance_disputes")
    op.drop_table("grievance_disputes")

    op.drop_index("ix_grievances_human_intervention_required", table_name="grievances")
    op.drop_index("ix_grievances_escalation_level", table_name="grievances")
    op.drop_column("grievances", "human_intervention_required")
    op.drop_column("grievances", "reopened_count")
    op.drop_column("grievances", "escalation_level")
    op.drop_column("grievances", "resolution_note")
    op.drop_column("grievances", "original_due_at")
