"""Add Zero-Complaint Civic Alerts tables and indexes.

Revision ID: 0017_civic_alerts
Revises: 0016_extension05_silent_conn
Create Date: 2026-12-31 07:15:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0017_civic_alerts"
down_revision: Union[str, Sequence[str], None] = "0016_extension05_silent_conn"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "civic_alerts" not in existing_tables:
        op.create_table(
            "civic_alerts",
            sa.Column("alert_id", sa.String(length=36), nullable=False),
            sa.Column("incident_id", sa.String(length=36), nullable=True),
            sa.Column("category_id", sa.String(length=16), nullable=False),
            sa.Column("department_id", sa.String(length=16), nullable=False),
            sa.Column("broad_location_taluka", sa.String(length=80), nullable=False),
            sa.Column("broad_location_locality", sa.String(length=120), nullable=False),
            sa.Column("normalized_taluka", sa.String(length=80), nullable=False),
            sa.Column("normalized_locality", sa.String(length=120), nullable=False),
            sa.Column("public_title", sa.String(length=180), nullable=False),
            sa.Column("public_summary", sa.Text(), nullable=False),
            sa.Column(
                "generation_source",
                sa.String(length=32),
                nullable=False,
                server_default="DETERMINISTIC",
            ),
            sa.Column(
                "lifecycle_status",
                sa.String(length=32),
                nullable=False,
                server_default="DRAFT",
            ),
            sa.Column(
                "public_progress_status",
                sa.String(length=32),
                nullable=False,
                server_default="INVESTIGATING",
            ),
            sa.Column(
                "physical_repair_verified",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
            sa.Column("proposed_by_actor_id", sa.String(length=80), nullable=False),
            sa.Column("approved_by_actor_id", sa.String(length=80), nullable=True),
            sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("withdrawn_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("withdrawal_reason", sa.String(length=300), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("resolution_public_note", sa.String(length=400), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
            sa.ForeignKeyConstraint(["incident_id"], ["incidents.incident_id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["category_id"], ["categories.category_id"]),
            sa.ForeignKeyConstraint(["department_id"], ["departments.department_id"]),
            sa.PrimaryKeyConstraint("alert_id"),
            sa.UniqueConstraint("incident_id", name="uq_civic_alerts_incident_id"),
        )
        op.create_index("ix_civic_alerts_incident_id", "civic_alerts", ["incident_id"], unique=False)
        op.create_index("ix_civic_alerts_category_id", "civic_alerts", ["category_id"], unique=False)
        op.create_index("ix_civic_alerts_department_id", "civic_alerts", ["department_id"], unique=False)
        op.create_index("ix_civic_alerts_normalized_taluka", "civic_alerts", ["normalized_taluka"], unique=False)
        op.create_index("ix_civic_alerts_normalized_locality", "civic_alerts", ["normalized_locality"], unique=False)
        op.create_index("ix_civic_alerts_lifecycle_status", "civic_alerts", ["lifecycle_status"], unique=False)
        op.create_index(
            "ix_civic_alerts_active_lookup",
            "civic_alerts",
            ["lifecycle_status", "normalized_taluka", "normalized_locality"],
            unique=False,
        )
        op.create_index(
            "ix_civic_alerts_dept_status",
            "civic_alerts",
            ["department_id", "lifecycle_status"],
            unique=False,
        )
        op.create_index("ix_civic_alerts_expires_at", "civic_alerts", ["expires_at"], unique=False)

    if "civic_alert_public_updates" not in existing_tables:
        op.create_table(
            "civic_alert_public_updates",
            sa.Column("update_id", sa.String(length=36), nullable=False),
            sa.Column("alert_id", sa.String(length=36), nullable=False),
            sa.Column("public_progress_status", sa.String(length=32), nullable=False),
            sa.Column("public_message", sa.String(length=400), nullable=False),
            sa.Column(
                "physical_repair_verified",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
            sa.Column("recorded_by_actor_id", sa.String(length=80), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.ForeignKeyConstraint(["alert_id"], ["civic_alerts.alert_id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("update_id"),
        )
        op.create_index(
            "ix_civic_alert_public_updates_alert_id",
            "civic_alert_public_updates",
            ["alert_id"],
            unique=False,
        )
        op.create_index(
            "ix_civic_alert_updates_alert_created",
            "civic_alert_public_updates",
            ["alert_id", "created_at"],
            unique=False,
        )

    if "civic_alert_affected_citizens" not in existing_tables:
        op.create_table(
            "civic_alert_affected_citizens",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("alert_id", sa.String(length=36), nullable=False),
            sa.Column("citizen_identity_key", sa.String(length=64), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.ForeignKeyConstraint(["alert_id"], ["civic_alerts.alert_id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("alert_id", "citizen_identity_key", name="uq_civic_alert_affected_citizen"),
        )
        op.create_index(
            "ix_civic_alert_affected_citizens_alert_id",
            "civic_alert_affected_citizens",
            ["alert_id"],
            unique=False,
        )
        op.create_index(
            "ix_civic_alert_affected_citizens_citizen_identity_key",
            "civic_alert_affected_citizens",
            ["citizen_identity_key"],
            unique=False,
        )
        op.create_index(
            "ix_civic_alert_affected_alert_active",
            "civic_alert_affected_citizens",
            ["alert_id", "is_active"],
            unique=False,
        )

    if "citizen_locality_subscriptions" not in existing_tables:
        op.create_table(
            "citizen_locality_subscriptions",
            sa.Column("subscription_id", sa.String(length=36), nullable=False),
            sa.Column("citizen_identity_key", sa.String(length=64), nullable=False),
            sa.Column("broad_location_taluka", sa.String(length=80), nullable=False),
            sa.Column("broad_location_locality", sa.String(length=120), nullable=False),
            sa.Column("normalized_taluka", sa.String(length=80), nullable=False),
            sa.Column("normalized_locality", sa.String(length=120), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.PrimaryKeyConstraint("subscription_id"),
            sa.UniqueConstraint(
                "citizen_identity_key",
                "normalized_taluka",
                "normalized_locality",
                name="uq_citizen_locality_subscription",
            ),
        )
        op.create_index(
            "ix_citizen_locality_subscriptions_citizen_identity_key",
            "citizen_locality_subscriptions",
            ["citizen_identity_key"],
            unique=False,
        )
        op.create_index(
            "ix_citizen_locality_sub_lookup",
            "citizen_locality_subscriptions",
            ["normalized_taluka", "normalized_locality", "is_active"],
            unique=False,
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    for table_name, indexes in (
        (
            "citizen_locality_subscriptions",
            (
                "ix_citizen_locality_sub_lookup",
                "ix_citizen_locality_subscriptions_citizen_identity_key",
            ),
        ),
        (
            "civic_alert_affected_citizens",
            (
                "ix_civic_alert_affected_alert_active",
                "ix_civic_alert_affected_citizens_citizen_identity_key",
                "ix_civic_alert_affected_citizens_alert_id",
            ),
        ),
        (
            "civic_alert_public_updates",
            (
                "ix_civic_alert_updates_alert_created",
                "ix_civic_alert_public_updates_alert_id",
            ),
        ),
        (
            "civic_alerts",
            (
                "ix_civic_alerts_expires_at",
                "ix_civic_alerts_dept_status",
                "ix_civic_alerts_active_lookup",
                "ix_civic_alerts_lifecycle_status",
                "ix_civic_alerts_normalized_locality",
                "ix_civic_alerts_normalized_taluka",
                "ix_civic_alerts_department_id",
                "ix_civic_alerts_category_id",
                "ix_civic_alerts_incident_id",
            ),
        ),
    ):
        if table_name in existing_tables:
            existing_indexes = {idx["name"] for idx in inspector.get_indexes(table_name)}
            for idx_name in indexes:
                if idx_name in existing_indexes:
                    op.drop_index(idx_name, table_name=table_name)
            op.drop_table(table_name)
