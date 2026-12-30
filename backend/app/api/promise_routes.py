"""FastAPI router for Civic Promise Tracker.

Endpoints:
- POST  /api/grievances/{id_or_ref}/promises/extract
- POST  /api/grievances/{id_or_ref}/promises/confirm
- GET   /api/grievances/{id_or_ref}/promises
- PATCH /api/promises/{promise_id}/revise-deadline
- PATCH /api/promises/{promise_id}/fulfill
- PATCH /api/promises/{promise_id}/cancel
- GET   /api/promises/monitoring/department
- GET   /api/promises/monitoring/district
- POST  /api/promises/monitoring/sweep
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings, settings
from app.core.security import ActorContext, require_district_admin, require_roles
from app.db.models import CategoryMaster, Department
from app.db.session import get_db
from app.schemas.promise_models import (
    CancelPromiseRequest,
    CivicPromiseOut,
    ConfirmPromisesRequest,
    ExtractPromisesRequest,
    ExtractPromisesResponse,
    FulfillPromiseRequest,
    GrievancePromisesListResponse,
    PromiseMonitoringResponse,
    PromiseSweepSummaryOut,
    RevisePromiseDeadlineRequest,
)
from app.services.grievance_service import (
    enforce_officer_department_scope,
    get_grievance_by_id_or_ref,
)
from app.services.input_security_service import record_security_audit_event
from app.services.live_policy_service import evaluate_effective_category_policy
from app.services.llm_client import GeminiStructuredClient
from app.services.promise_extraction_service import (
    build_extraction_response,
    prepare_extraction_input,
    run_gemini_extraction_stateless,
)
from app.services.promise_service import (
    cancel_promise_tx,
    confirm_promises_tx,
    fulfill_promise_tx,
    get_promise_monitoring,
    list_grievance_promises,
    revise_promise_deadline_tx,
    run_promise_deadline_sweep,
)

logger = logging.getLogger("mastermind.promises.api")

router = APIRouter(prefix="/api", tags=["civic-promises"])


def get_promise_settings(request: Request) -> Settings:
    app_settings = getattr(request.app.state, "settings", None)
    return app_settings if isinstance(app_settings, Settings) else settings


def get_promise_llm_client(request: Request) -> GeminiStructuredClient | None:
    injected = getattr(request.app.state, "promise_llm_client", None)
    return injected if injected is not None else None


@router.post(
    "/grievances/{id_or_ref}/promises/extract",
    response_model=ExtractPromisesResponse,
)
async def extract_grievance_promises(
    id_or_ref: str,
    payload: ExtractPromisesRequest,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    active_settings: Settings = Depends(get_promise_settings),
    llm_client: GeminiStructuredClient | None = Depends(get_promise_llm_client),
    db: Session = Depends(get_db),
) -> ExtractPromisesResponse:
    """Extract advisory commitment drafts from an officer response without modifying grievance state.

    Releases the DB connection strictly before any external Gemini call and skips external AI
    entirely for sensitive or identity-hiding grievances.
    """
    grievance = get_grievance_by_id_or_ref(db, id_or_ref)
    enforce_officer_department_scope(actor, grievance, active_settings=active_settings)

    dept = db.get(Department, grievance.department_id) if grievance.department_id else None
    dept_name = dept.department_name if dept is not None else "Assigned Department"
    category = db.get(CategoryMaster, grievance.category_id) if grievance.category_id else None
    category_protected = bool(category is not None and (category.sensitive or category.identity_hiding))
    # Also consult Extension 01 effective policy resolution (including local overrides & auto_close_blocked).
    if grievance.category_id:
        try:
            eff_policy, _missing = evaluate_effective_category_policy(
                db,
                category_id=grievance.category_id,
                taluka=grievance.broad_location_taluka,
                confidence=float(grievance.confidence or 1.0),
                app_settings=active_settings,
            )
            category_protected = category_protected or bool(
                eff_policy.sensitive or eff_policy.identity_hiding or eff_policy.auto_close_blocked
            )
        except Exception as exc:
            # Fail closed on unexpected policy resolution error to protect potentially sensitive complaints.
            logger.warning("Effective policy check failed safely (%s); enforcing local-only extraction.", type(exc).__name__)
            category_protected = True
    grievance_id = grievance.grievance_id

    assessment, masked_for_llm, ref_utc, privacy_local_only = prepare_extraction_input(
        raw_text=payload.response_text,
        grievance=grievance,
        reference_ts=payload.reference_timestamp,
        category_protected=category_protected,
    )

    if assessment.adversarial_detected:
        record_security_audit_event(
            db,
            assessment=assessment,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            entity_type="civic_promise_extract",
            entity_id=grievance_id,
            agent_name="promise_extraction_guard",
            output_ref="RESPONSE_SANITIZED",
        )
        db.commit()

    # Release DB connection BEFORE any external Gemini HTTP call
    db_bind = db.get_bind()
    db.close()

    gemini_payload: Any = None
    fallback_reason: str | None = None
    if privacy_local_only:
        fallback_reason = "privacy_policy_local_only"
    elif assessment.sanitized_text.strip() and not assessment.sanitized_text.startswith("[No genuine"):
        gemini_payload, fallback_reason = await run_in_threadpool(
            run_gemini_extraction_stateless,
            masked_text=masked_for_llm,
            department_name=dept_name,
            language_hint=payload.language_hint,
            llm_client=llm_client,
            app_settings=active_settings,
        )
    else:
        fallback_reason = "no_genuine_content"

    post_session = sessionmaker(bind=db_bind, autoflush=False, autocommit=False, future=True)()
    try:
        fresh_grievance = get_grievance_by_id_or_ref(post_session, grievance_id)
        return build_extraction_response(
            post_session,
            grievance=fresh_grievance,
            security_assessment=assessment,
            gemini_payload=gemini_payload,
            fallback_reason=fallback_reason,
            privacy_local_only=privacy_local_only,
            reference_ts=ref_utc,
        )
    finally:
        post_session.close()


@router.post(
    "/grievances/{id_or_ref}/promises/confirm",
    response_model=GrievancePromisesListResponse,
    status_code=status.HTTP_201_CREATED,
)
def confirm_grievance_promises(
    id_or_ref: str,
    payload: ConfirmPromisesRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> GrievancePromisesListResponse:
    """Persist explicitly confirmed civic promises atomically (supports Idempotency-Key)."""
    return confirm_promises_tx(
        db,
        id_or_ref=id_or_ref,
        payload=payload,
        actor=actor,
        idempotency_key=idempotency_key,
        active_settings=active_settings,
    )


@router.get(
    "/grievances/{id_or_ref}/promises",
    response_model=GrievancePromisesListResponse,
)
def get_grievance_promises_endpoint(
    id_or_ref: str,
    actor: ActorContext = Depends(require_roles("CITIZEN", "OFFICER", "SUPERVISOR", "HUMAN_REVIEWER")),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> GrievancePromisesListResponse:
    """Return confirmed promises and accountability history for an authorized grievance."""
    return list_grievance_promises(
        db,
        id_or_ref=id_or_ref,
        actor=actor,
        active_settings=active_settings,
    )


@router.patch(
    "/promises/{promise_id}/revise-deadline",
    response_model=CivicPromiseOut,
)
def revise_promise_deadline_endpoint(
    promise_id: str,
    payload: RevisePromiseDeadlineRequest,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> CivicPromiseOut:
    """Revise an active promise deadline with mandatory reason while preserving original_due_at."""
    return revise_promise_deadline_tx(
        db,
        promise_id=promise_id,
        new_due_at=payload.new_due_at,
        reason=payload.reason,
        actor=actor,
        expected_version=payload.expected_version,
        active_settings=active_settings,
    )


@router.patch(
    "/promises/{promise_id}/fulfill",
    response_model=CivicPromiseOut,
)
def fulfill_promise_endpoint(
    promise_id: str,
    payload: FulfillPromiseRequest,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> CivicPromiseOut:
    """Mark a promise fulfilled with mandatory completion note (does not alter grievance status)."""
    return fulfill_promise_tx(
        db,
        promise_id=promise_id,
        completion_note=payload.completion_note,
        evidence_reference=payload.evidence_reference,
        actor=actor,
        expected_version=payload.expected_version,
        active_settings=active_settings,
    )


@router.patch(
    "/promises/{promise_id}/cancel",
    response_model=CivicPromiseOut,
)
def cancel_promise_endpoint(
    promise_id: str,
    payload: CancelPromiseRequest,
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> CivicPromiseOut:
    """Soft-cancel a confirmed promise with mandatory reason (SUPERVISOR / Admin only)."""
    return cancel_promise_tx(
        db,
        promise_id=promise_id,
        reason=payload.reason,
        actor=actor,
        expected_version=payload.expected_version,
        active_settings=active_settings,
    )


@router.get(
    "/promises/monitoring/department",
    response_model=PromiseMonitoringResponse,
)
def get_department_promise_monitoring(
    department_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> PromiseMonitoringResponse:
    """Return strictly department-scoped promise monitoring KPIs and overdue/approaching queue."""
    return get_promise_monitoring(
        db,
        scope="department",
        actor=actor,
        department_id=department_id,
        limit=limit,
        offset=offset,
        active_settings=active_settings,
    )


@router.get(
    "/promises/monitoring/district",
    response_model=PromiseMonitoringResponse,
)
def get_district_promise_monitoring(
    department_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_district_admin),
    active_settings: Settings = Depends(get_promise_settings),
    db: Session = Depends(get_db),
) -> PromiseMonitoringResponse:
    """Return district-wide promise accountability statistics and department breakdown (Collector/Admin)."""
    return get_promise_monitoring(
        db,
        scope="district",
        actor=actor,
        department_id=department_id,
        limit=limit,
        offset=offset,
        active_settings=active_settings,
    )


@router.post(
    "/promises/monitoring/sweep",
    response_model=PromiseSweepSummaryOut,
)
def trigger_promise_deadline_sweep(
    actor: ActorContext = Depends(require_roles("SUPERVISOR", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> PromiseSweepSummaryOut:
    """Trigger an authorized idempotent deadline sweep emitting simulated portal alerts only."""
    if actor.actor_type == "SUPERVISOR" and actor.department_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DISTRICT_ADMIN_REQUIRED: Manual district promise sweep requires District Administrator access.",
        )
    return run_promise_deadline_sweep(db)
