"""Extension 07: Citizen Dispute Reopening & 3-Level Exactly-Once Escalation Engine.

Hierarchy:
  LEVEL 1: DUTY_OFFICER      -> Initial responsibility (original SLA)
  LEVEL 2: SUPERVISOR        -> Missed Duty Officer deadline OR valid citizen dispute
  LEVEL 3: SENIOR_OFFICER    -> Missed Supervisor escalation deadline
  FINAL:   HUMAN_INTERVENTION -> Missed Senior Officer escalation deadline

Invariants:
- Reopening preserves the original grievance record, public_reference, original_due_at,
  original submission timestamp, and previous resolution details.
- Every escalation trigger uses a deterministic unique `trigger_id` enforced by DB
  unique constraint (`escalation_events.trigger_id`) + row locking for exactly-once
  execution under concurrent workers or repeated SLA sweeps.
- Officer assignment resolves active `StaffAccount` records by tier & department; if none
  exists, marks `assignment_pending=True`, alerts District Admin, and never fabricates IDs.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import ActorContext
from app.db.models import (
    Department,
    EscalationEvent,
    Grievance,
    GrievanceDispute,
    HumanReview,
    StatusHistory,
)
from app.services.audit_service import write_audit_event
from app.services.clock_service import get_current_time, is_simulated_clock_active
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    lock_grievance_for_update,
    sqlite_entity_lock_scope,
)
from app.services.notification_service import send_mock_notification

VALID_DISPUTE_REASONS: frozenset[str] = frozenset(
    {
        "PROBLEM_NOT_FIXED",
        "PROBLEM_PARTIALLY_FIXED",
        "PROBLEM_RETURNED",
        "INCORRECT_RESOLUTION",
        "INSUFFICIENT_EVIDENCE",
        "OTHER",
    }
)

ESCALATION_LEVEL_ORDER: dict[str, int] = {
    "DUTY_OFFICER": 1,
    "SUPERVISOR": 2,
    "SENIOR_OFFICER": 3,
    "HUMAN_INTERVENTION": 4,
}


def _to_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def resolve_responsible_officer(
    db: Session,
    *,
    target_level: str,
    department_id: str | None,
) -> tuple[str | None, bool]:
    """Resolve an active StaffAccount for the target escalation level without fabricating IDs.

    Returns `(assignee_label_or_id, assignment_pending)`.
    """
    # The develop baseline may not yet have a staff directory.
    from app.db import models
    StaffAccount = getattr(models, "StaffAccount", None)
    if StaffAccount is None:
        return None, True

    if target_level == "DUTY_OFFICER":
        if not department_id:
            return None, True
        officer = db.scalar(
            select(StaffAccount)
            .where(
                StaffAccount.is_active.is_(True),
                StaffAccount.staff_tier == "DEPARTMENT_OFFICER",
                StaffAccount.department_id == department_id,
            )
            .order_by(StaffAccount.created_at.asc())
        )
        if officer is not None:
            return f"{officer.username} ({officer.full_name or 'Duty Officer'})", False
        return None, True

    if target_level == "SUPERVISOR":
        if not department_id:
            return None, True
        sup = db.scalar(
            select(StaffAccount)
            .where(
                StaffAccount.is_active.is_(True),
                StaffAccount.staff_tier == "DEPARTMENT_SUPERVISOR",
                StaffAccount.department_id == department_id,
            )
            .order_by(StaffAccount.created_at.asc())
        )
        if sup is not None:
            return f"{sup.username} ({sup.full_name or 'Supervisor'})", False
        return None, True

    if target_level == "SENIOR_OFFICER":
        senior = db.scalar(
            select(StaffAccount)
            .where(
                StaffAccount.is_active.is_(True),
                StaffAccount.staff_tier == "DISTRICT_ADMIN",
            )
            .order_by(StaffAccount.created_at.asc())
        )
        if senior is not None:
            return f"{senior.username} ({senior.full_name or 'Senior Officer'})", False
        return None, True

    return None, False


def _notify_officer_assignment_safe(
    db: Session,
    *,
    grievance: Grievance,
    target_level: str,
    recipient_role: str,
    new_officer: str | None,
    assignment_pending: bool,
    new_deadline: datetime | None,
) -> None:
    """Emit officer assignment or admin pending-assignment alert without breaking caller tx."""
    deadline_str = new_deadline.isoformat() if new_deadline else "Human Intervention Queue"
    if assignment_pending or not new_officer:
        send_mock_notification(
            db,
            grievance=grievance,
            event_type="HUMAN_REVIEW_ROUTED",
            recipient_role="SUPERVISOR",
            channel="SIMULATED_ADMIN_ALERT",
            message=(
                f"No active {target_level} account available for {grievance.public_reference}; "
                f"assignment marked pending for administrator action."
            ),
            record_audit=True,
        )
    else:
        role_target = "OFFICER" if recipient_role == "OFFICER" else "SUPERVISOR"
        send_mock_notification(
            db,
            grievance=grievance,
            event_type="DEPARTMENT_ASSIGNED",
            recipient_role=role_target,  # type: ignore[arg-type]
            channel="SIMULATED_PORTAL_SINK",
            message=(
                f"New Grievance Assigned: {grievance.public_reference} escalated to {target_level} "
                f"({new_officer}), deadline={deadline_str}."
            ),
        )


def submit_citizen_dispute(
    db: Session,
    *,
    id_or_ref: str,
    actor: ActorContext,
    dispute_reason: str,
    explanation: str,
    evidence_reference: str | None = None,
    idempotency_key: str | None = None,
    app_settings: Settings = settings,
    now_override: datetime | None = None,
) -> tuple[GrievanceDispute, Grievance]:
    """Citizen disputes a RESOLVED/CLOSED grievance, reopening the SAME ticket and escalating to SUPERVISOR."""
    if actor.actor_type != "CITIZEN" or not actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning citizen may dispute a grievance resolution.",
        )

    cleaned_reason = dispute_reason.strip().upper()
    if cleaned_reason not in VALID_DISPUTE_REASONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid dispute_reason '{dispute_reason}'. Allowed: {sorted(VALID_DISPUTE_REASONS)}",
        )
    cleaned_explanation = explanation.strip()
    if len(cleaned_explanation) < 5:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a clear explanation (at least 5 characters) for why the issue remains unresolved.",
        )

    if idempotency_key:
        existing_dispute = db.scalar(
            select(GrievanceDispute).where(GrievanceDispute.idempotency_key == idempotency_key)
        )
        if existing_dispute is not None:
            existing_grv = db.get(Grievance, existing_dispute.grievance_id)
            if existing_grv is not None:
                return existing_dispute, existing_grv

    grv_lookup = db.scalar(
        select(Grievance).where(
            (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
        )
    )
    if grv_lookup is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")

    if grv_lookup.citizen_session_id != actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to dispute another citizen's grievance.",
        )

    current_time = get_current_time(now_override)
    simulated = is_simulated_clock_active() or (now_override is not None)

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grv_lookup.grievance_id)]):
        try:
            grievance = lock_grievance_for_update(db, grv_lookup.grievance_id)
            if idempotency_key:
                existing_dispute = db.scalar(
                    select(GrievanceDispute).where(GrievanceDispute.idempotency_key == idempotency_key)
                )
                if existing_dispute is not None:
                    return existing_dispute, grievance

            if grievance.status not in {"RESOLVED", "CLOSED"}:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Only RESOLVED or CLOSED grievances can be disputed (current status: {grievance.status}).",
                )

            if grievance.original_due_at is None and grievance.due_at is not None:
                grievance.original_due_at = grievance.due_at

            dispute = GrievanceDispute(
                dispute_id=str(uuid4()),
                grievance_id=grievance.grievance_id,
                citizen_session_id=actor.session_id,
                idempotency_key=idempotency_key,
                dispute_reason=cleaned_reason,
                explanation=cleaned_explanation,
                evidence_reference=evidence_reference.strip()[:500] if evidence_reference else None,
                previous_resolved_at=grievance.resolved_at,
                previous_resolution_note=grievance.resolution_note,
                status="OPEN",
                created_at=current_time,
            )
            db.add(dispute)
            db.flush()

            prev_status = grievance.status
            prev_level = grievance.escalation_level or "DUTY_OFFICER"
            prev_officer = grievance.assignee_id
            prev_deadline = grievance.due_at

            if prev_level == "DUTY_OFFICER":
                target_level = "SUPERVISOR"
                new_deadline = current_time + timedelta(hours=float(app_settings.supervisor_escalation_sla_hours))
            elif prev_level == "SUPERVISOR":
                target_level = "SENIOR_OFFICER"
                new_deadline = current_time + timedelta(hours=float(app_settings.senior_officer_escalation_sla_hours))
            elif prev_level == "SENIOR_OFFICER":
                target_level = "HUMAN_INTERVENTION"
                new_deadline = None
            else:
                raise HTTPException(status_code=409, detail="This escalation level cannot be advanced.")
            if target_level == "HUMAN_INTERVENTION":
                new_officer, assignment_pending = None, False
                pending_review = db.scalar(select(HumanReview).where(
                    HumanReview.grievance_id == grievance.grievance_id,
                    HumanReview.decision == "PENDING",
                ))
                if pending_review is None:
                    db.add(HumanReview(
                        grievance_id=grievance.grievance_id,
                        reason_codes_json=json.dumps(["CITIZEN_DISPUTE", "HUMAN_INTERVENTION_REQUIRED"]),
                        decision="PENDING",
                        created_at=current_time,
                    ))
            else:
                new_officer, assignment_pending = resolve_responsible_officer(
                    db, target_level=target_level, department_id=grievance.department_id
                )

            next_status = "HUMAN_REVIEW" if target_level == "HUMAN_INTERVENTION" else "ASSIGNED"
            grievance.status = next_status
            grievance.escalation_level = target_level
            grievance.reopened_count = int(grievance.reopened_count or 0) + 1
            grievance.resolved_at = None
            grievance.due_at = new_deadline
            grievance.human_intervention_required = target_level == "HUMAN_INTERVENTION"
            grievance.assignee_id = new_officer
            grievance.version = int(grievance.version) + 1

            trigger_id = f"dispute:{dispute.dispute_id}"
            esc_event = EscalationEvent(
                id=str(uuid4()),
                grievance_id=grievance.grievance_id,
                trigger_id=trigger_id,
                trigger_type="CITIZEN_DISPUTE",
                from_level=prev_level,
                to_level=target_level,
                from_status=prev_status,
                to_status=next_status,
                previous_officer_id=prev_officer,
                new_officer_id=new_officer,
                previous_deadline=prev_deadline,
                new_deadline=new_deadline,
                assignment_pending=assignment_pending,
                reason=f"Citizen disputed resolution ({cleaned_reason}): {cleaned_explanation[:240]}",
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                is_simulated=simulated,
                created_at=current_time,
            )
            db.add(esc_event)

            db.add(
                StatusHistory(
                    grievance_id=grievance.grievance_id,
                    from_status=prev_status,
                    to_status=next_status,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    note=f"Resolution disputed ({cleaned_reason}); grievance reopened and escalated to {target_level}.",
                    created_at=current_time,
                )
            )

            send_mock_notification(
                db,
                grievance=grievance,
                event_type="GRIEVANCE_REOPENED",  # type: ignore[arg-type]
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message="Your dispute has been received. Your grievance has been reopened for further review.",
            )
            send_mock_notification(
                db,
                grievance=grievance,
                event_type=("SUPERVISOR_ESCALATION" if target_level == "SUPERVISOR" else "SENIOR_OFFICER_ESCALATION" if target_level == "SENIOR_OFFICER" else "HUMAN_INTERVENTION_REQUIRED"),  # type: ignore[arg-type]
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=f"Your grievance has been routed to {target_level} for further action.",
            )
            if target_level == "HUMAN_INTERVENTION":
                send_mock_notification(
                    db, grievance=grievance, event_type="HUMAN_REVIEW_ROUTED",
                    recipient_role="HUMAN_REVIEWER", channel="SIMULATED_REVIEWER_ALERT",
                    message=f"Human intervention required on {grievance.public_reference} after a dispute.",
                    record_audit=True,
                )
            else:
                _notify_officer_assignment_safe(
                    db,
                    grievance=grievance,
                    target_level=target_level,
                    recipient_role="SUPERVISOR",
                    new_officer=new_officer,
                    assignment_pending=assignment_pending,
                    new_deadline=new_deadline,
                )

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                action="DISPUTE_REOPEN_AND_ESCALATE",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                reasoning_summary=f"Dispute {cleaned_reason} reopened {grievance.public_reference} to {target_level}.",
                policy_rule="EXTENSION_07_DISPUTE_REOPEN",
                input_ref=prev_status,
                output_ref=target_level,
                result="PENDING_ASSIGNMENT" if assignment_pending else "SUCCESS",
            )
            db.commit()
            db.refresh(dispute)
            db.refresh(grievance)
            return dispute, grievance
        except IntegrityError:
            db.rollback()
            if idempotency_key:
                existing_dispute = db.scalar(
                    select(GrievanceDispute).where(GrievanceDispute.idempotency_key == idempotency_key)
                )
                if existing_dispute is not None:
                    existing_grv = db.get(Grievance, existing_dispute.grievance_id)
                    if existing_grv is not None:
                        return existing_dispute, existing_grv
            raise
        except Exception:
            db.rollback()
            raise


def escalate_grievance_on_missed_deadline(
    db: Session,
    *,
    grievance_id: str,
    now: datetime,
    app_settings: Settings = settings,
    is_simulated: bool = False,
) -> EscalationEvent | None:
    """Atomically escalate an active grievance if its current deadline has expired.

    Exactly-once guarantee:
    - Uses row lock + deterministic `trigger_id = sla_breach:<grievance_id>:<level>:<due_iso>`
      backed by a DB UNIQUE constraint on `escalation_events.trigger_id`.
    """
    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
        grievance = lock_grievance_for_update(db, grievance_id)
        if grievance.status in {"RESOLVED", "CLOSED"} or grievance.human_intervention_required:
            return None

        due_utc = _to_utc(grievance.due_at)
        now_utc = _to_utc(now) or datetime.now(timezone.utc)
        if due_utc is None or now_utc <= due_utc:
            return None

        current_level = grievance.escalation_level or "DUTY_OFFICER"
        if current_level == "HUMAN_INTERVENTION":
            return None

        due_iso = due_utc.isoformat()
        trigger_id = f"sla_breach:{grievance.grievance_id}:{current_level}:{due_iso}"
        existing_event = db.scalar(
            select(EscalationEvent).where(EscalationEvent.trigger_id == trigger_id)
        )
        if existing_event is not None:
            return None

        if grievance.original_due_at is None:
            grievance.original_due_at = grievance.due_at

        prev_status = grievance.status
        prev_officer = grievance.assignee_id
        prev_deadline = grievance.due_at

        if current_level == "DUTY_OFFICER":
            next_level = "SUPERVISOR"
            next_status = "ASSIGNED"
            new_deadline: datetime | None = now_utc + timedelta(
                hours=float(app_settings.supervisor_escalation_sla_hours)
            )
            new_officer, assignment_pending = resolve_responsible_officer(
                db, target_level=next_level, department_id=grievance.department_id
            )
            citizen_event = "SUPERVISOR_ESCALATION"
            citizen_msg = "Your grievance has been escalated to a supervisor for further action."
            reason = f"Duty Officer missed SLA deadline ({due_iso}); escalated to Supervisor."
        elif current_level == "SUPERVISOR":
            next_level = "SENIOR_OFFICER"
            next_status = "ASSIGNED"
            new_deadline = now_utc + timedelta(
                hours=float(app_settings.senior_officer_escalation_sla_hours)
            )
            new_officer, assignment_pending = resolve_responsible_officer(
                db, target_level=next_level, department_id=grievance.department_id
            )
            citizen_event = "SENIOR_OFFICER_ESCALATION"
            citizen_msg = (
                "Your grievance has been escalated to a senior officer because the previous response deadline was missed."
            )
            reason = f"Supervisor missed SLA deadline ({due_iso}); escalated to Senior Officer."
        else:
            # SENIOR_OFFICER missed deadline -> HUMAN_INTERVENTION
            next_level = "HUMAN_INTERVENTION"
            next_status = "HUMAN_REVIEW"
            new_deadline = None
            new_officer = None
            assignment_pending = False
            grievance.human_intervention_required = True
            citizen_event = "HUMAN_INTERVENTION_REQUIRED"
            citizen_msg = "Your grievance requires further intervention. It has been flagged for additional review."
            reason = f"Senior Officer missed SLA deadline ({due_iso}); flagged for Human Intervention."

            pending_review = db.scalar(
                select(HumanReview).where(
                    HumanReview.grievance_id == grievance.grievance_id,
                    HumanReview.decision == "PENDING",
                )
            )
            if pending_review is None:
                db.add(
                    HumanReview(
                        grievance_id=grievance.grievance_id,
                        reason_codes_json=json.dumps(["SENIOR_OFFICER_SLA_MISSED", "HUMAN_INTERVENTION_REQUIRED"]),
                        decision="PENDING",
                        created_at=now_utc,
                    )
                )

        grievance.escalation_level = next_level
        grievance.status = next_status
        grievance.due_at = new_deadline
        if next_level != "HUMAN_INTERVENTION":
            grievance.assignee_id = new_officer
        grievance.version = int(grievance.version) + 1

        esc_event = EscalationEvent(
            id=str(uuid4()),
            grievance_id=grievance.grievance_id,
            trigger_id=trigger_id,
            trigger_type="SLA_DEADLINE_MISSED",
            from_level=current_level,
            to_level=next_level,
            from_status=prev_status,
            to_status=next_status,
            previous_officer_id=prev_officer,
            new_officer_id=new_officer,
            previous_deadline=prev_deadline,
            new_deadline=new_deadline,
            assignment_pending=assignment_pending,
            reason=reason,
            actor_type="AI_SYSTEM",
            actor_id="sla_escalation_monitor",
            is_simulated=is_simulated,
            created_at=now_utc,
        )
        db.add(esc_event)

        db.add(
            StatusHistory(
                grievance_id=grievance.grievance_id,
                from_status=prev_status,
                to_status=next_status,
                actor_type="AI_SYSTEM",
                actor_id="sla_escalation_monitor",
                note=reason,
                created_at=now_utc,
            )
        )

        send_mock_notification(
            db,
            grievance=grievance,
            event_type=citizen_event,  # type: ignore[arg-type]
            recipient_role="CITIZEN",
            channel="SIMULATED_PORTAL_SINK",
            message=citizen_msg,
        )
        if next_level != "HUMAN_INTERVENTION":
            _notify_officer_assignment_safe(
                db,
                grievance=grievance,
                target_level=next_level,
                recipient_role="SUPERVISOR",
                new_officer=new_officer,
                assignment_pending=assignment_pending,
                new_deadline=new_deadline,
            )
        else:
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="HUMAN_REVIEW_ROUTED",
                recipient_role="HUMAN_REVIEWER",
                channel="SIMULATED_REVIEWER_ALERT",
                message=f"Human intervention required on {grievance.public_reference} after Senior Officer deadline miss.",
                record_audit=True,
            )

        write_audit_event(
            db,
            actor_type="AI_SYSTEM",
            actor_id="sla_escalation_monitor",
            action="SLA_MISSED_ESCALATION",
            entity_type="grievance",
            entity_id=grievance.grievance_id,
            reasoning_summary=reason,
            policy_rule="EXTENSION_07_EXACTLY_ONCE_ESCALATION",
            input_ref=current_level,
            output_ref=next_level,
            result="PENDING_ASSIGNMENT" if assignment_pending else "SUCCESS",
        )
        try:
            db.flush()
            return esc_event
        except IntegrityError:
            db.rollback()
            return None
