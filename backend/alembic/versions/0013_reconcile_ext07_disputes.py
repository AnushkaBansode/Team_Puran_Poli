"""Reconcile Extension 07 grievance_disputes column and missing indexes additively.

Revision ID: 0013_reconcile_ext07_disputes
Revises: 0012_extension07_reopen_esc
Create Date: 2026-12-30 08:52:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0013_reconcile_ext07_disputes"
down_revision: Union[str, Sequence[str], None] = "0012_extension07_reopen_esc"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_EXTENSION07_INDEXES: tuple[tuple[str, str, list[str], bool], ...] = (
    ("grievances", "ix_grievances_escalation_level", ["escalation_level"], False),
    ("grievances", "ix_grievances_human_intervention_required", ["human_intervention_required"], False),
    ("grievance_disputes", "ix_grievance_disputes_grievance_id", ["grievance_id"], False),
    ("grievance_disputes", "ix_grievance_disputes_citizen_session_id", ["citizen_session_id"], False),
    ("grievance_disputes", "ix_grievance_disputes_idempotency_key", ["idempotency_key"], True),
    ("grievance_disputes", "ix_grievance_disputes_status", ["status"], False),
    ("grievance_disputes", "ix_grievance_disputes_grievance_created", ["grievance_id", "created_at"], False),
    ("grievance_disputes", "ix_grievance_disputes_status_created", ["status", "created_at"], False),
    ("escalation_events", "ix_escalation_events_grievance_id", ["grievance_id"], False),
    ("escalation_events", "ix_escalation_events_trigger_id", ["trigger_id"], True),
    ("escalation_events", "ix_escalation_events_grievance_created", ["grievance_id", "created_at"], False),
    ("escalation_events", "ix_escalation_events_level_created", ["to_level", "created_at"], False),
)

_RECONCILED_INDEXES_FOR_DOWNGRADE: tuple[tuple[str, str], ...] = (
    ("escalation_events", "ix_escalation_events_level_created"),
    ("grievance_disputes", "ix_grievance_disputes_status_created"),
    ("grievance_disputes", "ix_grievance_disputes_status"),
)


def _index_exists(insp: sa.Inspector, table_name: str, index_name: str, cols: list[str], unique: bool) -> bool:
    indexes = insp.get_indexes(table_name)
    if any(idx.get("name") == index_name for idx in indexes):
        return True
    col_tuple = tuple(cols)
    if any(tuple(idx.get("column_names") or ()) == col_tuple and bool(idx.get("unique", False)) == unique for idx in indexes):
        return True
    if unique:
        uniques = insp.get_unique_constraints(table_name)
        if any(tuple(u.get("column_names") or ()) == col_tuple for u in uniques):
            return True
    return False


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_tables = set(insp.get_table_names())

    if "grievance_disputes" in existing_tables:
        dispute_cols = {c["name"] for c in insp.get_columns("grievance_disputes")}
        if "review_decision_note" not in dispute_cols:
            op.add_column(
                "grievance_disputes",
                sa.Column("review_decision_note", sa.Text(), nullable=True),
            )

    # Refresh inspector metadata after additive column change before verifying indexes.
    insp = sa.inspect(bind)
    for table_name, index_name, cols, is_unique in _EXTENSION07_INDEXES:
        if table_name not in existing_tables:
            continue
        if not _index_exists(insp, table_name, index_name, cols, is_unique):
            op.create_index(index_name, table_name, cols, unique=is_unique)


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_tables = set(insp.get_table_names())

    for table_name, index_name in _RECONCILED_INDEXES_FOR_DOWNGRADE:
        if table_name not in existing_tables:
            continue
        existing_indexes = {idx.get("name") for idx in insp.get_indexes(table_name)}
        if index_name in existing_indexes:
            op.drop_index(index_name, table_name=table_name)

    if "grievance_disputes" in existing_tables:
        dispute_cols = {c["name"] for c in insp.get_columns("grievance_disputes")}
        if "review_decision_note" in dispute_cols:
            op.drop_column("grievance_disputes", "review_decision_note")
