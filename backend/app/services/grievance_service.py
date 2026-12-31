import json
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import ActorContext
from app.db.models import (
    CaseLink,
    CategoryMaster,
    Department,
    Grievance,
    HumanReview,
    Incident,
    Notification,
    StatusHistory,
)
from app.services.audit_service import write_audit_event
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    ENTITY_NS_HUMAN_REVIEW,
    is_postgresql_session,
    lock_grievance_for_update,
    lock_grievances_for_update,
    lock_human_review_for_update,
    lock_incident_for_update,
    sqlite_entity_lock_scope,
)
from app.services.notification_service import (
    emit_department_assignment_notification,
    send_mock_notification,
)
from app.services.live_policy_service import evaluate_effective_category_policy, sanitize_untrusted_answers
from app.services.policy_service import redact_sensitive_text

ALLOWED_STATUS_TRANSITIONS: dict[str, set[str]] = {
    "DRAFT": {"SUBMITTED"},
    "SUBMITTED": {"TRIAGED", "ASSIGNED", "HUMAN_REVIEW", "IN_PROGRESS"},
    "TRIAGED": {"ASSIGNED", "HUMAN_REVIEW", "IN_PROGRESS"},
    "ASSIGNED": {"IN_PROGRESS", "WAITING_FOR_CITIZEN", "HUMAN_REVIEW", "RESOLVED"},
    "IN_PROGRESS": {"WAITING_FOR_CITIZEN", "HUMAN_REVIEW", "RESOLVED"},
    "WAITING_FOR_CITIZEN": {"IN_PROGRESS", "HUMAN_REVIEW", "RESOLVED"},
    "HUMAN_REVIEW": {"IN_PROGRESS", "ASSIGNED", "WAITING_FOR_CITIZEN"},
    "RESOLVED": {"CLOSED", "IN_PROGRESS"},
    "CLOSED": set(),
}

SENSITIVE_BLOCKED_STATUSES = {"RESOLVED", "CLOSED"}


def enforce_officer_department_scope(
    actor: ActorContext,
    grievance: Grievance,
    *,
    active_settings: Settings | None = None,
) -> None:
    """Enforce department-level authorization for OFFICER and department-scoped SUPERVISOR actors."""
    if actor.actor_type not in {"OFFICER", "SUPERVISOR"}:
        return
    if actor.actor_type == "OFFICER" and active_settings is not None and active_settings.is_production() and not actor.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer account lacks an authorized department assignment.",
        )
    if actor.department_id and grievance.department_id != actor.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Staff may only access grievances assigned to their department.",
        )


def _generate_public_reference(db: Session) -> str:
    year = datetime.now(timezone.utc).year
    for _ in range(10):
        suffix = secrets.token_hex(3).upper()
        candidate = f"GRV-{year}-{suffix}"
        exists = db.scalar(select(Grievance.grievance_id).where(Grievance.public_reference == candidate))
        if not exists:
            return candidate
    raise RuntimeError("Failed to generate unique public reference")


def create_confirmed_grievance(
    db: Session,
    *,
    actor: ActorContext,
    citizen_session_id: str,
    original_text: str,
    normalised_text: str,
    language: str,
    category_id: str | None,
    broad_location_taluka: str,
    broad_location_locality: str,
    urgency: str,
    confidence: float,
    citizen_confirmed: bool,
    idempotency_key: str | None = None,
    ai_summary: str | None = None,
    agent_name: str | None = None,
    model_version: str | None = None,
    answers: dict[str, Any] | None = None,
    app_settings: Settings = settings,
) -> Grievance:
    """Create a grievance after explicit citizen confirmation and deterministic policy evaluation."""
    if not citizen_confirmed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit citizen confirmation is required before creating a grievance.",
        )

    if idempotency_key:
        existing = db.scalar(select(Grievance).where(Grievance.idempotency_key == idempotency_key))
        if existing is not None:
            return existing

    sanitized_answers, _ans_sec = sanitize_untrusted_answers(answers, source="CONFIRMATION_DRAFT")
    policy, missing_items = evaluate_effective_category_policy(
        db,
        category_id=category_id,
        taluka=broad_location_taluka,
        confidence=confidence,
        answers=sanitized_answers,
        app_settings=app_settings,
    )
    if sanitized_answers is not None and missing_items:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "POLICY_REQUIRED_FIELDS_INVALID: Additional required policy fields are missing or invalid "
                f"({', '.join(str(m.get('field_id') or '') for m in missing_items)})."
            ),
        )
    clean_answers = {str(k).strip(): v for k, v in (sanitized_answers or {}).items() if v is not None}
    now = datetime.now(timezone.utc)
    due_at = now + timedelta(days=policy.sla_days) if policy.sla_days else None
    initial_status = "HUMAN_REVIEW" if policy.human_review_required else "ASSIGNED"

    grievance = Grievance(
        grievance_id=str(uuid4()),
        public_reference=_generate_public_reference(db),
        idempotency_key=idempotency_key,
        citizen_session_id=citizen_session_id,
        original_text=original_text.strip(),
        normalised_text=normalised_text.strip(),
        ai_summary=ai_summary,
        language=language,
        category_id=category_id if policy.responsible_department_id or category_id in _existing_category_ids(db) else None,
        department_id=policy.responsible_department_id,
        assignee_id=policy.default_assignee,
        broad_location_taluka=broad_location_taluka.strip(),
        broad_location_locality=broad_location_locality.strip(),
        urgency=urgency,
        status=initial_status,
        confidence=confidence,
        sensitive=policy.sensitive,
        identity_hiding=policy.identity_hiding,
        policy_decision=policy.decision,
        policy_reason_codes_json=json.dumps(policy.reason_codes),
        policy_version_number=policy.policy_version_number,
        policy_history_json="[]",
        answers_json=json.dumps(clean_answers),
        missing_required_fields_json=json.dumps(missing_items),
        evidence_mode=policy.evidence_mode,
        escalation_hours=policy.escalation_hours,
        citizen_confirmed_at=now,
        created_at=now,
        due_at=due_at,
        original_due_at=due_at,
        escalation_level="DUTY_OFFICER",
        reopened_count=0,
        human_intervention_required=False,
    )
    try:
        db.add(grievance)
        db.flush()

        db.add(
            StatusHistory(
                grievance_id=grievance.grievance_id,
                from_status="DRAFT",
                to_status="SUBMITTED",
                actor_type="CITIZEN",
                actor_id=citizen_session_id,
                note="Citizen explicitly confirmed structured grievance draft.",
                created_at=now,
            )
        )
        db.add(
            StatusHistory(
                grievance_id=grievance.grievance_id,
                from_status="SUBMITTED",
                to_status=initial_status,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                note=policy.explanation,
                created_at=now,
            )
        )

        if policy.human_review_required:
            db.add(
                HumanReview(
                    grievance_id=grievance.grievance_id,
                    reason_codes_json=json.dumps(policy.reason_codes),
                    decision="PENDING",
                    created_at=now,
                )
            )

        safe_location = redact_sensitive_text(grievance.identity_hiding, grievance.broad_location_locality)
        send_mock_notification(
            db,
            grievance=grievance,
            event_type="GRIEVANCE_SUBMITTED",
            recipient_role="CITIZEN",
            channel="SIMULATED_PORTAL_SINK",
            message=(
                f"Reference {grievance.public_reference} submitted and logged "
                f"(status={initial_status}, locality={safe_location})."
            ),
        )
        if policy.human_review_required:
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="HUMAN_REVIEW_ROUTED",
                recipient_role="HUMAN_REVIEWER",
                channel="SIMULATED_REVIEWER_ALERT",
                message=(
                    f"Protected/low-confidence case queued for authorized human review "
                    f"(rules={','.join(policy.reason_codes)})."
                ),
                record_audit=True,
            )
        elif policy.responsible_department_id:
            dept_obj = db.get(Department, policy.responsible_department_id)
            emit_department_assignment_notification(db, grievance=grievance, department=dept_obj)

        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            agent_name=agent_name,
            model_version=model_version,
            action="CREATE_GRIEVANCE",
            entity_type="grievance",
            entity_id=grievance.grievance_id,
            confidence=confidence,
            reasoning_summary=policy.explanation,
            policy_rule=",".join(policy.reason_codes),
            input_ref=grievance.public_reference,
            output_ref=initial_status,
            result="PENDING_REVIEW" if policy.human_review_required else "SUCCESS",
        )
        db.commit()
        db.refresh(grievance)
        return grievance
    except IntegrityError:
        db.rollback()
        if idempotency_key:
            existing = db.scalar(
                select(Grievance).where(Grievance.idempotency_key == idempotency_key)
            )
            if existing is not None:
                return existing
        raise


def _existing_category_ids(db: Session) -> set[str]:
    return set(db.scalars(select(CategoryMaster.category_id)).all())


def get_grievance_by_id_or_ref(db: Session, id_or_ref: str) -> Grievance:
    grievance = db.scalar(
        select(Grievance).where(
            (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
        )
    )
    if grievance is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    return grievance


def _resolve_canonical_grievance_id(db: Session, id_or_ref: str) -> str:
    resolved_gid = db.scalar(
        select(Grievance.grievance_id).where(
            (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
        )
    )
    if resolved_gid is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    return resolved_gid


def assign_grievance_department(
    db: Session,
    *,
    id_or_ref: str,
    department_id: str,
    assignee_id: str | None,
    reason: str,
    actor: ActorContext,
    agent_name: str | None = None,
    model_version: str | None = None,
    confidence: float | None = None,
    active_settings: Settings | None = None,
    expected_version: int | None = None,
) -> Grievance:
    if actor.actor_type in {"OFFICER", "SUPERVISOR"} and actor.department_id and department_id != actor.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CROSS_DEPARTMENT_REASSIGN_FORBIDDEN: Department staff cannot reassign grievances outside their department.",
        )
    dept = db.get(Department, department_id)
    if dept is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown department_id: {department_id}",
        )

    resolved_gid = _resolve_canonical_grievance_id(db, id_or_ref)
    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, resolved_gid)]):
        try:
            grievance = lock_grievance_for_update(db, resolved_gid)
            enforce_officer_department_scope(actor, grievance, active_settings=active_settings)
            if actor.actor_type == "OFFICER" and actor.department_id and department_id != actor.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="CROSS_DEPARTMENT_REASSIGN_FORBIDDEN: Officers cannot reassign grievances outside their department.",
                )

            if expected_version is not None and int(grievance.version) != expected_version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Stale grievance version: expected {expected_version}, "
                        f"current version is {int(grievance.version)}."
                    ),
                )

            if grievance.status in SENSITIVE_BLOCKED_STATUSES:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot assign or reassign a grievance in terminal status {grievance.status}.",
                )

            target_assignee = assignee_id or f"{dept.department_name} - Duty Officer (Demo)"
            if grievance.department_id == dept.department_id and grievance.assignee_id == target_assignee:
                db.commit()
                db.refresh(grievance)
                return grievance

            old_dept = grievance.department_id
            grievance.department_id = dept.department_id
            grievance.assignee_id = target_assignee
            grievance.version = int(grievance.version) + 1
            emit_department_assignment_notification(db, grievance=grievance, department=dept)

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name=agent_name,
                model_version=model_version,
                action="ASSIGN_GRIEVANCE",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                confidence=confidence,
                reasoning_summary=reason,
                policy_rule="VALIDATED_DEPARTMENT_DIRECTORY_ASSIGNMENT",
                input_ref=old_dept,
                output_ref=dept.department_id,
                result="SUCCESS",
            )
            db.commit()
            db.refresh(grievance)
            return grievance
        except Exception:
            db.rollback()
            raise


def update_grievance_status(
    db: Session,
    *,
    id_or_ref: str,
    new_status: str,
    reason: str,
    actor: ActorContext,
    agent_name: str | None = None,
    model_version: str | None = None,
    confidence: float | None = None,
    active_settings: Settings | None = None,
    expected_version: int | None = None,
) -> Grievance:
    """Enforce state machine, canonical locking, department isolation, and human-review rules."""
    resolved_gid = _resolve_canonical_grievance_id(db, id_or_ref)
    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, resolved_gid)]):
        try:
            # Canonical lock order: Grievance first, then related HumanReviews (review_id asc)
            grievance = lock_grievance_for_update(db, resolved_gid)
            enforce_officer_department_scope(actor, grievance, active_settings=active_settings)

            if expected_version is not None and int(grievance.version) != expected_version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Stale grievance version: expected {expected_version}, "
                        f"current version is {int(grievance.version)}."
                    ),
                )

            category = db.get(CategoryMaster, grievance.category_id) if grievance.category_id else None
            is_restricted = grievance.sensitive or (
                category is not None and (category.sensitive or not category.auto_resolution_allowed)
            )
            requires_human_review = (
                is_restricted
                or grievance.status == "HUMAN_REVIEW"
                or grievance.policy_decision == "HUMAN_REVIEW"
            )

            reviews_stmt = (
                select(HumanReview)
                .where(HumanReview.grievance_id == grievance.grievance_id)
                .order_by(HumanReview.review_id.asc())
            )
            if is_postgresql_session(db):
                reviews_stmt = reviews_stmt.with_for_update()
            locked_reviews = list(db.scalars(reviews_stmt).all())
            pending_review = next(
                (r.review_id for r in locked_reviews if r.decision == "PENDING"),
                None,
            )
            approved_review = next(
                (r.review_id for r in locked_reviews if r.decision in ("APPROVED", "REASSIGNED")),
                None,
            )

            # Hard backend invariant: AI_SYSTEM and ordinary OFFICER can NEVER resolve/close sensitive or awaiting-review cases
            if (
                actor.actor_type in {"AI_SYSTEM", "OFFICER"}
                and (is_restricted or grievance.status == "HUMAN_REVIEW" or pending_review is not None)
                and new_status in SENSITIVE_BLOCKED_STATUSES
            ):
                action_name = (
                    "ATTEMPT_AUTO_CLOSE_SENSITIVE"
                    if actor.actor_type == "AI_SYSTEM"
                    else "ATTEMPT_UNAUTHORIZED_CLOSE_PROTECTED"
                )
                write_audit_event(
                    db,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    agent_name=agent_name,
                    model_version=model_version,
                    action=action_name,
                    entity_type="grievance",
                    entity_id=grievance.grievance_id,
                    confidence=confidence,
                    reasoning_summary=(
                        f"Blocked {actor.actor_type} attempt to transition protected/human-review grievance to {new_status}."
                    ),
                    policy_rule="BR-03_NEVER_AUTO_CLOSE_SENSITIVE",
                    input_ref=grievance.status,
                    output_ref=new_status,
                    result="BLOCKED",
                )
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="SENSITIVE_CASE_CANNOT_BE_AUTO_CLOSED: Authorized human decision required.",
                )

            # Mandatory human-review approval check before resolution/closure by any staff role
            if (
                new_status in SENSITIVE_BLOCKED_STATUSES
                and (requires_human_review or pending_review is not None)
                and (pending_review is not None or approved_review is None)
            ):
                write_audit_event(
                    db,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    agent_name=agent_name,
                    model_version=model_version,
                    action="ATTEMPT_RESOLVE_WITHOUT_HUMAN_REVIEW",
                    entity_type="grievance",
                    entity_id=grievance.grievance_id,
                    confidence=confidence,
                    reasoning_summary=(
                        f"Blocked {new_status} transition because mandatory human-review approval has not been recorded."
                    ),
                    policy_rule="BR-03_MANDATORY_HUMAN_REVIEW_APPROVAL",
                    input_ref=grievance.status,
                    output_ref=new_status,
                    result="BLOCKED",
                )
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="HUMAN_REVIEW_APPROVAL_REQUIRED: Record an authorized human-review approval before resolving.",
                )

            # Extension 04: Mandatory field-verification gate (runs inside same locked Grievance TX)
            if new_status in SENSITIVE_BLOCKED_STATUSES:
                from sqlalchemy import inspect as sa_inspect
                from app.db.models import FieldVerification, GrievanceEvidence
                from app.services.evidence_policy import normalize_evidence_mode
                from app.services.field_verification_orm import SqlAlchemyEvidenceRepository
                from app.services.field_verification_service import FieldVerificationService
                from app.services.field_verification_wiring import actor_context_to_ref, resolve_policy_from_db

                e04_policy = resolve_policy_from_db(db, grievance)
                effective_e04_mode, e04_mode_fallback = normalize_evidence_mode(
                    e04_policy.evidence_mode,
                    policy_version=e04_policy.policy_version,
                )
                requires_e04_gate_by_policy = (
                    effective_e04_mode == "before_after"
                    or e04_mode_fallback
                    or e04_policy.policy_version.strip().upper() == "UNKNOWN"
                )

                bind = db.get_bind()
                has_e04_tables = bind is not None and all(
                    sa_inspect(bind).has_table(t)
                    for t in ("grievance_evidence", "field_verifications", "field_evidence_approvals")
                )
                if not has_e04_tables:
                    if requires_e04_gate_by_policy:
                        write_audit_event(
                            db,
                            actor_type=actor.actor_type,
                            actor_id=actor.actor_id,
                            agent_name=agent_name,
                            model_version=model_version,
                            action="ATTEMPT_RESOLVE_BLOCKED_FIELD_VERIFICATION_SCHEMA_UNAVAILABLE",
                            entity_type="grievance",
                            entity_id=grievance.grievance_id,
                            confidence=confidence,
                            reasoning_summary=(
                                f"Blocked {new_status} transition because active policy "
                                f"({e04_policy.policy_version}/{e04_policy.evidence_mode}) requires field "
                                "verification, but Extension 04 tables are missing on this database."
                            ),
                            policy_rule="E04_SCHEMA_UNAVAILABLE",
                            input_ref=grievance.status,
                            output_ref=new_status,
                            result="BLOCKED",
                        )
                        db.commit()
                        raise HTTPException(
                            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail=(
                                "FIELD_VERIFICATION_SCHEMA_UNAVAILABLE: Mandatory before/after field "
                                "verification tables are not migrated on this database. Resolution is "
                                "blocked until the Extension 04 schema migration is applied."
                            ),
                        )
                else:
                    has_any_ev = (
                        db.scalar(
                            select(GrievanceEvidence.evidence_id)
                            .where(GrievanceEvidence.grievance_id == grievance.grievance_id)
                            .limit(1)
                        )
                        is not None
                    )
                    has_any_ver = (
                        db.scalar(
                            select(FieldVerification.verification_id)
                            .where(FieldVerification.grievance_id == grievance.grievance_id)
                            .limit(1)
                        )
                        is not None
                    )
                    if requires_e04_gate_by_policy or has_any_ev or has_any_ver:
                        e04_repo = SqlAlchemyEvidenceRepository(session=db, use_app_models=True)
                        # Storage unused during read-only gate check.
                        e04_svc = FieldVerificationService(repository=e04_repo, storage=None)  # type: ignore[arg-type]
                        gate = e04_svc.evaluate_resolution_gate(
                            grievance_id=grievance.grievance_id,
                            policy=e04_policy,
                            actor=actor_context_to_ref(actor),
                        )
                        if not gate.allowed:
                            write_audit_event(
                                db,
                                actor_type=actor.actor_type,
                                actor_id=actor.actor_id,
                                agent_name=agent_name,
                                model_version=model_version,
                                action="ATTEMPT_RESOLVE_BLOCKED_FIELD_VERIFICATION",
                                entity_type="grievance",
                                entity_id=grievance.grievance_id,
                                confidence=confidence,
                                reasoning_summary=gate.message,
                                policy_rule=gate.blocking_reason_code or "E04_FIELD_VERIFICATION_GATE",
                                input_ref=grievance.status,
                                output_ref=new_status,
                                result="BLOCKED",
                            )
                            db.commit()
                            http_code = (
                                status.HTTP_403_FORBIDDEN
                                if (
                                    actor.actor_type == "AI_SYSTEM"
                                    or gate.requires_human_review
                                    or gate.blocking_reason_code == "SENSITIVE_POLICY_RESTRICTION_ACTIVE"
                                )
                                else status.HTTP_409_CONFLICT
                            )
                            raise HTTPException(
                                status_code=http_code,
                                detail=f"{gate.blocking_reason_code}: {gate.message}",
                            )

            old_status = grievance.status
            allowed_next = ALLOWED_STATUS_TRANSITIONS.get(old_status, set())
            if new_status != old_status and new_status not in allowed_next:
                write_audit_event(
                    db,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    agent_name=agent_name,
                    model_version=model_version,
                    action="INVALID_STATUS_TRANSITION",
                    entity_type="grievance",
                    entity_id=grievance.grievance_id,
                    confidence=confidence,
                    reasoning_summary=f"Rejected invalid transition {old_status} -> {new_status}.",
                    policy_rule="CENTRAL_STATE_MACHINE",
                    input_ref=old_status,
                    output_ref=new_status,
                    result="BLOCKED",
                )
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Invalid status transition from {old_status} to {new_status}.",
                )

            if new_status == old_status:
                db.commit()
                db.refresh(grievance)
                return grievance

            # Extension 03: block parent grievance resolution/closure while required tasks remain incomplete.
            if new_status in SENSITIVE_BLOCKED_STATUSES:
                from app.services.department_task_service import check_grievance_tasks_complete

                closure_check = check_grievance_tasks_complete(db, grievance.grievance_id)
                if not closure_check.can_close:
                    write_audit_event(
                        db,
                        actor_type=actor.actor_type,
                        actor_id=actor.actor_id,
                        agent_name=agent_name,
                        model_version=model_version,
                        action="ATTEMPT_CLOSE_WITH_INCOMPLETE_TASKS",
                        entity_type="grievance",
                        entity_id=grievance.grievance_id,
                        confidence=confidence,
                        reasoning_summary=closure_check.reason,
                        policy_rule="EXT03_REQUIRED_TASKS_COMPLETE_BEFORE_CLOSE",
                        input_ref=old_status,
                        output_ref=new_status,
                        result="BLOCKED",
                    )
                    db.commit()
                    incomplete_ids = [t.task_id for t in closure_check.incomplete_required_tasks]
                    ids_preview = ", ".join(incomplete_ids[:5])
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=(
                            f"INCOMPLETE_REQUIRED_TASKS: {closure_check.reason} "
                            f"Blocking task IDs: {ids_preview}"
                        ),
                    )

            now = datetime.now(timezone.utc)
            grievance.status = new_status
            from app.services.silent_citizen_service import sync_waiting_for_citizen_metadata

            sync_waiting_for_citizen_metadata(
                grievance,
                old_status=old_status,
                new_status=new_status,
                now=now,
            )
            grievance.version = int(grievance.version) + 1
            if new_status in SENSITIVE_BLOCKED_STATUSES:
                if grievance.resolved_at is None:
                    grievance.resolved_at = now
                grievance.resolution_note = reason.strip()
                grievance.human_intervention_required = False

            db.add(
                StatusHistory(
                    grievance_id=grievance.grievance_id,
                    from_status=old_status,
                    to_status=new_status,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    note=reason.strip(),
                    created_at=now,
                )
            )

            safe_ref = grievance.public_reference
            send_mock_notification(
                db,
                grievance=grievance,
                event_type="STATUS_CHANGED",
                recipient_role="CITIZEN",
                channel="SIMULATED_PORTAL_SINK",
                message=f"Grievance {safe_ref} status changed to {new_status}.",
            )
            if new_status == "HUMAN_REVIEW":
                if pending_review is None:
                    try:
                        base_codes = json.loads(grievance.policy_reason_codes_json or "[]")
                        if not isinstance(base_codes, list):
                            base_codes = []
                    except Exception:
                        base_codes = []
                    review_codes = [str(c) for c in base_codes if c != "POLICY_CHECKS_PASSED"]
                    escalation_code = f"ESCALATED_BY_{actor.actor_type}"
                    if escalation_code not in review_codes:
                        review_codes.append(escalation_code)
                    db.add(
                        HumanReview(
                            grievance_id=grievance.grievance_id,
                            reason_codes_json=json.dumps(review_codes),
                            decision="PENDING",
                            created_at=now,
                        )
                    )
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="HUMAN_REVIEW_ROUTED",
                    recipient_role="HUMAN_REVIEWER",
                    channel="SIMULATED_REVIEWER_ALERT",
                    message=f"Grievance {safe_ref} transitioned to HUMAN_REVIEW for authorized inspection.",
                    record_audit=True,
                )
            elif new_status == "WAITING_FOR_CITIZEN":
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="CLARIFICATION_REQUESTED",
                    recipient_role="CITIZEN",
                    channel="SIMULATED_PORTAL_SINK",
                    message=f"Additional citizen information requested on {safe_ref}.",
                )

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name=agent_name,
                model_version=model_version,
                action="UPDATE_STATUS",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                confidence=confidence,
                reasoning_summary=reason,
                policy_rule="VALIDATED_STATE_TRANSITION",
                input_ref=old_status,
                output_ref=new_status,
                result="SUCCESS",
            )
            db.commit()
            db.refresh(grievance)
            return grievance
        except Exception:
            db.rollback()
            raise


def link_grievances_to_incident(
    db: Session,
    *,
    primary_id_or_ref: str,
    duplicate_id_or_ref: str,
    similarity_score: float,
    explanation: str,
    actor: ActorContext,
    active_settings: Settings | None = None,
) -> Incident:
    """Group related complaints under a shared root incident while preserving every ticket and timeline."""
    primary_gid = _resolve_canonical_grievance_id(db, primary_id_or_ref)
    duplicate_gid = _resolve_canonical_grievance_id(db, duplicate_id_or_ref)

    if primary_gid == duplicate_gid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot link a grievance to itself.",
        )

    sorted_gids = sorted({primary_gid, duplicate_gid})
    with sqlite_entity_lock_scope(db, [(ENTITY_NS_GRIEVANCE, gid) for gid in sorted_gids]):
        try:
            # Canonical lock order: Grievance rows (ascending grievance_id) -> Incident
            locked_rows = lock_grievances_for_update(db, sorted_gids)
            by_gid = {row.grievance_id: row for row in locked_rows}
            primary = by_gid[primary_gid]
            duplicate = by_gid[duplicate_gid]

            enforce_officer_department_scope(actor, primary, active_settings=active_settings)
            enforce_officer_department_scope(actor, duplicate, active_settings=active_settings)

            existing_link = db.scalar(
                select(CaseLink).where(
                    or_(
                        (CaseLink.grievance_id == primary.grievance_id)
                        & (CaseLink.related_grievance_id == duplicate.grievance_id),
                        (CaseLink.grievance_id == duplicate.grievance_id)
                        & (CaseLink.related_grievance_id == primary.grievance_id),
                    )
                )
            )

            target_inc_id = primary.root_incident_id or duplicate.root_incident_id
            if target_inc_id is None and existing_link is not None:
                target_inc_id = existing_link.root_incident_id

            incident = lock_incident_for_update(db, target_inc_id) if target_inc_id else None
            now = datetime.now(timezone.utc)

            if existing_link is not None:
                if incident is None:
                    safe_locality = redact_sensitive_text(
                        primary.identity_hiding or duplicate.identity_hiding,
                        primary.broad_location_locality,
                    )
                    incident = Incident(
                        incident_id=str(uuid4()),
                        incident_title=f"Related Incident Cluster ({safe_locality})",
                        broad_location_taluka=primary.broad_location_taluka,
                        broad_location_locality=safe_locality,
                        status="ACTIVE",
                        first_seen_at=now,
                        last_seen_at=now,
                    )
                    db.add(incident)
                    db.flush()
                    existing_link.root_incident_id = incident.incident_id

                if primary.root_incident_id is None:
                    primary.root_incident_id = incident.incident_id
                if duplicate.root_incident_id is None:
                    duplicate.root_incident_id = incident.incident_id

                db.commit()
                db.refresh(incident)
                return incident

            if incident is None:
                safe_locality = redact_sensitive_text(
                    primary.identity_hiding or duplicate.identity_hiding,
                    primary.broad_location_locality,
                )
                incident = Incident(
                    incident_id=str(uuid4()),
                    incident_title=f"Related Incident Cluster ({safe_locality})",
                    broad_location_taluka=primary.broad_location_taluka,
                    broad_location_locality=safe_locality,
                    status="ACTIVE",
                    first_seen_at=now,
                    last_seen_at=now,
                )
                db.add(incident)
                db.flush()
            else:
                incident.last_seen_at = now

            primary.root_incident_id = incident.incident_id
            duplicate.root_incident_id = incident.incident_id

            db.add(
                CaseLink(
                    grievance_id=duplicate.grievance_id,
                    related_grievance_id=primary.grievance_id,
                    root_incident_id=incident.incident_id,
                    similarity_score=similarity_score,
                    link_type="DUPLICATE_CANDIDATE",
                    explanation=explanation,
                    created_at=now,
                )
            )

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                action="LINK_INCIDENT",
                entity_type="incident",
                entity_id=incident.incident_id,
                confidence=similarity_score,
                reasoning_summary=(
                    f"Linked {duplicate.public_reference} and {primary.public_reference} under "
                    f"root incident {incident.incident_id} while preserving both individual records."
                ),
                policy_rule="BR-06_PRESERVE_DUPLICATE_RECORDS",
                input_ref=duplicate.public_reference,
                output_ref=primary.public_reference,
                result="SUCCESS",
            )
            db.commit()
            db.refresh(incident)
            return incident
        except Exception:
            db.rollback()
            raise


def record_human_review_decision_tx(
    db: Session,
    *,
    review_id: str,
    decision: str,
    reason: str,
    actor: ActorContext,
    expected_version: int | None = None,
) -> tuple[HumanReview, Grievance]:
    """Record an authorised single human-review decision under canonical (Grievance -> HumanReview) locks.

    Contract:
    - ``expected_version``, when provided, is validated against ``HumanReview.version``.
    - Enforces single-decision immutability: only ``PENDING`` reviews may be decided (409 otherwise).
    - Rolls back all changes on error so no partial audit, notification, or status mutations persist.
    """
    if actor.actor_type not in {"HUMAN_REVIEWER", "SUPERVISOR"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only HUMAN_REVIEWER or SUPERVISOR may record review decisions.",
        )

    # Canonical lock step 1: resolve grievance_id via non-locking lookup before acquiring row locks
    resolved_grievance_id = db.scalar(
        select(HumanReview.grievance_id).where(HumanReview.review_id == review_id)
    )
    if resolved_grievance_id is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Human review task not found.")

    with sqlite_entity_lock_scope(
        db,
        [
            (ENTITY_NS_GRIEVANCE, resolved_grievance_id),
            (ENTITY_NS_HUMAN_REVIEW, review_id),
        ],
    ):
        try:
            # Canonical lock steps 2-4: lock Grievance first, then HumanReview, and verify linkage
            grievance = lock_grievance_for_update(db, resolved_grievance_id)
            review = lock_human_review_for_update(db, review_id)
            if review.grievance_id != grievance.grievance_id:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Human review linkage changed concurrently; retry with refreshed task state.",
                )

            if review.decision != "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Human review task has already been decided (decision={review.decision}).",
                )

            if expected_version is not None and int(review.version) != expected_version:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Stale human review version: expected {expected_version}, "
                        f"current version is {int(review.version)}."
                    ),
                )

            now = datetime.now(timezone.utc)
            review.decision = decision
            review.reason = reason.strip()
            review.reviewer_id = actor.actor_id
            review.reviewed_at = now
            review.version = int(review.version) + 1

            target_status = "WAITING_FOR_CITIZEN" if decision == "INFO_REQUESTED" else "IN_PROGRESS"
            old_status = grievance.status
            if target_status != old_status and target_status in ALLOWED_STATUS_TRANSITIONS.get(old_status, set()):
                grievance.status = target_status
                from app.services.silent_citizen_service import sync_waiting_for_citizen_metadata

                sync_waiting_for_citizen_metadata(
                    grievance,
                    old_status=old_status,
                    new_status=target_status,
                    now=now,
                )
                grievance.version = int(grievance.version) + 1
                db.add(
                    StatusHistory(
                        grievance_id=grievance.grievance_id,
                        from_status=old_status,
                        to_status=target_status,
                        actor_type=actor.actor_type,
                        actor_id=actor.actor_id,
                        note=f"Human review decision ({decision}): {reason.strip()}",
                        created_at=now,
                    )
                )

            if decision == "INFO_REQUESTED":
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="CLARIFICATION_REQUESTED",
                    recipient_role="CITIZEN",
                    channel="SIMULATED_PORTAL_SINK",
                    message=f"Reviewer requested clarification on {grievance.public_reference}.",
                    record_audit=True,
                )
            else:
                send_mock_notification(
                    db,
                    grievance=grievance,
                    event_type="STATUS_CHANGED",
                    recipient_role="CITIZEN",
                    channel="SIMULATED_PORTAL_SINK",
                    message=f"Authorized review decision ({decision}) recorded on {grievance.public_reference}.",
                )

            write_audit_event(
                db,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                action=f"HUMAN_REVIEW_{decision}",
                entity_type="human_review",
                entity_id=review.review_id,
                reasoning_summary=reason,
                policy_rule="HUMAN_IN_THE_LOOP_DECISION",
                input_ref=grievance.public_reference,
                output_ref=grievance.status,
                result="SUCCESS",
            )
            db.commit()
            db.refresh(review)
            db.refresh(grievance)
            return review, grievance
        except Exception:
            db.rollback()
            raise


def record_human_review_decision(
    db: Session,
    *,
    review_id: str,
    decision: str,
    reason: str,
    actor: ActorContext,
    expected_version: int | None = None,
) -> HumanReview:
    """Record an authorised human reviewer decision and transition the linked case."""
    review, _grievance = record_human_review_decision_tx(
        db,
        review_id=review_id,
        decision=decision,
        reason=reason,
        actor=actor,
        expected_version=expected_version,
    )
    return review


def reopen_grievance_from_dispute_tx(
    db: Session,
    *,
    grievance: Grievance,
    actor: ActorContext,
    target_level: str,
    new_assignee_id: str | None,
    new_deadline: datetime | None,
    status_note: str,
    now: datetime,
    human_review_reason_codes: list[str] | None = None,
) -> tuple[str, str]:
    """Canonically transition a RESOLVED/CLOSED grievance back to active handling after dispute approval.

    Must be called while holding the canonical Grievance lock. Preserves original grievance_id,
    public_reference, created_at, original_due_at, and all prior StatusHistory entries.
    Returns `(prev_status, next_status)`.
    """
    prev_status = grievance.status
    if prev_status not in SENSITIVE_BLOCKED_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot reopen grievance from non-terminal status '{prev_status}'.",
        )

    category = db.get(CategoryMaster, grievance.category_id) if grievance.category_id else None
    is_restricted = bool(
        grievance.sensitive
        or (category is not None and (category.sensitive or not category.auto_resolution_allowed))
        or grievance.policy_decision == "HUMAN_REVIEW"
    )
    needs_human_review_gate = is_restricted or target_level == "HUMAN_INTERVENTION"

    reviews_stmt = (
        select(HumanReview)
        .where(HumanReview.grievance_id == grievance.grievance_id)
        .order_by(HumanReview.review_id.asc())
    )
    if is_postgresql_session(db):
        reviews_stmt = reviews_stmt.with_for_update()
    locked_reviews = list(db.scalars(reviews_stmt).all())
    pending_review = next((r for r in locked_reviews if r.decision == "PENDING"), None)

    if needs_human_review_gate:
        next_status = "HUMAN_REVIEW"
        if pending_review is None:
            codes = list(human_review_reason_codes or ["DISPUTE_REOPENED"])
            if is_restricted and "SENSITIVE_OR_RESTRICTED_REOPEN" not in codes:
                codes.append("SENSITIVE_OR_RESTRICTED_REOPEN")
            db.add(
                HumanReview(
                    grievance_id=grievance.grievance_id,
                    reason_codes_json=json.dumps(codes),
                    decision="PENDING",
                    created_at=now,
                )
            )
    else:
        next_status = "ASSIGNED"

    if grievance.original_due_at is None and grievance.due_at is not None:
        grievance.original_due_at = grievance.due_at

    grievance.status = next_status
    grievance.escalation_level = target_level
    grievance.reopened_count = int(grievance.reopened_count or 0) + 1
    grievance.resolved_at = None
    grievance.due_at = new_deadline
    grievance.human_intervention_required = target_level == "HUMAN_INTERVENTION"
    if next_status != "HUMAN_REVIEW":
        grievance.assignee_id = new_assignee_id
    grievance.version = int(grievance.version) + 1

    db.add(
        StatusHistory(
            grievance_id=grievance.grievance_id,
            from_status=prev_status,
            to_status=next_status,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            note=status_note.strip(),
            created_at=now,
        )
    )
    return prev_status, next_status


def apply_escalation_progression_tx(
    db: Session,
    *,
    grievance: Grievance,
    next_level: str,
    new_assignee_id: str | None,
    new_deadline: datetime | None,
    status_note: str,
    now: datetime,
    actor_type: str = "AI_SYSTEM",
    actor_id: str = "sla_escalation_monitor",
) -> tuple[str, str]:
    """Advance escalation level cleanly while protecting HUMAN_REVIEW and WAITING_FOR_CITIZEN states.

    Invariant:
    - Never forces a grievance into ASSIGNED when current status is HUMAN_REVIEW,
      WAITING_FOR_CITIZEN, RESOLVED, or CLOSED.
    - Preserves mandatory HumanReview gates when entering HUMAN_INTERVENTION.
    """
    prev_status = grievance.status
    if prev_status in SENSITIVE_BLOCKED_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot escalate grievance in terminal status '{prev_status}'.",
        )

    preserved_states = {"HUMAN_REVIEW", "WAITING_FOR_CITIZEN"}
    if prev_status in preserved_states:
        next_status = prev_status
    elif next_level == "HUMAN_INTERVENTION":
        next_status = "HUMAN_REVIEW"
    elif prev_status == "IN_PROGRESS":
        next_status = "IN_PROGRESS"
    else:
        next_status = "ASSIGNED"

    if next_level == "HUMAN_INTERVENTION" or next_status == "HUMAN_REVIEW":
        reviews_stmt = (
            select(HumanReview)
            .where(HumanReview.grievance_id == grievance.grievance_id)
            .order_by(HumanReview.review_id.asc())
        )
        if is_postgresql_session(db):
            reviews_stmt = reviews_stmt.with_for_update()
        locked_reviews = list(db.scalars(reviews_stmt).all())
        pending_review = next((r for r in locked_reviews if r.decision == "PENDING"), None)
        if pending_review is None and next_level == "HUMAN_INTERVENTION":
            db.add(
                HumanReview(
                    grievance_id=grievance.grievance_id,
                    reason_codes_json=json.dumps(["SENIOR_OFFICER_SLA_MISSED", "HUMAN_INTERVENTION_REQUIRED"]),
                    decision="PENDING",
                    created_at=now,
                )
            )

    if grievance.original_due_at is None and grievance.due_at is not None:
        grievance.original_due_at = grievance.due_at

    grievance.escalation_level = next_level
    grievance.status = next_status
    grievance.due_at = new_deadline
    if next_level == "HUMAN_INTERVENTION":
        grievance.human_intervention_required = True
    elif prev_status not in preserved_states and new_assignee_id is not None:
        grievance.assignee_id = new_assignee_id
    grievance.version = int(grievance.version) + 1

    db.add(
        StatusHistory(
            grievance_id=grievance.grievance_id,
            from_status=prev_status,
            to_status=next_status,
            actor_type=actor_type,
            actor_id=actor_id,
            note=status_note.strip(),
            created_at=now,
        )
    )
    return prev_status, next_status
