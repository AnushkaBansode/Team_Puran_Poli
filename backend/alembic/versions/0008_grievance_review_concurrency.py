"""Additive Phase 2 Step 4.1 schema: optimistic concurrency version columns on grievances and human_reviews.

Revision ID: 0008_grievance_review_concurrency
Revises: 0007_intake_session_leases
Create Date: 2026-12-26
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0008_grievance_review_concurrency"
down_revision: Union[str, Sequence[str], None] = "0007_intake_session_leases"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "grievances",
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "human_reviews",
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    op.drop_column("human_reviews", "version")
    op.drop_column("grievances", "version")
