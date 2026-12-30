"""Extension 07: Citizen Dispute Review, Reopening & Progressive SLA Escalation Engine.

Escalation Hierarchy:
  LEVEL 1: DUTY_OFFICER         -> Initial department responsibility (original SLA)
  LEVEL 2: SUPERVISOR           -> Missed Duty Officer deadline OR approved citizen dispute
  LEVEL 3: SENIOR_OFFICER       -> Missed Supervisor deadline OR repeated dispute
  FINAL:   HUMAN_INTERVENTION   -> Missed Senior Officer deadline OR restricted review gate

Safety & Transaction Invariants:
- Reopening requires explicit authorized review (PENDING -> APPROVED | REJECTED) and
  executes state transitions through canonical `grievance_service` helpers.
- Original `grievance_id`, `public_reference`, `created_at`, `original_due_at`, and prior
  `StatusHistory` entries are always preserved.
- Protected states (`HUMAN_REVIEW`, `WAITING_FOR_CITIZEN`, `RESOLVED`, `CLOSED`) are NEVER
  forced into `ASSIGNED` during deadline escalation.
- SLA sweep integration uses SAVEPOINT (`db.begin_nested()`) + DB unique `trigger_id`
  constraints so duplicate/concurrent conflicts never discard unrelated outer SLA writes.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import ActorContext
from app.db.models import (
    CategoryMaster,
    EscalationEvent,
    Grievance,
    GrievanceDispute,
    HumanReview,
    StaffAccount,
    StatusHistory,
)
from app.services.audit_service import write_audit_event
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    ensure_savepoint_outer_transaction,
    is_postgresql_session,
    lock_grievance_for_update,
    sqlite_entity_lock_scope,
)
from app.services.grievance_service import (
    SENSITIVE_BLOCKED_STATUSES,
    apply_escalation_progression_tx,
    enforce_officer_department_scope,
    reopen_grievance_from_dispute_tx,
)
from app.services.notification_service import NotificationEventType, send_mock_notification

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

    Returns `(assignee_label, assignment_pending)`.
    """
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


def _notify_escalation_assignment(
    db: Session,
    *,
    grievance: Grievance,
    target_level: str,
    recipient_role: str,
    new_officer: str | None,
    assignment_pending: bool,
    new_deadline: datetime | None,
) -> None:
    """Emit department assignment or admin pending-assignment simulated alert."""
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
        return

    role_target = "OFFICER" if recipient_role == "OFFICER" else "SUPERVISOR"
    send_mock_notification(
        db,
        grievance=grievance,
        event_type="DEPARTMENT_ASSIGNED",
        recipient_role=role_target,
        channel="SIMULATED_PORTAL_SINK",
        message=(
            f"Grievance Assigned: {grievance.public_reference} escalated to {target_level} "
            f"({new_officer}), deadline={deadline_str}."
        ),
    )


def _compute_next_escalation_target(
    current_level: str,
    *,
    now_utc: datetime,
    app_settings: Settings,
    escalation_hours: str | None = None,
) -> tuple[str, datetime | None]:
    sup_hours = float(app_settings.supervisor_escalation_sla_hours)
    sen_hours = float(app_settings.senior_officer_escalation_sla_hours)
    if escalation_hours:
        parts = [p.strip() for p in escalation_hours.split("|")]
        if len(parts) == 2:
            try:
                parsed_sup, parsed_sen = float(parts[0]), float(parts[1])
                if parsed_sup > 0 and parsed_sen > 0:
                    sup_hours, sen_hours = parsed_sup, parsed_sen
            except ValueError:
                pass

    if current_level == "DUTY_OFFICER":
        return "SUPERVISOR", now_utc + timedelta(hours=sup_hours)
    if current_level == "SUPERVISOR":
        return "SENIOR_OFFICER", now_utc + timedelta(hours=sen_hours)
    return "HUMAN_INTERVENTION", None


def _resolve_idempotent_dispute_replay(
    db: Session,
    *,
    idempotency_key: str | None,
    grievance_id: str,
    actor_session_id: str,
) -> GrievanceDispute | None:
    """Return an idempotent dispute replay only when bound to the same grievance and citizen."""
    if not idempotency_key:
        return None
    existing_dispute = db.scalar(
        select(GrievanceDispute).where(GrievanceDispute.idempotency_key == idempotency_key)
    )
    if existing_dispute is None:
        return None
    if (
        existing_dispute.grievance_id != grievance_id
        or existing_dispute.citizen_session_id != actor_session_id
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="IDEMPOTENCY_KEY_CONFLICT: Idempotency-Key belongs to another grievance or citizen session.",
        )
    return existing_dispute


def _load_pending_dispute_human_reviews(
    db: Session,
    *,
    grievance_id: str,
) -> tuple[list[HumanReview], bool]:
    """Return locked PENDING HumanReview rows triggered by citizen dispute policy checks."""
    stmt = (
        select(HumanReview)
        .where(
            HumanReview.grievance_id == grievance_id,
            HumanReview.decision == "PENDING",
        )
        .order_by(HumanReview.review_id.asc())
    )
    if is_postgresql_session(db):
        stmt = stmt.with_for_update()

    matched: list[HumanReview] = []
    has_exception_code = False
    for hr in db.scalars(stmt).all():
        try:
            codes = json.loads(hr.reason_codes_json or "[]")
        except Exception:
            codes = []
        if isinstance(codes, list) and "CITIZEN_DISPUTE" in codes:
            matched.append(hr)
            if "REOPEN_WINDOW_EXPIRED" in codes or "MAX_REOPEN_LIMIT_REACHED" in codes:
                has_exception_code = True
    return matched, has_exception_code


def _resolve_pending_dispute_human_reviews(
    pending_reviews: list[HumanReview],
    *,
    actor_id: str,
    reviewed_at: datetime,
    note: str,
) -> None:
    """Resolve pending CITIZEN_DISPUTE HumanReview tasks after authorized exception/rejection."""
    for hr in pending_reviews:
        hr.decision = "APPROVED"
        hr.reviewer_id = actor_id
        hr.reviewed_at = reviewed_at
        hr.reason = note
        hr.version = int(hr.version) + 1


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
    """Record a citizen dispute against a RESOLVED/CLOSED grievance as PENDING authorized review.

    Does NOT automatically reopen or clear resolution until an authorized officer/supervisor/
    human reviewer approves the dispute. Expired or over-limit requests are safely preserved as
    PENDING and routed to HumanReview for oversight.
    """
    if actor.actor_type != "CITIZEN" or not actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning authenticated citizen may dispute a grievance resolution.",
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

    replayed = _resolve_idempotent_dispute_replay(
        db,
        idempotency_key=idempotency_key,
        grievance_id=grv_lookup.grievance_id,
        actor_session_id=actor.session_id,
    )
    if replayed is not None:
        return replayed, grv_lookup

    current_time = _to_utc(now_override) or datetime.now(timezone.utc)

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grv_lookup.grievance_id)]):
        try:
            grievance = lock_grievance_for_update(db, grv_lookup.grievance_id)
            if grievance.citizen_session_id != actor.session_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You are not authorized to dispute another citizen's grievance.",
                )

            replayed = _resolve_idempotent_dispute_replay(
                db,
                idempotency_key=idempotency_key,
                grievance_id=grievance.grievance_id,
                actor_session_id=actor.session_id,
            )
            if replayed is not None:
                return replayed, grievance

            if grievance.status not in SENSITIVE_BLOCKED_STATUSES:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Only RESOLVED or CLOSED grievances can be disputed (current status: {grievance.status}).",
                )

            existing_pending = db.scalar(
                select(GrievanceDispute).where(
                    GrievanceDispute.grievance_id == grievance.grievance_id,
                    GrievanceDispute.status == "PENDING",
                )
            )
            if existing_pending is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A reopening dispute is already pending review for this grievance.",
                )

            ref_resolved_at = _to_utc(grievance.resolved_at) or _to_utc(grievance.created_at)
            window_days = int(app_settings.reopen_eligibility_days)
            window_expired = bool(
                ref_resolved_at is not None and (current_time - ref_resolved_at) > timedelta(days=window_days)
            )
            max_reopens = int(app_settings.max_reopen_count)
            limit_reached = int(grievance.reopened_count or 0) >= max_reopens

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
                status="PENDING",
                created_at=current_time,
            )
            db.add(dispute)
            db.flush()

            exception_codes: list[str] = ["CITIZEN_DISPUTE"]
            if window_expired:
                exception_codes.append("REOPEN_WINDOW_EXPIRED")
            if limit_reached:
                exception_codes.append("MAX_REOPEN_LIMIT_REACHED")

            requires_exception_review = window_expired or limit_reached
            if requires_exception_review:
                grievance.human_intervention_required = True
                grievance.version = int(grievance.version) + 1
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
                            reason_codes_json=json.dumps(exception_codes),
                            decision="PENDING",
                            created_at=current_time,
                        )
                    )
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="HUMAN_REVIEW_ROUTED",
                    recipient_role="HUMAN_REVIEWER",
                    channel="SIMULATED_REVIEWER_ALERT",
                    message=(
                        f"Dispute on {grievance.public_reference} exceeded standard reopening policy "
                        f"({','.join(exception_codes)}); queued for Human Review without automatic reopening."
                    ),
                    record_audit=True,
                )

            send_mock_notification(
                db,
                grievance=grievance,
                event_type="STATUS_CHANGED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=(
                    f"Dispute submitted for {grievance.public_reference} and pending authorized review."
                ),
            )
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="STATUS_CHANGED",
                recipient_role="SUPERVISOR",
                channel="SIMULATED_SUPERVISOR_ALERT",
                message=(
                    f"Citizen disputed resolution on {grievance.public_reference} ({cleaned_reason}); "
                    "authorized review required."
                ),
            )

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                action=(
                    "DISPUTE_SUBMITTED_HUMAN_REVIEW"
                    if requires_exception_review
                    else "DISPUTE_SUBMITTED"
                ),
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                reasoning_summary=(
                    f"Citizen submitted dispute ({cleaned_reason}) for {grievance.public_reference}; "
                    f"status remains {grievance.status} awaiting review."
                ),
                policy_rule=",".join(exception_codes),
                input_ref=grievance.status,
                output_ref="PENDING",
                result="PENDING_HUMAN_REVIEW" if requires_exception_review else "PENDING_REVIEW",
            )
            db.commit()
            db.refresh(dispute)
            db.refresh(grievance)
            return dispute, grievance
        except IntegrityError:
            db.rollback()
            if idempotency_key:
                replayed = _resolve_idempotent_dispute_replay(
                    db,
                    idempotency_key=idempotency_key,
                    grievance_id=grv_lookup.grievance_id,
                    actor_session_id=actor.session_id,
                )
                if replayed is not None:
                    existing_grv = db.get(Grievance, replayed.grievance_id)
                    if existing_grv is not None:
                        return replayed, existing_grv
            raise
        except Exception:
            db.rollback()
            raise


def review_citizen_dispute_decision(
    db: Session,
    *,
    id_or_ref: str,
    dispute_id: str,
    decision: str,
    reason: str,
    actor: ActorContext,
    allow_policy_exception: bool = False,
    app_settings: Settings = settings,
    now_override: datetime | None = None,
) -> tuple[GrievanceDispute, Grievance]:
    """Authorize approval (reopening) or rejection of a PENDING citizen dispute."""
    if actor.actor_type not in {"OFFICER", "SUPERVISOR", "HUMAN_REVIEWER"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only authorized staff (OFFICER, SUPERVISOR, or HUMAN_REVIEWER) may review citizen disputes.",
        )

    cleaned_decision = decision.strip().upper()
    if cleaned_decision not in {"APPROVED", "REJECTED"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid dispute review decision. Allowed: APPROVED, REJECTED.",
        )
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A review rationale (at least 3 characters) is required.",
        )

    grv_lookup = db.scalar(
        select(Grievance).where(
            (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
        )
    )
    if grv_lookup is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")

    current_time = _to_utc(now_override) or datetime.now(timezone.utc)
    is_reviewer_or_district_admin = actor.actor_type == "HUMAN_REVIEWER" or (
        actor.actor_type == "SUPERVISOR" and actor.department_id is None
    )

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grv_lookup.grievance_id)]):
        try:
            grievance = lock_grievance_for_update(db, grv_lookup.grievance_id)
            enforce_officer_department_scope(actor, grievance, active_settings=app_settings)

            dispute_stmt = select(GrievanceDispute).where(GrievanceDispute.dispute_id == dispute_id)
            if is_postgresql_session(db):
                dispute_stmt = dispute_stmt.with_for_update()
            dispute = db.scalar(dispute_stmt)
            if dispute is None or dispute.grievance_id != grievance.grievance_id:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dispute record not found.")

            if dispute.status != "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Dispute has already been decided (status={dispute.status}).",
                )

            ref_resolved_at = (
                _to_utc(dispute.previous_resolved_at)
                or _to_utc(grievance.resolved_at)
                or _to_utc(grievance.created_at)
            )
            submitted_at = _to_utc(dispute.created_at) or current_time
            window_days = int(app_settings.reopen_eligibility_days)
            window_expired = bool(
                ref_resolved_at is not None and (submitted_at - ref_resolved_at) > timedelta(days=window_days)
            )
            max_reopens = int(app_settings.max_reopen_count)
            limit_reached = int(grievance.reopened_count or 0) >= max_reopens

            pending_dispute_reviews, has_exception_review_code = _load_pending_dispute_human_reviews(
                db, grievance_id=grievance.grievance_id
            )
            exception_gated = window_expired or limit_reached or has_exception_review_code

            if cleaned_decision == "REJECTED":
                if exception_gated and not is_reviewer_or_district_admin:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=(
                            "EXCEPTION_DISPUTE_REQUIRES_REVIEWER_OR_ADMIN: Disputes flagged "
                            "REOPEN_WINDOW_EXPIRED or MAX_REOPEN_LIMIT_REACHED may only be decided "
                            "by a Human Reviewer or District Administrator."
                        ),
                    )

                dispute.status = "REJECTED"
                dispute.reviewed_by = actor.actor_id
                dispute.reviewed_at = current_time
                dispute.review_decision_note = cleaned_reason

                if is_reviewer_or_district_admin and pending_dispute_reviews:
                    _resolve_pending_dispute_human_reviews(
                        pending_dispute_reviews,
                        actor_id=actor.actor_id,
                        reviewed_at=current_time,
                        note=f"Dispute rejected ({cleaned_reason}); prior resolution upheld.",
                    )
                if is_reviewer_or_district_admin and grievance.human_intervention_required:
                    grievance.human_intervention_required = False
                    grievance.version = int(grievance.version) + 1

                db.add(
                    StatusHistory(
                        grievance_id=grievance.grievance_id,
                        from_status=grievance.status,
                        to_status=grievance.status,
                        actor_type=actor.actor_type,
                        actor_id=actor.actor_id,
                        note=f"Citizen dispute ({dispute.dispute_reason}) rejected; original resolution preserved: {cleaned_reason}",
                        created_at=current_time,
                    )
                )
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="STATUS_CHANGED",
                    recipient_role="CITIZEN",
                    channel="SIMULATED_PORTAL_SINK",
                    message=(
                        f"Your dispute on {grievance.public_reference} was reviewed and declined "
                        f"(status remains {grievance.status}): {cleaned_reason}"
                    ),
                )
                write_audit_event(
                    db,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    action="DISPUTE_REJECTED",
                    entity_type="grievance",
                    entity_id=grievance.grievance_id,
                    reasoning_summary=f"Rejected citizen dispute {dispute.dispute_id}: {cleaned_reason}",
                    policy_rule="EXTENSION_07_DISPUTE_REJECTED",
                    input_ref=dispute.dispute_id,
                    output_ref=grievance.status,
                    result="SUCCESS",
                )
                db.commit()
                db.refresh(dispute)
                db.refresh(grievance)
                return dispute, grievance

            # Approval path -> enforce restricted-case RBAC, reopen limit, and eligibility window
            category = db.get(CategoryMaster, grievance.category_id) if grievance.category_id else None
            is_restricted = bool(
                grievance.sensitive
                or (category is not None and (category.sensitive or not category.auto_resolution_allowed))
                or grievance.policy_decision == "HUMAN_REVIEW"
            )
            if is_restricted and actor.actor_type == "OFFICER":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="SENSITIVE_DISPUTE_REQUIRES_SUPERVISOR_OR_REVIEWER: Officers cannot approve reopening of sensitive/protected grievances.",
                )

            if exception_gated and allow_policy_exception and not is_reviewer_or_district_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        "EXCEPTION_DISPUTE_REQUIRES_REVIEWER_OR_ADMIN: Only Human Reviewer or District "
                        "Administrator may override REOPEN_WINDOW_EXPIRED or MAX_REOPEN_LIMIT_REACHED gates."
                    ),
                )

            if limit_reached and not (allow_policy_exception and is_reviewer_or_district_admin):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"MAX_REOPEN_COUNT_EXCEEDED: Grievance has reached the maximum reopening limit ({max_reopens}). "
                        "Authorized Human Reviewer or District Administrator exception required."
                    ),
                )
            if (window_expired or has_exception_review_code) and not (
                allow_policy_exception and is_reviewer_or_district_admin
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"REOPEN_ELIGIBILITY_EXPIRED: Reopening eligibility window ({window_days} days) has expired. "
                        "Authorized Human Reviewer or District Administrator exception required."
                    ),
                )

            prev_level = grievance.escalation_level or "DUTY_OFFICER"
            prev_officer = grievance.assignee_id
            prev_deadline = grievance.due_at
            target_level, new_deadline = _compute_next_escalation_target(
                prev_level,
                now_utc=current_time,
                app_settings=app_settings,
                escalation_hours=grievance.escalation_hours,
            )

            if target_level == "HUMAN_INTERVENTION":
                new_officer, assignment_pending = None, False
            else:
                new_officer, assignment_pending = resolve_responsible_officer(
                    db, target_level=target_level, department_id=grievance.department_id
                )

            reason_codes = ["CITIZEN_DISPUTE_APPROVED", f"LEVEL_{target_level}"]
            if window_expired:
                reason_codes.append("REOPEN_WINDOW_EXCEPTION_APPROVED")
            if limit_reached:
                reason_codes.append("REOPEN_LIMIT_EXCEPTION_APPROVED")

            prev_status, next_status = reopen_grievance_from_dispute_tx(
                db,
                grievance=grievance,
                actor=actor,
                target_level=target_level,
                new_assignee_id=new_officer,
                new_deadline=new_deadline,
                status_note=(
                    f"Citizen dispute ({dispute.dispute_reason}) approved by {actor.actor_id}: "
                    f"{cleaned_reason}. Reopened and escalated to {target_level}."
                ),
                now=current_time,
                human_review_reason_codes=reason_codes,
            )

            if next_status == "ASSIGNED" and pending_dispute_reviews:
                _resolve_pending_dispute_human_reviews(
                    pending_dispute_reviews,
                    actor_id=actor.actor_id,
                    reviewed_at=current_time,
                    note=f"Policy-exception reopening approved ({cleaned_reason}); reassigned at {target_level}.",
                )

            dispute.status = "APPROVED"
            dispute.reviewed_by = actor.actor_id
            dispute.reviewed_at = current_time
            dispute.review_decision_note = cleaned_reason

            esc_event = EscalationEvent(
                id=str(uuid4()),
                grievance_id=grievance.grievance_id,
                trigger_id=f"dispute_approved:{dispute.dispute_id}",
                trigger_type="CITIZEN_DISPUTE_APPROVED",
                from_level=prev_level,
                to_level=target_level,
                from_status=prev_status,
                to_status=next_status,
                previous_officer_id=prev_officer,
                new_officer_id=new_officer,
                previous_deadline=prev_deadline,
                new_deadline=new_deadline,
                assignment_pending=assignment_pending,
                reason=f"Approved dispute ({dispute.dispute_reason}): {dispute.explanation[:220]} | Review note: {cleaned_reason[:160]}",
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                created_at=current_time,
            )
            db.add(esc_event)

            send_mock_notification(
                db,
                grievance=grievance,
                event_type="GRIEVANCE_REOPENED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=(
                    f"Your dispute on {grievance.public_reference} has been approved. "
                    f"Your grievance has been reopened and routed to {target_level}."
                ),
            )
            level_event: NotificationEventType = (
                "SUPERVISOR_ESCALATION"
                if target_level == "SUPERVISOR"
                else "SENIOR_OFFICER_ESCALATION"
                if target_level == "SENIOR_OFFICER"
                else "HUMAN_INTERVENTION_REQUIRED"
            )
            send_mock_notification(
                db,
                grievance=grievance,
                event_type=level_event,
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=f"Grievance {grievance.public_reference} escalated to {target_level} after reopening.",
            )

            if next_status == "HUMAN_REVIEW":
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="HUMAN_REVIEW_ROUTED",
                    recipient_role="HUMAN_REVIEWER",
                    channel="SIMULATED_REVIEWER_ALERT",
                    message=f"Reopened case {grievance.public_reference} requires authorized Human Review inspection.",
                    record_audit=True,
                )
            else:
                _notify_escalation_assignment(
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
                action="DISPUTE_APPROVED_REOPEN",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                reasoning_summary=f"Approved dispute {dispute.dispute_id}; reopened {grievance.public_reference} to {target_level}.",
                policy_rule="EXTENSION_07_DISPUTE_APPROVED_REOPEN",
                input_ref=prev_status,
                output_ref=f"{next_status}:{target_level}",
                result="PENDING_ASSIGNMENT" if assignment_pending else "SUCCESS",
            )
            db.commit()
            db.refresh(dispute)
            db.refresh(grievance)
            return dispute, grievance
        except Exception:
            db.rollback()
            raise


def escalate_grievance_on_missed_deadline(
    db: Session,
    *,
    grievance_id: str,
    now: datetime,
    app_settings: Settings = settings,
) -> EscalationEvent | None:
    """Atomically escalate an overdue grievance using SAVEPOINT + unique trigger_id.

    Never invokes `db.rollback()` on outer transaction so preceding SLA sweep writes
    (predictions, alerts, audit events) remain intact on duplicate conflicts.
    Preserves `HUMAN_REVIEW` and `WAITING_FOR_CITIZEN` status without forcing `ASSIGNED`.
    """
    ensure_savepoint_outer_transaction(db)
    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
        grievance = lock_grievance_for_update(db, grievance_id)
        if grievance.status in SENSITIVE_BLOCKED_STATUSES or grievance.human_intervention_required:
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

        prev_officer = grievance.assignee_id
        prev_deadline = grievance.due_at
        next_level, new_deadline = _compute_next_escalation_target(
            current_level,
            now_utc=now_utc,
            app_settings=app_settings,
            escalation_hours=grievance.escalation_hours,
        )

        if next_level == "SUPERVISOR":
            new_officer, assignment_pending = resolve_responsible_officer(
                db, target_level=next_level, department_id=grievance.department_id
            )
            citizen_event: NotificationEventType = "SUPERVISOR_ESCALATION"
            citizen_msg = "Your grievance has been escalated to a supervisor because the prior deadline was missed."
            reason = f"Duty Officer missed SLA deadline ({due_iso}); escalated to Supervisor."
        elif next_level == "SENIOR_OFFICER":
            new_officer, assignment_pending = resolve_responsible_officer(
                db, target_level=next_level, department_id=grievance.department_id
            )
            citizen_event = "SENIOR_OFFICER_ESCALATION"
            citizen_msg = (
                "Your grievance has been escalated to a senior officer because the previous response deadline was missed."
            )
            reason = f"Supervisor missed SLA deadline ({due_iso}); escalated to Senior Officer."
        else:
            new_officer = None
            assignment_pending = False
            citizen_event = "HUMAN_INTERVENTION_REQUIRED"
            citizen_msg = "Your grievance requires further intervention and has been routed for senior human review."
            reason = f"Senior Officer missed SLA deadline ({due_iso}); escalated to Human Intervention."

        try:
            with db.begin_nested():
                prev_status, next_status = apply_escalation_progression_tx(
                    db,
                    grievance=grievance,
                    next_level=next_level,
                    new_assignee_id=new_officer,
                    new_deadline=new_deadline,
                    status_note=reason,
                    now=now_utc,
                    actor_type="AI_SYSTEM",
                    actor_id="sla_escalation_monitor",
                )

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
                    created_at=now_utc,
                )
                db.add(esc_event)

                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type=citizen_event,
                    recipient_role="CITIZEN",
                    channel="SIMULATED_PORTAL_SINK",
                    message=citizen_msg,
                )
                if next_level != "HUMAN_INTERVENTION":
                    _notify_escalation_assignment(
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
                    input_ref=f"{current_level}:{prev_status}",
                    output_ref=f"{next_level}:{next_status}",
                    result="PENDING_ASSIGNMENT" if assignment_pending else "SUCCESS",
                )
                db.flush()
                return esc_event
        except IntegrityError:
            return None
