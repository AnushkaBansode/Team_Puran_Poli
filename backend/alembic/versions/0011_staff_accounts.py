"""Add persistent staff_accounts table for individual provisioned staff authentication.

Revision ID: 0011_staff_accounts
Revises: 0010_cache_ratelimit_indexes
Create Date: 2026-12-28 00:40:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0011_staff_accounts"
down_revision: Union[str, Sequence[str], None] = "0010_cache_ratelimit_indexes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "staff_accounts",
        sa.Column("staff_id", sa.String(length=36), nullable=False),
        sa.Column("username", sa.String(length=80), nullable=False),
        sa.Column("full_name", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("staff_tier", sa.String(length=32), nullable=False),
        sa.Column("department_id", sa.String(length=16), nullable=True),
        sa.Column("password_hash", sa.String(length=256), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("provisioned_by", sa.String(length=80), nullable=False, server_default="system"),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["department_id"], ["departments.department_id"]),
        sa.PrimaryKeyConstraint("staff_id"),
    )
    op.create_index("ix_staff_accounts_username", "staff_accounts", ["username"], unique=True)
    op.create_index("ix_staff_accounts_role", "staff_accounts", ["role"], unique=False)
    op.create_index("ix_staff_accounts_staff_tier", "staff_accounts", ["staff_tier"], unique=False)
    op.create_index("ix_staff_accounts_department_id", "staff_accounts", ["department_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_staff_accounts_department_id", table_name="staff_accounts")
    op.drop_index("ix_staff_accounts_staff_tier", table_name="staff_accounts")
    op.drop_index("ix_staff_accounts_role", table_name="staff_accounts")
    op.drop_index("ix_staff_accounts_username", table_name="staff_accounts")
    op.drop_table("staff_accounts")
