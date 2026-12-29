import json
import logging
from datetime import datetime, timezone

logger = logging.getLogger("mastermind.api")

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import (
    ActorContext,
    authenticate_citizen_account,
    authenticate_staff_user,
    consume_citizen_password_reset_token,
    create_access_token,
    create_citizen_password_reset_token,
    create_citizen_session_context,
    get_current_actor,
    get_optional_actor,
    register_citizen_account,
    require_roles,
)
from app.db.models import (
    AuditEvent,
    CategoryMaster,
    Department,
    Escalation,
    EscalationEvent,
    Grievance,
    GrievanceDispute,
    HistoricalGrievance,
    HumanReview,
    Incident,
    Notification,
    SlaPrediction,
    StatusHistory,
)
from app.db.session import get_db
from app.schemas.api_models import (
    ActorIdentityOut,
    AssignGrievanceRequest,
    AuditEventOut,
    CategoryOut,
    CitizenLoginRequest,
    CitizenRegisterRequest,
    CitizenRegisterResponse,
    CitizenSessionRequest,
    CreateGrievanceRequest,
    DepartmentOut,
    DepartmentWorkloadOut,
    EscalationAlertOut,
    EscalationEventOut,
    EscalationOverviewOut,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    GrievanceDetailOut,
    GrievanceDisputeCreate,
    GrievanceDisputeOut,
    HistoricalGrievanceOut,
    HumanReviewDecisionRequest,
    HumanReviewOut,
    IncidentClusterOut,
    IncidentOut,
    LinkIncidentRequest,
    NotificationOut,
    ResetPasswordRequest,
    ResetPasswordResponse,
    SimulatedClockAdvanceIn,
    SimulatedClockStatusOut,
    SlaSweepSummaryOut,
    StaffLoginRequest,
    StatusHistoryOut,
    SupervisorDashboardOut,
    TokenRequest,
    TokenResponse,
    UpdateStatusRequest,
)
from app.services.audit_service import write_audit_event
from app.services.cache_service import (
    get_cache_metrics,
    get_cached_categories,
    get_cached_category_map,
    get_cached_department_map,
    get_cached_departments,
)
from app.services.clock_service import (
    advance_simulated_clock,
    get_current_time,
    get_simulated_clock_status,
    reset_simulated_clock,
)
from app.services.email_delivery_service import resolve_password_reset_provider
from app.services.escalation_service import submit_citizen_dispute
from app.services.duplicate_service import (
    build_duplicate_candidates_payload_batch,
    build_duplicate_candidates_payload_for_grievance,
)
from app.services.grievance_service import (
    assign_grievance_department,
    create_confirmed_grievance,
    enforce_officer_department_scope,
    get_grievance_by_id_or_ref,
    link_grievances_to_incident,
    record_human_review_decision_tx,
    update_grievance_status,
)
from app.services.llm_client import get_ai_telemetry_snapshot
from app.services.notification_service import (
    list_authorized_notifications,
    serialize_notification,
)
from app.services.policy_service import redact_sensitive_text
from app.services.rag_service import (
    build_precedents_payload_batch,
    build_precedents_payload_for_grievance,
    check_rag_store_readiness,
    retrieve_historical_precedents,
)
from app.services.scheduler_lease_service import read_scheduler_lease_snapshot
from app.services.sla_service import (
    acknowledge_supervisor_escalation_tx,
    build_sla_prediction_payload_batch,
    build_sla_prediction_payload_for_grievance,
    check_sla_model_readiness,
    persist_sla_prediction_and_escalation,
    predict_sla_breach,
    run_periodic_sla_sweep,
)

router = APIRouter(prefix="/api")


def _serialize_grievances_batch(
    db: Session,
    grievances: list[Grievance],
    actor: ActorContext | None,
    *,
    model_path: str | None = None,
) -> list[GrievanceDetailOut]:
    """Serialize multiple grievances in constant bounded queries (eliminating N+1 lookups)."""
    if not grievances:
        return []

    privileged_mask_view = actor is not None and actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}
    actor_type = actor.actor_type if actor is not None else None
    gids = [g.grievance_id for g in grievances]
    cat_ids = {g.category_id for g in grievances if g.category_id}
    dept_ids = {g.department_id for g in grievances if g.department_id}

    cat_map = get_cached_category_map(db) if cat_ids else {}
    missing_cats = [cid for cid in cat_ids if cid not in cat_map]
    if missing_cats:
        cat_map = dict(cat_map)
        for c in db.scalars(
            select(CategoryMaster).where(CategoryMaster.category_id.in_(missing_cats))
        ).all():
            cat_map[c.category_id] = c  # type: ignore[assignment]

    dept_map = get_cached_department_map(db) if dept_ids else {}
    missing_depts = [did for did in dept_ids if did not in dept_map]
    if missing_depts:
        dept_map = dict(dept_map)
        for d in db.scalars(
            select(Department).where(Department.department_id.in_(missing_depts))
        ).all():
            dept_map[d.department_id] = d  # type: ignore[assignment]

    history_by_gid: dict[str, list[StatusHistory]] = {gid: [] for gid in gids}
    for hist_row in db.scalars(
        select(StatusHistory)
        .where(StatusHistory.grievance_id.in_(gids))
        .order_by(StatusHistory.created_at.asc())
    ).all():
        history_by_gid[hist_row.grievance_id].append(hist_row)

    notifs_by_gid: dict[str, list[Notification]] = {gid: [] for gid in gids}
    for notif_row in db.scalars(
        select(Notification)
        .where(Notification.grievance_id.in_(gids))
        .order_by(Notification.created_at.asc())
    ).all():
        notifs_by_gid[notif_row.grievance_id].append(notif_row)

    disputes_by_gid: dict[str, list[GrievanceDispute]] = {gid: [] for gid in gids}
    for disp_row in db.scalars(
        select(GrievanceDispute)
        .where(GrievanceDispute.grievance_id.in_(gids))
        .order_by(GrievanceDispute.created_at.asc())
    ).all():
        disputes_by_gid[disp_row.grievance_id].append(disp_row)

    esc_events_by_gid: dict[str, list[EscalationEvent]] = {gid: [] for gid in gids}
    for esc_row in db.scalars(
        select(EscalationEvent)
        .where(EscalationEvent.grievance_id.in_(gids))
        .order_by(EscalationEvent.created_at.asc())
    ).all():
        esc_events_by_gid[esc_row.grievance_id].append(esc_row)

    precedents_map = build_precedents_payload_batch(db, grievance_ids=gids, actor_type=actor_type)
    duplicates_map = build_duplicate_candidates_payload_batch(db, grievances=grievances, actor_type=actor_type)
    sla_map = build_sla_prediction_payload_batch(
        db,
        grievances=grievances,
        model_path=model_path or settings.sla_model_path,
    )

    serialized: list[GrievanceDetailOut] = []
    for grievance in grievances:
        should_mask = grievance.identity_hiding and not privileged_mask_view
        category = cat_map.get(grievance.category_id) if grievance.category_id else None
        department = dept_map.get(grievance.department_id) if grievance.department_id else None
        serialized.append(
            GrievanceDetailOut(
                grievance_id=grievance.grievance_id,
                public_reference=grievance.public_reference,
                citizen_session_display=(
                    "Identity Masked (Policy Protected)"
                    if grievance.identity_hiding
                    else grievance.citizen_session_id
                ),
                original_text=redact_sensitive_text(should_mask, grievance.original_text),
                normalised_text=redact_sensitive_text(should_mask, grievance.normalised_text),
                ai_summary=(
                    redact_sensitive_text(should_mask, grievance.ai_summary)
                    if grievance.ai_summary is not None
                    else None
                ),
                language=grievance.language,
                category_id=grievance.category_id,
                category_label=(
                    f"{category.category} — {category.subcategory}"
                    if category is not None
                    else "Unresolved (Pending Human Review)"
                ),
                subcategory_label=category.subcategory if category is not None else "",
                department_id=grievance.department_id,
                department_name=(
                    department.department_name if department is not None else "Pending Human Review"
                ),
                assignee_id=grievance.assignee_id,
                broad_location_taluka=redact_sensitive_text(should_mask, grievance.broad_location_taluka),
                broad_location_locality=redact_sensitive_text(should_mask, grievance.broad_location_locality),
                urgency=grievance.urgency,
                status=grievance.status,
                confidence=grievance.confidence,
                sensitive=grievance.sensitive,
                identity_hiding=grievance.identity_hiding,
                policy_decision=grievance.policy_decision,
                policy_reason_codes=json.loads(grievance.policy_reason_codes_json),
                auto_close_blocked=grievance.sensitive,
                root_incident_id=grievance.root_incident_id,
                created_at=grievance.created_at,
                due_at=grievance.due_at,
                original_due_at=grievance.original_due_at,
                resolved_at=grievance.resolved_at,
                resolution_note=grievance.resolution_note,
                escalation_level=grievance.escalation_level or "DUTY_OFFICER",
                reopened_count=int(grievance.reopened_count or 0),
                human_intervention_required=bool(grievance.human_intervention_required),
                disputes=[
                    GrievanceDisputeOut(
                        dispute_id=d.dispute_id,
                        grievance_id=d.grievance_id,
                        dispute_reason=d.dispute_reason,
                        explanation=redact_sensitive_text(should_mask, d.explanation),
                        evidence_reference=d.evidence_reference,
                        previous_resolved_at=d.previous_resolved_at,
                        previous_resolution_note=(
                            redact_sensitive_text(should_mask, d.previous_resolution_note)
                            if d.previous_resolution_note is not None
                            else None
                        ),
                        status=d.status,
                        created_at=d.created_at,
                    )
                    for d in disputes_by_gid[grievance.grievance_id]
                ],
                escalation_events=[
                    EscalationEventOut(
                        id=ev.id,
                        grievance_id=ev.grievance_id,
                        trigger_id=ev.trigger_id,
                        trigger_type=ev.trigger_type,
                        from_level=ev.from_level,
                        to_level=ev.to_level,
                        from_status=ev.from_status,
                        to_status=ev.to_status,
                        previous_officer_id=ev.previous_officer_id,
                        new_officer_id=ev.new_officer_id,
                        previous_deadline=ev.previous_deadline,
                        new_deadline=ev.new_deadline,
                        assignment_pending=bool(ev.assignment_pending),
                        reason=redact_sensitive_text(should_mask, ev.reason),
                        actor_type=ev.actor_type,
                        actor_id=ev.actor_id,
                        is_simulated=bool(ev.is_simulated),
                        created_at=ev.created_at,
                    )
                    for ev in esc_events_by_gid[grievance.grievance_id]
                ],
                status_history=[
                    StatusHistoryOut(
                        id=r.id,
                        from_status=r.from_status,
                        to_status=r.to_status,
                        actor_type=r.actor_type,
                        actor_id=r.actor_id,
                        note=redact_sensitive_text(should_mask, r.note),
                        created_at=r.created_at,
                    )
                    for r in history_by_gid[grievance.grievance_id]
                ],
                notifications=[
                    serialize_notification(n, public_reference=grievance.public_reference)
                    for n in notifs_by_gid[grievance.grievance_id]
                ],
                precedents=precedents_map.get(grievance.grievance_id, []),
                duplicate_candidates=duplicates_map.get(grievance.grievance_id, []),
                sla_prediction=sla_map.get(grievance.grievance_id),
            )
        )
    return serialized


def _serialize_grievance(
    db: Session,
    grievance: Grievance,
    actor: ActorContext | None,
    *,
    model_path: str | None = None,
) -> GrievanceDetailOut:
    """Serialize a single grievance while enforcing identity_hiding redaction rules."""
    return _serialize_grievances_batch(db, [grievance], actor, model_path=model_path)[0]


def _resolve_runtime_settings(request: Request) -> Settings:
    app_settings = getattr(request.app.state, "settings", None)
    return app_settings if isinstance(app_settings, Settings) else settings


@router.get("/health")
def health_check(request: Request, db: Session = Depends(get_db)) -> JSONResponse:
    """Verify API liveness and active database dialect connectivity safely."""
    active_settings = _resolve_runtime_settings(request)
    dialect = db.bind.dialect.name if getattr(db, "bind", None) is not None else "unknown"
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "unavailable",
                "health_state": "unavailable",
                "database": "unavailable",
                "database_dialect": dialect,
                "postgres_configured": active_settings.is_postgres_configured(),
                "auth_mode": "production" if active_settings.is_production() else "development",
            },
        )
    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content={
            "status": "ok",
            "health_state": "operational",
            "database_dialect": dialect,
            "postgres_configured": active_settings.is_postgres_configured(),
            "auth_mode": "production" if active_settings.is_production() else "development",
        },
    )


@router.get("/health/ready")
def readiness_check(
    request: Request,
    strict: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> JSONResponse:
    """Deep readiness probe checking DB, master tables, checkpointer, ML artifact, and RAG store.

    Never exposes connection URIs, credentials, or internal stack traces.
    """
    active_settings = _resolve_runtime_settings(request)
    db_ok = False
    dialect = "unknown"
    categories_count = 0
    departments_count = 0

    try:
        db.execute(text("SELECT 1"))
        dialect = db.bind.dialect.name if db.bind is not None else "unknown"
        db_ok = True
        categories_count = int(db.scalar(select(func.count()).select_from(CategoryMaster)) or 0)
        departments_count = int(db.scalar(select(func.count()).select_from(Department)) or 0)
    except Exception:
        db_ok = False

    master_data_ok = db_ok and categories_count > 0 and departments_count > 0

    checkpoint_mgr = getattr(request.app.state, "checkpoint_manager", None)
    checkpointer_status = "ready"
    checkpointer_ok = True
    try:
        if checkpoint_mgr is None:
            checkpointer_ok = False
            checkpointer_status = "not_initialized"
        elif active_settings.is_postgres_configured() and hasattr(checkpoint_mgr, "verify_postgres_schema"):
            table_map = checkpoint_mgr.verify_postgres_schema()
            checkpointer_ok = all(table_map.values())
            checkpointer_status = "ready" if checkpointer_ok else "missing_checkpoint_tables"
    except Exception:
        checkpointer_ok = False
        checkpointer_status = "unavailable"

    sla_info = check_sla_model_readiness(active_settings.sla_model_path)
    rag_info = check_rag_store_readiness(active_settings.chroma_persist_directory)
    scheduler = getattr(request.app.state, "sla_scheduler", None)
    local_status = scheduler.get_status() if scheduler is not None and hasattr(scheduler, "get_status") else {}
    lease_snapshot = (
        read_scheduler_lease_snapshot(
            db,
            lease_name=active_settings.sla_scheduler_lease_name,
            local_owner_id=getattr(scheduler, "owner_id", None),
        )
        if db_ok
        else None
    )
    if not active_settings.sla_sweep_enabled:
        ownership_status = "disabled"
    elif lease_snapshot is not None:
        ownership_status = str(lease_snapshot["ownership_status"])
    elif local_status.get("schema_pending") or db_ok:
        ownership_status = "schema_pending"
    elif local_status.get("is_leader"):
        ownership_status = "leader"
    else:
        ownership_status = "unowned"

    scheduler_schema_pending = bool(
        active_settings.sla_sweep_enabled and ownership_status == "schema_pending"
    )
    scheduler_monitoring_active = bool(
        active_settings.sla_sweep_enabled
        and not scheduler_schema_pending
        and ownership_status in {"leader", "standby", "unowned"}
    )

    scheduler_info = {
        "enabled": active_settings.sla_sweep_enabled,
        "ownership_status": ownership_status,
        "monitoring_active": scheduler_monitoring_active,
        "schema_pending": scheduler_schema_pending,
        "is_leader": bool(
            lease_snapshot["is_leader"] if lease_snapshot is not None else local_status.get("is_leader", False)
        ),
        "has_valid_lease": bool(lease_snapshot["has_valid_lease"]) if lease_snapshot is not None else False,
        "fencing_token": (
            lease_snapshot["fencing_token"]
            if lease_snapshot is not None
            else local_status.get("fencing_token")
        ),
        "lease_expires_at": (
            lease_snapshot["lease_expires_at"]
            if lease_snapshot is not None
            else local_status.get("lease_expires_at")
        ),
        "runs": int(getattr(scheduler, "run_count", 0)) if scheduler is not None else 0,
        "errors": int(local_status.get("errors", getattr(scheduler, "error_count", 0))) if scheduler is not None else 0,
        "total_errors": int(getattr(scheduler, "error_count", 0)) if scheduler is not None else 0,
        "fencing_losses": int(getattr(scheduler, "fencing_loss_count", 0)) if scheduler is not None else 0,
        "active_fencing_loss": bool(getattr(scheduler, "active_fencing_loss", False)) if scheduler is not None else False,
        "skipped_not_leader": (
            int(getattr(scheduler, "skipped_not_leader_count", 0)) if scheduler is not None else 0
        ),
        "last_successful_sweep_at": (
            (lease_snapshot["last_successful_sweep_at"] if lease_snapshot is not None else None)
            or local_status.get("last_successful_sweep_at")
        ),
        "last_failed_sweep_at": (
            (lease_snapshot["last_failed_sweep_at"] if lease_snapshot is not None else None)
            or local_status.get("last_failed_sweep_at")
        ),
        "last_execution_duration_ms": (
            lease_snapshot["last_execution_duration_ms"]
            if lease_snapshot is not None and lease_snapshot["last_execution_duration_ms"] is not None
            else local_status.get("last_execution_duration_ms")
        ),
        "last_processed_count": (
            lease_snapshot["last_processed_count"]
            if lease_snapshot is not None and lease_snapshot["last_processed_count"] is not None
            else local_status.get("last_processed_count")
        ),
        "last_error_summary": (
            (lease_snapshot["last_error_summary"] if lease_snapshot is not None else None)
            or local_status.get("last_error_summary")
        ),
    }

    core_ready = (
        db_ok
        and master_data_ok
        and (checkpointer_ok if active_settings.is_production() or active_settings.is_postgres_configured() else True)
    )
    strict_ready = (
        core_ready
        and sla_info["status"] == "ready"
        and rag_info["status"] == "ready"
        and not scheduler_schema_pending
    )
    is_ready = strict_ready if strict else core_ready

    limiter = getattr(request.app.state, "rate_limiter", None)
    limiter_metrics = (
        limiter.get_metrics()
        if limiter is not None and hasattr(limiter, "get_metrics")
        else {"backend": active_settings.rate_limit_backend}
    )
    perf_lock = getattr(request.app.state, "perf_lock", None)
    perf_state = getattr(request.app.state, "perf_metrics", None)
    if perf_lock is not None and isinstance(perf_state, dict):
        with perf_lock:
            query_metrics = dict(perf_state)
    else:
        query_metrics = {}

    db_pool_info: dict[str, int] | None = None
    runtime_engine = getattr(request.app.state, "db_engine", None)
    if runtime_engine is None and getattr(db, "bind", None) is not None:
        runtime_engine = db.bind
    raw_pool = getattr(runtime_engine, "pool", None)
    if raw_pool is not None and hasattr(raw_pool, "checkedout") and hasattr(raw_pool, "size"):
        try:
            db_pool_info = {
                "size": int(raw_pool.size()),
                "checkedout": int(raw_pool.checkedout()),
                "checkedin": int(raw_pool.checkedin()),
                "overflow": int(raw_pool.overflow()),
            }
        except Exception:
            db_pool_info = None

    ai_telemetry = get_ai_telemetry_snapshot()
    gemini_configured = bool(active_settings.gemini_api_key.strip())
    cache_metrics = get_cache_metrics()

    degraded_reasons: list[str] = []
    if sla_info["status"] != "ready":
        degraded_reasons.append("sla_model")
    if rag_info["status"] != "ready":
        degraded_reasons.append("rag_vector_store")
    if active_settings.rate_limit_enabled and int(
        limiter_metrics.get("consecutive_db_errors", limiter_metrics.get("db_errors", 0))
    ) > 0:
        degraded_reasons.append("rate_limiter_db")
    if scheduler_schema_pending and (strict or active_settings.is_production()):
        degraded_reasons.append("sla_scheduler_schema_pending")
    if int(scheduler_info.get("errors", 0)) > 0 or bool(scheduler_info.get("active_fencing_loss", False)):
        degraded_reasons.append("sla_scheduler")
    if (
        db_pool_info is not None
        and int(query_metrics.get("pool_timeouts", 0)) > 0
        and int(db_pool_info.get("checkedout", 0))
        >= (int(db_pool_info.get("size", 0)) + max(0, int(db_pool_info.get("overflow", 0))))
    ):
        degraded_reasons.append("database_pool_contention")

    if not is_ready:
        health_state = "unavailable"
    elif degraded_reasons:
        health_state = "degraded"
    else:
        health_state = "operational"

    db_check_payload: dict[str, object] = {
        "status": "ready" if db_ok else "unavailable",
        "dialect": dialect,
        "postgres_configured": active_settings.is_postgres_configured(),
    }
    if db_pool_info is not None:
        db_check_payload["pool"] = db_pool_info

    payload = {
        "status": "ready" if is_ready else "not_ready",
        "health_state": health_state,
        "degraded_components": degraded_reasons,
        "auth_mode": "production" if active_settings.is_production() else "development",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "checks": {
            "database": db_check_payload,
            "master_data": {
                "status": "ready" if master_data_ok else "unavailable",
                "categories_count": categories_count,
                "departments_count": departments_count,
            },
            "checkpointer": {
                "status": checkpointer_status,
                "persistent_postgres": bool(
                    checkpoint_mgr is not None and getattr(checkpoint_mgr, "is_postgres", False)
                ),
            },
            "sla_model": sla_info,
            "rag_vector_store": rag_info,
            "sla_scheduler": scheduler_info,
            "ai_services": {
                "status": "ready" if gemini_configured else "fallback_only",
                "gemini_configured": gemini_configured,
                "telemetry": ai_telemetry,
            },
            "performance": {
                "cache": cache_metrics,
                "rate_limiter": limiter_metrics,
                "queries": query_metrics,
            },
        },
    }
    return JSONResponse(
        status_code=status.HTTP_200_OK if is_ready else status.HTTP_503_SERVICE_UNAVAILABLE,
        content=payload,
    )


@router.post("/auth/token", response_model=TokenResponse)
def issue_dev_token(payload: TokenRequest, request: Request) -> TokenResponse:
    """Issue signed RBAC tokens for local development/testing; disabled in production."""
    active_settings = _resolve_runtime_settings(request)
    if active_settings.is_production() or settings.is_production():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Development token issuance is disabled in production.",
        )
    token = create_access_token(
        actor_type=payload.actor_type,
        actor_id=payload.actor_id,
        department_id=payload.department_id,
        session_id=payload.session_id,
        auth_secret=active_settings.resolved_auth_secret(),
    )
    return TokenResponse(
        access_token=token,
        actor_type=payload.actor_type,
        actor_id=payload.actor_id,
        department_id=payload.department_id,
        session_id=payload.session_id,
    )


@router.post("/auth/citizen-session", response_model=TokenResponse)
def issue_citizen_session_token(
    request: Request,
    _payload: CitizenSessionRequest | None = None,
) -> TokenResponse:
    """Issue a server-signed anonymous CITIZEN session token safe for production use."""
    active_settings = _resolve_runtime_settings(request)
    citizen_ctx = create_citizen_session_context()
    token = create_access_token(
        actor_type=citizen_ctx.actor_type,
        actor_id=citizen_ctx.actor_id,
        session_id=citizen_ctx.session_id,
        auth_secret=active_settings.resolved_auth_secret(),
    )
    return TokenResponse(
        access_token=token,
        actor_type=citizen_ctx.actor_type,
        actor_id=citizen_ctx.actor_id,
        session_id=citizen_ctx.session_id,
        auth_kind="anonymous",
    )


@router.post("/auth/register", response_model=CitizenRegisterResponse, status_code=status.HTTP_201_CREATED)
def register_citizen(
    payload: CitizenRegisterRequest,
    db: Session = Depends(get_db),
) -> CitizenRegisterResponse:
    """Create a CITIZEN-only registered account in citizen_accounts with truthful pending verification."""
    try:
        account = register_citizen_account(
            db,
            full_name=payload.full_name,
            email=payload.email,
            mobile_number=payload.mobile_number,
            password=payload.password,
            preferred_language=payload.preferred_language,
        )
    except HTTPException as exc:
        db.rollback()
        write_audit_event(
            db,
            actor_type="CITIZEN",
            actor_id="anonymous_registration_attempt",
            action="CITIZEN_REGISTRATION_REJECTED",
            entity_type="citizen_account",
            entity_id="redacted",
            reasoning_summary=f"Citizen registration rejected (status={exc.status_code}).",
            policy_rule="CITIZEN_SELF_REGISTRATION_UNIQUE_EMAIL",
            result="DENIED",
        )
        db.commit()
        raise exc

    write_audit_event(
        db,
        actor_type="CITIZEN",
        actor_id=account.actor_id,
        action="CITIZEN_REGISTRATION_CREATED",
        entity_type="citizen_account",
        entity_id=account.account_id,
        reasoning_summary=(
            f"Citizen account created (language={account.preferred_language}, "
            f"verification_status={account.verification_status})."
        ),
        policy_rule="CITIZEN_ROLE_ONLY_TRUTHFUL_VERIFICATION",
        result="ALLOWED",
    )
    db.commit()

    return CitizenRegisterResponse(
        account_id=account.account_id,
        actor_id=account.actor_id,
        actor_type="CITIZEN",
        citizen_session_id=account.citizen_session_id,
        preferred_language=(
            account.preferred_language if account.preferred_language in {"en", "mr", "hi"} else "en"  # type: ignore[arg-type]
        ),
        is_active=account.is_active,
        is_verified=account.is_verified,
        verification_status="PENDING_VERIFICATION",
        verification_required=True,
        verification_provider="none",
        consent_accepted_at=account.consent_accepted_at or account.created_at,
        message=(
            "Citizen account registered in MASTERmind AI. Automated email/OTP verification "
            "is not configured yet, so account verification remains PENDING_VERIFICATION; "
            "you can sign in once verified or use Continue as Citizen immediately."
        ),
    )


@router.post("/auth/forgot-password", response_model=ForgotPasswordResponse)
def request_citizen_password_reset(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> ForgotPasswordResponse:
    """Issue a single-use hashed password-reset token for registered CITIZEN accounts only."""
    if payload.role_hint != "CITIZEN":
        write_audit_event(
            db,
            actor_type="CITIZEN",
            actor_id="staff_reset_blocked",
            action="STAFF_PASSWORD_RESET_BLOCKED",
            entity_type="staff_credential",
            entity_id="redacted",
            reasoning_summary="Staff credential reset rejected on self-service endpoint.",
            policy_rule="CITIZEN_ONLY_SELF_SERVICE_RESET",
            result="DENIED",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Staff credentials cannot be reset through citizen self-service. "
                "Contact your Nanded District IT Administrator."
            ),
        )

    active_settings = _resolve_runtime_settings(request)
    injected_provider = getattr(request.app.state, "password_reset_provider", None)
    provider = (
        injected_provider
        if injected_provider is not None
        else resolve_password_reset_provider(active_settings)
    )
    ttl_seconds = int(active_settings.password_reset_token_ttl_seconds)

    account, raw_token, _expires_at = create_citizen_password_reset_token(
        db,
        email=payload.email,
        ttl_seconds=ttl_seconds,
    )

    delivery_configured = bool(getattr(provider, "is_configured", False))
    provider_name: str = "smtp" if delivery_configured else "none"
    delivery_failed = False

    if account is not None and raw_token is not None and delivery_configured:
        try:
            attempt = provider.send_password_reset(
                recipient_email=account.email,
                reset_token=raw_token,
                expires_minutes=max(1, ttl_seconds // 60),
                language_hint=payload.language_hint or account.preferred_language,
            )
            provider_name = "smtp" if attempt.provider_name == "smtp" else "none"
        except Exception:
            delivery_failed = True

    write_audit_event(
        db,
        actor_type="CITIZEN",
        actor_id=account.actor_id if account is not None else "anonymous_reset_request",
        action="CITIZEN_PASSWORD_RESET_REQUESTED",
        entity_type="citizen_password_reset_token",
        entity_id=account.account_id if account is not None else "redacted",
        reasoning_summary=(
            f"Password reset requested (provider={provider_name}, "
            f"delivery_configured={delivery_configured}, delivery_failed={delivery_failed})."
        ),
        policy_rule="GENERIC_ANTI_ENUMERATION_RESET_RESPONSE",
        result="ALLOWED",
    )
    db.commit()

    # Identical generic response whether or not an account matched (no account enumeration or token leak)
    if delivery_configured:
        return ForgotPasswordResponse(
            accepted=True,
            delivery_configured=True,
            delivery_status="sent",
            provider="smtp",
            expires_in_seconds=ttl_seconds,
            message=(
                "If an active citizen account matches that email address, single-use password "
                "reset instructions have been dispatched to your email."
            ),
        )

    return ForgotPasswordResponse(
        accepted=True,
        delivery_configured=False,
        delivery_status="pending_external_provider",
        provider="none",
        expires_in_seconds=ttl_seconds,
        message=(
            "Password reset request recorded, but automated email/OTP delivery is pending external "
            "SMTP provider configuration. Contact portal support or continue as an anonymous citizen session."
        ),
    )


@router.post("/auth/reset-password", response_model=ResetPasswordResponse)
def reset_citizen_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
) -> ResetPasswordResponse:
    """Validate single-use hashed token, update citizen password transactionally, and consume token."""
    try:
        account = consume_citizen_password_reset_token(
            db,
            raw_token=payload.token,
            new_password=payload.new_password,
        )
    except HTTPException as exc:
        db.rollback()
        write_audit_event(
            db,
            actor_type="CITIZEN",
            actor_id="anonymous_reset_confirm",
            action="CITIZEN_PASSWORD_RESET_FAILED",
            entity_type="citizen_password_reset_token",
            entity_id="redacted",
            reasoning_summary=f"Password reset confirmation rejected (status={exc.status_code}).",
            policy_rule="SINGLE_USE_EXPIRING_TOKEN_HASH",
            result="DENIED",
        )
        db.commit()
        raise exc

    write_audit_event(
        db,
        actor_type="CITIZEN",
        actor_id=account.actor_id,
        action="CITIZEN_PASSWORD_RESET_COMPLETED",
        entity_type="citizen_account",
        entity_id=account.account_id,
        reasoning_summary="Citizen password updated via single-use token; citizen_session_id rotated.",
        policy_rule="SINGLE_USE_EXPIRING_TOKEN_HASH",
        result="ALLOWED",
    )
    db.commit()

    return ResetPasswordResponse(
        reset_completed=True,
        actor_type="CITIZEN",
        verification_required=not account.is_verified,
        message=(
            "Your citizen password has been updated. You can now sign in with your new password."
            if account.is_verified
            else (
                "Your citizen password has been updated. Account verification remains pending before "
                "password sign-in can succeed."
            )
        ),
    )


@router.post("/auth/citizen-login", response_model=TokenResponse)
def login_registered_citizen(
    payload: CitizenLoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Authenticate a registered citizen by email + password, strictly issuing CITIZEN role JWT."""
    active_settings = _resolve_runtime_settings(request)
    try:
        citizen_ctx, account = authenticate_citizen_account(
            db,
            email=payload.email,
            password=payload.password,
        )
    except HTTPException as exc:
        write_audit_event(
            db,
            actor_type="CITIZEN",
            actor_id="anonymous_login_attempt",
            action="CITIZEN_LOGIN_FAILED",
            entity_type="citizen_account",
            entity_id="redacted",
            reasoning_summary="Citizen credential verification failed or account inactive.",
            policy_rule="CITIZEN_AUTH_STRICT_GENERIC_ERROR",
            result="DENIED",
        )
        db.commit()
        raise exc

    account.last_login_at = datetime.now(timezone.utc)
    if payload.language_hint in {"en", "mr", "hi"} and account.preferred_language != payload.language_hint:
        account.preferred_language = payload.language_hint
        account.updated_at = datetime.now(timezone.utc)

    write_audit_event(
        db,
        actor_type="CITIZEN",
        actor_id=citizen_ctx.actor_id,
        action="CITIZEN_LOGIN_SUCCESS",
        entity_type="citizen_account",
        entity_id=account.account_id,
        reasoning_summary="Registered citizen authenticated successfully.",
        policy_rule="CITIZEN_ROLE_ONLY",
        result="ALLOWED",
    )
    db.commit()

    token = create_access_token(
        actor_type="CITIZEN",
        actor_id=citizen_ctx.actor_id,
        department_id=None,
        session_id=citizen_ctx.session_id,
        auth_secret=active_settings.resolved_auth_secret(),
    )
    pref_lang = account.preferred_language if account.preferred_language in {"en", "mr", "hi"} else "en"
    return TokenResponse(
        access_token=token,
        actor_type="CITIZEN",
        actor_id=citizen_ctx.actor_id,
        department_id=None,
        session_id=citizen_ctx.session_id,
        auth_kind="registered",
        preferred_language=pref_lang,  # type: ignore[arg-type]
    )


@router.post("/auth/login", response_model=TokenResponse)
def login_staff_user(
    payload: StaffLoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Authenticate OFFICER, SUPERVISOR, or HUMAN_REVIEWER using server-pinned credentials."""
    active_settings = _resolve_runtime_settings(request)
    try:
        staff_ctx = authenticate_staff_user(
            active_settings,
            username=payload.username,
            password=payload.password,
            role=payload.role,
            department_id=payload.department_id,
        )
        if staff_ctx.department_id is not None:
            dept_count = int(db.scalar(select(func.count()).select_from(Department)) or 0)
            if dept_count > 0:
                dept_exists = db.scalar(
                    select(Department.department_id).where(
                        Department.department_id == staff_ctx.department_id
                    )
                )
                if dept_exists is None:
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Invalid staff credentials.",
                    )
    except HTTPException as exc:
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            write_audit_event(
                db,
                actor_type=payload.role,
                actor_id="unverified_staff_attempt",
                action="STAFF_LOGIN_FAILED",
                entity_type="staff_auth",
                entity_id="redacted",
                reasoning_summary="Staff credential verification or department check failed.",
                policy_rule="STAFF_AUTH_STRICT_GENERIC_ERROR",
                result="DENIED",
            )
            db.commit()
        raise exc

    write_audit_event(
        db,
        actor_type=staff_ctx.actor_type,
        actor_id=staff_ctx.actor_id,
        action="STAFF_LOGIN_SUCCESS",
        entity_type="staff_auth",
        entity_id=staff_ctx.actor_id,
        reasoning_summary=(
            f"Staff authenticated cleanly for role {staff_ctx.actor_type}"
            + (f" scoped to {staff_ctx.department_id}." if staff_ctx.department_id else ".")
        ),
        policy_rule="STAFF_RBAC_PINNED",
        result="ALLOWED",
    )
    db.commit()

    token = create_access_token(
        actor_type=staff_ctx.actor_type,
        actor_id=staff_ctx.actor_id,
        department_id=staff_ctx.department_id,
        session_id=staff_ctx.session_id,
        auth_secret=active_settings.resolved_auth_secret(),
    )
    return TokenResponse(
        access_token=token,
        actor_type=staff_ctx.actor_type,
        actor_id=staff_ctx.actor_id,
        department_id=staff_ctx.department_id,
        session_id=staff_ctx.session_id,
        auth_kind="staff",
    )


@router.get("/auth/me", response_model=ActorIdentityOut)
def get_authenticated_actor_identity(
    actor: ActorContext = Depends(get_current_actor),
) -> ActorIdentityOut:
    """Return the verified non-secret identity of the bearer token caller."""
    return ActorIdentityOut(
        actor_type=actor.actor_type,
        actor_id=actor.actor_id,
        department_id=actor.department_id,
        session_id=actor.session_id,
    )


@router.get("/categories", response_model=list[CategoryOut])
def list_categories(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> list[CategoryOut]:
    active_settings = _resolve_runtime_settings(request)
    response.headers["Cache-Control"] = "public, max-age=60"
    return get_cached_categories(db, app_settings=active_settings)


@router.get("/departments", response_model=list[DepartmentOut])
def list_departments(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> list[DepartmentOut]:
    active_settings = _resolve_runtime_settings(request)
    response.headers["Cache-Control"] = "public, max-age=60"
    return get_cached_departments(db, app_settings=active_settings)


@router.get("/grievances/history", response_model=list[HistoricalGrievanceOut])
def list_historical_grievances(
    request: Request,
    category_id: str | None = None,
    department_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> list[HistoricalGrievanceOut]:
    active_settings = _resolve_runtime_settings(request)
    stmt = select(HistoricalGrievance)
    if actor.actor_type == "OFFICER":
        if active_settings.is_production() and not actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer account lacks an authorized department assignment.",
            )
        if actor.department_id:
            if department_id and department_id != actor.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Officers may only query historical cases in their department.",
                )
            stmt = stmt.where(HistoricalGrievance.department_id == actor.department_id)
    if category_id:
        stmt = stmt.where(HistoricalGrievance.category_id == category_id)
    if department_id and (actor.actor_type != "OFFICER" or not actor.department_id):
        stmt = stmt.where(HistoricalGrievance.department_id == department_id)
    rows = db.scalars(
        stmt.order_by(HistoricalGrievance.grievance_id.asc()).offset(offset).limit(limit)
    ).all()
    privileged_mask_view = actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}
    items: list[HistoricalGrievanceOut] = []
    for r in rows:
        out = HistoricalGrievanceOut.model_validate(r)
        if (r.identity_hiding or r.sensitive) and not privileged_mask_view:
            out.complaint_text = "Protected (Identity Masked)"
            out.broad_location_taluka = "Protected (Identity Masked)"
            out.broad_location_locality = "Protected (Identity Masked)"
            if out.resolution_text is not None:
                out.resolution_text = "Protected (Identity Masked)"
        items.append(out)
    return items


@router.post("/grievances", response_model=GrievanceDetailOut, status_code=status.HTTP_201_CREATED)
def create_grievance_endpoint(
    payload: CreateGrievanceRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorContext = Depends(require_roles("CITIZEN", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> GrievanceDetailOut:
    active_settings = _resolve_runtime_settings(request)
    grievance = create_confirmed_grievance(
        db,
        actor=actor,
        citizen_session_id=payload.citizen_session_id,
        original_text=payload.original_text,
        normalised_text=payload.normalised_text,
        language=payload.language,
        category_id=payload.category_id,
        broad_location_taluka=payload.broad_location_taluka,
        broad_location_locality=payload.broad_location_locality,
        urgency=payload.urgency,
        confidence=payload.confidence,
        citizen_confirmed=payload.citizen_confirmed,
        idempotency_key=idempotency_key,
        ai_summary=payload.ai_summary,
        agent_name=payload.agent_name,
        model_version=payload.model_version,
    )
    try:
        sla_res = predict_sla_breach(db, grievance=grievance, model_path=active_settings.sla_model_path)
        persist_sla_prediction_and_escalation(db, grievance=grievance, prediction=sla_res, commit_audit=True)
    except Exception:
        db.rollback()
    return _serialize_grievance(db, grievance, actor, model_path=active_settings.sla_model_path)


@router.get("/grievances", response_model=list[GrievanceDetailOut])
def list_grievances(
    request: Request,
    response: Response,
    status_filter: str | None = Query(default=None, alias="status"),
    department_id: str | None = None,
    urgency: str | None = None,
    q: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> list[GrievanceDetailOut]:
    active_settings = _resolve_runtime_settings(request)
    stmt = select(Grievance)
    if actor.actor_type == "OFFICER":
        if active_settings.is_production() and not actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer account lacks an authorized department assignment.",
            )
        if actor.department_id:
            if department_id and department_id != actor.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Officers may only list grievances in their department.",
                )
            stmt = stmt.where(Grievance.department_id == actor.department_id)
    if status_filter:
        stmt = stmt.where(Grievance.status == status_filter)
    if department_id and (actor.actor_type != "OFFICER" or not actor.department_id):
        stmt = stmt.where(Grievance.department_id == department_id)
    if urgency:
        stmt = stmt.where(Grievance.urgency == urgency)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        search_predicates = [
            Grievance.public_reference.ilike(pattern),
            Grievance.grievance_id.ilike(pattern),
        ]
        if actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}:
            search_predicates.append(Grievance.broad_location_taluka.ilike(pattern))
        stmt = stmt.where(or_(*search_predicates))

    fetched = list(
        db.scalars(
            stmt.order_by(Grievance.created_at.desc(), Grievance.grievance_id.desc())
            .offset(offset)
            .limit(limit + 1)
        ).all()
    )
    has_more = len(fetched) > limit
    rows = fetched[:limit]
    response.headers["X-Has-More"] = "true" if has_more else "false"
    response.headers["X-Limit"] = str(limit)
    response.headers["X-Offset"] = str(offset)
    return _serialize_grievances_batch(
        db,
        rows,
        actor,
        model_path=active_settings.sla_model_path,
    )


@router.get("/grievances/{id_or_ref}", response_model=GrievanceDetailOut)
def get_grievance(
    id_or_ref: str,
    request: Request,
    actor: ActorContext | None = Depends(get_optional_actor),
    db: Session = Depends(get_db),
) -> GrievanceDetailOut:
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to inspect grievance details.",
        )
    active_settings = _resolve_runtime_settings(request)
    grievance = get_grievance_by_id_or_ref(db, id_or_ref)
    if (
        actor.actor_type == "CITIZEN"
        and actor.session_id
        and grievance.citizen_session_id != actor.session_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Citizens may only view grievances belonging to their session.",
        )
    enforce_officer_department_scope(actor, grievance, active_settings=active_settings)
    return _serialize_grievance(db, grievance, actor, model_path=active_settings.sla_model_path)


@router.patch("/grievances/{id_or_ref}/assign", response_model=GrievanceDetailOut)
def assign_grievance(
    id_or_ref: str,
    payload: AssignGrievanceRequest,
    request: Request,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> GrievanceDetailOut:
    active_settings = _resolve_runtime_settings(request)
    grievance = assign_grievance_department(
        db,
        id_or_ref=id_or_ref,
        department_id=payload.department_id,
        assignee_id=payload.assignee_id,
        reason=payload.reason,
        actor=actor,
        agent_name=payload.agent_name,
        model_version=payload.model_version,
        confidence=payload.confidence,
        active_settings=active_settings,
        expected_version=payload.expected_version,
    )
    try:
        sla_res = predict_sla_breach(db, grievance=grievance, model_path=active_settings.sla_model_path)
        persist_sla_prediction_and_escalation(db, grievance=grievance, prediction=sla_res, commit_audit=True)
    except Exception as exc:
        db.rollback()
        logger.warning(
            "Post-assignment SLA persistence deferred for grievance_id=%s (%s); assignment preserved.",
            grievance.grievance_id,
            type(exc).__name__,
        )
        try:
            write_audit_event(
                db,
                actor_type="AI_SYSTEM",
                actor_id="sla_prediction_agent",
                agent_name="sla_prediction_agent",
                model_version="post-assignment-reconciliation-v1",
                action="SLA_PREDICTION_DEFERRED",
                entity_type="grievance",
                entity_id=grievance.grievance_id,
                reasoning_summary=(
                    f"Post-assignment SLA persistence rolled back safely ({type(exc).__name__}); "
                    "reconciliation scheduled on next SLA sweep."
                ),
                policy_rule="POST_ASSIGNMENT_SLA_RECONCILIATION",
                input_ref=grievance.public_reference,
                output_ref=grievance.department_id,
                result="DEGRADED",
            )
            db.commit()
        except Exception:
            db.rollback()
    return _serialize_grievance(db, grievance, actor, model_path=active_settings.sla_model_path)


@router.patch("/grievances/{id_or_ref}/status", response_model=GrievanceDetailOut)
def patch_grievance_status(
    id_or_ref: str,
    payload: UpdateStatusRequest,
    request: Request,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> GrievanceDetailOut:
    active_settings = _resolve_runtime_settings(request)
    grievance = update_grievance_status(
        db,
        id_or_ref=id_or_ref,
        new_status=payload.status,
        reason=payload.reason,
        actor=actor,
        agent_name=payload.agent_name,
        model_version=payload.model_version,
        confidence=payload.confidence,
        active_settings=active_settings,
        expected_version=payload.expected_version,
    )
    return _serialize_grievance(db, grievance, actor, model_path=active_settings.sla_model_path)


@router.post("/incidents/link", response_model=IncidentOut)
def link_incident_endpoint(
    payload: LinkIncidentRequest,
    request: Request,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> IncidentOut:
    active_settings = _resolve_runtime_settings(request)
    incident = link_grievances_to_incident(
        db,
        primary_id_or_ref=payload.primary_id_or_ref,
        duplicate_id_or_ref=payload.duplicate_id_or_ref,
        similarity_score=payload.similarity_score,
        explanation=payload.explanation,
        actor=actor,
        active_settings=active_settings,
    )
    linked_rows = list(
        db.scalars(select(Grievance).where(Grievance.root_incident_id == incident.incident_id)).all()
    )
    linked_refs = [g.public_reference for g in linked_rows]
    privileged_mask_view = actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}
    has_protected = any(g.identity_hiding for g in linked_rows)
    should_mask = has_protected and not privileged_mask_view
    return IncidentOut(
        incident_id=incident.incident_id,
        incident_title=redact_sensitive_text(should_mask, incident.incident_title),
        broad_location_taluka=redact_sensitive_text(should_mask, incident.broad_location_taluka),
        broad_location_locality=redact_sensitive_text(should_mask, incident.broad_location_locality),
        status=incident.status,
        first_seen_at=incident.first_seen_at,
        last_seen_at=incident.last_seen_at,
        linked_references=linked_refs,
    )


@router.get("/incidents/{incident_id}", response_model=IncidentOut)
def get_incident(
    incident_id: str,
    request: Request,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> IncidentOut:
    active_settings = _resolve_runtime_settings(request)
    incident = db.get(Incident, incident_id)
    if incident is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    linked_rows = list(
        db.scalars(select(Grievance).where(Grievance.root_incident_id == incident.incident_id)).all()
    )
    if actor.actor_type == "OFFICER":
        if active_settings.is_production() and not actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer account lacks an authorized department assignment.",
            )
        if actor.department_id and not any(g.department_id == actor.department_id for g in linked_rows):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Incident does not belong to officer's authorized department.",
            )
    linked_refs = [g.public_reference for g in linked_rows]
    privileged_mask_view = actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}
    has_protected = any(g.identity_hiding for g in linked_rows)
    should_mask = has_protected and not privileged_mask_view
    return IncidentOut(
        incident_id=incident.incident_id,
        incident_title=redact_sensitive_text(should_mask, incident.incident_title),
        broad_location_taluka=redact_sensitive_text(should_mask, incident.broad_location_taluka),
        broad_location_locality=redact_sensitive_text(should_mask, incident.broad_location_locality),
        status=incident.status,
        first_seen_at=incident.first_seen_at,
        last_seen_at=incident.last_seen_at,
        linked_references=linked_refs,
    )


@router.get("/reviews", response_model=list[HumanReviewOut])
def list_human_reviews(
    response: Response,
    decision: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _actor: ActorContext = Depends(require_roles("HUMAN_REVIEWER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> list[HumanReviewOut]:
    stmt = select(HumanReview)
    if decision:
        stmt = stmt.where(HumanReview.decision == decision)
    fetched = list(
        db.scalars(
            stmt.order_by(HumanReview.created_at.desc(), HumanReview.review_id.desc())
            .offset(offset)
            .limit(limit + 1)
        ).all()
    )
    has_more = len(fetched) > limit
    rows = fetched[:limit]
    response.headers["X-Has-More"] = "true" if has_more else "false"
    response.headers["X-Limit"] = str(limit)
    response.headers["X-Offset"] = str(offset)
    if not rows:
        return []
    gids = {row.grievance_id for row in rows}
    grievance_map: dict[str, Grievance] = {
        g.grievance_id: g
        for g in db.scalars(select(Grievance).where(Grievance.grievance_id.in_(gids))).all()
    }
    result: list[HumanReviewOut] = []
    for row in rows:
        g = grievance_map.get(row.grievance_id)
        if g is None:
            continue
        result.append(
            HumanReviewOut(
                review_id=row.review_id,
                grievance_id=row.grievance_id,
                public_reference=g.public_reference,
                reason_codes=json.loads(row.reason_codes_json),
                sensitive=g.sensitive,
                identity_hiding=g.identity_hiding,
                auto_close_blocked=g.sensitive,
                masked_complainant_label=(
                    "Identity Masked (Policy Protected)" if g.identity_hiding else g.citizen_session_id
                ),
                decision=row.decision,
                reviewer_id=row.reviewer_id,
                reason=row.reason,
                reviewed_at=row.reviewed_at,
                created_at=row.created_at,
            )
        )
    return result


@router.post("/reviews/{review_id}/decision", response_model=HumanReviewOut)
def submit_human_review_decision(
    review_id: str,
    payload: HumanReviewDecisionRequest,
    actor: ActorContext = Depends(require_roles("HUMAN_REVIEWER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> HumanReviewOut:
    review, g = record_human_review_decision_tx(
        db,
        review_id=review_id,
        decision=payload.decision,
        reason=payload.reason,
        actor=actor,
        expected_version=payload.expected_version,
    )
    return HumanReviewOut(
        review_id=review.review_id,
        grievance_id=review.grievance_id,
        public_reference=g.public_reference,
        reason_codes=json.loads(review.reason_codes_json),
        sensitive=g.sensitive,
        identity_hiding=g.identity_hiding,
        auto_close_blocked=g.sensitive,
        masked_complainant_label=(
            "Identity Masked (Policy Protected)" if g.identity_hiding else g.citizen_session_id
        ),
        decision=review.decision,
        reviewer_id=review.reviewer_id,
        reason=review.reason,
        reviewed_at=review.reviewed_at,
        created_at=review.created_at,
    )


def _fetch_audit_events(
    db: Session,
    *,
    actor: ActorContext,
    active_settings: Settings,
    entity_id: str | None = None,
    actor_type: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[AuditEventOut]:
    stmt = select(AuditEvent)
    if actor.actor_type == "OFFICER":
        if active_settings.is_production() and not actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer account lacks an authorized department assignment.",
            )
        allowed_grievance_stmt = select(Grievance.grievance_id).where(
            Grievance.sensitive.is_(False),
            Grievance.identity_hiding.is_(False),
        )
        if actor.department_id:
            allowed_grievance_stmt = allowed_grievance_stmt.where(
                Grievance.department_id == actor.department_id
            )

        if entity_id:
            target = db.scalar(
                select(Grievance).where(
                    (Grievance.grievance_id == entity_id)
                    | (Grievance.public_reference == entity_id)
                )
            )
            if target is None:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="AUDIT_SCOPE_FORBIDDEN: Officers may only query audit events for authorized non-sensitive grievances.",
                )
            if target.sensitive or target.identity_hiding:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="AUDIT_SCOPE_FORBIDDEN: Sensitive grievance audit logs require HUMAN_REVIEWER or SUPERVISOR authorization.",
                )
            if actor.department_id and target.department_id != actor.department_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Grievance belongs to another department.",
                )
            stmt = stmt.where(
                AuditEvent.entity_type == "grievance",
                AuditEvent.entity_id == target.grievance_id,
            )
        else:
            stmt = stmt.where(
                AuditEvent.entity_type == "grievance",
                AuditEvent.entity_id.in_(allowed_grievance_stmt),
            )
    elif entity_id:
        stmt = stmt.where(AuditEvent.entity_id == entity_id)

    if actor_type:
        stmt = stmt.where(AuditEvent.actor_type == actor_type)
    rows = db.scalars(stmt.order_by(AuditEvent.timestamp.desc()).offset(offset).limit(limit)).all()
    return [AuditEventOut.model_validate(r) for r in rows]


@router.get("/audit", response_model=list[AuditEventOut])
def query_audit(
    request: Request,
    entity_id: str | None = None,
    actor_type: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER")),
    db: Session = Depends(get_db),
) -> list[AuditEventOut]:
    active_settings = _resolve_runtime_settings(request)
    return _fetch_audit_events(
        db,
        actor=actor,
        active_settings=active_settings,
        entity_id=entity_id,
        actor_type=actor_type,
        limit=limit,
        offset=offset,
    )


@router.get("/audit-logs", response_model=list[AuditEventOut])
def query_audit_logs(
    request: Request,
    entity_id: str | None = None,
    actor_type: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR", "HUMAN_REVIEWER")),
    db: Session = Depends(get_db),
) -> list[AuditEventOut]:
    active_settings = _resolve_runtime_settings(request)
    return _fetch_audit_events(
        db,
        actor=actor,
        active_settings=active_settings,
        entity_id=entity_id,
        actor_type=actor_type,
        limit=limit,
        offset=offset,
    )


@router.get("/dashboard/sla-risk", response_model=SupervisorDashboardOut)
def get_supervisor_sla_dashboard(
    request: Request,
    response: Response,
    department_id: str | None = None,
    risk_band: str | None = None,
    escalation_limit: int = Query(default=50, ge=1, le=200),
    escalation_offset: int = Query(default=0, ge=0),
    incident_limit: int = Query(default=50, ge=1, le=200),
    incident_offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("SUPERVISOR", "OFFICER", "HUMAN_REVIEWER")),
    db: Session = Depends(get_db),
) -> SupervisorDashboardOut:
    """Compute department workloads, paginated SLA escalations, and incident clusters cleanly."""
    active_settings = _resolve_runtime_settings(request)
    if actor.actor_type == "OFFICER" and active_settings.is_production() and not actor.department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="OFFICER_DEPARTMENT_SCOPE_REQUIRED: Officer account lacks an authorized department assignment.",
        )

    effective_dept_id = department_id
    if actor.actor_type == "OFFICER" and actor.department_id:
        if department_id and department_id != actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Officers may only query SLA dashboard metrics for their department.",
            )
        effective_dept_id = actor.department_id

    now = datetime.now(timezone.utc)
    cached_depts = get_cached_department_map(db, app_settings=active_settings)
    scoped_depts = [
        d
        for d in sorted(cached_depts.values(), key=lambda x: x.department_id)
        if not effective_dept_id or d.department_id == effective_dept_id
    ]
    dept_name_map = {d.department_id: d.department_name for d in cached_depts.values()}
    workloads_map: dict[str, DepartmentWorkloadOut] = {
        d.department_id: DepartmentWorkloadOut(
            department_id=d.department_id,
            department_name=d.department_name,
            open_cases=0,
            at_risk_cases=0,
            overdue_cases=0,
            human_review_cases=0,
        )
        for d in scoped_depts
    }

    # Selective column load on OPEN grievances only (avoids loading text blobs or resolved history)
    open_stmt = select(
        Grievance.grievance_id,
        Grievance.public_reference,
        Grievance.department_id,
        Grievance.status,
        Grievance.urgency,
        Grievance.due_at,
        Grievance.created_at,
        Grievance.identity_hiding,
        Grievance.root_incident_id,
        Grievance.sensitive,
        Grievance.category_id,
        Grievance.broad_location_taluka,
    ).where(Grievance.status.notin_(["RESOLVED", "CLOSED"]))
    if effective_dept_id:
        open_stmt = open_stmt.where(Grievance.department_id == effective_dept_id)
    open_rows = db.execute(open_stmt.order_by(Grievance.created_at.desc(), Grievance.grievance_id.desc())).all()

    open_gids = [r[0] for r in open_rows]
    persisted_preds: dict[str, SlaPrediction] = {}
    persisted_escs: dict[str, Escalation] = {}
    if open_gids:
        for p in db.scalars(
            select(SlaPrediction)
            .where(SlaPrediction.grievance_id.in_(open_gids))
            .order_by(SlaPrediction.created_at.asc())
        ).all():
            persisted_preds[p.grievance_id] = p
        for e in db.scalars(
            select(Escalation)
            .where(Escalation.grievance_id.in_(open_gids))
            .order_by(Escalation.created_at.asc())
        ).all():
            persisted_escs[e.grievance_id] = e

    privileged_mask_view = actor.actor_type in {"HUMAN_REVIEWER", "SUPERVISOR"}
    all_escalations: list[EscalationAlertOut] = []
    missing_pred_gids: set[str] = set()

    for row in open_rows:
        (
            gid,
            pub_ref,
            row_dept_id,
            row_status,
            row_urgency,
            row_due_at,
            row_created_at,
            row_identity_hiding,
            _row_root_inc,
            _row_sens,
            _row_cat,
            _row_taluka,
        ) = row
        dept_key = row_dept_id or "UNASSIGNED"
        if dept_key not in workloads_map:
            workloads_map[dept_key] = DepartmentWorkloadOut(
                department_id=dept_key,
                department_name="Pending Human Review",
                open_cases=0,
                at_risk_cases=0,
                overdue_cases=0,
                human_review_cases=0,
            )
        stat = workloads_map[dept_key]
        stat.open_cases += 1
        if row_status == "HUMAN_REVIEW":
            stat.human_review_cases += 1

        pred = persisted_preds.get(gid)
        esc = persisted_escs.get(gid)
        remaining_hours: float | None = None
        due: datetime | None = None
        if row_due_at is not None:
            due = row_due_at.replace(tzinfo=timezone.utc) if row_due_at.tzinfo is None else row_due_at
            remaining_hours = round((due - now).total_seconds() / 3600.0, 1)

        if remaining_hours is not None and remaining_hours < 0:
            stat.overdue_cases += 1
            stat.at_risk_cases += 1
        elif (
            (remaining_hours is not None and remaining_hours <= 24.0)
            or row_urgency == "high"
            or (pred is not None and pred.risk_band in ("HIGH", "CRITICAL"))
            or esc is not None
        ):
            stat.at_risk_cases += 1

        should_alert = esc is not None or (remaining_hours is not None and remaining_hours <= 24.0)
        if should_alert:
            esc_id = esc.escalation_id if esc is not None else f"ESC-{pub_ref}"
            if pred is None:
                missing_pred_gids.add(gid)
            all_escalations.append(
                EscalationAlertOut(
                    escalation_id=esc_id,
                    grievance_id=gid,
                    public_reference=pub_ref,
                    department_name=dept_name_map.get(dept_key, "Pending Human Review"),
                    risk_band=esc.risk_band if esc is not None else (pred.risk_band if pred is not None else "HIGH"),
                    predicted_risk=round(float(pred.predicted_risk), 4) if pred is not None else 0.75,
                    remaining_hours=remaining_hours if remaining_hours is not None else 0.0,
                    due_at=due,
                    drivers=(
                        ["Protected (Identity Masked)"]
                        if row_identity_hiding and not privileged_mask_view
                        else (
                            [str(x) for x in json.loads(pred.drivers_json)]
                            if pred is not None and pred.drivers_json
                            else (
                                ([f"Remaining time: {remaining_hours:.1f} hrs"] if remaining_hours is not None else [])
                                + [f"Urgency: {row_urgency}", f"Status: {row_status}"]
                            )
                        )
                    ),
                    recommended_action=(
                        "Authorized Human Review & proactive escalation prior to SLA breach."
                        if row_status == "HUMAN_REVIEW"
                        else "Prioritize department review before SLA deadline."
                    ),
                    created_at=esc.created_at if esc is not None else row_created_at,
                    acknowledged=bool(esc.acknowledged) if esc is not None else False,
                )
            )

    if risk_band:
        norm_band = risk_band.strip().upper()
        all_escalations = [e for e in all_escalations if e.risk_band.upper() == norm_band]

    total_escalations = len(all_escalations)
    escalations = all_escalations[escalation_offset : escalation_offset + escalation_limit]
    has_more_escalations = (escalation_offset + escalation_limit) < total_escalations

    # Enrich ONLY the paginated escalations missing persisted SlaPrediction & check ack audit events cleanly
    paginated_missing = [e.grievance_id for e in escalations if e.grievance_id in missing_pred_gids]
    if paginated_missing:
        missing_g_map = {
            g.grievance_id: g
            for g in db.scalars(select(Grievance).where(Grievance.grievance_id.in_(paginated_missing))).all()
        }
        for alert in escalations:
            g_obj = missing_g_map.get(alert.grievance_id)
            if g_obj is not None:
                live_pred = predict_sla_breach(db, grievance=g_obj, model_path=active_settings.sla_model_path)
                alert.predicted_risk = live_pred.breach_probability
                if alert.grievance_id not in persisted_escs:
                    alert.risk_band = live_pred.risk_level
                if not g_obj.identity_hiding or privileged_mask_view:
                    alert.drivers = list(live_pred.risk_factors)

    paginated_esc_ids = [e.escalation_id for e in escalations]
    if paginated_esc_ids:
        ack_ids = set(
            db.scalars(
                select(AuditEvent.entity_id).where(
                    AuditEvent.action == "SUPERVISOR_ACK_ESCALATION",
                    AuditEvent.entity_id.in_(paginated_esc_ids),
                )
            ).all()
        )
        for alert in escalations:
            if alert.escalation_id in ack_ids:
                alert.acknowledged = True

    # Paginated Incident clusters queried cleanly from PostgreSQL
    inc_stmt = select(Incident)
    if effective_dept_id:
        dept_inc_subq = (
            select(Grievance.root_incident_id)
            .where(
                Grievance.department_id == effective_dept_id,
                Grievance.root_incident_id.is_not(None),
            )
            .distinct()
        )
        inc_stmt = inc_stmt.where(Incident.incident_id.in_(dept_inc_subq))

    fetched_incidents = list(
        db.scalars(
            inc_stmt.order_by(Incident.last_seen_at.desc(), Incident.incident_id.desc())
            .offset(incident_offset)
            .limit(incident_limit + 1)
        ).all()
    )
    has_more_incidents = len(fetched_incidents) > incident_limit
    incidents = fetched_incidents[:incident_limit]

    refs_by_incident: dict[str, list[str]] = {}
    protected_incidents: set[str] = set()
    if incidents:
        inc_ids = [inc.incident_id for inc in incidents]
        inc_link_stmt = select(
            Grievance.root_incident_id,
            Grievance.public_reference,
            Grievance.identity_hiding,
        ).where(Grievance.root_incident_id.in_(inc_ids))
        if effective_dept_id:
            inc_link_stmt = inc_link_stmt.where(Grievance.department_id == effective_dept_id)
        for r_inc_id, pub_ref, is_id_hiding in db.execute(inc_link_stmt).all():
            if r_inc_id:
                refs_by_incident.setdefault(r_inc_id, []).append(pub_ref)
                if is_id_hiding:
                    protected_incidents.add(r_inc_id)

    incident_clusters: list[IncidentClusterOut] = []
    for inc in incidents:
        linked_refs = refs_by_incident.get(inc.incident_id, [])
        should_mask_inc = (inc.incident_id in protected_incidents) and not privileged_mask_view
        incident_clusters.append(
            IncidentClusterOut(
                root_incident_id=inc.incident_id,
                title=redact_sensitive_text(should_mask_inc, inc.incident_title),
                locality=redact_sensitive_text(should_mask_inc, inc.broad_location_locality),
                linked_references=linked_refs,
                first_seen_at=inc.first_seen_at,
                last_seen_at=inc.last_seen_at,
                status=inc.status,
            )
        )

    response.headers["X-Escalations-Total"] = str(total_escalations)
    response.headers["X-Escalations-Has-More"] = "true" if has_more_escalations else "false"
    response.headers["X-Incidents-Has-More"] = "true" if has_more_incidents else "false"

    return SupervisorDashboardOut(
        workloads=list(workloads_map.values()),
        escalations=escalations,
        incidents=incident_clusters,
    )


@router.post("/dashboard/sla-risk/{escalation_id}/acknowledge")
def acknowledge_supervisor_escalation(
    escalation_id: str,
    request: Request,
    actor: ActorContext = Depends(require_roles("SUPERVISOR", "OFFICER")),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """Record supervisor acknowledgment of an active SLA escalation alert."""
    active_settings = _resolve_runtime_settings(request)
    esc = acknowledge_supervisor_escalation_tx(
        db,
        escalation_id=escalation_id,
        actor=actor,
        active_settings=active_settings,
    )
    return {"escalation_id": esc.escalation_id, "acknowledged": bool(esc.acknowledged)}


@router.get("/rag/precedents")
def query_rag_precedents(
    request: Request,
    query: str = Query(min_length=3, max_length=600),
    category_id: str | None = None,
    top_k: int = Query(default=3, ge=1, le=10),
    actor: ActorContext = Depends(require_roles("CITIZEN", "OFFICER", "SUPERVISOR", "HUMAN_REVIEWER")),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    """Retrieve local TF-IDF ChromaDB advisory precedents with strict citizen privacy filtering."""
    active_settings = _resolve_runtime_settings(request)
    items = retrieve_historical_precedents(
        query_text=query,
        db=db,
        category_id=category_id,
        top_k=top_k,
        redact_for_citizen=(actor.actor_type == "CITIZEN"),
        persist_directory=active_settings.chroma_persist_directory,
    )
    return [item.model_dump() for item in items]


@router.get("/notifications", response_model=list[NotificationOut])
def list_notifications(
    grievance_ref: str | None = None,
    event_type: str | None = None,
    recipient_role: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> list[NotificationOut]:
    """Retrieve simulated portal/webhook notifications scoped by RBAC and citizen ownership."""
    return list_authorized_notifications(
        db,
        actor=actor,
        grievance_ref=grievance_ref,
        event_type=event_type,
        recipient_role=recipient_role,
        limit=limit,
        offset=offset,
    )


@router.post("/dashboard/sla-risk/sweep", response_model=SlaSweepSummaryOut)
def trigger_sla_sweep(
    request: Request,
    _actor: ActorContext = Depends(require_roles("SUPERVISOR", "AI_SYSTEM")),
    db: Session = Depends(get_db),
) -> SlaSweepSummaryOut:
    """Trigger an authorized idempotent SLA sweep to detect approaching/overdue deadlines."""
    active_settings = _resolve_runtime_settings(request)
    summary = run_periodic_sla_sweep(
        db,
        model_path=active_settings.sla_model_path,
        warning_hours=active_settings.sla_warning_hours,
        escalation_hours=active_settings.sla_escalation_hours,
    )
    return SlaSweepSummaryOut(**summary)


@router.post("/grievances/{id_or_ref}/dispute", response_model=GrievanceDetailOut)
def dispute_grievance_resolution(
    request: Request,
    id_or_ref: str,
    payload: GrievanceDisputeCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> GrievanceDetailOut:
    """Citizen disputes a resolved/closed grievance, reopening the same ticket and escalating to Supervisor."""
    active_settings = _resolve_runtime_settings(request)
    _dispute, grievance = submit_citizen_dispute(
        db,
        id_or_ref=id_or_ref,
        actor=actor,
        dispute_reason=payload.dispute_reason,
        explanation=payload.explanation,
        evidence_reference=payload.evidence_reference,
        idempotency_key=idempotency_key,
        app_settings=active_settings,
    )
    return _serialize_grievance(db, grievance, actor=actor)


@router.get("/grievances/{id_or_ref}/escalations", response_model=list[EscalationEventOut])
def get_grievance_escalation_timeline(
    id_or_ref: str,
    actor: ActorContext = Depends(require_roles("CITIZEN", "OFFICER", "HUMAN_REVIEWER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> list[EscalationEventOut]:
    """Return complete chronological escalation history for an authorized grievance."""
    grievance = get_grievance_by_id_or_ref(db, id_or_ref)
    if actor.actor_type == "CITIZEN":
        if not actor.session_id or grievance.citizen_session_id != actor.session_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")
    else:
        enforce_officer_department_scope(actor, grievance)
    rows = db.scalars(
        select(EscalationEvent)
        .where(EscalationEvent.grievance_id == grievance.grievance_id)
        .order_by(EscalationEvent.created_at.asc())
    ).all()
    return [EscalationEventOut.model_validate(r) for r in rows]


@router.get("/admin/escalations/overview", response_model=EscalationOverviewOut)
def get_admin_escalation_overview(
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    db: Session = Depends(get_db),
) -> EscalationOverviewOut:
    """Return Extension 07 escalation counts across reopened, 3-level pending, and human intervention queues."""
    if actor.department_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DISTRICT_ADMIN_REQUIRED: Escalation overview requires District Administrator access.",
        )
    now = get_current_time()
    all_open = db.scalars(
        select(Grievance).where(Grievance.status.notin_(["RESOLVED", "CLOSED"]))
    ).all()
    reopened_count = int(
        db.scalar(select(func.count(Grievance.grievance_id)).where(Grievance.reopened_count > 0)) or 0
    )
    duty_pending = sum(1 for g in all_open if (g.escalation_level or "DUTY_OFFICER") == "DUTY_OFFICER")
    sup_pending = sum(1 for g in all_open if g.escalation_level == "SUPERVISOR")
    senior_pending = sum(1 for g in all_open if g.escalation_level == "SENIOR_OFFICER")
    human_int = sum(1 for g in all_open if g.human_intervention_required or g.escalation_level == "HUMAN_INTERVENTION")
    overdue = 0
    for g in all_open:
        if g.due_at is not None:
            due_utc = g.due_at.replace(tzinfo=timezone.utc) if g.due_at.tzinfo is None else g.due_at.astimezone(timezone.utc)
            if now > due_utc:
                overdue += 1
    return EscalationOverviewOut(
        reopened_count=reopened_count,
        active_escalations_count=sup_pending + senior_pending + human_int,
        duty_officer_pending=duty_pending,
        supervisor_pending=sup_pending,
        senior_officer_pending=senior_pending,
        human_intervention_required_count=human_int,
        overdue_count=overdue,
    )


@router.get("/admin/simulated-clock", response_model=SimulatedClockStatusOut)
def read_simulated_clock(
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
) -> SimulatedClockStatusOut:
    if actor.department_id is not None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="DISTRICT_ADMIN_REQUIRED")
    return SimulatedClockStatusOut(**get_simulated_clock_status())


@router.post("/admin/simulated-clock/advance", response_model=SimulatedClockStatusOut)
def advance_simulated_clock_endpoint(
    request: Request,
    payload: SimulatedClockAdvanceIn,
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
) -> SimulatedClockStatusOut:
    if actor.department_id is not None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="DISTRICT_ADMIN_REQUIRED")
    active_settings = _resolve_runtime_settings(request)
    return SimulatedClockStatusOut(
        **advance_simulated_clock(
            days=payload.days,
            hours=payload.hours,
            minutes=payload.minutes,
            app_settings=active_settings,
        )
    )


@router.post("/admin/simulated-clock/reset", response_model=SimulatedClockStatusOut)
def reset_simulated_clock_endpoint(
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
) -> SimulatedClockStatusOut:
    if actor.department_id is not None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="DISTRICT_ADMIN_REQUIRED")
    return SimulatedClockStatusOut(**reset_simulated_clock())
