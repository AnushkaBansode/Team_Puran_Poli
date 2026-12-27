"""Additive Phase 5 schema: distributed SLA scheduler coordination lease and execution tracking.

Revision ID: 0009_distributed_sla_scheduler
Revises: 0008_grievance_review_concurrency
Create Date: 2026-12-26
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0009_distributed_sla_scheduler"
down_revision: Union[str, Sequence[str], None] = "0008_grievance_review_concurrency"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "scheduler_leases",
        sa.Column("lease_name", sa.String(length=64), nullable=False),
        sa.Column("owner_id", sa.String(length=128), nullable=True),
        sa.Column(
            "fencing_token",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            nullable=False,
            server_default="0",
        ),
        sa.Column("lease_acquired_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "execution_status",
            sa.String(length=32),
            nullable=False,
            server_default="IDLE",
        ),
        sa.Column("last_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_failed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_duration_ms", sa.Integer(), nullable=True),
        sa.Column("last_processed_count", sa.Integer(), nullable=True),
        sa.Column("last_error_summary", sa.String(length=500), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("lease_name"),
    )
    op.create_index(
        "ix_scheduler_leases_expires_at",
        "scheduler_leases",
        ["lease_expires_at"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_scheduler_leases_owner_token",
        "scheduler_leases",
        ["owner_id", "fencing_token"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_scheduler_leases_owner_token",
        table_name="scheduler_leases",
        if_exists=True,
    )
    op.drop_index(
        "ix_scheduler_leases_expires_at",
        table_name="scheduler_leases",
        if_exists=True,
    )
    op.drop_table("scheduler_leases")
