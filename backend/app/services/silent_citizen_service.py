"""Extension 05: Silent Citizens and Poor Connectivity backend workflow service.

Handles:
1. Synchronizing waiting-for-citizen metadata (`waiting_for_citizen_since`, `follow_up_stage`,
   `next_follow_up_at`, `silence_status`) on WAITING_FOR_CITIZEN transitions.
2. Citizen clarification response workflow (`submit_citizen_clarification_response`) with strict
   citizen ownership validation, Idempotency-Key replay, Extension 01 dynamic policy validation,
   Extension 02 input security screening, and safe status resumption (never auto-closing).
3. Lease-fenced periodic silent-citizen follow-up sweep (`run_periodic_silent_citizen_sweep`)
   emitting deduplicated Stage 1 / Stage 2 simulated reminders and Stage 3 prolonged-silence
   visibility while preserving protected/sensitive/human-review locks and never auto-closing.
4. Recording offline sync metadata cleanly without duplicating grievances.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
import logging
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import inspect as sa_inspect, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import ActorContext
from app.db.models import (
    AuditEvent,
    CitizenFollowUp,
    Grievance,
    HumanReview,
    Notification,
    StatusHistory,
)
from app.schemas.silent_citizen_models import CitizenFollowUpOut, CitizenResponseRequest
from app.services.audit_service import write_audit_event
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    lock_grievance_for_update,
    sqlite_entity_lock_scope,
)
from app.services.input_security_service import (
    SecurityWarningOut,
    inspect_untrusted_input,
    record_security_audit_event,
)
from app.services.live_policy_service import (
    evaluate_effective_category_policy,
    sanitize_untrusted_answers,
)
from app.services.notification_service import has_recent_notification, send_mock_notification
from app.services.policy_service import redact_sensitive_text

logger = logging.getLogger(__name__)

_TERMINAL_STATUSES = frozenset({"RESOLVED", "CLOSED"})


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def serialize_follow_up(
    row: CitizenFollowUp,
    *,
    should_mask: bool = False,
) -> CitizenFollowUpOut:
    """Serialize a CitizenFollowUp ORM row while honoring identity_hiding redaction."""
    safe_note = (
        redact_sensitive_text(should_mask, row.status_note)
        if row.status_note is not None
        else None
    )
    return CitizenFollowUpOut(
        follow_up_id=row.follow_up_id,
        grievance_id=row.grievance_id,
        public_reference=row.public_reference,
        reminder_stage=int(row.reminder_stage or 0),
        event_type=row.event_type,
        notification_id=row.notification_id,
        notification_channel=row.notification_channel,
        notified_at=row.notified_at,
        citizen_responded_at=row.citizen_responded_at,
        delivery_status=row.delivery_status,
        status_note=safe_note,
        created_at=row.created_at,
    )


def sync_waiting_for_citizen_metadata(
    grievance: Grievance,
    *,
    old_status: str,
    new_status: str,
    now: datetime,
    app_settings: Settings = settings,
) -> None:
    """Keep Extension 05 waiting-response metadata aligned on status transitions."""
    if new_status == "WAITING_FOR_CITIZEN":
        if old_status != "WAITING_FOR_CITIZEN" or grievance.waiting_for_citizen_since is None:
            grievance.waiting_for_citizen_since = now
            grievance.follow_up_stage = 0
            grievance.silence_status = "AWAITING_RESPONSE"
            grievance.next_follow_up_at = now + timedelta(
                hours=float(app_settings.silent_citizen_reminder_interval_hours)
            )
    elif old_status == "WAITING_FOR_CITIZEN":
        grievance.next_follow_up_at = None
        if grievance.silence_status in {"AWAITING_RESPONSE", "REMINDER_SENT", "FINAL_NOTICE_SENT"}:
            grievance.silence_status = "NONE"


@dataclass
class CitizenClarificationOutcome:
    """Service-layer outcome returned to API route before Pydantic serialization."""

    grievance: Grievance
    follow_up: CitizenFollowUp | None
    replayed: bool
    previous_status: str
    new_status: str
    resumed: bool
    security_warnings: list[SecurityWarningOut]


def _resolve_citizen_owned_grievance(
    db: Session,
    *,
    id_or_ref: str,
    actor: ActorContext,
) -> Grievance:
    if actor.actor_type != "CITIZEN" or not actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning citizen may submit a clarification response.",
        )
    grievance = db.scalar(
        select(Grievance).where(
            (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
        )
    )
    if grievance is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    if grievance.citizen_session_id != actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Citizens may only respond to their own grievances.",
        )
    return grievance


def submit_citizen_clarification_response(
    db: Session,
    *,
    id_or_ref: str,
    payload: CitizenResponseRequest,
    actor: ActorContext,
    idempotency_key: str | None = None,
    app_settings: Settings = settings,
) -> CitizenClarificationOutcome:
    """Accept a citizen clarification response, enforce E01/E02 rules, and safely resume status."""
    cleaned_idem = (idempotency_key or "").strip() or None
    target = _resolve_citizen_owned_grievance(db, id_or_ref=id_or_ref, actor=actor)

    if cleaned_idem:
        any_with_key = db.scalar(
            select(CitizenFollowUp).where(CitizenFollowUp.idempotency_key == cleaned_idem)
        )
        if any_with_key is not None and any_with_key.grievance_id != target.grievance_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Idempotency-Key was already used for a different grievance.",
            )
        if any_with_key is not None:
            return CitizenClarificationOutcome(
                grievance=target,
                follow_up=any_with_key,
                replayed=True,
                previous_status=target.status,
                new_status=target.status,
                resumed=False,
                security_warnings=[],
            )

    # Extension 02 prompt-injection screening before storing text or updating policy answers
    msg_sec = inspect_untrusted_input(payload.message, source="CITIZEN_TEXT")
    clean_message = msg_sec.sanitized_text.strip() or payload.message.strip()
    if len(clean_message) < 3:
        clean_message = "Citizen clarification response received (sanitized)."

    sanitized_incoming, ans_sec = sanitize_untrusted_answers(
        payload.answers, source="CONFIRMATION_DRAFT"
    )
    security_warnings: list[SecurityWarningOut] = []
    if msg_sec.adversarial_detected:
        security_warnings.append(SecurityWarningOut(**msg_sec.to_warning_dict()))
    for a_sec in ans_sec:
        if a_sec.adversarial_detected:
            security_warnings.append(SecurityWarningOut(**a_sec.to_warning_dict()))

    clean_evidence_ref: str | None = None
    if payload.evidence_reference and payload.evidence_reference.strip():
        ev_sec = inspect_untrusted_input(payload.evidence_reference.strip(), source="CITIZEN_TEXT")
        clean_evidence_ref = ev_sec.sanitized_text.strip()[:500] or None
        if ev_sec.adversarial_detected:
            security_warnings.append(SecurityWarningOut(**ev_sec.to_warning_dict()))

    from app.services.grievance_service import ALLOWED_STATUS_TRANSITIONS

    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, target.grievance_id)]):
        try:
            grievance = lock_grievance_for_update(db, target.grievance_id)
            if grievance.citizen_session_id != actor.session_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Citizens may only respond to their own grievances.",
                )

            if cleaned_idem:
                existing_fu = db.scalar(
                    select(CitizenFollowUp).where(
                        CitizenFollowUp.grievance_id == grievance.grievance_id,
                        CitizenFollowUp.idempotency_key == cleaned_idem,
                    )
                )
                if existing_fu is not None:
                    db.rollback()
                    return CitizenClarificationOutcome(
                        grievance=grievance,
                        follow_up=existing_fu,
                        replayed=True,
                        previous_status=grievance.status,
                        new_status=grievance.status,
                        resumed=False,
                        security_warnings=[],
                    )

            if grievance.status in _TERMINAL_STATUSES:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot submit clarification response on terminal grievance (status={grievance.status}).",
                )

            now = datetime.now(timezone.utc)
            client_ts = _ensure_utc(payload.client_captured_at)
            effective_response_ts = client_ts if (client_ts is not None and client_ts <= now) else now

            # Merge & validate dynamic policy answers under Extension 01 if supplied
            if payload.answers:
                try:
                    merged_answers = json.loads(grievance.answers_json or "{}")
                    if not isinstance(merged_answers, dict):
                        merged_answers = {}
                except Exception:
                    merged_answers = {}
                for k, v in (sanitized_incoming or {}).items():
                    if v is not None:
                        merged_answers[str(k).strip()] = v

                eff, remaining_missing = evaluate_effective_category_policy(
                    db,
                    category_id=grievance.category_id,
                    taluka=grievance.broad_location_taluka,
                    confidence=float(grievance.confidence),
                    answers=merged_answers,
                    app_settings=app_settings,
                )
                supplied_keys = {str(k).strip() for k in payload.answers.keys()}
                invalid_supplied = [m for m in remaining_missing if m["field_id"] in supplied_keys]
                if invalid_supplied:
                    first = invalid_supplied[0]
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail=f"Invalid value for '{first['prompt']}': {first.get('reason', 'invalid')}.",
                    )
                grievance.answers_json = json.dumps(merged_answers)
                grievance.missing_required_fields_json = json.dumps(remaining_missing)
                policy_rule = f"EXTENSION_05_RESPONSE_{eff.policy_version_label}"
            else:
                policy_rule = "EXTENSION_05_CITIZEN_RESPONSE"

            previous_status = grievance.status
            target_status = grievance.status
            resumed = False
            if previous_status == "WAITING_FOR_CITIZEN":
                has_pending_review = (
                    db.scalar(
                        select(HumanReview.review_id).where(
                            HumanReview.grievance_id == grievance.grievance_id,
                            HumanReview.decision == "PENDING",
                        )
                    )
                    is not None
                )
                requires_review = bool(
                    grievance.sensitive
                    or grievance.identity_hiding
                    or grievance.policy_decision == "HUMAN_REVIEW"
                    or has_pending_review
                )
                desired = "HUMAN_REVIEW" if requires_review else "IN_PROGRESS"
                allowed_next = ALLOWED_STATUS_TRANSITIONS.get(previous_status, set())
                target_status = desired if desired in allowed_next else "IN_PROGRESS"
                grievance.status = target_status
                resumed = target_status != previous_status

            grievance.citizen_last_responded_at = effective_response_ts
            grievance.next_follow_up_at = None
            grievance.silence_status = "RESPONDED"
            grievance.version = int(grievance.version) + 1

            offline_suffix = (
                f" [captured offline at {client_ts.isoformat()}]" if client_ts is not None else ""
            )
            ev_suffix = f" (evidence={clean_evidence_ref})" if clean_evidence_ref else ""
            history_note = f"Citizen responded: {clean_message[:400]}{ev_suffix}{offline_suffix}"

            db.add(
                StatusHistory(
                    grievance_id=grievance.grievance_id,
                    from_status=previous_status,
                    to_status=target_status,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    note=history_note,
                    created_at=now,
                )
            )

            notif_recipient = "HUMAN_REVIEWER" if target_status == "HUMAN_REVIEW" else "OFFICER"
            notif_channel = (
                "SIMULATED_REVIEWER_ALERT" if target_status == "HUMAN_REVIEW" else "SIMULATED_PORTAL_SINK"
            )
            notif = send_mock_notification(
                db,
                grievance=grievance,
                event_type="STATUS_CHANGED",
                recipient_role=notif_recipient,  # type: ignore[arg-type]
                channel=notif_channel,
                message=(
                    f"Citizen supplied clarification response on {grievance.public_reference}; "
                    f"status is now {target_status}."
                ),
            )

            follow_up = CitizenFollowUp(
                follow_up_id=str(uuid4()),
                grievance_id=grievance.grievance_id,
                public_reference=grievance.public_reference,
                reminder_stage=int(grievance.follow_up_stage or 0),
                event_type="CITIZEN_RESPONDED",
                notification_id=notif.notification_id,
                notification_channel=notif.channel,
                notified_at=now,
                citizen_responded_at=effective_response_ts,
                delivery_status="ACKNOWLEDGED",
                status_note=history_note[:1000],
                idempotency_key=cleaned_idem,
                created_at=now,
            )
            db.add(follow_up)

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                action="CITIZEN_CLARIFICATION_RESPONSE",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                reasoning_summary=(
                    f"Citizen submitted clarification response on {grievance.public_reference} "
                    f"({previous_status} -> {target_status})."
                ),
                policy_rule=policy_rule,
                input_ref=previous_status,
                output_ref=target_status,
                result="SUCCESS",
            )

            if msg_sec.adversarial_detected:
                record_security_audit_event(
                    db,
                    assessment=msg_sec,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    entity_type="grievance",
                    entity_id=grievance.grievance_id,
                    agent_name="citizen_response_security_guard",
                    output_ref=grievance.public_reference,
                )
            for a_sec in ans_sec:
                record_security_audit_event(
                    db,
                    assessment=a_sec,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    entity_type="grievance",
                    entity_id=grievance.grievance_id,
                    agent_name="citizen_response_security_guard",
                    output_ref=grievance.public_reference,
                )

            db.commit()
            db.refresh(grievance)
            db.refresh(follow_up)
            return CitizenClarificationOutcome(
                grievance=grievance,
                follow_up=follow_up,
                replayed=False,
                previous_status=previous_status,
                new_status=target_status,
                resumed=resumed,
                security_warnings=security_warnings,
            )
        except IntegrityError:
            db.rollback()
            if cleaned_idem:
                reloaded_fu = db.scalar(
                    select(CitizenFollowUp).where(
                        CitizenFollowUp.grievance_id == target.grievance_id,
                        CitizenFollowUp.idempotency_key == cleaned_idem,
                    )
                )
                reloaded_grv = db.get(Grievance, target.grievance_id)
                if reloaded_fu is not None and reloaded_grv is not None:
                    return CitizenClarificationOutcome(
                        grievance=reloaded_grv,
                        follow_up=reloaded_fu,
                        replayed=True,
                        previous_status=reloaded_grv.status,
                        new_status=reloaded_grv.status,
                        resumed=False,
                        security_warnings=[],
                    )
            raise
        except Exception:
            db.rollback()
            raise


def record_offline_sync_audit_and_followup(
    db: Session,
    *,
    grievance: Grievance,
    actor: ActorContext,
    idempotency_key: str,
    client_captured_at: datetime | None,
    synced_at: datetime,
    replayed: bool,
) -> None:
    """Persist non-duplicating offline sync telemetry & client capture timestamp safely."""
    bind = db.get_bind()
    if bind is None or not sa_inspect(bind).has_table("citizen_follow_ups"):
        return

    sync_idem = f"offline-sync:{idempotency_key}"[:128]
    existing = db.scalar(
        select(CitizenFollowUp).where(
            CitizenFollowUp.grievance_id == grievance.grievance_id,
            CitizenFollowUp.idempotency_key == sync_idem,
        )
    )
    if existing is not None:
        return

    captured_utc = _ensure_utc(client_captured_at)
    note = (
        f"Queued offline submission synchronized at {synced_at.isoformat()}"
        + (f" (client_captured_at={captured_utc.isoformat()})." if captured_utc else ".")
    )
    try:
        db.add(
            CitizenFollowUp(
                follow_up_id=str(uuid4()),
                grievance_id=grievance.grievance_id,
                public_reference=grievance.public_reference,
                reminder_stage=0,
                event_type="OFFLINE_SYNCED",
                notification_channel="SIMULATED_PORTAL_SINK",
                notified_at=synced_at,
                citizen_responded_at=captured_utc or synced_at,
                delivery_status="ACKNOWLEDGED",
                status_note=note,
                idempotency_key=sync_idem,
                created_at=synced_at,
            )
        )
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="OFFLINE_INTAKE_SYNCED",
            entity_type="grievance",
            entity_id=grievance.grievance_id,
            reasoning_summary=note,
            policy_rule="EXTENSION_05_OFFLINE_IDEMPOTENT_SYNC",
            input_ref=idempotency_key[:128],
            output_ref=grievance.public_reference,
            result="REPLAYED" if replayed else "SUCCESS",
        )
        db.commit()
    except IntegrityError:
        db.rollback()
    except Exception:
        db.rollback()
        raise


def _has_stage_followup(db: Session, *, grievance_id: str, event_type: str, stage: int) -> bool:
    existing = db.scalar(
        select(CitizenFollowUp.follow_up_id).where(
            CitizenFollowUp.grievance_id == grievance_id,
            CitizenFollowUp.event_type == event_type,
            CitizenFollowUp.reminder_stage == stage,
        )
    )
    return existing is not None


def run_periodic_silent_citizen_sweep(
    db: Session,
    *,
    app_settings: Settings = settings,
    now: datetime | None = None,
    batch_size: int | None = None,
    lease_fence: Any = None,
) -> dict[str, Any]:
    """Scan WAITING_FOR_CITIZEN grievances under distributed lease and emit staged reminders.

    Strict invariants:
    - Never closes or resolves any grievance automatically due to citizen silence.
    - Never alters sensitive/identity_hiding/HumanReview protections or drops HumanReview holds.
    - Deduplicates notifications & follow-up rows per stage cleanly.
    """
    current_time = _ensure_utc(now) or datetime.now(timezone.utc)
    if not app_settings.silent_citizen_followup_enabled:
        return {
            "scanned_count": 0,
            "first_reminders_sent": 0,
            "second_reminders_sent": 0,
            "prolonged_silence_marked": 0,
            "skipped_protected": 0,
            "errors_count": 0,
            "completed_at": current_time,
        }

    bind = db.get_bind()
    if bind is None or not sa_inspect(bind).has_table("citizen_follow_ups"):
        return {
            "scanned_count": 0,
            "first_reminders_sent": 0,
            "second_reminders_sent": 0,
            "prolonged_silence_marked": 0,
            "skipped_protected": 0,
            "errors_count": 0,
            "completed_at": current_time,
        }

    effective_batch = max(1, int(batch_size or app_settings.silent_citizen_sweep_batch_size))
    r1_hours = float(app_settings.silent_citizen_reminder_interval_hours)
    r2_hours = float(app_settings.silent_citizen_second_reminder_hours)
    esc_hours = float(app_settings.silent_citizen_escalation_hours)

    scanned_count = 0
    first_reminders_sent = 0
    second_reminders_sent = 0
    prolonged_silence_marked = 0
    skipped_protected = 0
    errors_count = 0

    last_created_at: datetime | None = None
    last_grievance_id: str | None = None

    while True:
        if lease_fence is not None and getattr(lease_fence, "lease_lost_event", None) is not None:
            if lease_fence.lease_lost_event.is_set():
                from app.services.sla_service import SchedulerLeaseLostError

                raise SchedulerLeaseLostError(
                    "Silent-citizen sweep aborted: scheduler lease ownership was lost."
                )

        stmt = (
            select(Grievance)
            .where(Grievance.status == "WAITING_FOR_CITIZEN")
            .order_by(Grievance.created_at.asc(), Grievance.grievance_id.asc())
            .limit(effective_batch)
        )
        if last_created_at is not None and last_grievance_id is not None:
            stmt = stmt.where(
                or_(
                    Grievance.created_at > last_created_at,
                    (Grievance.created_at == last_created_at) & (Grievance.grievance_id > last_grievance_id),
                )
            )
        batch = list(db.scalars(stmt).all())
        if not batch:
            break

        for row in batch:
            last_created_at = row.created_at
            last_grievance_id = row.grievance_id
            scanned_count += 1
            try:
                with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, row.grievance_id)]):
                    locked = lock_grievance_for_update(db, row.grievance_id)
                    if locked.status != "WAITING_FOR_CITIZEN":
                        db.rollback()
                        continue

                    waiting_since = _ensure_utc(locked.waiting_for_citizen_since) or _ensure_utc(locked.created_at) or current_time
                    if locked.waiting_for_citizen_since is None:
                        locked.waiting_for_citizen_since = waiting_since

                    elapsed_hours = max(0.0, (current_time - waiting_since).total_seconds() / 3600.0)
                    stage = int(locked.follow_up_stage or 0)
                    mutated = False

                    if stage < 1 and elapsed_hours >= r1_hours:
                        if not _has_stage_followup(db, grievance_id=locked.grievance_id, event_type="REMINDER_1", stage=1):
                            notif_id: str | None = None
                            if not has_recent_notification(
                                db,
                                grievance_id=locked.grievance_id,
                                event_type="CITIZEN_FOLLOWUP_REMINDER",
                                recipient_role="CITIZEN",
                            ):
                                notif = send_mock_notification(
                                    db,
                                    grievance=locked,
                                    event_type="CITIZEN_FOLLOWUP_REMINDER",
                                    recipient_role="CITIZEN",
                                    channel="SIMULATED_PORTAL_SINK",
                                    message=(
                                        f"Reminder 1: Please provide clarification or missing details for {locked.public_reference} "
                                        "whenever connectivity is available."
                                    ),
                                )
                                notif_id = notif.notification_id
                            db.add(
                                CitizenFollowUp(
                                    follow_up_id=str(uuid4()),
                                    grievance_id=locked.grievance_id,
                                    public_reference=locked.public_reference,
                                    reminder_stage=1,
                                    event_type="REMINDER_1",
                                    notification_id=notif_id,
                                    notification_channel="SIMULATED_PORTAL_SINK",
                                    notified_at=current_time,
                                    delivery_status="SIMULATED_DELIVERED",
                                    status_note=f"Automated Reminder 1 issued after {elapsed_hours:.1f}h awaiting citizen response.",
                                    idempotency_key=f"e05-rem-1-{locked.grievance_id}",
                                    created_at=current_time,
                                )
                            )
                            first_reminders_sent += 1
                        locked.follow_up_stage = 1
                        locked.silence_status = "REMINDER_SENT"
                        locked.next_follow_up_at = waiting_since + timedelta(hours=r2_hours)
                        locked.version = int(locked.version) + 1
                        mutated = True

                    elif stage < 2 and elapsed_hours >= r2_hours:
                        if not _has_stage_followup(db, grievance_id=locked.grievance_id, event_type="FINAL_NOTICE", stage=2):
                            notif = send_mock_notification(
                                db,
                                grievance=locked,
                                event_type="CITIZEN_FOLLOWUP_REMINDER",
                                recipient_role="CITIZEN",
                                channel="SIMULATED_PORTAL_SINK",
                                message=(
                                    f"Follow-up Reminder 2: {locked.public_reference} remains open awaiting your clarification; "
                                    "your grievance will NOT be auto-closed."
                                ),
                            )
                            db.add(
                                CitizenFollowUp(
                                    follow_up_id=str(uuid4()),
                                    grievance_id=locked.grievance_id,
                                    public_reference=locked.public_reference,
                                    reminder_stage=2,
                                    event_type="FINAL_NOTICE",
                                    notification_id=notif.notification_id,
                                    notification_channel="SIMULATED_PORTAL_SINK",
                                    notified_at=current_time,
                                    delivery_status="SIMULATED_DELIVERED",
                                    status_note=f"Automated Reminder 2 issued after {elapsed_hours:.1f}h awaiting citizen response.",
                                    idempotency_key=f"e05-rem-2-{locked.grievance_id}",
                                    created_at=current_time,
                                )
                            )
                            second_reminders_sent += 1
                        locked.follow_up_stage = 2
                        locked.silence_status = "FINAL_NOTICE_SENT"
                        locked.next_follow_up_at = waiting_since + timedelta(hours=esc_hours)
                        locked.version = int(locked.version) + 1
                        mutated = True

                    elif stage < 3 and elapsed_hours >= esc_hours:
                        is_protected = bool(locked.sensitive or locked.identity_hiding)
                        if is_protected:
                            skipped_protected += 1
                        if not _has_stage_followup(
                            db, grievance_id=locked.grievance_id, event_type="SILENCE_ESCALATED", stage=3
                        ):
                            staff_role = "HUMAN_REVIEWER" if is_protected else "SUPERVISOR"
                            staff_channel = (
                                "SIMULATED_REVIEWER_ALERT" if is_protected else "SIMULATED_SUPERVISOR_ALERT"
                            )
                            notif_id = None
                            if not has_recent_notification(
                                db,
                                grievance_id=locked.grievance_id,
                                event_type="CITIZEN_SILENCE_ESCALATED",
                                recipient_role=staff_role,  # type: ignore[arg-type]
                            ):
                                notif = send_mock_notification(
                                    db,
                                    grievance=locked,
                                    event_type="CITIZEN_SILENCE_ESCALATED",
                                    recipient_role=staff_role,  # type: ignore[arg-type]
                                    channel=staff_channel,
                                    message=(
                                        f"Prolonged citizen silence ({elapsed_hours:.1f}h) on {locked.public_reference}; "
                                        "remains WAITING_FOR_CITIZEN (never auto-closed)."
                                    ),
                                    record_audit=True,
                                )
                                notif_id = notif.notification_id
                            db.add(
                                CitizenFollowUp(
                                    follow_up_id=str(uuid4()),
                                    grievance_id=locked.grievance_id,
                                    public_reference=locked.public_reference,
                                    reminder_stage=3,
                                    event_type="SILENCE_ESCALATED",
                                    notification_id=notif_id,
                                    notification_channel=staff_channel,
                                    notified_at=current_time,
                                    delivery_status="SIMULATED_DELIVERED",
                                    status_note=(
                                        f"Marked PROLONGED_SILENCE after {elapsed_hours:.1f}h without citizen response; "
                                        "grievance preserved in WAITING_FOR_CITIZEN."
                                    ),
                                    idempotency_key=f"e05-silence-3-{locked.grievance_id}",
                                    created_at=current_time,
                                )
                            )
                            write_audit_event(
                                db,
                                actor_type="AI_SYSTEM",
                                actor_id="silent_citizen_scheduler",
                                agent_name="silent_citizen_scheduler",
                                model_version="e05-followup-v1",
                                action="CITIZEN_PROLONGED_SILENCE_MARKED",
                                entity_type="grievance",
                                entity_id=locked.grievance_id,
                                reasoning_summary=(
                                    f"Citizen unresponsive for {elapsed_hours:.1f}h on {locked.public_reference}; "
                                    "flagged PROLONGED_SILENCE for staff review without auto-closing."
                                ),
                                policy_rule="EXTENSION_05_NO_SILENT_AUTO_CLOSE",
                                input_ref=locked.status,
                                output_ref="PROLONGED_SILENCE",
                                result="SUCCESS",
                            )
                            prolonged_silence_marked += 1
                        locked.follow_up_stage = 3
                        locked.silence_status = "PROLONGED_SILENCE"
                        locked.next_follow_up_at = None
                        locked.version = int(locked.version) + 1
                        mutated = True

                    if mutated:
                        db.commit()
                    else:
                        db.rollback()
            except Exception as exc:
                db.rollback()
                errors_count += 1
                logger.warning(
                    "Silent-citizen sweep failed cleanly for grievance %s (%s).",
                    row.public_reference,
                    type(exc).__name__,
                )

    return {
        "scanned_count": scanned_count,
        "first_reminders_sent": first_reminders_sent,
        "second_reminders_sent": second_reminders_sent,
        "prolonged_silence_marked": prolonged_silence_marked,
        "skipped_protected": skipped_protected,
        "errors_count": errors_count,
        "completed_at": current_time,
    }


def list_silent_follow_up_cases(
    db: Session,
    *,
    actor: ActorContext,
    silence_status: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[Grievance]:
    """Return WAITING_FOR_CITIZEN / silence-tracked grievances scoped strictly to staff RBAC."""
    stmt = select(Grievance).where(
        or_(
            Grievance.status == "WAITING_FOR_CITIZEN",
            Grievance.silence_status.in_(
                ["AWAITING_RESPONSE", "REMINDER_SENT", "FINAL_NOTICE_SENT", "PROLONGED_SILENCE"]
            ),
        )
    )
    if actor.actor_type == "OFFICER" or (actor.actor_type == "SUPERVISOR" and actor.department_id):
        if actor.department_id:
            stmt = stmt.where(Grievance.department_id == actor.department_id)
    if silence_status:
        stmt = stmt.where(Grievance.silence_status == silence_status)
    stmt = stmt.order_by(Grievance.waiting_for_citizen_since.asc(), Grievance.created_at.asc()).offset(offset).limit(limit)
    return list(db.scalars(stmt).all())
