"""Additive Phase 6 schema: distributed rate limit counters, cache versions, and composite query indexes.

Revision ID: 0010_caching_rate_limiting_indexes
Revises: 0009_distributed_sla_scheduler
Create Date: 2026-12-27
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0010_caching_rate_limiting_indexes"
down_revision: Union[str, Sequence[str], None] = "0009_distributed_sla_scheduler"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


PHASE6_INDEXES: tuple[tuple[str, str, list[str]], ...] = (
    ("ix_incidents_last_seen_at", "incidents", ["last_seen_at"]),
    ("ix_grievances_dept_status_created_at", "grievances", ["department_id", "status", "created_at"]),
    ("ix_escalations_ack_created_at", "escalations", ["acknowledged", "created_at"]),
    ("ix_human_reviews_decision_created_at", "human_reviews", ["decision", "created_at"]),
    ("ix_audit_events_actor_type_timestamp", "audit_events", ["actor_type", "timestamp"]),
)


def upgrade() -> None:
    op.create_table(
        "rate_limit_counters",
        sa.Column("bucket_key", sa.String(length=128), nullable=False),
        sa.Column(
            "window_start_epoch",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            nullable=False,
        ),
        sa.Column("request_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("bucket_key", "window_start_epoch"),
    )
    op.create_index(
        "ix_rate_limit_counters_expires_at",
        "rate_limit_counters",
        ["expires_at"],
        unique=False,
        if_not_exists=True,
    )

    op.create_table(
        "cache_versions",
        sa.Column("namespace", sa.String(length=64), nullable=False),
        sa.Column(
            "version",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            nullable=False,
            server_default="1",
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("namespace"),
    )

    for index_name, table_name, columns in PHASE6_INDEXES:
        op.create_index(index_name, table_name, columns, unique=False, if_not_exists=True)


def downgrade() -> None:
    for index_name, table_name, _columns in reversed(PHASE6_INDEXES):
        op.drop_index(index_name, table_name=table_name, if_exists=True)
    op.drop_table("cache_versions")
    op.drop_index(
        "ix_rate_limit_counters_expires_at",
        table_name="rate_limit_counters",
        if_exists=True,
    )
    op.drop_table("rate_limit_counters")
