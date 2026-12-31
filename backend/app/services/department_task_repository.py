"""Isolated persistence & canonical locking repository for Extension 03.

Canonical lock ordering (prevents AB-BA deadlocks across multi-row transactions):
  1. Parent ``Grievance`` (reusing ``concurrency_service.lock_grievance_for_update``)
  2. ``DepartmentTask`` rows sorted ascending by ``task_id``
  3. ``DepartmentTaskHandoffEscalation`` row(s) sorted ascending by ``escalation_id``

Does NOT modify ``concurrency_service.py`` or any existing database tables.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.department_task_models import (
    DepartmentTask,
    DepartmentTaskDependency,
    DepartmentTaskHandoffEscalation,
    DepartmentTaskTransfer,
)
from app.db.models import Department, Grievance, StaffAccount
from app.services.concurrency_service import is_postgresql_session


def get_grievance(db: Session, grievance_id: str) -> Grievance | None:
    return db.get(Grievance, grievance_id)


def get_department(db: Session, department_id: str) -> Department | None:
    return db.get(Department, department_id)


def get_staff_account(db: Session, staff_id: str) -> StaffAccount | None:
    return db.get(StaffAccount, staff_id)


def get_task(db: Session, task_id: str, *, for_update: bool = False) -> DepartmentTask | None:
    stmt = select(DepartmentTask).where(DepartmentTask.task_id == task_id)
    if for_update:
        stmt = stmt.execution_options(populate_existing=True)
        if is_postgresql_session(db):
            stmt = stmt.with_for_update()
    return db.scalar(stmt)


def list_tasks_for_grievance(
    db: Session,
    grievance_id: str,
    *,
    for_update: bool = False,
) -> list[DepartmentTask]:
    stmt = (
        select(DepartmentTask)
        .where(DepartmentTask.grievance_id == grievance_id)
        .order_by(DepartmentTask.task_id.asc())
    )
    if for_update:
        stmt = stmt.execution_options(populate_existing=True)
        if is_postgresql_session(db):
            stmt = stmt.with_for_update()
    return list(db.scalars(stmt).all())


def list_tasks_by_plan_key(
    db: Session,
    *,
    grievance_id: str,
    plan_key: str,
) -> list[DepartmentTask]:
    stmt = select(DepartmentTask).where(
        DepartmentTask.grievance_id == grievance_id,
        DepartmentTask.plan_key == plan_key,
    )
    return list(db.scalars(stmt).all())


def list_dependencies_for_grievance(
    db: Session,
    grievance_id: str,
) -> list[DepartmentTaskDependency]:
    stmt = (
        select(DepartmentTaskDependency)
        .where(DepartmentTaskDependency.grievance_id == grievance_id)
        .order_by(
            DepartmentTaskDependency.prerequisite_task_id.asc(),
            DepartmentTaskDependency.dependent_task_id.asc(),
        )
    )
    return list(db.scalars(stmt).all())


def list_transfers_for_task(
    db: Session,
    task_id: str,
) -> list[DepartmentTaskTransfer]:
    stmt = (
        select(DepartmentTaskTransfer)
        .where(DepartmentTaskTransfer.task_id == task_id)
        .order_by(DepartmentTaskTransfer.seq_num.asc())
    )
    return list(db.scalars(stmt).all())


def get_next_transfer_seq(db: Session, task_id: str) -> int:
    current_max = db.scalar(
        select(func.max(DepartmentTaskTransfer.seq_num)).where(
            DepartmentTaskTransfer.task_id == task_id
        )
    )
    return int(current_max or 0) + 1


def get_open_escalation_for_task(
    db: Session,
    task_id: str,
    *,
    for_update: bool = False,
) -> DepartmentTaskHandoffEscalation | None:
    stmt = select(DepartmentTaskHandoffEscalation).where(
        DepartmentTaskHandoffEscalation.task_id == task_id,
        DepartmentTaskHandoffEscalation.status == "OPEN",
    )
    if for_update:
        stmt = stmt.execution_options(populate_existing=True)
        if is_postgresql_session(db):
            stmt = stmt.with_for_update()
    return db.scalar(stmt)


def get_escalation(
    db: Session,
    escalation_id: str,
    *,
    for_update: bool = False,
) -> DepartmentTaskHandoffEscalation | None:
    stmt = select(DepartmentTaskHandoffEscalation).where(
        DepartmentTaskHandoffEscalation.escalation_id == escalation_id
    )
    if for_update:
        stmt = stmt.execution_options(populate_existing=True)
        if is_postgresql_session(db):
            stmt = stmt.with_for_update()
    return db.scalar(stmt)


def list_escalations(
    db: Session,
    *,
    status_filter: str | None = None,
    department_id: str | None = None,
    limit: int = 100,
) -> list[DepartmentTaskHandoffEscalation]:
    stmt = select(DepartmentTaskHandoffEscalation)
    if status_filter:
        stmt = stmt.where(DepartmentTaskHandoffEscalation.status == status_filter)
    if department_id:
        stmt = stmt.join(
            DepartmentTask,
            DepartmentTask.task_id == DepartmentTaskHandoffEscalation.task_id,
        ).where(DepartmentTask.department_id == department_id)
    stmt = stmt.order_by(DepartmentTaskHandoffEscalation.created_at.desc()).limit(
        max(1, min(limit, 200))
    )
    return list(db.scalars(stmt).all())
