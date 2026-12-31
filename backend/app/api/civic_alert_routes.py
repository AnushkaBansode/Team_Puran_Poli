"""Protected FastAPI routes for Zero-Complaint Civic Alerts (Phase 3).

Namespace: ``/api/civic-alerts``

Citizen endpoints (``CITIZEN`` JWT only):
- ``GET    /api/civic-alerts/subscriptions``
- ``POST   /api/civic-alerts/subscriptions``
- ``DELETE /api/civic-alerts/subscriptions/{subscription_id}``
- ``GET    /api/civic-alerts``
- ``GET    /api/civic-alerts/{alert_id}``
- ``POST   /api/civic-alerts/{alert_id}/affected``
- ``GET    /api/civic-alerts/{alert_id}/progress`` (also accessible to authorized staff)

Authorized staff endpoints (``OFFICER`` / ``SUPERVISOR`` JWT; approval & withdrawal ``SUPERVISOR`` only):
- ``GET    /api/civic-alerts/staff/eligible-incidents``
- ``POST   /api/civic-alerts/staff/drafts``
- ``GET    /api/civic-alerts/staff/alerts``
- ``POST   /api/civic-alerts/staff/alerts/{alert_id}/submit``
- ``POST   /api/civic-alerts/staff/alerts/{alert_id}/approve``
- ``PATCH  /api/civic-alerts/staff/alerts/{alert_id}/progress``
- ``POST   /api/civic-alerts/staff/alerts/{alert_id}/withdraw``

Security & operational guarantees:
- Zero business logic duplicated inside handlers — delegates to ``civic_alert_service``.
- Citizen list endpoints NEVER call Gemini.
- Optional AI draft generation closes the DB session before external Gemini calls.
- All citizen identities derive strictly from the verified JWT ``ActorContext``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings, settings
from app.core.security import ActorContext, require_roles
from app.db.session import get_db
from app.schemas.civic_alert_api_models import (
    AffectedRegistrationRequest,
    ApproveCivicAlertRequest,
    DraftAlertResponse,
    DraftCivicAlertRequest,
    EligibleIncidentListResponse,
    LocalitySubscriptionCreateRequest,
    PublicAlertListResponse,
    StaffAlertListResponse,
    SubscriptionListResponse,
    UpdateCivicAlertProgressRequest,
    WithdrawCivicAlertRequest,
)
from app.schemas.civic_alert_models import (
    AffectedCitizenRegistrationOut,
    AlertLifecycleStatus,
    CivicAlertStaffOut,
    LocalitySubscriptionOut,
    PublicCivicAlertOut,
    PublicIncidentProgressOut,
)
from app.services import civic_alert_repository as repo
from app.services import civic_alert_service as svc
from app.services.llm_client import GeminiStructuredClient

router = APIRouter(prefix="/api/civic-alerts", tags=["civic-alerts"])


def get_civic_alert_llm_client(request: Request) -> GeminiStructuredClient | None:
    """DI hook allowing isolated tests to inject mocked Gemini clients cleanly."""
    injected = getattr(request.app.state, "civic_alert_llm_client", None)
    if injected is not None:
        return injected
    app_settings = getattr(request.app.state, "settings", None)
    active_settings = app_settings if isinstance(app_settings, Settings) else settings
    if getattr(active_settings, "gemini_api_key", "").strip():
        return GeminiStructuredClient(app_settings=active_settings)
    return None


# ---------------------------------------------------------------------------
# Citizen locality subscription endpoints (declared before /{alert_id})
# ---------------------------------------------------------------------------


@router.get("/subscriptions", response_model=SubscriptionListResponse)
def list_my_locality_subscriptions(
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> SubscriptionListResponse:
    items = svc.list_citizen_subscriptions(db, actor=actor)
    return SubscriptionListResponse(items=items, total=len(items))


@router.post(
    "/subscriptions",
    response_model=LocalitySubscriptionOut,
    status_code=status.HTTP_201_CREATED,
)
def subscribe_my_locality(
    payload: LocalitySubscriptionCreateRequest,
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> LocalitySubscriptionOut:
    return svc.subscribe_citizen_locality(
        db,
        actor=actor,
        taluka=payload.taluka,
        locality=payload.locality,
    )


@router.delete(
    "/subscriptions/{subscription_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_my_locality_subscription(
    subscription_id: str,
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> Response:
    svc.unsubscribe_citizen_locality(db, subscription_id=subscription_id, actor=actor)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# Authorized staff management endpoints (declared before /{alert_id})
# ---------------------------------------------------------------------------


@router.get("/staff/eligible-incidents", response_model=EligibleIncidentListResponse)
def list_eligible_incidents_for_staff(
    max_incidents: int = Query(default=100, ge=1, le=200),
    include_ineligible: bool = Query(default=False),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> EligibleIncidentListResponse:
    items = svc.list_eligible_incident_candidates(
        db,
        actor=actor,
        max_incidents=max_incidents,
        include_ineligible=include_ineligible,
    )
    return EligibleIncidentListResponse(items=items, total=len(items))


@router.post(
    "/staff/drafts",
    response_model=DraftAlertResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_civic_alert_draft(
    payload: DraftCivicAlertRequest,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    llm_client: GeminiStructuredClient | None = Depends(get_civic_alert_llm_client),
    db: Session = Depends(get_db),
) -> DraftAlertResponse:
    """Create a DRAFT/PENDING_APPROVAL advisory; never auto-publishes.

    When ``use_ai_draft=True`` and an LLM client is configured, releases the DB
    session strictly BEFORE calling Gemini and opens a short session afterward.
    """
    use_ai = bool(
        payload.use_ai_draft
        and llm_client is not None
        and not (payload.public_title and payload.public_summary)
    )
    if not use_ai:
        alert, created = svc.draft_civic_alert_for_incident(
            db,
            incident_id=payload.incident_id,
            actor=actor,
            custom_title=payload.public_title,
            custom_summary=payload.public_summary,
            submit_for_approval=payload.submit_for_approval,
            expires_at=payload.expires_at,
            llm_client=None,
        )
        return DraftAlertResponse(alert=alert, created=created)

    # Pre-validate eligibility & capture snippets, then close DB before external AI call
    verdict = svc.evaluate_incident_eligibility(db, incident_id=payload.incident_id, actor=actor)
    if not verdict.eligible:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{verdict.reason_code}: {verdict.reason_summary}",
        )
    grievances = repo.list_grievances_for_incident(db, payload.incident_id)
    safe_snippets = [
        svc._sanitize_public_text(g.ai_summary or g.normalised_text or g.original_text, max_len=140)
        for g in grievances[:5]
    ]
    db_bind = db.get_bind()
    db.close()

    ai_title, ai_summary, gen_source = await run_in_threadpool(
        svc.generate_advisory_copy_without_db,
        verdict,
        safe_snippets=safe_snippets,
        llm_client=llm_client,
    )

    post_db = sessionmaker(bind=db_bind, autoflush=False, autocommit=False, future=True)()
    try:
        alert, created = svc.draft_civic_alert_for_incident(
            post_db,
            incident_id=payload.incident_id,
            actor=actor,
            custom_title=ai_title,
            custom_summary=ai_summary,
            submit_for_approval=payload.submit_for_approval,
            expires_at=payload.expires_at,
            llm_client=None,
        )
        if created and gen_source != "DETERMINISTIC":
            row = repo.get_alert_by_id(post_db, alert.alert_id)
            if row is not None:
                row.generation_source = gen_source
                post_db.commit()
                alert = alert.model_copy(update={"generation_source": gen_source})
        return DraftAlertResponse(alert=alert, created=created)
    finally:
        post_db.close()


@router.get("/staff/alerts", response_model=StaffAlertListResponse)
def list_civic_alerts_for_staff(
    lifecycle_status: AlertLifecycleStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> StaffAlertListResponse:
    items, total = svc.list_staff_civic_alerts(
        db,
        actor=actor,
        lifecycle_status=lifecycle_status,
        limit=limit,
        offset=offset,
    )
    return StaffAlertListResponse(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
        has_more=(offset + limit) < total,
        department_scope=actor.department_id,
    )


@router.post("/staff/alerts/{alert_id}/submit", response_model=CivicAlertStaffOut)
def submit_civic_alert(
    alert_id: str,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> CivicAlertStaffOut:
    return svc.submit_alert_for_approval(db, alert_id=alert_id, actor=actor)


@router.post("/staff/alerts/{alert_id}/approve", response_model=CivicAlertStaffOut)
def approve_civic_alert(
    alert_id: str,
    payload: ApproveCivicAlertRequest | None = None,
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    db: Session = Depends(get_db),
) -> CivicAlertStaffOut:
    req = payload or ApproveCivicAlertRequest()
    return svc.approve_and_publish_alert(
        db,
        alert_id=alert_id,
        actor=actor,
        public_title=req.public_title,
        public_summary=req.public_summary,
        expires_at=req.expires_at,
    )


@router.patch("/staff/alerts/{alert_id}/progress", response_model=CivicAlertStaffOut)
def update_civic_alert_progress(
    alert_id: str,
    payload: UpdateCivicAlertProgressRequest,
    actor: ActorContext = Depends(require_roles("OFFICER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> CivicAlertStaffOut:
    return svc.update_alert_public_progress(
        db,
        alert_id=alert_id,
        actor=actor,
        public_progress_status=payload.public_progress_status,
        public_message=payload.public_message,
        physical_repair_verified=payload.physical_repair_verified,
    )


@router.post("/staff/alerts/{alert_id}/withdraw", response_model=CivicAlertStaffOut)
def withdraw_civic_alert_endpoint(
    alert_id: str,
    payload: WithdrawCivicAlertRequest,
    actor: ActorContext = Depends(require_roles("SUPERVISOR")),
    db: Session = Depends(get_db),
) -> CivicAlertStaffOut:
    return svc.withdraw_civic_alert(
        db,
        alert_id=alert_id,
        actor=actor,
        reason=payload.reason,
    )


# ---------------------------------------------------------------------------
# Citizen public advisory endpoints
# ---------------------------------------------------------------------------


@router.get("", response_model=PublicAlertListResponse)
def list_citizen_civic_alerts(
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> PublicAlertListResponse:
    """List approved, relevant public advisories for the citizen's subscribed localities."""
    subs = svc.list_citizen_subscriptions(db, actor=actor)
    if not subs:
        return PublicAlertListResponse(
            items=[],
            total=0,
            limit=limit,
            offset=offset,
            has_more=False,
            subscription_required=True,
        )

    matched = svc.list_active_alerts_for_citizen(db, actor=actor)
    total = len(matched)
    page = matched[offset : offset + limit]
    return PublicAlertListResponse(
        items=page,
        total=total,
        limit=limit,
        offset=offset,
        has_more=(offset + limit) < total,
        subscription_required=False,
    )


@router.get("/{alert_id}", response_model=PublicCivicAlertOut)
def get_citizen_civic_alert(
    alert_id: str,
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> PublicCivicAlertOut:
    return svc.get_public_civic_alert_detail(db, alert_id=alert_id, actor=actor)


@router.post("/{alert_id}/affected", response_model=AffectedCitizenRegistrationOut)
def mark_citizen_affected(
    alert_id: str,
    _payload: AffectedRegistrationRequest | None = None,
    actor: ActorContext = Depends(require_roles("CITIZEN")),
    db: Session = Depends(get_db),
) -> AffectedCitizenRegistrationOut:
    return svc.register_citizen_affected(
        db,
        alert_id=alert_id,
        actor=actor,
        require_locality_subscription=True,
    )


@router.get("/{alert_id}/progress", response_model=PublicIncidentProgressOut)
def get_civic_alert_public_progress(
    alert_id: str,
    actor: ActorContext = Depends(require_roles("CITIZEN", "OFFICER", "SUPERVISOR")),
    db: Session = Depends(get_db),
) -> PublicIncidentProgressOut:
    return svc.get_public_incident_progress(
        db,
        alert_id=alert_id,
        actor=actor,
        require_locality_subscription=(actor.actor_type == "CITIZEN"),
    )
