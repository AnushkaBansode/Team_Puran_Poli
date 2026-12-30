"""Protected FastAPI routes for Extension 6 — Recurring Hotspots & Root Causes (Phase 3).

Endpoints:
- GET  /api/recurrence/hotspots
- GET  /api/recurrence/hotspots/{hotspot_id}
- POST /api/recurrence/hotspots/{hotspot_id}/analyze

Security & isolation invariants:
- Strictly requires SUPERVISOR JWT (Department Supervisor or District Administrator;
  CITIZEN, OFFICER, HUMAN_REVIEWER, AI_SYSTEM -> 403).
- Department scope is derived strictly from the authenticated ActorContext token;
  client-supplied department_id overrides outside scope raise 403.
- Object-level authorization on detail/analyze endpoints returns 403 when a requested
  hotspot exists only in another department and 404 when unknown (never leaking sensitive data).
- List endpoints NEVER call Gemini.
- Analysis endpoints release DB connections cleanly before external Gemini HTTP calls
  and return degraded deterministic fallbacks instead of failing when AI is unavailable.
- All outputs remain strictly advisory — no complaints are modified, transferred, or closed.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings, settings
from app.core.security import ActorContext, require_roles
from app.db.session import get_db
from app.schemas.recurrence_api_models import (
    HotspotAnalysisRequest,
    HotspotDetailResponse,
    HotspotListResponse,
    HotspotRootCauseAnalysisOut,
    HotspotSummaryOut,
)
from app.schemas.recurrence_models import (
    RecurrenceAnalysisResult,
    RecurrenceDetectionConfig,
    RecurrenceStatus,
    RecurringHotspotResult,
)
from app.services.audit_service import write_audit_event
from app.services.llm_client import GeminiStructuredClient
from app.services.recurrence_intelligence_service import analyze_hotspot_root_causes
from app.services.recurrence_service import detect_recurring_hotspots

logger = logging.getLogger("mastermind.recurrence.api")

router = APIRouter(prefix="/api/recurrence", tags=["recurrence"])


def get_recurrence_settings(request: Request) -> Settings:
    """DI hook allowing isolated tests to inject runtime Settings cleanly."""
    app_settings = getattr(request.app.state, "settings", None)
    return app_settings if isinstance(app_settings, Settings) else settings


def get_recurrence_llm_client(request: Request) -> GeminiStructuredClient | None:
    """DI hook allowing isolated tests to inject mocked Gemini clients cleanly."""
    injected = getattr(request.app.state, "recurrence_llm_client", None)
    if injected is not None:
        return injected
    return None


def _to_summary(item: RecurringHotspotResult) -> HotspotSummaryOut:
    return HotspotSummaryOut(
        hotspot_id=item.hotspot_id,
        display_taluka=item.display_taluka,
        display_locality=item.display_locality,
        normalized_taluka=item.normalized_taluka,
        normalized_locality=item.normalized_locality,
        coordinates=item.coordinates,
        primary_category_id=item.primary_category_id,
        primary_category_label=item.primary_category_label,
        related_categories=item.related_categories,
        departments_involved=item.departments_involved,
        total_grievance_count=item.total_grievance_count,
        distinct_incident_count=item.distinct_incident_count,
        same_incident_duplicate_count=item.same_incident_duplicate_count,
        previous_resolution_count=item.previous_resolution_count,
        post_resolution_recurrence_count=item.post_resolution_recurrence_count,
        reopened_grievance_count=item.reopened_grievance_count,
        negative_feedback_count=item.negative_feedback_count,
        median_return_days=item.median_return_days,
        first_incident_date=item.first_incident_date,
        most_recent_incident_date=item.most_recent_incident_date,
        recurrence_status=item.recurrence_status,
        is_recurring_hotspot=item.is_recurring_hotspot,
        recurrence_strength_indicator=item.recurrence_strength_indicator,
        evidence_quality=item.evidence.evidence_quality,
        explanation=item.explanation,
        data_origins=item.data_origins,
        supporting_grievance_refs=item.supporting_grievance_refs,
        supporting_incident_refs=item.supporting_incident_refs,
        uncertainty_flags=item.evidence.uncertainty_flags,
        has_cross_category_associations=bool(item.cross_category_associations),
    )


def _find_hotspot_in_result(result: RecurrenceAnalysisResult, hotspot_id: str) -> RecurringHotspotResult | None:
    target = hotspot_id.strip().upper()
    for bucket in (result.hotspots, result.single_incident_clusters, result.other_groups):
        for item in bucket:
            if item.hotspot_id.upper() == target:
                return item
    return None


def _resolve_authorized_hotspot_or_error(
    db: Session,
    *,
    hotspot_id: str,
    actor: ActorContext,
    cfg: RecurrenceDetectionConfig,
    active_settings: Settings,
) -> tuple[RecurrenceAnalysisResult, RecurringHotspotResult]:
    """Resolve hotspot within actor scope; return 403 if cross-department, 404 if unknown."""
    scoped_result = detect_recurring_hotspots(
        db,
        actor=actor,
        config=cfg,
        active_settings=active_settings,
    )
    found = _find_hotspot_in_result(scoped_result, hotspot_id)
    if found is not None:
        return scoped_result, found

    # Object-level RBAC check: distinguish cross-department access (403) from unknown ID (404)
    # without exposing any other department's record details or sensitive cases.
    if actor.department_id:
        district_probe = detect_recurring_hotspots(
            db,
            actor=ActorContext(
                actor_type="SUPERVISOR",
                actor_id="internal_scope_probe",
                department_id=None,
            ),
            config=cfg,
            active_settings=active_settings,
        )
        other_dept_match = _find_hotspot_in_result(district_probe, hotspot_id)
        if other_dept_match is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Hotspot belongs to another department "
                    "outside your authorized scope."
                ),
            )

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Recurring hotspot not found.",
    )


def _record_analysis_audit_safe(
    db_bind: object,
    *,
    actor: ActorContext,
    analysis: HotspotRootCauseAnalysisOut,
) -> None:
    """Persist a non-sensitive audit record in a short-lived session after Gemini completes."""
    if db_bind is None:
        return
    try:
        post_session = sessionmaker(bind=db_bind, autoflush=False, autocommit=False, future=True)()  # type: ignore[arg-type]
        try:
            write_audit_event(
                post_session,
                actor_type=actor.actor_type,
                actor_id=actor.actor_id,
                agent_name="recurrence_intelligence_service",
                model_version=analysis.model_name,
                action="HOTSPOT_ROOT_CAUSE_ANALYZED",
                entity_type="hotspot",
                entity_id=analysis.hotspot_id,
                reasoning_summary=(
                    f"Advisory hotspot analysis status={analysis.analysis_status}, "
                    f"source={analysis.analysis_source}, cache_hit={analysis.cache_hit}, "
                    f"rejected_fabricated_refs={len(analysis.rejected_fabricated_refs)}."
                ),
                policy_rule="ADVISORY_ONLY_OFFICER_REVIEW_REQUIRED",
                input_ref=",".join(analysis.all_supporting_grievance_refs[:8]) or analysis.hotspot_id,
                output_ref=analysis.analysis_status,
                result="SUCCESS" if analysis.ai_available else "DEGRADED",
            )
            post_session.commit()
        finally:
            post_session.close()
    except Exception as exc:
        logger.warning("Post-analysis audit write skipped safely (%s).", type(exc).__name__)


@router.get("/hotspots", response_model=HotspotListResponse)
def list_recurring_hotspots(
    department_id: str | None = Query(default=None, max_length=16),
    taluka: str | None = Query(default=None, max_length=80),
    category_id: str | None = Query(default=None, max_length=16),
    recurrence_status: RecurrenceStatus | None = Query(default=None, alias="status"),
    include_non_recurring: bool = Query(default=False),
    include_historical: bool = Query(default=True),
    include_live: bool = Query(default=True),
    lookback_days: int | None = Query(default=1095, ge=1, le=3650),
    min_distinct_incidents: int = Query(default=2, ge=2, le=20),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    active_settings: Settings = Depends(get_recurrence_settings),
    db: Session = Depends(get_db),
) -> HotspotListResponse:
    """List authorized recurring civic hotspots without triggering any external Gemini calls."""
    cfg = RecurrenceDetectionConfig(
        lookback_days=lookback_days,
        min_distinct_incidents=min_distinct_incidents,
        include_historical=include_historical,
        include_live=include_live,
    )
    analysis = detect_recurring_hotspots(
        db,
        actor=actor,
        config=cfg,
        requested_department_id=department_id,
        taluka_filter=taluka,
        category_id_filter=category_id,
        active_settings=active_settings,
    )

    pool: list[RecurringHotspotResult] = list(analysis.hotspots)
    if include_non_recurring or (
        recurrence_status is not None and recurrence_status != "RECURRING_AFTER_REPAIR"
    ):
        pool.extend(analysis.single_incident_clusters)
        pool.extend(analysis.other_groups)

    if recurrence_status is not None:
        pool = [item for item in pool if item.recurrence_status == recurrence_status]

    total_matching = len(pool)
    page_items = pool[offset : offset + limit]
    has_more = (offset + limit) < total_matching

    return HotspotListResponse(
        as_of=analysis.as_of,
        lookback_days=analysis.lookback_days,
        department_scope=analysis.department_scope,
        total_records_evaluated=analysis.total_records_evaluated,
        live_records_evaluated=analysis.live_records_evaluated,
        historical_records_evaluated=analysis.historical_records_evaluated,
        excluded_summary=analysis.excluded_summary,
        total_matching=total_matching,
        recurring_count=len(analysis.hotspots),
        single_incident_cluster_count=len(analysis.single_incident_clusters),
        limit=limit,
        offset=offset,
        has_more=has_more,
        items=[_to_summary(item) for item in page_items],
        parameters_used=analysis.parameters_used,
        advisory_notice=analysis.advisory_notice,
    )


@router.get("/hotspots/{hotspot_id}", response_model=HotspotDetailResponse)
def get_recurring_hotspot_detail(
    hotspot_id: str,
    lookback_days: int | None = Query(default=1095, ge=1, le=3650),
    min_distinct_incidents: int = Query(default=2, ge=2, le=20),
    include_historical: bool = Query(default=True),
    include_live: bool = Query(default=True),
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    active_settings: Settings = Depends(get_recurrence_settings),
    db: Session = Depends(get_db),
) -> HotspotDetailResponse:
    """Return chronological episode history and supporting evidence for one authorized hotspot."""
    cfg = RecurrenceDetectionConfig(
        lookback_days=lookback_days,
        min_distinct_incidents=min_distinct_incidents,
        include_historical=include_historical,
        include_live=include_live,
    )
    scoped_result, hotspot = _resolve_authorized_hotspot_or_error(
        db,
        hotspot_id=hotspot_id,
        actor=actor,
        cfg=cfg,
        active_settings=active_settings,
    )
    return HotspotDetailResponse(
        as_of=scoped_result.as_of,
        department_scope=scoped_result.department_scope,
        hotspot=hotspot,
    )


@router.post("/hotspots/{hotspot_id}/analyze", response_model=HotspotRootCauseAnalysisOut)
async def analyze_recurring_hotspot_endpoint(
    hotspot_id: str,
    payload: HotspotAnalysisRequest | None = None,
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    active_settings: Settings = Depends(get_recurrence_settings),
    llm_client: GeminiStructuredClient | None = Depends(get_recurrence_llm_client),
    db: Session = Depends(get_db),
) -> HotspotRootCauseAnalysisOut:
    """Run evidence-grounded advisory root-cause analysis for one authorized hotspot.

    Releases the database session BEFORE invoking Gemini so no connection is held
    during external HTTP I/O, and degrades cleanly to a deterministic fallback on error.
    """
    req = payload or HotspotAnalysisRequest()
    cfg = RecurrenceDetectionConfig(
        lookback_days=req.lookback_days,
        min_distinct_incidents=req.min_distinct_incidents,
        include_historical=req.include_historical,
        include_live=req.include_live,
    )
    scoped_result, hotspot = _resolve_authorized_hotspot_or_error(
        db,
        hotspot_id=hotspot_id,
        actor=actor,
        cfg=cfg,
        active_settings=active_settings,
    )

    # Capture bind and release DB connection strictly BEFORE external Gemini call
    db_bind = db.get_bind()
    department_scope = scoped_result.department_scope
    db.close()

    analysis = await run_in_threadpool(
        analyze_hotspot_root_causes,
        hotspot,
        department_scope=department_scope,
        llm_client=llm_client,
        app_settings=active_settings,
        force_refresh=req.force_refresh,
    )
    await run_in_threadpool(
        _record_analysis_audit_safe,
        db_bind,
        actor=actor,
        analysis=analysis,
    )
    return analysis
