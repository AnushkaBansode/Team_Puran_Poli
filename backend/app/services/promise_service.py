"""Core domain service for Civic Promise Tracker.

Strict invariants:
- Confirmed promises are NEVER silently deleted or overwritten.
- Original deadlines (`original_due_at`) and append-only `CivicPromiseEvent` rows are immutable.
- Promise operations NEVER auto-resolve, close, reopen, reassign, or change SLA deadlines
  or escalation levels on parent grievances.
- Enforces RBAC, department isolation, citizen ownership, Ext 02 sanitization, and
  Ext 01 privacy/masking rules on every read and write.
- Uses canonical lock ordering (`grievance` -> `promise`) and optimistic `version` checks
  for concurrent update safety.
- All notifications are explicitly simulated (`[SIMULATED]`) via existing `notification_service`.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import logging
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import ActorContext, is_district_admin
from app.db.models import CivicPromise, CivicPromiseEvent, Department, Grievance, StaffAccount
from app.schemas.promise_models import (
    CivicPromiseOut,
    ConfirmPromisesRequest,
    DepartmentPromiseBreakdownOut,
    GrievancePromisesListResponse,
    PROMISE_APPROACHING_WINDOW_HOURS,
    PromiseDisplayStatus,
    PromiseEventOut,
    PromiseIntelligenceIndicators,
    PromiseMonitoringResponse,
    PromiseStatsSummaryOut,
    PromiseSweepSummaryOut,
    REPEATED_REVISION_THRESHOLD,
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
    enforce_officer_department_scope,
    get_grievance_by_id_or_ref,
)
from app.services.input_security_service import (
    inspect_untrusted_input,
    record_security_audit_event,
)
from app.services.notification_service import send_mock_notification
from app.services.policy_service import redact_sensitive_text
from app.services.promise_extraction_service import ensure_utc, resolve_authorized_authority

logger = logging.getLogger("mastermind.promises.service")

ENTITY_NS_PROMISE = "civic_promise"
_EVIDENCE_REF_DISCLAIMER = (
    "Officer-supplied evidence reference only; not independently verified by Civic Promise Tracker."
)


def _should_mask_for_actor(grievance: Grievance, actor: ActorContext) -> bool:
    privileged = actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}
    return bool(grievance.identity_hiding and not privileged)


def _lock_promise_for_update(db: Session, promise_id: str) -> CivicPromise:
    stmt = select(CivicPromise).where(CivicPromise.promise_id == promise_id)
    if is_postgresql_session(db):
        stmt = stmt.with_for_update()
    row = db.scalar(stmt)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Civic promise not found.")
    return row


def compute_display_status(
    promise: CivicPromise,
    *,
    now: datetime,
    approaching_hours: float = PROMISE_APPROACHING_WINDOW_HOURS,
) -> PromiseDisplayStatus:
    """Derive current live status cleanly without mutating stored rows."""
    if promise.status == "FULFILLED":
        return "FULFILLED"
    if promise.status == "CANCELLED":
        return "CANCELLED"
    due_utc = ensure_utc(promise.due_at)
    now_utc = ensure_utc(now)
    if due_utc < now_utc:
        return "OVERDUE"
    if (due_utc - now_utc).total_seconds() <= approaching_hours * 3600.0:
        return "APPROACHING_DEADLINE"
    return "PENDING"


def _is_original_deadline_missed(
    promise: CivicPromise,
    *,
    now: datetime,
    overdue_alert_exists_for_original: bool = False,
) -> bool:
    """Determine if the original confirmed deadline was ever missed (never concealed by edits/cancellations)."""
    if promise.first_overdue_at is not None or overdue_alert_exists_for_original:
        return True
    orig_utc = ensure_utc(promise.original_due_at)
    now_utc = ensure_utc(now)
    if promise.status == "FULFILLED" and promise.fulfilled_at is not None:
        return ensure_utc(promise.fulfilled_at) > orig_utc
    if promise.status == "CANCELLED" and promise.cancelled_at is not None:
        return ensure_utc(promise.cancelled_at) > orig_utc
    return orig_utc < now_utc


def _is_grievance_within_sla(grievance: Grievance, *, now: datetime) -> bool:
    if grievance.status in {"RESOLVED", "CLOSED"}:
        return False
    if grievance.due_at is None:
        return False
    return ensure_utc(now) <= ensure_utc(grievance.due_at)


def _compute_indicators(
    promise: CivicPromise,
    grievance: Grievance,
    *,
    now: datetime,
    overdue_alert_for_original: bool = False,
    approaching_hours: float = PROMISE_APPROACHING_WINDOW_HOURS,
) -> PromiseIntelligenceIndicators:
    now_utc = ensure_utc(now)
    due_utc = ensure_utc(promise.due_at)
    display_status = compute_display_status(promise, now=now_utc, approaching_hours=approaching_hours)
    grievance_within_sla = _is_grievance_within_sla(grievance, now=now_utc)
    original_missed = _is_original_deadline_missed(
        promise,
        now=now_utc,
        overdue_alert_exists_for_original=overdue_alert_for_original,
    )
    overdue_within_sla = display_status == "OVERDUE" and grievance_within_sla
    missed_despite_revision = int(promise.revision_count or 0) > 0 and original_missed
    repeated_revisions = int(promise.revision_count or 0) >= REPEATED_REVISION_THRESHOLD

    hours_remaining: float | None = None
    if promise.status == "PENDING":
        hours_remaining = round((due_utc - now_utc).total_seconds() / 3600.0, 2)

    explanations: list[str] = []
    if overdue_within_sla:
        explanations.append(
            "Individual commitment is overdue even though the parent grievance remains within its overall SLA."
        )
    if missed_despite_revision:
        explanations.append(
            "Original confirmed deadline was missed despite a subsequent deadline revision."
        )
    elif original_missed and promise.status == "FULFILLED":
        explanations.append("Fulfilled after the original confirmed deadline had passed.")
    if repeated_revisions:
        explanations.append(
            f"Deadline revised {promise.revision_count} times (threshold: {REPEATED_REVISION_THRESHOLD})."
        )

    return PromiseIntelligenceIndicators(
        overdue_within_grievance_sla=overdue_within_sla,
        original_deadline_missed=original_missed,
        original_missed_despite_revision=missed_despite_revision,
        repeated_revisions=repeated_revisions,
        repeated_revision_threshold=REPEATED_REVISION_THRESHOLD,
        hours_remaining=hours_remaining,
        grievance_due_at=grievance.due_at,
        grievance_original_due_at=grievance.original_due_at,
        grievance_status=grievance.status,
        grievance_within_sla=grievance_within_sla,
        explanation=explanations,
    )


def _has_original_overdue_event(promise: CivicPromise, events: list[CivicPromiseEvent]) -> bool:
    orig_utc = ensure_utc(promise.original_due_at)
    for ev in events:
        if ev.event_type == "ALERT_OVERDUE" and ev.new_due_at is not None:
            if abs((ensure_utc(ev.new_due_at) - orig_utc).total_seconds()) < 2.0:
                return True
    return False


def _serialize_promises_batch(
    db: Session,
    *,
    promises: list[CivicPromise],
    grievance_map: dict[str, Grievance],
    actor: ActorContext,
    now: datetime,
    include_events: bool = True,
) -> list[CivicPromiseOut]:
    if not promises:
        return []

    pids = [p.promise_id for p in promises]
    dept_ids = {p.department_id for p in promises if p.department_id}
    dept_names: dict[str, str] = {}
    if dept_ids:
        for dept in db.scalars(select(Department).where(Department.department_id.in_(dept_ids))).all():
            dept_names[dept.department_id] = dept.department_name

    events_by_pid: dict[str, list[CivicPromiseEvent]] = {pid: [] for pid in pids}
    for ev in db.scalars(
        select(CivicPromiseEvent)
        .where(CivicPromiseEvent.promise_id.in_(pids))
        .order_by(CivicPromiseEvent.created_at.asc())
    ).all():
        events_by_pid[ev.promise_id].append(ev)

    output: list[CivicPromiseOut] = []
    for p in promises:
        g = grievance_map[p.grievance_id]
        should_mask = _should_mask_for_actor(g, actor)
        p_events = events_by_pid.get(p.promise_id, [])
        orig_overdue_ev = _has_original_overdue_event(p, p_events)
        display_status = compute_display_status(p, now=now)
        indicators = _compute_indicators(
            p,
            g,
            now=now,
            overdue_alert_for_original=orig_overdue_ev,
        )

        event_outs: list[PromiseEventOut] = []
        if include_events:
            for ev in p_events:
                event_outs.append(
                    PromiseEventOut(
                        event_id=ev.event_id,
                        promise_id=ev.promise_id,
                        grievance_id=ev.grievance_id,
                        event_type=ev.event_type,
                        previous_status=ev.previous_status,
                        new_status=ev.new_status,
                        previous_due_at=ev.previous_due_at,
                        new_due_at=ev.new_due_at,
                        reason=redact_sensitive_text(should_mask, ev.reason),
                        evidence_reference=(
                            redact_sensitive_text(should_mask, ev.evidence_reference)
                            if ev.evidence_reference is not None
                            else None
                        ),
                        evidence_verified=False,
                        actor_type=ev.actor_type,
                        actor_id=(
                            "Identity Masked (Policy Protected)"
                            if (should_mask and ev.actor_type == "CITIZEN")
                            else ev.actor_id
                        ),
                        created_at=ev.created_at,
                    )
                )

        output.append(
            CivicPromiseOut(
                promise_id=p.promise_id,
                grievance_id=p.grievance_id,
                public_reference=g.public_reference,
                department_id=p.department_id,
                department_name=dept_names.get(p.department_id or "", "Assigned Department"),
                action_text=redact_sensitive_text(should_mask, p.action_text),
                source_quote=redact_sensitive_text(should_mask, p.source_quote),
                deadline_phrase=p.deadline_phrase,
                responsible_authority=redact_sensitive_text(should_mask, p.responsible_authority),
                assigned_staff_id=p.assigned_staff_id,
                status=p.status,  # type: ignore[arg-type]
                display_status=display_status,
                original_due_at=p.original_due_at,
                due_at=p.due_at,
                revision_count=int(p.revision_count or 0),
                source_method=p.source_method,
                reference_timestamp=p.reference_timestamp,
                confirmed_by=p.confirmed_by,
                confirmed_at=p.confirmed_at,
                fulfilled_at=p.fulfilled_at,
                fulfilled_by=p.fulfilled_by,
                completion_note=(
                    redact_sensitive_text(should_mask, p.completion_note)
                    if p.completion_note is not None
                    else None
                ),
                evidence_reference=(
                    redact_sensitive_text(should_mask, p.evidence_reference)
                    if p.evidence_reference is not None
                    else None
                ),
                evidence_reference_note=(
                    _EVIDENCE_REF_DISCLAIMER if p.evidence_reference else None
                ),
                cancelled_at=p.cancelled_at,
                cancelled_by=p.cancelled_by,
                cancellation_reason=(
                    redact_sensitive_text(should_mask, p.cancellation_reason)
                    if p.cancellation_reason is not None
                    else None
                ),
                first_overdue_at=p.first_overdue_at,
                policy_version_number=int(p.policy_version_number or 1),
                version=int(p.version or 1),
                created_at=p.created_at,
                updated_at=p.updated_at,
                indicators=indicators,
                events=event_outs,
            )
        )
    return output


def _derive_item_idempotency_key(batch_key: str | None, index: int, grievance_id: str) -> str | None:
    if not batch_key or not batch_key.strip():
        return None
    digest = hashlib.sha256(f"{batch_key.strip()}|{grievance_id}|{index}".encode("utf-8")).hexdigest()[:40]
    return f"prm-{digest}"


# ---------------------------------------------------------------------------
# Public Service Operations
# ---------------------------------------------------------------------------

def confirm_promises_tx(
    db: Session,
    *,
    id_or_ref: str,
    payload: ConfirmPromisesRequest,
    actor: ActorContext,
    idempotency_key: str | None = None,
    active_settings: Settings | None = None,
) -> GrievancePromisesListResponse:
    """Explicitly confirm reviewed commitments atomically without modifying parent grievance state."""
    if actor.actor_type not in {"OFFICER", "SUPERVISOR"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only authorized OFFICER or SUPERVISOR staff may confirm civic promises.",
        )
    if not payload.officer_confirmed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit officer confirmation is required before persisting official promises.",
        )

    base_grievance = get_grievance_by_id_or_ref(db, id_or_ref)
    resolved_gid = base_grievance.grievance_id

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, resolved_gid)]):
        try:
            grievance = lock_grievance_for_update(db, resolved_gid)
            enforce_officer_department_scope(actor, grievance, active_settings=active_settings)

            now = datetime.now(timezone.utc)
            ref_ts = ensure_utc(payload.reference_timestamp) if payload.reference_timestamp else now
            batch_id = payload.extraction_batch_id or str(uuid4())

            # Idempotent replay check: return existing batch if same idempotency key already confirmed
            if idempotency_key and idempotency_key.strip():
                first_item_key = _derive_item_idempotency_key(idempotency_key, 0, resolved_gid)
                existing_first = db.scalar(
                    select(CivicPromise).where(CivicPromise.idempotency_key == first_item_key)
                )
                if existing_first is not None:
                    if existing_first.grievance_id != resolved_gid:
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="IDEMPOTENCY_KEY_CONFLICT: Key already used for another grievance.",
                        )
                    db.commit()
                    return list_grievance_promises(
                        db,
                        id_or_ref=resolved_gid,
                        actor=actor,
                        active_settings=active_settings,
                        now=now,
                    )

            created_rows: list[CivicPromise] = []
            for idx, item in enumerate(payload.items):
                due_utc = ensure_utc(item.due_at)
                if due_utc <= ref_ts - timedelta(minutes=5):
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail=f"Promise #{idx + 1} deadline must be in the future relative to reference timestamp.",
                    )

                action_sec = inspect_untrusted_input(item.action_text, source="OFFICER_RESPONSE")
                quote_sec = inspect_untrusted_input(item.source_quote, source="OFFICER_RESPONSE")
                if action_sec.adversarial_detected:
                    record_security_audit_event(
                        db,
                        assessment=action_sec,
                        actor_type=actor.actor_type,
                        actor_id=actor.actor_id,
                        entity_type="civic_promise_confirm",
                        entity_id=grievance.grievance_id,
                        agent_name="promise_security_guard",
                    )
                if quote_sec.adversarial_detected:
                    record_security_audit_event(
                        db,
                        assessment=quote_sec,
                        actor_type=actor.actor_type,
                        actor_id=actor.actor_id,
                        entity_type="civic_promise_confirm",
                        entity_id=grievance.grievance_id,
                        agent_name="promise_security_guard",
                    )

                safe_action = action_sec.sanitized_text.strip()
                safe_quote = quote_sec.sanitized_text.strip()
                if not safe_action or safe_action.startswith("[No genuine"):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Promise #{idx + 1} action_text contains no valid civic commitment after security filtering.",
                    )

                auth_label, dept_id, resolved_staff_id, _auth_flags = resolve_authorized_authority(
                    db, grievance=grievance, suggested_text=item.responsible_authority
                )
                # Validate explicit assigned_staff_id only if it belongs to same department & is active
                final_staff_id = resolved_staff_id
                if item.assigned_staff_id:
                    staff = db.get(StaffAccount, item.assigned_staff_id)
                    if staff is None or not staff.is_active or (dept_id and staff.department_id != dept_id):
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=f"Promise #{idx + 1} references an invalid or out-of-department staff account.",
                        )
                    final_staff_id = staff.staff_id

                item_key = _derive_item_idempotency_key(idempotency_key, idx, resolved_gid)
                promise_row = CivicPromise(
                    promise_id=str(uuid4()),
                    grievance_id=grievance.grievance_id,
                    department_id=dept_id,
                    source_status_history_id=item.source_status_history_id,
                    idempotency_key=item_key,
                    extraction_batch_id=batch_id,
                    action_text=safe_action[:500],
                    source_quote=(safe_quote or safe_action)[:600],
                    deadline_phrase=item.deadline_phrase[:160] if item.deadline_phrase else None,
                    responsible_authority=auth_label[:160],
                    assigned_staff_id=final_staff_id,
                    status="PENDING",
                    original_due_at=due_utc,
                    due_at=due_utc,
                    revision_count=0,
                    source_method=item.source_method,
                    reference_timestamp=ref_ts,
                    confirmed_by=actor.actor_id,
                    confirmed_at=now,
                    policy_version_number=int(grievance.policy_version_number or 1),
                    version=1,
                    created_at=now,
                    updated_at=now,
                )
                db.add(promise_row)
                db.flush()

                db.add(
                    CivicPromiseEvent(
                        event_id=str(uuid4()),
                        promise_id=promise_row.promise_id,
                        grievance_id=grievance.grievance_id,
                        event_type="CONFIRMED",
                        previous_status=None,
                        new_status="PENDING",
                        previous_due_at=None,
                        new_due_at=due_utc,
                        reason=f"Officer confirmed commitment (source={item.source_method}).",
                        actor_type=actor.actor_type,
                        actor_id=actor.actor_id,
                        created_at=now,
                    )
                )
                created_rows.append(promise_row)

            # One simulated citizen notification summarizing confirmed commitments
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="PROMISE_CONFIRMED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=(
                    f"{len(created_rows)} official commitment(s) confirmed on {grievance.public_reference}. "
                    "Track individual deadlines in your portal."
                ),
            )
            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name="civic_promise_service",
                model_version="civic-promise-v1",
                action="PROMISES_CONFIRMED",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                reasoning_summary=(
                    f"Confirmed {len(created_rows)} commitment(s) on {grievance.public_reference} "
                    f"(batch={batch_id}); parent grievance status/SLA unchanged."
                ),
                policy_rule="PROMISE_NO_GRIEVANCE_LIFECYCLE_MUTATION",
                input_ref=batch_id,
                output_ref=str(len(created_rows)),
                result="SUCCESS",
            )
            db.commit()
            return list_grievance_promises(
                db,
                id_or_ref=resolved_gid,
                actor=actor,
                active_settings=active_settings,
                now=now,
            )
        except IntegrityError:
            db.rollback()
            if idempotency_key and idempotency_key.strip():
                return list_grievance_promises(
                    db,
                    id_or_ref=resolved_gid,
                    actor=actor,
                    active_settings=active_settings,
                )
            raise
        except Exception:
            db.rollback()
            raise


def list_grievance_promises(
    db: Session,
    *,
    id_or_ref: str,
    actor: ActorContext,
    active_settings: Settings | None = None,
    now: datetime | None = None,
) -> GrievancePromisesListResponse:
    """Return confirmed promises for an authorized grievance with RBAC and identity masking."""
    grievance = get_grievance_by_id_or_ref(db, id_or_ref)
    if actor.actor_type == "CITIZEN":
        if not actor.session_id or grievance.citizen_session_id != actor.session_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Citizens may only view promises belonging to their own grievances.",
            )
    else:
        enforce_officer_department_scope(actor, grievance, active_settings=active_settings)

    now_utc = ensure_utc(now) if now is not None else datetime.now(timezone.utc)
    rows = list(
        db.scalars(
            select(CivicPromise)
            .where(CivicPromise.grievance_id == grievance.grievance_id)
            .order_by(CivicPromise.due_at.asc(), CivicPromise.created_at.asc())
        ).all()
    )
    serialized = _serialize_promises_batch(
        db,
        promises=rows,
        grievance_map={grievance.grievance_id: grievance},
        actor=actor,
        now=now_utc,
        include_events=True,
    )
    return GrievancePromisesListResponse(
        grievance_id=grievance.grievance_id,
        public_reference=grievance.public_reference,
        grievance_status=grievance.status,
        grievance_due_at=grievance.due_at,
        grievance_original_due_at=grievance.original_due_at,
        grievance_within_sla=_is_grievance_within_sla(grievance, now=now_utc),
        total_confirmed=len(serialized),
        promises=serialized,
    )


def revise_promise_deadline_tx(
    db: Session,
    *,
    promise_id: str,
    new_due_at: datetime,
    reason: str,
    actor: ActorContext,
    expected_version: int | None = None,
    active_settings: Settings | None = None,
    now: datetime | None = None,
) -> CivicPromiseOut:
    """Revise a PENDING promise deadline while preserving `original_due_at` and breach history."""
    if actor.actor_type not in {"OFFICER", "SUPERVISOR"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only authorized OFFICER or SUPERVISOR staff may revise promise deadlines.",
        )

    gid = db.scalar(select(CivicPromise.grievance_id).where(CivicPromise.promise_id == promise_id))
    if gid is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Civic promise not found.")

    now_utc = ensure_utc(now) if now is not None else datetime.now(timezone.utc)
    new_due_utc = ensure_utc(new_due_at)

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, gid), (ENTITY_NS_PROMISE, promise_id)]):
        try:
            grievance = lock_grievance_for_update(db, gid)
            enforce_officer_department_scope(actor, grievance, active_settings=active_settings)
            promise = _lock_promise_for_update(db, promise_id)

            if expected_version is not None and int(promise.version) != expected_version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Stale promise version: expected {expected_version}, current is {promise.version}.",
                )
            if promise.status != "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot revise deadline for a promise in terminal status '{promise.status}'.",
                )

            # Record missed-deadline marker before changing due_at so history is never concealed
            prev_due_utc = ensure_utc(promise.due_at)
            if prev_due_utc < now_utc and promise.first_overdue_at is None:
                promise.first_overdue_at = prev_due_utc
            elif ensure_utc(promise.original_due_at) < now_utc and promise.first_overdue_at is None:
                promise.first_overdue_at = ensure_utc(promise.original_due_at)

            reason_sec = inspect_untrusted_input(reason, source="OFFICER_RESPONSE")
            if reason_sec.adversarial_detected:
                record_security_audit_event(
                    db,
                    assessment=reason_sec,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    entity_type="civic_promise",
                    entity_id=promise.promise_id,
                    agent_name="promise_security_guard",
                )
            safe_reason = reason_sec.sanitized_text.strip()
            if len(safe_reason) < 5 or safe_reason.startswith("[No genuine"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A valid non-empty revision reason is required.",
                )

            promise.due_at = new_due_utc
            promise.revision_count = int(promise.revision_count or 0) + 1
            promise.version = int(promise.version or 1) + 1
            promise.last_alert_state = None
            promise.last_alert_due_at = None
            promise.updated_at = now_utc

            db.add(
                CivicPromiseEvent(
                    event_id=str(uuid4()),
                    promise_id=promise.promise_id,
                    grievance_id=grievance.grievance_id,
                    event_type="DEADLINE_REVISED",
                    previous_status="PENDING",
                    new_status="PENDING",
                    previous_due_at=prev_due_utc,
                    new_due_at=new_due_utc,
                    reason=safe_reason,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    created_at=now_utc,
                )
            )
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="PROMISE_REVISED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=(
                    f"Commitment deadline revised on {grievance.public_reference} "
                    f"(revision #{promise.revision_count}). Original deadline preserved."
                ),
            )
            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name="civic_promise_service",
                model_version="civic-promise-v1",
                action="PROMISE_DEADLINE_REVISED",
                entity_type="civic_promise",
                entity_id=promise.promise_id,
                reasoning_summary=(
                    f"Revised promise deadline (rev #{promise.revision_count}) on {grievance.public_reference}; "
                    "original_due_at preserved."
                ),
                policy_rule="PROMISE_ORIGINAL_DEADLINE_IMMUTABLE",
                input_ref=prev_due_utc.isoformat(),
                output_ref=new_due_utc.isoformat(),
                result="SUCCESS",
            )
            db.commit()
            db.refresh(promise)
            return _serialize_promises_batch(
                db,
                promises=[promise],
                grievance_map={grievance.grievance_id: grievance},
                actor=actor,
                now=now_utc,
                include_events=True,
            )[0]
        except Exception:
            db.rollback()
            raise


def fulfill_promise_tx(
    db: Session,
    *,
    promise_id: str,
    completion_note: str,
    evidence_reference: str | None,
    actor: ActorContext,
    expected_version: int | None = None,
    active_settings: Settings | None = None,
    now: datetime | None = None,
) -> CivicPromiseOut:
    """Mark a promise FULFILLED with completion notes without altering parent grievance status."""
    if actor.actor_type not in {"OFFICER", "SUPERVISOR"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only authorized OFFICER or SUPERVISOR staff may mark promises fulfilled.",
        )

    gid = db.scalar(select(CivicPromise.grievance_id).where(CivicPromise.promise_id == promise_id))
    if gid is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Civic promise not found.")

    now_utc = ensure_utc(now) if now is not None else datetime.now(timezone.utc)

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, gid), (ENTITY_NS_PROMISE, promise_id)]):
        try:
            grievance = lock_grievance_for_update(db, gid)
            enforce_officer_department_scope(actor, grievance, active_settings=active_settings)
            promise = _lock_promise_for_update(db, promise_id)

            if expected_version is not None and int(promise.version) != expected_version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Stale promise version: expected {expected_version}, current is {promise.version}.",
                )
            if promise.status != "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot fulfill a promise in status '{promise.status}'.",
                )

            note_sec = inspect_untrusted_input(completion_note, source="OFFICER_RESPONSE")
            if note_sec.adversarial_detected:
                record_security_audit_event(
                    db,
                    assessment=note_sec,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    entity_type="civic_promise",
                    entity_id=promise.promise_id,
                    agent_name="promise_security_guard",
                )
            safe_note = note_sec.sanitized_text.strip()
            if len(safe_note) < 3 or safe_note.startswith("[No genuine"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A valid completion note is required.",
                )

            if ensure_utc(promise.original_due_at) < now_utc and promise.first_overdue_at is None:
                promise.first_overdue_at = ensure_utc(promise.original_due_at)

            promise.status = "FULFILLED"
            promise.fulfilled_at = now_utc
            promise.fulfilled_by = actor.actor_id
            promise.completion_note = safe_note[:1500]
            promise.evidence_reference = evidence_reference[:500] if evidence_reference else None
            promise.version = int(promise.version or 1) + 1
            promise.updated_at = now_utc

            db.add(
                CivicPromiseEvent(
                    event_id=str(uuid4()),
                    promise_id=promise.promise_id,
                    grievance_id=grievance.grievance_id,
                    event_type="FULFILLED",
                    previous_status="PENDING",
                    new_status="FULFILLED",
                    previous_due_at=promise.due_at,
                    new_due_at=promise.due_at,
                    reason=safe_note[:1500],
                    evidence_reference=promise.evidence_reference,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    created_at=now_utc,
                )
            )
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="PROMISE_FULFILLED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=f"An official commitment on {grievance.public_reference} has been marked fulfilled.",
            )
            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name="civic_promise_service",
                model_version="civic-promise-v1",
                action="PROMISE_FULFILLED",
                entity_type="civic_promise",
                entity_id=promise.promise_id,
                reasoning_summary=(
                    f"Marked commitment fulfilled on {grievance.public_reference}; "
                    "parent grievance status unchanged."
                ),
                policy_rule="PROMISE_NO_GRIEVANCE_LIFECYCLE_MUTATION",
                input_ref="PENDING",
                output_ref="FULFILLED",
                result="SUCCESS",
            )
            db.commit()
            db.refresh(promise)
            return _serialize_promises_batch(
                db,
                promises=[promise],
                grievance_map={grievance.grievance_id: grievance},
                actor=actor,
                now=now_utc,
                include_events=True,
            )[0]
        except Exception:
            db.rollback()
            raise


def cancel_promise_tx(
    db: Session,
    *,
    promise_id: str,
    reason: str,
    actor: ActorContext,
    expected_version: int | None = None,
    active_settings: Settings | None = None,
    now: datetime | None = None,
) -> CivicPromiseOut:
    """Soft-cancel a confirmed promise (SUPERVISOR/Admin only; never deletes)."""
    if actor.actor_type != "SUPERVISOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only authorized SUPERVISOR or District Administrator may cancel confirmed promises.",
        )

    gid = db.scalar(select(CivicPromise.grievance_id).where(CivicPromise.promise_id == promise_id))
    if gid is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Civic promise not found.")

    now_utc = ensure_utc(now) if now is not None else datetime.now(timezone.utc)

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, gid), (ENTITY_NS_PROMISE, promise_id)]):
        try:
            grievance = lock_grievance_for_update(db, gid)
            enforce_officer_department_scope(actor, grievance, active_settings=active_settings)
            promise = _lock_promise_for_update(db, promise_id)

            if expected_version is not None and int(promise.version) != expected_version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Stale promise version: expected {expected_version}, current is {promise.version}.",
                )
            if promise.status != "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot cancel a promise in status '{promise.status}'.",
                )

            reason_sec = inspect_untrusted_input(reason, source="OFFICER_RESPONSE")
            safe_reason = reason_sec.sanitized_text.strip()
            if len(safe_reason) < 5 or safe_reason.startswith("[No genuine"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A valid cancellation reason is required.",
                )

            # Preserve prior missed deadline even if later cancelled
            if ensure_utc(promise.original_due_at) < now_utc and promise.first_overdue_at is None:
                promise.first_overdue_at = ensure_utc(promise.original_due_at)

            promise.status = "CANCELLED"
            promise.cancelled_at = now_utc
            promise.cancelled_by = actor.actor_id
            promise.cancellation_reason = safe_reason[:1000]
            promise.version = int(promise.version or 1) + 1
            promise.updated_at = now_utc

            db.add(
                CivicPromiseEvent(
                    event_id=str(uuid4()),
                    promise_id=promise.promise_id,
                    grievance_id=grievance.grievance_id,
                    event_type="CANCELLED",
                    previous_status="PENDING",
                    new_status="CANCELLED",
                    previous_due_at=promise.due_at,
                    new_due_at=promise.due_at,
                    reason=safe_reason[:1000],
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    created_at=now_utc,
                )
            )
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="PROMISE_CANCELLED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=f"A commitment on {grievance.public_reference} was cancelled by supervisor with recorded reason.",
            )
            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name="civic_promise_service",
                model_version="civic-promise-v1",
                action="PROMISE_CANCELLED",
                entity_type="civic_promise",
                entity_id=promise.promise_id,
                reasoning_summary=(
                    f"Cancelled promise on {grievance.public_reference} with supervisor reason; record preserved."
                ),
                policy_rule="PROMISE_NO_SILENT_DELETION",
                input_ref="PENDING",
                output_ref="CANCELLED",
                result="SUCCESS",
            )
            db.commit()
            db.refresh(promise)
            return _serialize_promises_batch(
                db,
                promises=[promise],
                grievance_map={grievance.grievance_id: grievance},
                actor=actor,
                now=now_utc,
                include_events=True,
            )[0]
        except Exception:
            db.rollback()
            raise


# ---------------------------------------------------------------------------
# Proactive Monitoring Sweep (standalone reusable service — NOT wired to SLA scheduler yet)
# ---------------------------------------------------------------------------

def run_promise_deadline_sweep(
    db: Session,
    *,
    now: datetime | None = None,
    approaching_hours: float = PROMISE_APPROACHING_WINDOW_HOURS,
    lease_fence: Any = None,
) -> PromiseSweepSummaryOut:
    """Scan open promises for approaching/overdue deadlines and emit deduplicated simulated alerts.

    Uses SAVEPOINT + unique `dedup_key` so repeated/concurrent runs never create duplicate alerts.
    When ``lease_fence`` is supplied (from SlaSweepScheduler), verifies distributed lease ownership
    before committing alerts so overlapping workers cannot emit duplicate work.
    """
    from app.services.scheduler_lease_service import (
        SchedulerLeaseLostError,
        assert_scheduler_lease_valid,
    )

    if lease_fence is not None and lease_fence.lease_lost_event is not None and lease_fence.lease_lost_event.is_set():
        raise SchedulerLeaseLostError("Promise sweep aborted: scheduler lease ownership was lost.")

    now_utc = ensure_utc(now) if now is not None else datetime.now(timezone.utc)
    open_promises = list(
        db.scalars(
            select(CivicPromise)
            .where(CivicPromise.status == "PENDING")
            .order_by(CivicPromise.due_at.asc(), CivicPromise.promise_id.asc())
        ).all()
    )

    scanned = len(open_promises)
    approaching_created = 0
    overdue_created = 0
    skipped = 0
    errors = 0

    for p_item in open_promises:
        due_utc = ensure_utc(p_item.due_at)
        remaining_h = (due_utc - now_utc).total_seconds() / 3600.0
        if remaining_h < 0:
            target_state = "OVERDUE"
            ev_type = "ALERT_OVERDUE"
            notif_type = "PROMISE_OVERDUE"
        elif remaining_h <= approaching_hours:
            target_state = "APPROACHING"
            ev_type = "ALERT_APPROACHING"
            notif_type = "PROMISE_APPROACHING"
        else:
            continue

        dedup_key = f"{target_state}:{p_item.promise_id}:{due_utc.isoformat()}"
        if (
            p_item.last_alert_state == target_state
            and p_item.last_alert_due_at is not None
            and abs((ensure_utc(p_item.last_alert_due_at) - due_utc).total_seconds()) < 2.0
        ):
            skipped += 1
            continue

        try:
            ensure_savepoint_outer_transaction(db)
            with db.begin_nested():
                exists_ev = db.scalar(
                    select(CivicPromiseEvent.event_id).where(CivicPromiseEvent.dedup_key == dedup_key)
                )
                if exists_ev is not None:
                    skipped += 1
                    continue

                grievance = db.get(Grievance, p_item.grievance_id)
                if grievance is None:
                    skipped += 1
                    continue

                if target_state == "OVERDUE" and p_item.first_overdue_at is None:
                    p_item.first_overdue_at = due_utc

                p_item.last_alert_state = target_state
                p_item.last_alert_due_at = due_utc
                p_item.updated_at = now_utc

                g_within_sla = _is_grievance_within_sla(grievance, now=now_utc)
                sla_note = (
                    " (parent grievance remains within overall SLA)"
                    if (target_state == "OVERDUE" and g_within_sla)
                    else ""
                )
                reason = (
                    f"Commitment deadline {'passed' if target_state == 'OVERDUE' else 'approaching within 24h'}{sla_note}."
                )

                db.add(
                    CivicPromiseEvent(
                        event_id=str(uuid4()),
                        promise_id=p_item.promise_id,
                        grievance_id=grievance.grievance_id,
                        event_type=ev_type,
                        previous_status="PENDING",
                        new_status="PENDING",
                        previous_due_at=due_utc,
                        new_due_at=due_utc,
                        reason=reason,
                        actor_type="AI_SYSTEM",
                        actor_id="promise_deadline_monitor",
                        dedup_key=dedup_key,
                        created_at=now_utc,
                    )
                )
                # Alert relevant authorized authorities via existing simulated sink
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type=notif_type,  # type: ignore[arg-type]
                    recipient_role="OFFICER",
                    channel="SIMULATED_PORTAL_SINK",
                    message=f"Commitment {target_state} on {grievance.public_reference}{sla_note}.",
                )
                if target_state == "OVERDUE":
                    send_mock_notification(
                        db,
                        grievance=grievance,
                        event_type="PROMISE_OVERDUE",
                        recipient_role="SUPERVISOR",
                        channel="SIMULATED_SUPERVISOR_ALERT",
                        message=f"Supervisor alert: commitment OVERDUE on {grievance.public_reference}{sla_note}.",
                        record_audit=True,
                        actor_id="promise_deadline_monitor",
                    )
                db.flush()

            if target_state == "OVERDUE":
                overdue_created += 1
            else:
                approaching_created += 1
        except SchedulerLeaseLostError:
            db.rollback()
            raise
        except IntegrityError:
            skipped += 1
        except Exception as exc:
            errors += 1
            logger.warning("Promise sweep skipped promise safely (%s).", type(exc).__name__)

    if lease_fence is not None:
        assert_scheduler_lease_valid(db, fence=lease_fence)
    db.commit()
    return PromiseSweepSummaryOut(
        scanned_count=scanned,
        approaching_alerts_created=approaching_created,
        overdue_alerts_created=overdue_created,
        skipped_already_alerted=skipped,
        errors_count=errors,
        delivery_mode="SIMULATED_ONLY",
        completed_at=datetime.now(timezone.utc),
    )


# ---------------------------------------------------------------------------
# Governance Statistics & Monitoring Queries
# ---------------------------------------------------------------------------

def _compute_stats_summary(
    promises: list[CivicPromise],
    grievance_map: dict[str, Grievance],
    overdue_orig_pids: set[str],
    *,
    now: datetime,
) -> PromiseStatsSummaryOut:
    total = len(promises)
    pending = 0
    approaching = 0
    overdue = 0
    fulfilled = 0
    revised = 0
    repeated = 0
    cancelled = 0
    orig_missed = 0
    orig_missed_despite_rev = 0
    overdue_within_sla = 0
    orig_on_time = 0
    orig_denom = 0
    curr_on_time = 0
    curr_denom = 0

    for p in promises:
        g = grievance_map[p.grievance_id]
        ds = compute_display_status(p, now=now)
        is_orig_missed = _is_original_deadline_missed(
            p,
            now=now,
            overdue_alert_exists_for_original=(p.promise_id in overdue_orig_pids),
        )
        g_within = _is_grievance_within_sla(g, now=now)

        if int(p.revision_count or 0) > 0:
            revised += 1
        if int(p.revision_count or 0) >= REPEATED_REVISION_THRESHOLD:
            repeated += 1
        if is_orig_missed:
            orig_missed += 1
            if int(p.revision_count or 0) > 0:
                orig_missed_despite_rev += 1

        if ds == "FULFILLED":
            fulfilled += 1
            orig_denom += 1
            curr_denom += 1
            if not is_orig_missed:
                orig_on_time += 1
            if p.fulfilled_at is not None and ensure_utc(p.fulfilled_at) <= ensure_utc(p.due_at):
                curr_on_time += 1
        elif ds == "CANCELLED":
            cancelled += 1
            # Never conceal missed original deadlines behind cancellations
            if is_orig_missed:
                orig_denom += 1
        elif ds == "OVERDUE":
            overdue += 1
            orig_denom += 1
            curr_denom += 1
            if g_within:
                overdue_within_sla += 1
        elif ds == "APPROACHING_DEADLINE":
            approaching += 1
            pending += 1
        else:
            pending += 1

    fulfilment_denom = total - cancelled
    fulfilment_pct = round((fulfilled / fulfilment_denom) * 100.0, 1) if fulfilment_denom > 0 else None
    orig_pct = round((orig_on_time / orig_denom) * 100.0, 1) if orig_denom > 0 else None
    curr_pct = round((curr_on_time / curr_denom) * 100.0, 1) if curr_denom > 0 else None

    return PromiseStatsSummaryOut(
        total_confirmed=total,
        pending_count=pending,
        approaching_count=approaching,
        overdue_count=overdue,
        fulfilled_count=fulfilled,
        revised_count=revised,
        repeated_revision_count=repeated,
        cancelled_count=cancelled,
        original_deadline_missed_count=orig_missed,
        original_missed_despite_revision_count=orig_missed_despite_rev,
        overdue_within_grievance_sla_count=overdue_within_sla,
        fulfilment_rate_pct=fulfilment_pct,
        original_deadline_compliance_pct=orig_pct,
        current_deadline_compliance_pct=curr_pct,
        fulfilment_denominator=fulfilment_denom,
        original_compliance_denominator=orig_denom,
        current_compliance_denominator=curr_denom,
    )


def get_promise_monitoring(
    db: Session,
    *,
    scope: str,
    actor: ActorContext,
    department_id: str | None = None,
    limit: int = 50,
    offset: int = 0,
    active_settings: Settings | None = None,
    now: datetime | None = None,
) -> PromiseMonitoringResponse:
    """Compute strictly scoped department or district promise accountability statistics."""
    now_utc = ensure_utc(now) if now is not None else datetime.now(timezone.utc)
    if scope == "district":
        if not is_district_admin(actor):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="DISTRICT_ADMIN_REQUIRED: District promise monitoring requires District Administrator authorization.",
            )
        effective_dept = department_id
    else:
        if actor.actor_type not in {"OFFICER", "SUPERVISOR"}:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Role is not authorized for department promise monitoring.",
            )
        if actor.actor_type == "OFFICER" and active_settings is not None and active_settings.is_production() and not actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer lacks authorized department assignment.",
            )
        if actor.department_id:
            if department_id and department_id != actor.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Cannot view promise monitoring for another department.",
                )
            effective_dept = actor.department_id
        else:
            effective_dept = department_id

    stmt = select(CivicPromise)
    if effective_dept:
        stmt = stmt.where(CivicPromise.department_id == effective_dept)
    promises = list(db.scalars(stmt.order_by(CivicPromise.due_at.asc(), CivicPromise.created_at.desc())).all())

    gids = {p.grievance_id for p in promises}
    grievance_map: dict[str, Grievance] = {}
    if gids:
        for g in db.scalars(select(Grievance).where(Grievance.grievance_id.in_(gids))).all():
            grievance_map[g.grievance_id] = g

    overdue_orig_pids: set[str] = set()
    if promises:
        pids = [p.promise_id for p in promises]
        p_map = {p.promise_id: p for p in promises}
        for ev in db.scalars(
            select(CivicPromiseEvent).where(
                CivicPromiseEvent.promise_id.in_(pids),
                CivicPromiseEvent.event_type == "ALERT_OVERDUE",
            )
        ).all():
            p_ref = p_map.get(ev.promise_id)
            if p_ref and ev.new_due_at and abs((ensure_utc(ev.new_due_at) - ensure_utc(p_ref.original_due_at)).total_seconds()) < 2.0:
                overdue_orig_pids.add(ev.promise_id)

    overall_stats = _compute_stats_summary(
        promises, grievance_map, overdue_orig_pids, now=now_utc
    )

    breakdown: list[DepartmentPromiseBreakdownOut] = []
    if scope == "district":
        dept_rows = list(db.scalars(select(Department).order_by(Department.department_id.asc())).all())
        dept_name_map = {d.department_id: d.department_name for d in dept_rows}
        by_dept: dict[str, list[CivicPromise]] = {}
        for p in promises:
            key = p.department_id or "UNASSIGNED"
            by_dept.setdefault(key, []).append(p)
        for did in sorted(by_dept.keys()):
            breakdown.append(
                DepartmentPromiseBreakdownOut(
                    department_id=did,
                    department_name=dept_name_map.get(did, "Unassigned Department"),
                    stats=_compute_stats_summary(
                        by_dept[did], grievance_map, overdue_orig_pids, now=now_utc
                    ),
                )
            )

    # Attention queue: overdue & approaching open commitments first
    attention_candidates = [
        p for p in promises if compute_display_status(p, now=now_utc) in {"OVERDUE", "APPROACHING_DEADLINE"}
    ]
    attention_candidates.sort(key=lambda x: ensure_utc(x.due_at))
    sliced = attention_candidates[offset : offset + limit + 1]
    has_more = len(sliced) > limit
    page = sliced[:limit]
    queue_out = _serialize_promises_batch(
        db,
        promises=page,
        grievance_map=grievance_map,
        actor=actor,
        now=now_utc,
        include_events=False,
    )

    return PromiseMonitoringResponse(
        scope=scope,  # type: ignore[arg-type]
        department_id=effective_dept,
        generated_at=now_utc,
        stats=overall_stats,
        department_breakdown=breakdown,
        attention_queue=queue_out,
        has_more_queue=has_more,
    )
