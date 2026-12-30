"""Add Extension 04 field verification, evidence archive, and approval tables.

Revision ID: 0015_extension04_fv
Revises: 0014_extension01_live_policy
Create Date: 2026-12-30 23:15:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0015_extension04_fv"
down_revision: Union[str, Sequence[str], None] = "0014_extension01_live_policy"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "grievance_evidence" not in existing_tables:
        op.create_table(
            "grievance_evidence",
            sa.Column("evidence_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("public_reference", sa.String(length=32), nullable=False),
            sa.Column("evidence_role", sa.String(length=16), nullable=False),
            sa.Column("evidence_version", sa.Integer(), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("uploaded_by_actor_type", sa.String(length=32), nullable=False),
            sa.Column("uploaded_by_actor_id", sa.String(length=80), nullable=False),
            sa.Column("uploaded_by_department_id", sa.String(length=16), nullable=True),
            sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("idempotency_key", sa.String(length=128), nullable=True),
            sa.Column("original_filename_sanitized", sa.String(length=120), nullable=False),
            sa.Column("mime_type", sa.String(length=32), nullable=False),
            sa.Column("image_format", sa.String(length=16), nullable=False),
            sa.Column("file_size_bytes", sa.Integer(), nullable=False),
            sa.Column("storage_key", sa.String(length=160), nullable=False),
            sa.Column("sha256_hash", sa.String(length=64), nullable=False),
            sa.Column("dhash_64", sa.String(length=16), nullable=True),
            sa.Column("phash_64", sa.String(length=16), nullable=True),
            sa.Column("fingerprints_json", sa.Text(), nullable=False),
            sa.Column("quality_json", sa.Text(), nullable=False),
            sa.Column("exif_json", sa.Text(), nullable=False),
            sa.Column("sensitive", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("identity_hiding", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("decoder_used", sa.String(length=32), nullable=False, server_default="pillow"),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
            sa.PrimaryKeyConstraint("evidence_id"),
            sa.UniqueConstraint("storage_key"),
            sa.UniqueConstraint("grievance_id", "idempotency_key", name="uq_fv_evidence_grv_idem"),
            sa.UniqueConstraint("grievance_id", "evidence_role", "evidence_version", name="uq_fv_evidence_role_ver"),
        )
        op.create_index("ix_grievance_evidence_grievance_id", "grievance_evidence", ["grievance_id"], unique=False)
        op.create_index(
            "ix_grievance_evidence_public_reference", "grievance_evidence", ["public_reference"], unique=False
        )
        op.create_index(
            "ix_grievance_evidence_uploaded_by_department_id",
            "grievance_evidence",
            ["uploaded_by_department_id"],
            unique=False,
        )
        op.create_index(
            "ix_fv_evidence_grv_role_active",
            "grievance_evidence",
            ["grievance_id", "evidence_role", "is_active"],
            unique=False,
        )
        op.create_index("ix_fv_evidence_sha256", "grievance_evidence", ["sha256_hash"], unique=False)
        op.create_index("ix_fv_evidence_dhash", "grievance_evidence", ["dhash_64"], unique=False)
        op.create_index("ix_fv_evidence_phash", "grievance_evidence", ["phash_64"], unique=False)
        op.create_index("ix_fv_evidence_uploaded_at", "grievance_evidence", ["uploaded_at"], unique=False)

    if "field_verifications" not in existing_tables:
        op.create_table(
            "field_verifications",
            sa.Column("verification_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("public_reference", sa.String(length=32), nullable=False),
            sa.Column("policy_version", sa.String(length=32), nullable=False),
            sa.Column("evidence_mode", sa.String(length=32), nullable=False),
            sa.Column("before_evidence_id", sa.String(length=36), nullable=True),
            sa.Column("before_evidence_version", sa.Integer(), nullable=True),
            sa.Column("after_evidence_id", sa.String(length=36), nullable=True),
            sa.Column("after_evidence_version", sa.Integer(), nullable=True),
            sa.Column("idempotency_key", sa.String(length=128), nullable=True),
            sa.Column("outcome", sa.String(length=32), nullable=False),
            sa.Column("human_review_required", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("additional_evidence_required", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("ai_assessment_status", sa.String(length=32), nullable=False, server_default="NOT_INVOKED"),
            sa.Column("linked_review_id", sa.String(length=36), nullable=True),
            sa.Column("matched_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("appeared_changed_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("suspicious_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("uncertain_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("missing_evidence_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("supporting_reasons_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("similarity_matches_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("distance_km_before_after", sa.Float(), nullable=True),
            sa.Column("distance_km_from_reference", sa.Float(), nullable=True),
            sa.Column("recommended_next_action", sa.Text(), nullable=False),
            sa.Column("advisory_disclaimer", sa.Text(), nullable=False),
            sa.Column("created_by_actor_id", sa.String(length=80), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.ForeignKeyConstraint(["after_evidence_id"], ["grievance_evidence.evidence_id"]),
            sa.ForeignKeyConstraint(["before_evidence_id"], ["grievance_evidence.evidence_id"]),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
            sa.ForeignKeyConstraint(["linked_review_id"], ["human_reviews.review_id"]),
            sa.PrimaryKeyConstraint("verification_id"),
            sa.UniqueConstraint("grievance_id", "idempotency_key", name="uq_fv_result_grv_idem"),
        )
        op.create_index("ix_field_verifications_grievance_id", "field_verifications", ["grievance_id"], unique=False)
        op.create_index(
            "ix_field_verifications_linked_review_id", "field_verifications", ["linked_review_id"], unique=False
        )
        op.create_index(
            "ix_fv_verifications_grv_created", "field_verifications", ["grievance_id", "created_at"], unique=False
        )
        op.create_index("ix_fv_verifications_outcome", "field_verifications", ["outcome"], unique=False)

    if "field_evidence_approvals" not in existing_tables:
        op.create_table(
            "field_evidence_approvals",
            sa.Column("approval_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("verification_id", sa.String(length=36), nullable=False),
            sa.Column("linked_review_id", sa.String(length=36), nullable=True),
            sa.Column("before_evidence_id", sa.String(length=36), nullable=True),
            sa.Column("before_evidence_version", sa.Integer(), nullable=True),
            sa.Column("after_evidence_id", sa.String(length=36), nullable=True),
            sa.Column("after_evidence_version", sa.Integer(), nullable=True),
            sa.Column("reviewer_actor_id", sa.String(length=80), nullable=False),
            sa.Column("decision", sa.String(length=32), nullable=False),
            sa.Column("reason", sa.Text(), nullable=False),
            sa.Column("decided_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"]),
            sa.ForeignKeyConstraint(["linked_review_id"], ["human_reviews.review_id"]),
            sa.ForeignKeyConstraint(["verification_id"], ["field_verifications.verification_id"]),
            sa.PrimaryKeyConstraint("approval_id"),
        )
        op.create_index(
            "ix_field_evidence_approvals_grievance_id", "field_evidence_approvals", ["grievance_id"], unique=False
        )
        op.create_index(
            "ix_field_evidence_approvals_linked_review_id",
            "field_evidence_approvals",
            ["linked_review_id"],
            unique=False,
        )
        op.create_index(
            "ix_fv_approvals_grv_decided", "field_evidence_approvals", ["grievance_id", "decided_at"], unique=False
        )
        op.create_index("ix_fv_approvals_verification", "field_evidence_approvals", ["verification_id"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "field_evidence_approvals" in existing_tables:
        op.drop_index("ix_fv_approvals_verification", table_name="field_evidence_approvals")
        op.drop_index("ix_fv_approvals_grv_decided", table_name="field_evidence_approvals")
        op.drop_index("ix_field_evidence_approvals_linked_review_id", table_name="field_evidence_approvals")
        op.drop_index("ix_field_evidence_approvals_grievance_id", table_name="field_evidence_approvals")
        op.drop_table("field_evidence_approvals")

    if "field_verifications" in existing_tables:
        op.drop_index("ix_fv_verifications_outcome", table_name="field_verifications")
        op.drop_index("ix_fv_verifications_grv_created", table_name="field_verifications")
        op.drop_index("ix_field_verifications_linked_review_id", table_name="field_verifications")
        op.drop_index("ix_field_verifications_grievance_id", table_name="field_verifications")
        op.drop_table("field_verifications")

    if "grievance_evidence" in existing_tables:
        op.drop_index("ix_fv_evidence_uploaded_at", table_name="grievance_evidence")
        op.drop_index("ix_fv_evidence_phash", table_name="grievance_evidence")
        op.drop_index("ix_fv_evidence_dhash", table_name="grievance_evidence")
        op.drop_index("ix_fv_evidence_sha256", table_name="grievance_evidence")
        op.drop_index("ix_fv_evidence_grv_role_active", table_name="grievance_evidence")
        op.drop_index("ix_grievance_evidence_uploaded_by_department_id", table_name="grievance_evidence")
        op.drop_index("ix_grievance_evidence_public_reference", table_name="grievance_evidence")
        op.drop_index("ix_grievance_evidence_grievance_id", table_name="grievance_evidence")
        op.drop_table("grievance_evidence")
