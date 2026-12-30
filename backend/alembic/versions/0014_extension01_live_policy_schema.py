"""Add Extension 01 dynamic policy versions, field definitions, local rules, and grievance policy tracking.

Revision ID: 0014_extension01_live_policy
Revises: 0013_reconcile_ext07_disputes
Create Date: 2026-12-30 18:45:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0014_extension01_live_policy"
down_revision: Union[str, Sequence[str], None] = "0013_reconcile_ext07_disputes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("categories", sa.Column("required_fields", sa.Text(), nullable=True))
    op.add_column("categories", sa.Column("evidence_mode", sa.String(length=32), nullable=True))
    op.add_column("categories", sa.Column("escalation_hours", sa.String(length=32), nullable=True))

    op.add_column(
        "grievances",
        sa.Column("policy_version_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column("grievances", sa.Column("policy_history_json", sa.Text(), nullable=True))
    op.add_column("grievances", sa.Column("answers_json", sa.Text(), nullable=True))
    op.add_column("grievances", sa.Column("missing_required_fields_json", sa.Text(), nullable=True))
    op.add_column("grievances", sa.Column("evidence_mode", sa.String(length=32), nullable=True))
    op.add_column("grievances", sa.Column("escalation_hours", sa.String(length=32), nullable=True))

    op.create_table(
        "policy_versions",
        sa.Column("version_id", sa.String(length=36), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("version_label", sa.String(length=64), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False, server_default="DATASET"),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="ACTIVE"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("snapshot_hash", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
        sa.Column("snapshot_json", sa.Text(), nullable=False),
        sa.Column("re_evaluated_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error_detail", sa.Text(), nullable=True),
        sa.Column("activated_by", sa.String(length=80), nullable=False),
        sa.Column("activated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.PrimaryKeyConstraint("version_id"),
    )
    op.create_index("ix_policy_versions_version_number", "policy_versions", ["version_number"], unique=True)
    op.create_index("ix_policy_versions_version_label", "policy_versions", ["version_label"], unique=True)
    op.create_index("ix_policy_versions_status", "policy_versions", ["status"], unique=False)
    op.create_index("ix_policy_versions_is_active", "policy_versions", ["is_active"], unique=False)
    op.create_index("ix_policy_versions_snapshot_hash", "policy_versions", ["snapshot_hash"], unique=False)
    op.create_index("ix_policy_versions_idempotency_key", "policy_versions", ["idempotency_key"], unique=True)
    op.create_index("ix_policy_versions_status_created", "policy_versions", ["status", "created_at"], unique=False)

    op.create_table(
        "policy_field_definitions",
        sa.Column("field_id", sa.String(length=64), nullable=False),
        sa.Column("prompt", sa.String(length=240), nullable=False),
        sa.Column("field_type", sa.String(length=32), nullable=False),
        sa.Column("constraint_spec", sa.String(length=255), nullable=True),
        sa.Column("display_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("active_version_number", sa.Integer(), nullable=False, server_default="1"),
        sa.PrimaryKeyConstraint("field_id"),
    )

    op.create_table(
        "policy_local_rules",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("category_id", sa.String(length=16), nullable=False),
        sa.Column("taluka", sa.String(length=80), nullable=False),
        sa.Column("department_id", sa.String(length=16), nullable=False),
        sa.Column("sla_days", sa.Integer(), nullable=False),
        sa.Column("require_review", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.ForeignKeyConstraint(["category_id"], ["categories.category_id"]),
        sa.ForeignKeyConstraint(["department_id"], ["departments.department_id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_policy_local_rules_category_id", "policy_local_rules", ["category_id"], unique=False)
    op.create_index("ix_policy_local_rules_taluka", "policy_local_rules", ["taluka"], unique=False)
    op.create_index("ix_policy_local_rules_department_id", "policy_local_rules", ["department_id"], unique=False)
    op.create_index("ix_policy_local_rules_cat_taluka", "policy_local_rules", ["category_id", "taluka"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_policy_local_rules_cat_taluka", table_name="policy_local_rules")
    op.drop_index("ix_policy_local_rules_department_id", table_name="policy_local_rules")
    op.drop_index("ix_policy_local_rules_taluka", table_name="policy_local_rules")
    op.drop_index("ix_policy_local_rules_category_id", table_name="policy_local_rules")
    op.drop_table("policy_local_rules")

    op.drop_table("policy_field_definitions")

    op.drop_index("ix_policy_versions_status_created", table_name="policy_versions")
    op.drop_index("ix_policy_versions_idempotency_key", table_name="policy_versions")
    op.drop_index("ix_policy_versions_snapshot_hash", table_name="policy_versions")
    op.drop_index("ix_policy_versions_is_active", table_name="policy_versions")
    op.drop_index("ix_policy_versions_status", table_name="policy_versions")
    op.drop_index("ix_policy_versions_version_label", table_name="policy_versions")
    op.drop_index("ix_policy_versions_version_number", table_name="policy_versions")
    op.drop_table("policy_versions")

    op.drop_column("grievances", "escalation_hours")
    op.drop_column("grievances", "evidence_mode")
    op.drop_column("grievances", "missing_required_fields_json")
    op.drop_column("grievances", "answers_json")
    op.drop_column("grievances", "policy_history_json")
    op.drop_column("grievances", "policy_version_number")

    op.drop_column("categories", "escalation_hours")
    op.drop_column("categories", "evidence_mode")
    op.drop_column("categories", "required_fields")
