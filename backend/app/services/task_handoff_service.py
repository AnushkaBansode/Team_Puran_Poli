"""Deterministic departmental hand-off loop detector & dispute resolution (Extension 03).

Completely separate from DAG dependency cycle detection (task_dependency_service.py):
- Detects repeated department ownership returns (e.g. A -> B -> A, A -> B -> C -> A)
  within the same server-validated ``progress_epoch`` since the last senior-officer reset.
- Commits the blocked transfer entry, freezes further ordinary transfers, sets task
  to ``ON_HOLD_DISPUTE``, creates an idempotent ``OPEN`` escalation assigned via
  ``escalation_service.resolve_responsible_officer``, and returns a structured result
  so Phase 3 APIs can emit HTTP 409 WITHOUT rolling back persisted evidence.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import ActorContext
from app.db.department_task_models import (
    DepartmentTask,
    DepartmentTaskHandoffEscalation,
    DepartmentTaskTransfer,
)
from app.db.models import Grievance
from app.schemas.department_task_models import (
    DisputeResolutionDecision,
    HandoffEscalationOut,
    TaskTransferRecordOut,
)
from app.services import department_task_repository as repo
from app.services.audit_service import write_audit_event
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    lock_grievance_for_update,
    sqlite_entity_lock_scope,
)
from app.services.escalation_service import resolve_responsible_officer
from app.services.notification_service import send_mock_notification


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def serialize_transfer(row: DepartmentTaskTransfer) -> TaskTransferRecordOut:
    return TaskTransferRecordOut(
        transfer_id=row.transfer_id,
        task_id=row.task_id,
        grievance_id=row.grievance_id,
        seq_num=int(row.seq_num),
        from_department_id=row.from_department_id,
        to_department_id=row.to_department_id,
        from_owner_staff_id=row.from_owner_staff_id,
        to_owner_staff_id=row.to_owner_staff_id,
        reason=row.reason,
        progress_epoch_at_transfer=int(row.progress_epoch_at_transfer),
        outcome=row.outcome,  # type: ignore[arg-type]
        actor_type=row.actor_type,
        actor_id=row.actor_id,
        created_at=_ensure_utc(row.created_at) or _utcnow(),
    )


def serialize_escalation(row: DepartmentTaskHandoffEscalation) -> HandoffEscalationOut:
    try:
        cycle_path = json.loads(row.cycle_path_json)
        if not isinstance(cycle_path, list):
            cycle_path = []
    except (TypeError, ValueError):
        cycle_path = []
    return HandoffEscalationOut(
        escalation_id=row.escalation_id,
        task_id=row.task_id,
        grievance_id=row.grievance_id,
        cycle_path=[str(d) for d in cycle_path],
        progress_epoch_at_loop=int(row.progress_epoch_at_loop),
        status=row.status,  # type: ignore[arg-type]
        assigned_senior_actor_id=row.assigned_senior_actor_id,
        assignment_pending=bool(row.assignment_pending),
        resolution_decision=row.resolution_decision,  # type: ignore[arg-type]
        resolution_department_id=row.resolution_department_id,
        resolution_owner_staff_id=row.resolution_owner_staff_id,
        resolution_reason=row.resolution_reason,
        resolved_by_actor_id=row.resolved_by_actor_id,
        resolved_at=_ensure_utc(row.resolved_at),
        created_at=_ensure_utc(row.created_at) or _utcnow(),
    )


def detect_handoff_loop_cycle(
    *,
    transfers: list[DepartmentTaskTransfer],
    current_department_id: str,
    target_department_id: str,
    current_progress_epoch: int,
    loop_reset_transfer_seq: int,
) -> list[str] | None:
    """Return exact department cycle path if ``target_department_id`` repeats without progress."""
    relevant = [
        t
        for t in transfers
        if t.outcome == "TRANSFERRED"
        and int(t.seq_num) > int(loop_reset_transfer_seq)
        and int(t.progress_epoch_at_transfer) == int(current_progress_epoch)
    ]
    visited_order: list[str] = []
    for t in relevant:
        if not visited_order:
            visited_order.append(t.from_department_id)
        if visited_order[-1] != t.to_department_id:
            visited_order.append(t.to_department_id)
    if not visited_order:
        visited_order.append(current_department_id)
    elif visited_order[-1] != current_department_id:
        visited_order.append(current_department_id)

    if target_department_id in visited_order:
        idx = visited_order.index(target_department_id)
        return [*visited_order[idx:], target_department_id]
    return None


def _validate_owner_in_department(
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
            detail="INVALID_OWNER: Assigned staff account does not exist or is inactive.",
        )
    if staff.department_id != department_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="OWNER_DEPARTMENT_MISMATCH: Staff owner does not belong to target department.",
        )


def execute_task_transfer_core(
    db: Session,
    *,
    task_id: str,
    to_department_id: str,
    to_owner_staff_id: str | None,
    reason: str,
    actor: ActorContext,
) -> tuple[bool, bool, bool, DepartmentTask, DepartmentTaskTransfer | None, DepartmentTaskHandoffEscalation | None]:
    """Perform an ownership transfer OR atomically persist loop freeze + escalation.

    Caller must authorize ``actor`` against task scope.
    Returns ``(transferred, loop_detected, already_frozen, task, transfer_row, escalation_row)``.
    """
    clean_reason = " ".join((reason or "").strip().split())
    if len(clean_reason) < 5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Transfer reason must be at least 5 characters.",
        )

    pre_task = repo.get_task(db, task_id)
    if pre_task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    grievance_id = pre_task.grievance_id

    if repo.get_department(db, to_department_id) is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"UNKNOWN_DEPARTMENT: '{to_department_id}' is not a valid department.",
        )
    _validate_owner_in_department(
        db,
        owner_staff_id=to_owner_staff_id,
        department_id=to_department_id,
    )

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
        # Canonical lock order: Grievance -> Task -> Escalation
        _grievance: Grievance = lock_grievance_for_update(db, grievance_id)
        task = repo.get_task(db, task_id, for_update=True)
        if task is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

        # Re-verify caller department scope strictly under lock
        if actor.actor_type in {"OFFICER", "SUPERVISOR"} and actor.department_id:
            if actor.department_id != task.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Task belongs to another department.",
                )

        if task.status in {"COMPLETED", "CANCELLED"}:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot transfer a task in terminal status '{task.status}'.",
            )

        # Already frozen due to an unresolved ownership dispute: block ordinary transfers.
        if task.handoff_frozen or task.status == "ON_HOLD_DISPUTE":
            open_esc = repo.get_open_escalation_for_task(db, task.task_id)
            return False, False, True, task, None, open_esc

        if to_department_id == task.department_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="SAME_DEPARTMENT_TRANSFER: Use owner reassignment within the same department.",
            )

        transfers = repo.list_transfers_for_task(db, task.task_id)
        next_seq = (int(transfers[-1].seq_num) + 1) if transfers else 1
        cycle_path = detect_handoff_loop_cycle(
            transfers=transfers,
            current_department_id=task.department_id,
            target_department_id=to_department_id,
            current_progress_epoch=int(task.progress_epoch),
            loop_reset_transfer_seq=int(task.loop_reset_transfer_seq),
        )
        now = _utcnow()

        if cycle_path is not None:
            # Record blocked attempt, freeze task, and create single OPEN escalation atomically.
            transfer_row = DepartmentTaskTransfer(
                transfer_id=str(uuid4()),
                task_id=task.task_id,
                grievance_id=task.grievance_id,
                seq_num=next_seq,
                from_department_id=task.department_id,
                to_department_id=to_department_id,
                from_owner_staff_id=task.owner_staff_id,
                to_owner_staff_id=to_owner_staff_id,
                reason=clean_reason,
                progress_epoch_at_transfer=int(task.progress_epoch),
                outcome="BLOCKED_LOOP_DETECTED",
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                created_at=now,
            )
            db.add(transfer_row)
            task.handoff_frozen = True
            task.status = "ON_HOLD_DISPUTE"
            task.updated_at = now
            task.version = int(task.version) + 1

            escalation = repo.get_open_escalation_for_task(db, task.task_id, for_update=True)
            if escalation is None:
                senior_label, assignment_pending = resolve_responsible_officer(
                    db,
                    target_level="SENIOR_OFFICER",
                    department_id=None,
                )
                escalation = DepartmentTaskHandoffEscalation(
                    escalation_id=str(uuid4()),
                    task_id=task.task_id,
                    grievance_id=task.grievance_id,
                    active_dispute_key=task.task_id,
                    cycle_path_json=json.dumps(cycle_path),
                    progress_epoch_at_loop=int(task.progress_epoch),
                    status="OPEN",
                    assigned_senior_actor_id=senior_label,
                    assignment_pending=bool(assignment_pending),
                    created_at=now,
                )
                db.add(escalation)
                send_mock_notification(
                    db,
                    grievance=_grievance,
                    event_type="SENIOR_OFFICER_ESCALATION",
                    recipient_role="SUPERVISOR",
                    channel="SIMULATED_ESCALATION_BELL",
                    message=(
                        f"Department hand-off loop detected on task '{task.title}' "
                        f"({' -> '.join(cycle_path)}); frozen for senior officer review."
                    ),
                    record_audit=False,
                )

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                action="TASK_HANDOFF_LOOP_DETECTED",
                entity_type="department_task",
                entity_id=task.task_id,
                reasoning_summary=(
                    f"Blocked unchanged transfer loop ({' -> '.join(cycle_path)}) at "
                    f"progress_epoch={task.progress_epoch}. Escalated to senior officer."
                ),
                policy_rule="EXT03_HANDOFF_LOOP_FREEZE",
                input_ref=task.department_id,
                output_ref=to_department_id,
                result="ESCALATED",
            )
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                refreshed_task = repo.get_task(db, task_id)
                open_esc = repo.get_open_escalation_for_task(db, task_id)
                if refreshed_task is None:
                    raise
                return False, False, True, refreshed_task, None, open_esc

            db.refresh(task)
            db.refresh(transfer_row)
            db.refresh(escalation)
            return False, True, False, task, transfer_row, escalation

        # Ordinary valid transfer (no unchanged loop)
        old_dept = task.department_id
        old_owner = task.owner_staff_id
        transfer_row = DepartmentTaskTransfer(
            transfer_id=str(uuid4()),
            task_id=task.task_id,
            grievance_id=task.grievance_id,
            seq_num=next_seq,
            from_department_id=old_dept,
            to_department_id=to_department_id,
            from_owner_staff_id=old_owner,
            to_owner_staff_id=to_owner_staff_id,
            reason=clean_reason,
            progress_epoch_at_transfer=int(task.progress_epoch),
            outcome="TRANSFERRED",
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            created_at=now,
        )
        db.add(transfer_row)
        task.department_id = to_department_id
        task.owner_staff_id = to_owner_staff_id
        task.updated_at = now
        task.version = int(task.version) + 1

        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_TRANSFERRED",
            entity_type="department_task",
            entity_id=task.task_id,
            reasoning_summary=f"Transferred task from {old_dept} to {to_department_id}: {clean_reason}",
            policy_rule="EXT03_TRANSFER_ALLOWED",
            input_ref=old_dept,
            output_ref=to_department_id,
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        db.refresh(transfer_row)
        return True, False, False, task, transfer_row, None


def resolve_handoff_escalation_core(
    db: Session,
    *,
    escalation_id: str,
    decision: DisputeResolutionDecision,
    winning_department_id: str | None,
    winning_owner_staff_id: str | None,
    reason: str,
    actor: ActorContext,
) -> tuple[DepartmentTask, DepartmentTaskHandoffEscalation, DepartmentTaskTransfer]:
    """Resolve an OPEN ownership-dispute escalation (DISTRICT_ADMIN only)."""
    if actor.actor_type != "SUPERVISOR" or actor.department_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "SENIOR_OFFICER_REQUIRED: Only district-level administrators may resolve "
                "hand-off ownership disputes."
            ),
        )
    clean_reason = " ".join((reason or "").strip().split())
    if len(clean_reason) < 5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Resolution reason must be at least 5 characters.",
        )

    pre_esc = repo.get_escalation(db, escalation_id)
    if pre_esc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Hand-off escalation not found.",
        )

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, pre_esc.grievance_id)]):
        # Canonical lock order: Grievance -> Task -> Escalation
        lock_grievance_for_update(db, pre_esc.grievance_id)
        task = repo.get_task(db, pre_esc.task_id, for_update=True)
        esc = repo.get_escalation(db, escalation_id, for_update=True)
        if task is None or esc is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Escalation or task missing.")

        if esc.status != "OPEN":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Escalation is already resolved (status='{esc.status}').",
            )

        target_dept = task.department_id if decision != "REASSIGN_AND_UNFREEZE" else (
            winning_department_id or ""
        )
        if decision == "REASSIGN_AND_UNFREEZE":
            if not target_dept or repo.get_department(db, target_dept) is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Valid winning_department_id is required when reassigning.",
                )
            _validate_owner_in_department(
                db,
                owner_staff_id=winning_owner_staff_id,
                department_id=target_dept,
            )
        elif decision == "CONFIRM_CURRENT_OWNER" and winning_owner_staff_id is not None:
            _validate_owner_in_department(
                db,
                owner_staff_id=winning_owner_staff_id,
                department_id=task.department_id,
            )

        now = _utcnow()
        next_seq = repo.get_next_transfer_seq(db, task.task_id)
        old_dept = task.department_id
        old_owner = task.owner_staff_id

        # CAS update prevents concurrent double-resolution on both Postgres and SQLite
        cas = db.execute(
            update(DepartmentTaskHandoffEscalation)
            .where(
                DepartmentTaskHandoffEscalation.escalation_id == esc.escalation_id,
                DepartmentTaskHandoffEscalation.status == "OPEN",
            )
            .values(
                status="RESOLVED",
                active_dispute_key=None,
                resolution_decision=decision,
                resolution_department_id=target_dept if decision != "CANCEL_TASK" else old_dept,
                resolution_owner_staff_id=(
                    winning_owner_staff_id if decision != "CANCEL_TASK" else old_owner
                ),
                resolution_reason=clean_reason,
                resolved_by_actor_id=actor.actor_id,
                resolved_at=now,
            )
        )
        if cas.rowcount != 1:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Escalation was resolved concurrently.",
            )

        new_owner = (
            winning_owner_staff_id
            if (decision == "REASSIGN_AND_UNFREEZE" or winning_owner_staff_id is not None)
            else old_owner
        )
        if decision == "CANCEL_TASK":
            task.status = "CANCELLED"
            task.cancellation_approved_by_admin = True
            task.cancellation_reason = clean_reason
            task.handoff_frozen = False
        else:
            task.department_id = target_dept
            task.owner_staff_id = new_owner
            task.status = "PENDING"
            task.handoff_frozen = False
            # Reset loop baseline cleanly after senior-officer adjudication
            task.loop_reset_transfer_seq = next_seq

        task.updated_at = now
        task.version = int(task.version) + 1

        resolution_transfer = DepartmentTaskTransfer(
            transfer_id=str(uuid4()),
            task_id=task.task_id,
            grievance_id=task.grievance_id,
            seq_num=next_seq,
            from_department_id=old_dept,
            to_department_id=task.department_id,
            from_owner_staff_id=old_owner,
            to_owner_staff_id=task.owner_staff_id,
            reason=clean_reason,
            progress_epoch_at_transfer=int(task.progress_epoch),
            outcome="RESOLVED_BY_SENIOR_OFFICER",
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            created_at=now,
        )
        db.add(resolution_transfer)

        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="TASK_HANDOFF_DISPUTE_RESOLVED",
            entity_type="department_task_handoff_escalation",
            entity_id=esc.escalation_id,
            reasoning_summary=f"Resolved ownership dispute ({decision}): {clean_reason}",
            policy_rule="EXT03_SENIOR_OFFICER_RESOLUTION",
            input_ref=old_dept,
            output_ref=task.department_id,
            result="SUCCESS",
        )
        db.commit()
        db.refresh(task)
        db.refresh(esc)
        db.refresh(resolution_transfer)
        return task, esc, resolution_transfer
