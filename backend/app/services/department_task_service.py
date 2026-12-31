"""Core orchestration service for Extension 03: Department Dependencies & Hand-off Loops.

Responsibilities:
- Atomic multi-department task-plan creation (with plan_key deduplication & DAG check).
- Strict RBAC, department isolation & sensitive-grievance protection.
- Owner/department validation against real ``Department`` & ``StaffAccount`` tables.
- Dependency enforcement on start & completion (server-derived READY/BLOCKED states).
- Structured meaningful progress recording (increments ``progress_epoch``).
- Safe reopening (immediately re-blocks dependent tasks).
- Authorized cancellation (required tasks never bypass parent closure unless waived by admin).
- Transfer delegation to ``task_handoff_service`` (commits loop freeze+escalation atomically).
- Independent ``check_grievance_tasks_complete`` closure helper (Phase 3 integrates into
  ``grievance_service.update_grievance_status``).

Zero modifications to existing shared services or tables.
"""

from __future__ import annotations

from datetime import datetime, timezone
import threading
from typing import Any
from uuid import uuid4
import weakref

from fastapi import HTTPException, status
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import ActorContext
from app.db.department_task_models import DepartmentTask, DepartmentTaskDependency
from app.db.models import Grievance
from app.schemas.department_task_models import (
    DepartmentTaskOut,
    DisputeResolutionDecision,
    GrievanceClosureCheckOut,
    HandoffEscalationOut,
    IncompleteRequiredTaskInfo,
    ProgressMilestoneType,
    TaskDependencyEdgeOut,
    TaskPlanItemInput,
    TaskTransferAttemptResult,
    TaskTransferRecordOut,
)
from app.services import department_task_repository as repo
from app.services import task_dependency_service as dep_svc
from app.services import task_handoff_service as handoff_svc
from app.services.audit_service import write_audit_event
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    lock_grievance_for_update,
    sqlite_entity_lock_scope,
)

_ALLOWED_STAFF_ROLES = frozenset({"OFFICER", "SUPERVISOR"})
_TERMINAL_GRIEVANCE_STATUSES = frozenset({"RESOLVED", "CLOSED"})
_DEPARTMENT_TASKS_TABLE_LOCK = threading.Lock()
_DEPARTMENT_TASKS_TABLE_BINDS: "weakref.WeakKeyDictionary[Any, bool]" = weakref.WeakKeyDictionary()


def _department_tasks_table_ready(db: Session) -> bool:
    """Return True once the `department_tasks` table exists on this bind (cached per engine)."""
    try:
        bind = db.get_bind()
        if bind is None:
            return False
        with _DEPARTMENT_TASKS_TABLE_LOCK:
            if _DEPARTMENT_TASKS_TABLE_BINDS.get(bind):
                return True
        ready = bool(sa_inspect(bind).has_table("department_tasks"))
        if ready:
            with _DEPARTMENT_TASKS_TABLE_LOCK:
                _DEPARTMENT_TASKS_TABLE_BINDS[bind] = True
        return ready
    except Exception:
        return False


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _is_district_admin(actor: ActorContext) -> bool:
    return actor.actor_type == "SUPERVISOR" and actor.department_id is None


def _require_staff_actor(actor: ActorContext) -> None:
    if actor.actor_type not in _ALLOWED_STAFF_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{actor.actor_type}' is not authorized for department task operations.",
        )
    if actor.actor_type == "OFFICER" and not actor.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer lacks an authorized department.",
        )


def _check_sensitive_access(actor: ActorContext, grievance: Grievance) -> None:
    """Preserve strict sensitive/identity-hiding complaint protections."""
    if grievance.sensitive or grievance.identity_hiding:
        if actor.actor_type == "OFFICER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SENSITIVE_GRIEVANCE_RESTRICTED: Ordinary officers cannot manage sensitive grievance tasks.",
            )


def _validate_owner(
    db: Session,
    *,
    owner_staff_id: str | None,
    department_id: str,
) -> None:
    if owner_staff_id is None:
        return
    staff = repo.get_staff_account(db, owner_staff_id)
    if staff is None or not staff.is_active:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="INVALID_OWNER: Staff account does not exist or is inactive.",
        )
    if staff.department_id != department_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="OWNER_DEPARTMENT_MISMATCH: Staff owner does not belong to assigned department.",
        )


def _serialize_task(
    task: DepartmentTask,
    *,
    tasks_by_id: dict[str, DepartmentTask],
    prereqs_map: dict[str, list[str]],
    dependents_map: dict[str, list[str]],
) -> DepartmentTaskOut:
    prereq_ids = prereqs_map.get(task.task_id, [])
    dependent_ids = dependents_map.get(task.task_id, [])
    effective_status, unmet_ids = dep_svc.compute_effective_task_status(
        task,
        tasks_by_id=tasks_by_id,
        prereq_ids=prereq_ids,
    )
    return DepartmentTaskOut(
        task_id=task.task_id,
        grievance_id=task.grievance_id,
        plan_key=task.plan_key,
        title=task.title,
        description=task.description,
        department_id=task.department_id,
        owner_staff_id=task.owner_staff_id,
        deadline_at=_ensure_utc(task.deadline_at),
        stored_status=task.status,  # type: ignore[arg-type]
        effective_status=effective_status,
        is_required=bool(task.is_required),
        cancellation_approved_by_admin=bool(task.cancellation_approved_by_admin),
        progress_epoch=int(task.progress_epoch),
        work_evidence_count=int(task.work_evidence_count),
        latest_milestone_type=task.latest_milestone_type,
        latest_evidence_summary=task.latest_evidence_summary,
        latest_evidence_verified=bool(task.latest_evidence_verified),
        handoff_frozen=bool(task.handoff_frozen),
        prerequisite_task_ids=prereq_ids,
        unmet_prerequisite_ids=unmet_ids,
        dependent_task_ids=dependent_ids,
        completed_at=_ensure_utc(task.completed_at),
        created_by_actor_id=task.created_by_actor_id,
        created_at=_ensure_utc(task.created_at) or _utcnow(),
        updated_at=_ensure_utc(task.updated_at) or _utcnow(),
        version=int(task.version),
    )


def _serialize_grievance_tasks(db: Session, grievance_id: str) -> list[DepartmentTaskOut]:
    if not _department_tasks_table_ready(db):
        return GrievanceClosureCheckOut(
            grievance_id=grievance_id,
            has_linked_tasks=False,
            can_close=True,
            total_task_count=0,
            required_task_count=0,
            completed_required_count=0,
            incomplete_required_tasks=[],
            reason="Department tasks table not initialized yet; existing grievance workflow applies.",
        )

    tasks = repo.list_tasks_for_grievance(db, grievance_id)
    edges = repo.list_dependencies_for_grievance(db, grievance_id)
    ordered = dep_svc.topological_sort_tasks(tasks, edges)
    tasks_by_id = {t.task_id: t for t in tasks}
    prereqs_map, dependents_map = dep_svc.build_dependency_maps(edges)
    return [
        _serialize_task(
            t,
            tasks_by_id=tasks_by_id,
            prereqs_map=prereqs_map,
            dependents_map=dependents_map,
        )
        for t in ordered
    ]


def create_task_plan(
    db: Session,
    *,
    grievance_id: str,
    items: list[TaskPlanItemInput],
    actor: ActorContext,
    plan_namespace: str | None = None,
) -> list[DepartmentTaskOut]:
    """Atomically create one or more linked tasks + DAG dependencies under one Grievance.

    - Cross-department plans require DISTRICT_ADMIN (SUPERVISOR with ``department_id=None``).
    - Department-scoped staff may only create tasks for their own department.
    - Never modifies parent ``Grievance.due_at`` or creates duplicate grievance tickets.
    """
    _require_staff_actor(actor)
    if not items:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Task plan must include at least one task.",
        )

    client_keys = [i.client_key.strip() for i in items]
    if len(client_keys) != len(set(client_keys)):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Duplicate client_key entries inside task plan.",
        )

    distinct_depts = {i.department_id for i in items}
    if not _is_district_admin(actor):
        if actor.actor_type == "OFFICER" and len(distinct_depts) > 1:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CROSS_DEPARTMENT_PLAN_FORBIDDEN: Authorized district administrator required for multi-department plans.",
            )
        if actor.department_id and any(d != actor.department_id for d in distinct_depts):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CROSS_DEPARTMENT_ASSIGN_FORBIDDEN: Cannot create tasks assigned to another department.",
            )

    # Validate DAG acyclic structure before opening row locks
    raw_edges = [
        (pk.strip(), item.client_key.strip())
        for item in items
        for pk in item.prerequisite_keys
    ]
    dep_svc.validate_plan_edges_acyclic(raw_edges, set(client_keys))

    for item in items:
        if repo.get_department(db, item.department_id) is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"UNKNOWN_DEPARTMENT: '{item.department_id}' does not exist.",
            )
        _validate_owner(
            db,
            owner_staff_id=item.owner_staff_id,
            department_id=item.department_id,
        )

    ns_prefix = (plan_namespace or "").strip()
    now = _utcnow()

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
        grievance = lock_grievance_for_update(db, grievance_id)
        _check_sensitive_access(actor, grievance)
        if grievance.status in _TERMINAL_GRIEVANCE_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot attach new tasks to grievance in terminal status '{grievance.status}'.",
            )
        if not _is_district_admin(actor) and actor.department_id and grievance.department_id != actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Grievance belongs to another department.",
            )

        # Idempotent check on plan keys
        created_tasks_by_key: dict[str, DepartmentTask] = {}
        for item in items:
            c_key = item.client_key.strip()
            p_key = f"{ns_prefix}:{c_key}" if ns_prefix else c_key
            existing = repo.list_tasks_by_plan_key(db, grievance_id=grievance_id, plan_key=p_key)
            if existing:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"DUPLICATE_TASK_PLAN: Task with plan_key '{p_key}' already exists on this grievance.",
                )
            deadline = _ensure_utc(item.deadline_at)
            if deadline is not None and deadline < now - (now - now):
                # Allow any explicit deadline unless obviously invalid before creation time
                created_at_ref = _ensure_utc(grievance.created_at) or now
                if deadline < created_at_ref:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail="INVALID_DEADLINE: Task deadline cannot precede grievance creation time.",
                    )

            row = DepartmentTask(
                task_id=str(uuid4()),
                grievance_id=grievance_id,
                plan_key=p_key,
                title=" ".join(item.title.strip().split()),
                description=item.description.strip(),
                department_id=item.department_id,
                owner_staff_id=item.owner_staff_id,
                deadline_at=deadline,
                status="PENDING",
                is_required=bool(item.is_required),
                created_by_actor_id=actor.actor_id,
                created_at=now,
                updated_at=now,
                version=1,
            )
            db.add(row)
            created_tasks_by_key[c_key] = row

        db.flush()

        for prereq_key, dep_key in raw_edges:
            db.add(
                DepartmentTaskDependency(
                    id=str(uuid4()),
                    grievance_id=grievance_id,
                    prerequisite_task_id=created_tasks_by_key[prereq_key].task_id,
                    dependent_task_id=created_tasks_by_key[dep_key].task_id,
                    created_by_actor_id=actor.actor_id,
                    created_at=now,
                )
            )

        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_PLAN_CREATED",
            entity_type="grievance",
            entity_id=grievance_id,
            reasoning_summary=(
                f"Created {len(items)} linked task(s) across departments {sorted(distinct_depts)} "
                f"with {len(raw_edges)} dependency edge(s)."
            ),
            policy_rule="EXT03_ATOMIC_TASK_PLAN",
            input_ref=grievance_id,
            output_ref=str(len(items)),
            result="SUCCESS",
        )
        try:
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Concurrent duplicate task plan or dependency edge rejected.",
            ) from exc

    return _serialize_grievance_tasks(db, grievance_id)


def add_task_dependency(
    db: Session,
    *,
    grievance_id: str,
    prerequisite_task_id: str,
    dependent_task_id: str,
    actor: ActorContext,
) -> TaskDependencyEdgeOut:
    """Add a single validated DAG dependency edge between two tasks of the same grievance."""
    _require_staff_actor(actor)
    if actor.actor_type != "SUPERVISOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only supervisors may modify task dependency edges.",
        )

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
        grievance = lock_grievance_for_update(db, grievance_id)
        _check_sensitive_access(actor, grievance)
        tasks = repo.list_tasks_for_grievance(db, grievance_id, for_update=True)
        tasks_by_id = {t.task_id: t for t in tasks}
        # Include cross-grievance reference detection by checking DB if either ID is absent locally
        if prerequisite_task_id not in tasks_by_id:
            other = repo.get_task(db, prerequisite_task_id)
            if other is not None:
                tasks_by_id[other.task_id] = other
        if dependent_task_id not in tasks_by_id:
            other = repo.get_task(db, dependent_task_id)
            if other is not None:
                tasks_by_id[other.task_id] = other

        existing_edges = repo.list_dependencies_for_grievance(db, grievance_id)
        dep_svc.validate_new_dependency_edge(
            tasks_by_id=tasks_by_id,
            existing_edges=existing_edges,
            grievance_id=grievance_id,
            prerequisite_task_id=prerequisite_task_id,
            dependent_task_id=dependent_task_id,
        )

        edge = DepartmentTaskDependency(
            id=str(uuid4()),
            grievance_id=grievance_id,
            prerequisite_task_id=prerequisite_task_id,
            dependent_task_id=dependent_task_id,
            created_by_actor_id=actor.actor_id,
            created_at=_utcnow(),
        )
        db.add(edge)
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_DEPENDENCY_ADDED",
            entity_type="grievance",
            entity_id=grievance_id,
            reasoning_summary=f"Added prerequisite edge {prerequisite_task_id} -> {dependent_task_id}.",
            policy_rule="EXT03_DAG_VALIDATED",
            input_ref=prerequisite_task_id,
            output_ref=dependent_task_id,
            result="SUCCESS",
        )
        try:
            db.commit()
            db.refresh(edge)
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="DUPLICATE_DEPENDENCY_EDGE: Dependency already exists.",
            ) from exc

    return TaskDependencyEdgeOut(
        id=edge.id,
        grievance_id=edge.grievance_id,
        prerequisite_task_id=edge.prerequisite_task_id,
        dependent_task_id=edge.dependent_task_id,
        created_by_actor_id=edge.created_by_actor_id,
        created_at=_ensure_utc(edge.created_at) or _utcnow(),
    )


def list_grievance_tasks(
    db: Session,
    *,
    grievance_id: str,
    actor: ActorContext,
) -> list[DepartmentTaskOut]:
    _require_staff_actor(actor)
    grievance = repo.get_grievance(db, grievance_id)
    if grievance is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    _check_sensitive_access(actor, grievance)
    tasks = _serialize_grievance_tasks(db, grievance_id)
    if not _is_district_admin(actor) and actor.department_id:
        # Department staff see tasks assigned to their department (and own grievance tasks only if involved)
        if not any(t.department_id == actor.department_id for t in tasks) and grievance.department_id != actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: No authorized tasks in your department.",
            )
    return tasks


def _get_locked_task_and_context(
    db: Session,
    *,
    task_id: str,
    actor: ActorContext,
) -> tuple[DepartmentTask, dict[str, DepartmentTask], dict[str, list[str]], dict[str, list[str]]]:
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    grievance = lock_grievance_for_update(db, pre.grievance_id)
    _check_sensitive_access(actor, grievance)
    tasks = repo.list_tasks_for_grievance(db, pre.grievance_id, for_update=True)
    tasks_by_id = {t.task_id: t for t in tasks}
    task = tasks_by_id.get(task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    if not _is_district_admin(actor) and actor.department_id != task.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Task belongs to another department.",
        )
    edges = repo.list_dependencies_for_grievance(db, pre.grievance_id)
    prereqs_map, dependents_map = dep_svc.build_dependency_maps(edges)
    return task, tasks_by_id, prereqs_map, dependents_map


def start_task(
    db: Session,
    *,
    task_id: str,
    actor: ActorContext,
) -> DepartmentTaskOut:
    """Start a READY task with valid ownership; blocks BLOCKED or ON_HOLD_DISPUTE tasks."""
    _require_staff_actor(actor)
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre.grievance_id)]):
        task, tasks_by_id, prereqs_map, dependents_map = _get_locked_task_and_context(
            db, task_id=task_id, actor=actor
        )
        if not task.owner_staff_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="OWNER_REQUIRED: Assign an authorized owner before starting this task.",
            )
        eff_status, unmet = dep_svc.compute_effective_task_status(
            task, tasks_by_id=tasks_by_id, prereq_ids=prereqs_map.get(task.task_id, [])
        )
        if eff_status == "ON_HOLD_DISPUTE":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="TASK_ON_HOLD_DISPUTE: Resolve the ownership dispute before starting this task.",
            )
        if eff_status == "BLOCKED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"TASK_BLOCKED: Waiting for prerequisite task(s): {', '.join(unmet)}.",
            )
        if task.status != "PENDING":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot start task from status '{task.status}'.",
            )

        now = _utcnow()
        task.status = "IN_PROGRESS"
        # Transitioning READY -> IN_PROGRESS represents validated meaningful work start.
        task.progress_epoch = int(task.progress_epoch) + 1
        task.updated_at = now
        task.version = int(task.version) + 1
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_STARTED",
            entity_type="department_task",
            entity_id=task.task_id,
            reasoning_summary=f"Task started; progress_epoch incremented to {task.progress_epoch}.",
            policy_rule="EXT03_DEPENDENCIES_SATISFIED",
            input_ref="PENDING",
            output_ref="IN_PROGRESS",
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        return _serialize_task(
            task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
        )


def record_task_progress(
    db: Session,
    *,
    task_id: str,
    milestone_type: ProgressMilestoneType,
    evidence_summary: str,
    actor: ActorContext,
    independently_verified: bool = False,
) -> DepartmentTaskOut:
    """Record meaningful structured work evidence (increments ``progress_epoch``).

    Cosmetic description edits, timestamp touches, or arbitrary notes do NOT call this
    and therefore never reset hand-off loop detection.
    """
    _require_staff_actor(actor)
    clean_summary = " ".join((evidence_summary or "").strip().split())
    if len(clean_summary) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Evidence summary must be at least 10 characters of concrete work progress.",
        )
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre.grievance_id)]):
        task, tasks_by_id, prereqs_map, dependents_map = _get_locked_task_and_context(
            db, task_id=task_id, actor=actor
        )
        if task.handoff_frozen or task.status == "ON_HOLD_DISPUTE":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="TASK_ON_HOLD_DISPUTE: Cannot log progress while ownership dispute is open.",
            )
        if task.status != "IN_PROGRESS":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Task must be IN_PROGRESS to record meaningful work evidence.",
            )
        # Only supervisors/district admins can mark independent verification
        verified_flag = bool(independently_verified and actor.actor_type == "SUPERVISOR")

        now = _utcnow()
        task.progress_epoch = int(task.progress_epoch) + 1
        task.work_evidence_count = int(task.work_evidence_count) + 1
        task.latest_milestone_type = milestone_type
        task.latest_evidence_summary = clean_summary[:500]
        task.latest_evidence_verified = verified_flag
        task.updated_at = now
        task.version = int(task.version) + 1

        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_PROGRESS_RECORDED",
            entity_type="department_task",
            entity_id=task.task_id,
            reasoning_summary=(
                f"Milestone {milestone_type} recorded (verified={verified_flag}, "
                f"progress_epoch={task.progress_epoch})."
            ),
            policy_rule="EXT03_MEANINGFUL_PROGRESS",
            input_ref=milestone_type,
            output_ref=str(task.progress_epoch),
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        return _serialize_task(
            task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
        )


def update_task_description_cosmetic(
    db: Session,
    *,
    task_id: str,
    description: str,
    actor: ActorContext,
) -> DepartmentTaskOut:
    """Update task description text ONLY — intentionally does NOT increment ``progress_epoch``."""
    _require_staff_actor(actor)
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre.grievance_id)]):
        task, tasks_by_id, prereqs_map, dependents_map = _get_locked_task_and_context(
            db, task_id=task_id, actor=actor
        )
        task.description = (description or "").strip()
        task.updated_at = _utcnow()
        task.version = int(task.version) + 1
        db.commit()
        db.refresh(task)
        return _serialize_task(
            task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
        )


def complete_task(
    db: Session,
    *,
    task_id: str,
    actor: ActorContext,
    completion_note: str | None = None,
) -> DepartmentTaskOut:
    """Complete a task once prerequisites are met; never auto-closes the parent grievance."""
    _require_staff_actor(actor)
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre.grievance_id)]):
        task, tasks_by_id, prereqs_map, dependents_map = _get_locked_task_and_context(
            db, task_id=task_id, actor=actor
        )
        eff_status, unmet = dep_svc.compute_effective_task_status(
            task, tasks_by_id=tasks_by_id, prereq_ids=prereqs_map.get(task.task_id, [])
        )
        if eff_status == "ON_HOLD_DISPUTE":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="TASK_ON_HOLD_DISPUTE: Ownership dispute must be resolved before completion.",
            )
        if eff_status == "BLOCKED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"TASK_BLOCKED: Prerequisite(s) incomplete: {', '.join(unmet)}.",
            )
        if task.status not in {"PENDING", "IN_PROGRESS"}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot complete task in status '{task.status}'.",
            )
        if not task.owner_staff_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="OWNER_REQUIRED: Assign an authorized owner before completing this task.",
            )

        now = _utcnow()
        task.status = "COMPLETED"
        task.completed_at = now
        task.progress_epoch = int(task.progress_epoch) + 1
        if completion_note and completion_note.strip():
            task.latest_evidence_summary = " ".join(completion_note.strip().split())[:500]
        task.updated_at = now
        task.version = int(task.version) + 1

        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_COMPLETED",
            entity_type="department_task",
            entity_id=task.task_id,
            reasoning_summary="Task completed; dependent tasks re-evaluated server-side.",
            policy_rule="EXT03_NO_AUTO_GRIEVANCE_CLOSE",
            input_ref=task.grievance_id,
            output_ref="COMPLETED",
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        return _serialize_task(
            task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
        )


def reopen_task(
    db: Session,
    *,
    task_id: str,
    reason: str,
    actor: ActorContext,
) -> DepartmentTaskOut:
    """Reopen a COMPLETED task (supervisor only); dependent tasks automatically become BLOCKED."""
    _require_staff_actor(actor)
    if actor.actor_type != "SUPERVISOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only supervisors may reopen a completed task.",
        )
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre.grievance_id)]):
        task, tasks_by_id, prereqs_map, dependents_map = _get_locked_task_and_context(
            db, task_id=task_id, actor=actor
        )
        if task.status != "COMPLETED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Only COMPLETED tasks can be reopened (current: '{task.status}').",
            )
        now = _utcnow()
        task.status = "PENDING"
        task.completed_at = None
        task.updated_at = now
        task.version = int(task.version) + 1
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_REOPENED",
            entity_type="department_task",
            entity_id=task.task_id,
            reasoning_summary=f"Reopened task: {(reason or '').strip()[:300]}",
            policy_rule="EXT03_DEPENDENTS_REBLOCKED",
            input_ref="COMPLETED",
            output_ref="PENDING",
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        return _serialize_task(
            task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
        )


def cancel_task(
    db: Session,
    *,
    task_id: str,
    reason: str,
    actor: ActorContext,
) -> DepartmentTaskOut:
    """Cancel a task. Cancelling a required task NEVER satisfies closure unless DISTRICT_ADMIN approves."""
    _require_staff_actor(actor)
    if actor.actor_type != "SUPERVISOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only supervisors may cancel tasks.",
        )
    clean_reason = " ".join((reason or "").strip().split())
    if len(clean_reason) < 5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Cancellation reason must be at least 5 characters.",
        )
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre.grievance_id)]):
        task, tasks_by_id, prereqs_map, dependents_map = _get_locked_task_and_context(
            db, task_id=task_id, actor=actor
        )
        if (
            task.handoff_frozen
            or task.status == "ON_HOLD_DISPUTE"
            or repo.get_open_escalation_for_task(db, task.task_id) is not None
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "TASK_ON_HOLD_DISPUTE: Cannot cancel a task with an unresolved ownership "
                    "dispute. Resolve the escalation via the senior-officer dispute-resolution "
                    "endpoint (decision='CANCEL_TASK' if cancellation is warranted)."
                ),
            )
        if task.status == "COMPLETED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot cancel a COMPLETED task.",
            )
        if task.status == "CANCELLED":
            if task.cancellation_approved_by_admin:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Task is already cancelled with administrator approval.",
                )
            if not _is_district_admin(actor):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Task is already cancelled pending administrator waiver.",
                )
        now = _utcnow()
        was_cancelled = task.status == "CANCELLED"
        task.status = "CANCELLED"
        task.handoff_frozen = False
        task.cancellation_reason = clean_reason
        # Crucial closure safeguard: only DISTRICT_ADMIN waives a required task.
        task.cancellation_approved_by_admin = bool(_is_district_admin(actor))
        task.updated_at = now
        task.version = int(task.version) + 1
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_CANCELLATION_WAIVED" if was_cancelled else "TASK_CANCELLED",
            entity_type="department_task",
            entity_id=task.task_id,
            reasoning_summary=(
                f"Cancelled task (admin_waiver={task.cancellation_approved_by_admin}): {clean_reason}"
            ),
            policy_rule="EXT03_NO_UNAUTHORIZED_CLOSURE_BYPASS",
            input_ref=task.grievance_id,
            output_ref="CANCELLED",
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        return _serialize_task(
            task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
        )


def transfer_task(
    db: Session,
    *,
    task_id: str,
    to_department_id: str,
    to_owner_staff_id: str | None,
    reason: str,
    actor: ActorContext,
) -> TaskTransferAttemptResult:
    """Attempt departmental hand-off; commits loop freeze & escalation before returning."""
    _require_staff_actor(actor)
    pre = repo.get_task(db, task_id)
    if pre is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    grievance = repo.get_grievance(db, pre.grievance_id)
    if grievance is not None:
        _check_sensitive_access(actor, grievance)

    transferred, loop_detected, already_frozen, task, tr_row, esc_row = (
        handoff_svc.execute_task_transfer_core(
            db,
            task_id=task_id,
            to_department_id=to_department_id,
            to_owner_staff_id=to_owner_staff_id,
            reason=reason,
            actor=actor,
        )
    )
    tasks = repo.list_tasks_for_grievance(db, task.grievance_id)
    edges = repo.list_dependencies_for_grievance(db, task.grievance_id)
    tasks_by_id = {t.task_id: t for t in tasks}
    prereqs_map, dependents_map = dep_svc.build_dependency_maps(edges)
    task_out = _serialize_task(
        task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
    )

    if loop_detected:
        msg = "Hand-off loop detected on unchanged task. Further ordinary transfers frozen and escalated to senior officer."
    elif already_frozen:
        msg = "Task is already frozen pending senior-officer ownership-dispute resolution."
    else:
        msg = f"Task transferred to department '{to_department_id}'."

    return TaskTransferAttemptResult(
        transferred=transferred,
        loop_detected=loop_detected,
        already_frozen=already_frozen,
        task=task_out,
        transfer_record=handoff_svc.serialize_transfer(tr_row) if tr_row else None,
        escalation=handoff_svc.serialize_escalation(esc_row) if esc_row else None,
        message=msg,
    )


def resolve_handoff_dispute(
    db: Session,
    *,
    escalation_id: str,
    decision: DisputeResolutionDecision,
    winning_department_id: str | None,
    winning_owner_staff_id: str | None,
    reason: str,
    actor: ActorContext,
) -> tuple[DepartmentTaskOut, HandoffEscalationOut, TaskTransferRecordOut]:
    """Senior-officer (DISTRICT_ADMIN) dispute adjudication."""
    task, esc, tr_row = handoff_svc.resolve_handoff_escalation_core(
        db,
        escalation_id=escalation_id,
        decision=decision,
        winning_department_id=winning_department_id,
        winning_owner_staff_id=winning_owner_staff_id,
        reason=reason,
        actor=actor,
    )
    tasks = repo.list_tasks_for_grievance(db, task.grievance_id)
    edges = repo.list_dependencies_for_grievance(db, task.grievance_id)
    tasks_by_id = {t.task_id: t for t in tasks}
    prereqs_map, dependents_map = dep_svc.build_dependency_maps(edges)
    task_out = _serialize_task(
        task, tasks_by_id=tasks_by_id, prereqs_map=prereqs_map, dependents_map=dependents_map
    )
    return (
        task_out,
        handoff_svc.serialize_escalation(esc),
        handoff_svc.serialize_transfer(tr_row),
    )


def list_task_transfer_history(
    db: Session,
    *,
    task_id: str,
    actor: ActorContext,
) -> list[TaskTransferRecordOut]:
    _require_staff_actor(actor)
    task = repo.get_task(db, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    grievance = repo.get_grievance(db, task.grievance_id)
    if grievance is not None:
        _check_sensitive_access(actor, grievance)
    if not _is_district_admin(actor) and actor.department_id != task.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Task belongs to another department.",
        )
    return [handoff_svc.serialize_transfer(r) for r in repo.list_transfers_for_task(db, task_id)]


def check_grievance_tasks_complete(
    db: Session,
    grievance_id: str,
) -> GrievanceClosureCheckOut:
    """Independent closure-readiness helper for Phase 3 ``grievance_service`` integration.

    - Zero linked tasks -> ``can_close=True`` (preserves existing grievance workflow).
    - Any required task incomplete, blocked, frozen, reopened, or cancelled WITHOUT
      explicit DISTRICT_ADMIN waiver -> ``can_close=False``.
    - Optional tasks never block closure.
    """
    if not _department_tasks_table_ready(db):
        return GrievanceClosureCheckOut(
            grievance_id=grievance_id,
            has_linked_tasks=False,
            can_close=True,
            total_task_count=0,
            required_task_count=0,
            completed_required_count=0,
            incomplete_required_tasks=[],
            reason="Department tasks table not initialized yet; existing grievance workflow applies.",
        )

    tasks = repo.list_tasks_for_grievance(db, grievance_id)
    if not tasks:
        return GrievanceClosureCheckOut(
            grievance_id=grievance_id,
            has_linked_tasks=False,
            can_close=True,
            total_task_count=0,
            required_task_count=0,
            completed_required_count=0,
            incomplete_required_tasks=[],
            reason="No linked department tasks; existing grievance workflow applies.",
        )

    edges = repo.list_dependencies_for_grievance(db, grievance_id)
    tasks_by_id = {t.task_id: t for t in tasks}
    prereqs_map, _ = dep_svc.build_dependency_maps(edges)

    required = [t for t in tasks if t.is_required]
    incomplete: list[IncompleteRequiredTaskInfo] = []
    completed_required = 0

    for t in required:
        eff_status, unmet = dep_svc.compute_effective_task_status(
            t, tasks_by_id=tasks_by_id, prereq_ids=prereqs_map.get(t.task_id, [])
        )
        if t.status == "COMPLETED":
            completed_required += 1
            continue
        if t.status == "CANCELLED" and t.cancellation_approved_by_admin:
            completed_required += 1
            continue
        incomplete.append(
            IncompleteRequiredTaskInfo(
                task_id=t.task_id,
                title=t.title,
                department_id=t.department_id,
                effective_status=eff_status,
                handoff_frozen=bool(t.handoff_frozen),
                unmet_prerequisite_ids=unmet,
            )
        )

    can_close = len(incomplete) == 0
    return GrievanceClosureCheckOut(
        grievance_id=grievance_id,
        has_linked_tasks=True,
        can_close=can_close,
        total_task_count=len(tasks),
        required_task_count=len(required),
        completed_required_count=completed_required,
        incomplete_required_tasks=incomplete,
        reason=(
            "All required departmental tasks are complete."
            if can_close
            else f"{len(incomplete)} required task(s) remain incomplete, blocked, disputed, or unapproved-cancelled."
        ),
    )
