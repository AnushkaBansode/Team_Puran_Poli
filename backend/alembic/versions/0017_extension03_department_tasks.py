"""Add Extension 03 department tasks, DAG dependencies, transfer history, and hand-off escalations.

Revision ID: 0017_extension03_dept_tasks
Revises: 0016_extension05_silent_conn
Create Date: 2026-12-31 04:20:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0017_extension03_dept_tasks"
down_revision: Union[str, Sequence[str], None] = "0016_extension05_silent_conn"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _create_index_if_missing(inspector: sa.Inspector, table: str, name: str, columns: list[str]) -> None:
    existing = {idx["name"] for idx in inspector.get_indexes(table)}
    if name not in existing:
        op.create_index(name, table, columns, unique=False)


def _drop_index_if_exists(inspector: sa.Inspector, table: str, name: str) -> None:
    existing = {idx["name"] for idx in inspector.get_indexes(table)}
    if name in existing:
        op.drop_index(name, table_name=table)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    # 1. department_tasks
    if "department_tasks" not in existing_tables:
        op.create_table(
            "department_tasks",
            sa.Column("task_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("plan_key", sa.String(length=80), nullable=True),
            sa.Column("title", sa.String(length=200), nullable=False),
            sa.Column("description", sa.Text(), nullable=False),
            sa.Column("department_id", sa.String(length=16), nullable=False),
            sa.Column("owner_staff_id", sa.String(length=36), nullable=True),
            sa.Column("deadline_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("status", sa.String(length=32), nullable=False),
            sa.Column("is_required", sa.Boolean(), nullable=False),
            sa.Column("cancellation_approved_by_admin", sa.Boolean(), nullable=False),
            sa.Column("cancellation_reason", sa.String(length=400), nullable=True),
            sa.Column("progress_epoch", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("work_evidence_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("latest_milestone_type", sa.String(length=64), nullable=True),
            sa.Column("latest_evidence_summary", sa.String(length=500), nullable=True),
            sa.Column("latest_evidence_verified", sa.Boolean(), nullable=False),
            sa.Column("loop_reset_transfer_seq", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("handoff_frozen", sa.Boolean(), nullable=False),
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_by_actor_id", sa.String(length=80), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
            sa.ForeignKeyConstraint(["department_id"], ["departments.department_id"]),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["owner_staff_id"], ["staff_accounts.staff_id"]),
            sa.PrimaryKeyConstraint("task_id"),
            sa.UniqueConstraint("grievance_id", "plan_key", name="uq_dept_tasks_grievance_plan_key"),
        )
        inspector = sa.inspect(bind)
    _create_index_if_missing(inspector, "department_tasks", "ix_department_tasks_grievance_id", ["grievance_id"])
    _create_index_if_missing(inspector, "department_tasks", "ix_department_tasks_department_id", ["department_id"])
    _create_index_if_missing(inspector, "department_tasks", "ix_department_tasks_owner_staff_id", ["owner_staff_id"])
    _create_index_if_missing(inspector, "department_tasks", "ix_department_tasks_status", ["status"])
    _create_index_if_missing(inspector, "department_tasks", "ix_dept_tasks_grievance_status", ["grievance_id", "status"])
    _create_index_if_missing(inspector, "department_tasks", "ix_dept_tasks_dept_status", ["department_id", "status"])
    _create_index_if_missing(inspector, "department_tasks", "ix_dept_tasks_owner_status", ["owner_staff_id", "status"])
    _create_index_if_missing(inspector, "department_tasks", "ix_dept_tasks_deadline_at", ["deadline_at"])

    # 2. department_task_dependencies
    if "department_task_dependencies" not in existing_tables:
        op.create_table(
            "department_task_dependencies",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("prerequisite_task_id", sa.String(length=36), nullable=False),
            sa.Column("dependent_task_id", sa.String(length=36), nullable=False),
            sa.Column("created_by_actor_id", sa.String(length=80), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint("prerequisite_task_id <> dependent_task_id", name="ck_dept_task_dep_no_self"),
            sa.ForeignKeyConstraint(["dependent_task_id"], ["department_tasks.task_id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["prerequisite_task_id"], ["department_tasks.task_id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("prerequisite_task_id", "dependent_task_id", name="uq_dept_task_dep_edge"),
        )
        inspector = sa.inspect(bind)
    _create_index_if_missing(inspector, "department_task_dependencies", "ix_dept_task_deps_grievance", ["grievance_id"])
    _create_index_if_missing(inspector, "department_task_dependencies", "ix_dept_task_deps_dependent", ["dependent_task_id"])

    # 3. department_task_transfers
    if "department_task_transfers" not in existing_tables:
        op.create_table(
            "department_task_transfers",
            sa.Column("transfer_id", sa.String(length=36), nullable=False),
            sa.Column("task_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("seq_num", sa.Integer(), nullable=False),
            sa.Column("from_department_id", sa.String(length=16), nullable=False),
            sa.Column("to_department_id", sa.String(length=16), nullable=False),
            sa.Column("from_owner_staff_id", sa.String(length=36), nullable=True),
            sa.Column("to_owner_staff_id", sa.String(length=36), nullable=True),
            sa.Column("reason", sa.String(length=400), nullable=False),
            sa.Column("progress_epoch_at_transfer", sa.Integer(), nullable=False),
            sa.Column("outcome", sa.String(length=40), nullable=False),
            sa.Column("actor_type", sa.String(length=32), nullable=False),
            sa.Column("actor_id", sa.String(length=80), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["from_department_id"], ["departments.department_id"]),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["task_id"], ["department_tasks.task_id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["to_department_id"], ["departments.department_id"]),
            sa.PrimaryKeyConstraint("transfer_id"),
            sa.UniqueConstraint("task_id", "seq_num", name="uq_dept_task_transfer_seq"),
        )
        inspector = sa.inspect(bind)
    _create_index_if_missing(inspector, "department_task_transfers", "ix_department_task_transfers_task_id", ["task_id"])
    _create_index_if_missing(inspector, "department_task_transfers", "ix_dept_task_transfers_grievance", ["grievance_id"])
    _create_index_if_missing(inspector, "department_task_transfers", "ix_dept_task_transfers_task_seq", ["task_id", "seq_num"])

    # 4. department_task_handoff_escalations
    if "department_task_handoff_escalations" not in existing_tables:
        op.create_table(
            "department_task_handoff_escalations",
            sa.Column("escalation_id", sa.String(length=36), nullable=False),
            sa.Column("task_id", sa.String(length=36), nullable=False),
            sa.Column("grievance_id", sa.String(length=36), nullable=False),
            sa.Column("active_dispute_key", sa.String(length=36), nullable=True),
            sa.Column("cycle_path_json", sa.Text(), nullable=False),
            sa.Column("progress_epoch_at_loop", sa.Integer(), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False),
            sa.Column("assigned_senior_actor_id", sa.String(length=160), nullable=True),
            sa.Column("assignment_pending", sa.Boolean(), nullable=False),
            sa.Column("resolution_decision", sa.String(length=40), nullable=True),
            sa.Column("resolution_department_id", sa.String(length=16), nullable=True),
            sa.Column("resolution_owner_staff_id", sa.String(length=36), nullable=True),
            sa.Column("resolution_reason", sa.String(length=400), nullable=True),
            sa.Column("resolved_by_actor_id", sa.String(length=80), nullable=True),
            sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["grievance_id"], ["grievances.grievance_id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["resolution_department_id"], ["departments.department_id"]),
            sa.ForeignKeyConstraint(["resolution_owner_staff_id"], ["staff_accounts.staff_id"]),
            sa.ForeignKeyConstraint(["task_id"], ["department_tasks.task_id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("escalation_id"),
            sa.UniqueConstraint("active_dispute_key", name="uq_dept_task_active_handoff_esc"),
        )
        inspector = sa.inspect(bind)
    _create_index_if_missing(inspector, "department_task_handoff_escalations", "ix_department_task_handoff_escalations_task_id", ["task_id"])
    _create_index_if_missing(inspector, "department_task_handoff_escalations", "ix_department_task_handoff_escalations_status", ["status"])
    _create_index_if_missing(inspector, "department_task_handoff_escalations", "ix_dept_task_esc_status_senior", ["status", "assigned_senior_actor_id"])
    _create_index_if_missing(inspector, "department_task_handoff_escalations", "ix_dept_task_esc_grievance", ["grievance_id"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "department_task_handoff_escalations" in existing_tables:
        _drop_index_if_exists(inspector, "department_task_handoff_escalations", "ix_dept_task_esc_grievance")
        _drop_index_if_exists(inspector, "department_task_handoff_escalations", "ix_dept_task_esc_status_senior")
        _drop_index_if_exists(inspector, "department_task_handoff_escalations", "ix_department_task_handoff_escalations_status")
        _drop_index_if_exists(inspector, "department_task_handoff_escalations", "ix_department_task_handoff_escalations_task_id")
        op.drop_table("department_task_handoff_escalations")

    if "department_task_transfers" in existing_tables:
        _drop_index_if_exists(inspector, "department_task_transfers", "ix_dept_task_transfers_task_seq")
        _drop_index_if_exists(inspector, "department_task_transfers", "ix_dept_task_transfers_grievance")
        _drop_index_if_exists(inspector, "department_task_transfers", "ix_department_task_transfers_task_id")
        op.drop_table("department_task_transfers")

    if "department_task_dependencies" in existing_tables:
        _drop_index_if_exists(inspector, "department_task_dependencies", "ix_dept_task_deps_dependent")
        _drop_index_if_exists(inspector, "department_task_dependencies", "ix_dept_task_deps_grievance")
        op.drop_table("department_task_dependencies")

    if "department_tasks" in existing_tables:
        _drop_index_if_exists(inspector, "department_tasks", "ix_dept_tasks_deadline_at")
        _drop_index_if_exists(inspector, "department_tasks", "ix_dept_tasks_owner_status")
        _drop_index_if_exists(inspector, "department_tasks", "ix_dept_tasks_dept_status")
        _drop_index_if_exists(inspector, "department_tasks", "ix_dept_tasks_grievance_status")
        _drop_index_if_exists(inspector, "department_tasks", "ix_department_tasks_status")
        _drop_index_if_exists(inspector, "department_tasks", "ix_department_tasks_owner_staff_id")
        _drop_index_if_exists(inspector, "department_tasks", "ix_department_tasks_department_id")
        _drop_index_if_exists(inspector, "department_tasks", "ix_department_tasks_grievance_id")
        op.drop_table("department_tasks")
