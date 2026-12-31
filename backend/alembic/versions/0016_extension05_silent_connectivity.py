"""Add Extension 05 silent citizen waiting metadata and citizen_follow_ups tracking table.

Revision ID: 0016_extension05_silent_conn
Revises: 0015_extension04_fv
Create Date: 2026-12-31 00:45:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0016_extension05_silent_conn"
down_revision: Union[str, Sequence[str], None] = "0015_extension04_fv"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    grievance_cols = {col["name"] for col in inspector.get_columns("grievances")}
    grievance_indexes = {idx["name"] for idx in inspector.get_indexes("grievances")}

    if "waiting_for_citizen_since" not in grievance_cols:
        op.add_column("grievances", sa.Column("waiting_for_citizen_since", sa.DateTime(timezone=True), nullable=True))
    if "citizen_last_responded_at" not in grievance_cols:
        op.add_column("grievances", sa.Column("citizen_last_responded_at", sa.DateTime(timezone=True), nullable=True))
    if "follow_up_stage" not in grievance_cols:
        op.add_column(
            "grievances",
            sa.Column("follow_up_stage", sa.Integer(), nullable=False, server_default="0"),
        )
    if "next_follow_up_at" not in grievance_cols:
        op.add_column("grievances", sa.Column("next_follow_up_at", sa.DateTime(timezone=True), nullable=True))
    if "silence_status" not in grievance_cols:
        op.add_column(
            "grievances",
            sa.Column("silence_status", sa.String(length=32), nullable=False, server_default="NONE"),
        )

    if "ix_grievances_next_follow_up_at" not in grievance_indexes:
        op.create_index("ix_grievances_next_follow_up_at", "grievances", ["next_follow_up_at"], unique=False)
    if "ix_grievances_silence_status" not in grievance_indexes:
        op.create_index("ix_grievances_silence_status", "grievances", ["silence_status"], unique=False)
    if "ix_grievances_silence_followup" not in grievance_indexes:
        op.create_index(
            "ix_grievances_silence_followup",
            "grievances",
            ["status", "silence_status", "next_follow_up_at"],
            unique=False,
        )

    if "citizen_follow_ups" not in existing_tables:
        op.create_table(
            "citizen_follow_ups",
            sa.Column("follow_up_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("public_reference", sa.String(length=32), nullable=False),
            sa.Column("reminder_stage", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("event_type", sa.String(length=32), nullable=False, server_default="REMINDER_SCHEDULED"),
            sa.Column("notification_id", sa.String(length=36), nullable=True),
            sa.Column(
                "notification_channel",
                sa.String(length=64),
                nullable=False,
                server_default="SIMULATED_PORTAL_SINK",
            ),
            sa.Column("notified_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("citizen_responded_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("delivery_status", sa.String(length=32), nullable=False, server_default="PENDING"),
            sa.Column("status_note", sa.Text(), nullable=True),
            sa.Column("idempotency_key", sa.String(length=128), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
            sa.ForeignKeyConstraint(["notification_id"], ["notifications.notification_id"]),
            sa.PrimaryKeyConstraint("follow_up_id"),
            sa.UniqueConstraint("grievance_id", "idempotency_key", name="uq_citizen_follow_ups_grv_idem"),
        )
        op.create_index("ix_citizen_follow_ups_grievance_id", "citizen_follow_ups", ["grievance_id"], unique=False)
        op.create_index(
            "ix_citizen_follow_ups_public_reference", "citizen_follow_ups", ["public_reference"], unique=False
        )
        op.create_index(
            "ix_citizen_follow_ups_notification_id", "citizen_follow_ups", ["notification_id"], unique=False
        )
        op.create_index(
            "ix_citizen_follow_ups_grievance_stage",
            "citizen_follow_ups",
            ["grievance_id", "reminder_stage", "created_at"],
            unique=False,
        )
        op.create_index(
            "ix_citizen_follow_ups_delivery_status",
            "citizen_follow_ups",
            ["delivery_status", "created_at"],
            unique=False,
        )
        op.create_index("ix_citizen_follow_ups_notified_at", "citizen_follow_ups", ["notified_at"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "citizen_follow_ups" in existing_tables:
        follow_up_indexes = {idx["name"] for idx in inspector.get_indexes("citizen_follow_ups")}
        for idx_name in (
            "ix_citizen_follow_ups_notified_at",
            "ix_citizen_follow_ups_delivery_status",
            "ix_citizen_follow_ups_grievance_stage",
            "ix_citizen_follow_ups_notification_id",
            "ix_citizen_follow_ups_public_reference",
            "ix_citizen_follow_ups_grievance_id",
        ):
            if idx_name in follow_up_indexes:
                op.drop_index(idx_name, table_name="citizen_follow_ups")
        op.drop_table("citizen_follow_ups")

    grievance_cols = {col["name"] for col in inspector.get_columns("grievances")}
    grievance_indexes = {idx["name"] for idx in inspector.get_indexes("grievances")}

    for idx_name in (
        "ix_grievances_silence_followup",
        "ix_grievances_silence_status",
        "ix_grievances_next_follow_up_at",
    ):
        if idx_name in grievance_indexes:
            op.drop_index(idx_name, table_name="grievances")

    for col_name in (
        "silence_status",
        "next_follow_up_at",
        "follow_up_stage",
        "citizen_last_responded_at",
        "waiting_for_citizen_since",
    ):
        if col_name in grievance_cols:
            op.drop_column("grievances", col_name)
