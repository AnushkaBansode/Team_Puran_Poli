"""Add Civic Promise Tracker additive tables (civic_promises and civic_promise_events).

Revision ID: 0015_civic_promise_tracker
Revises: 0014_extension01_live_policy
Create Date: 2026-12-30 23:30:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0015_civic_promise_tracker"
down_revision: Union[str, Sequence[str], None] = "0014_extension01_live_policy"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "civic_promises",
        sa.Column("promise_id", sa.String(length=36), nullable=False),
        sa.Column("grievance_id", sa.String(length=36), nullable=False),
        sa.Column("department_id", sa.String(length=16), nullable=True),
        sa.Column("source_status_history_id", sa.String(length=36), nullable=True),
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
        sa.Column("extraction_batch_id", sa.String(length=36), nullable=True),
        sa.Column("action_text", sa.Text(), nullable=False),
        sa.Column("source_quote", sa.Text(), nullable=False),
        sa.Column("deadline_phrase", sa.String(length=160), nullable=True),
        sa.Column("responsible_authority", sa.String(length=160), nullable=False),
        sa.Column("assigned_staff_id", sa.String(length=36), nullable=True),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="PENDING"),
        sa.Column("original_due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revision_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("source_method", sa.String(length=32), nullable=False, server_default="MANUAL"),
        sa.Column("reference_timestamp", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confirmed_by", sa.String(length=80), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("fulfilled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("fulfilled_by", sa.String(length=80), nullable=True),
        sa.Column("completion_note", sa.Text(), nullable=True),
        sa.Column("evidence_reference", sa.String(length=500), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_by", sa.String(length=80), nullable=True),
        sa.Column("cancellation_reason", sa.Text(), nullable=True),
        sa.Column("first_overdue_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_alert_state", sa.String(length=32), nullable=True),
        sa.Column("last_alert_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("policy_version_number", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["assigned_staff_id"], ["staff_accounts.staff_id"]),
        sa.ForeignKeyConstraint(["department_id"], ["departments.department_id"]),
        sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
        sa.ForeignKeyConstraint(["source_status_history_id"], ["status_history.id"]),
        sa.PrimaryKeyConstraint("promise_id"),
    )
    op.create_index("ix_civic_promises_grievance_id", "civic_promises", ["grievance_id"], unique=False)
    op.create_index("ix_civic_promises_department_id", "civic_promises", ["department_id"], unique=False)
    op.create_index("ix_civic_promises_idempotency_key", "civic_promises", ["idempotency_key"], unique=True)
    op.create_index("ix_civic_promises_extraction_batch_id", "civic_promises", ["extraction_batch_id"], unique=False)
    op.create_index("ix_civic_promises_status", "civic_promises", ["status"], unique=False)
    op.create_index("ix_civic_promises_due_at", "civic_promises", ["due_at"], unique=False)
    op.create_index("ix_civic_promises_grievance_status", "civic_promises", ["grievance_id", "status"], unique=False)
    op.create_index(
        "ix_civic_promises_dept_status_due",
        "civic_promises",
        ["department_id", "status", "due_at"],
        unique=False,
    )
    op.create_index("ix_civic_promises_status_due", "civic_promises", ["status", "due_at"], unique=False)

    op.create_table(
        "civic_promise_events",
        sa.Column("event_id", sa.String(length=36), nullable=False),
        sa.Column("promise_id", sa.String(length=36), nullable=False),
        sa.Column("grievance_id", sa.String(length=36), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("previous_status", sa.String(length=24), nullable=True),
        sa.Column("new_status", sa.String(length=24), nullable=False),
        sa.Column("previous_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("new_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("evidence_reference", sa.String(length=500), nullable=True),
        sa.Column("actor_type", sa.String(length=32), nullable=False),
        sa.Column("actor_id", sa.String(length=80), nullable=False),
        sa.Column("dedup_key", sa.String(length=160), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
        sa.ForeignKeyConstraint(["promise_id"], ["civic_promises.promise_id"]),
        sa.PrimaryKeyConstraint("event_id"),
    )
    op.create_index("ix_civic_promise_events_promise_id", "civic_promise_events", ["promise_id"], unique=False)
    op.create_index("ix_civic_promise_events_grievance_id", "civic_promise_events", ["grievance_id"], unique=False)
    op.create_index("ix_civic_promise_events_dedup_key", "civic_promise_events", ["dedup_key"], unique=True)
    op.create_index(
        "ix_civic_promise_events_promise_created",
        "civic_promise_events",
        ["promise_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_civic_promise_events_grievance_created",
        "civic_promise_events",
        ["grievance_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_civic_promise_events_grievance_created", table_name="civic_promise_events")
    op.drop_index("ix_civic_promise_events_promise_created", table_name="civic_promise_events")
    op.drop_index("ix_civic_promise_events_dedup_key", table_name="civic_promise_events")
    op.drop_index("ix_civic_promise_events_grievance_id", table_name="civic_promise_events")
    op.drop_index("ix_civic_promise_events_promise_id", table_name="civic_promise_events")
    op.drop_table("civic_promise_events")

    op.drop_index("ix_civic_promises_status_due", table_name="civic_promises")
    op.drop_index("ix_civic_promises_dept_status_due", table_name="civic_promises")
    op.drop_index("ix_civic_promises_grievance_status", table_name="civic_promises")
    op.drop_index("ix_civic_promises_due_at", table_name="civic_promises")
    op.drop_index("ix_civic_promises_status", table_name="civic_promises")
    op.drop_index("ix_civic_promises_extraction_batch_id", table_name="civic_promises")
    op.drop_index("ix_civic_promises_idempotency_key", table_name="civic_promises")
    op.drop_index("ix_civic_promises_department_id", table_name="civic_promises")
    op.drop_index("ix_civic_promises_grievance_id", table_name="civic_promises")
    op.drop_table("civic_promises")
