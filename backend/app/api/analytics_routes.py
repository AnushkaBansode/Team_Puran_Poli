"""Independent, read-only FastAPI router for Grievance Intelligence & Analytics.

STATUS: UNMOUNTED — Do NOT register in `app.main` until administrative role mapping
and department-scoping integration are formally approved.

Security & integration invariants:
- Fail-closed by default:
  * `get_analytics_actor` denies unauthenticated calls (401) until wired to the
    application's verified authentication dependency (`app.core.security.get_current_actor`).
  * `get_analytics_policy` defines an EMPTY `district_wide_roles` set by default so
    neither SUPERVISOR nor any other role receives district-wide access without
    explicit team approval.
  * HUMAN_REVIEWER, CITIZEN, AI_SYSTEM, and unknown roles are denied (403) by default.
  * Department-scoped roles (default: OFFICER) MUST carry a valid non-empty
    `department_id` (not 'UNASSIGNED'); missing/invalid scope returns 403.
- Privacy threshold (`min_group_size`) is strictly server-controlled (>= 5). Any
  caller attempt to pass `min_group_size` or other unexpected query parameters is
  rejected with HTTP 422.
- Zero imports of `app.core.config` or `app.db.session` at module load time so this
  router remains isolated and cleanly testable without loading environment secrets.
"""

from dataclasses import dataclass
from datetime import date
import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.schemas.analytics_models import (
    DEFAULT_MIN_GROUP_SIZE,
    MIN_PRIVACY_GROUP_SIZE,
    UNASSIGNED_DEPARTMENT_ID,
    AnalyticsDataset,
    AnalyticsExportBundleOut,
    AnalyticsFilterParams,
    AnalyticsSummaryOut,
)
from app.services.analytics_service import (
    AnalyticsAccessScopeError,
    build_analytics_export_bundle,
    compute_analytics_summary,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/analytics", tags=["Analytics (Unmounted)"])

_SECURITY_HEADERS: dict[str, str] = {
    "Cache-Control": "no-store",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
}

_ALLOWED_QUERY_PARAMS: frozenset[str] = frozenset(
    {
        "dataset",
        "date_from",
        "date_to",
        "department_id",
        "category_id",
        "taluka",
        "locality",
        "status",
    }
)


@dataclass(frozen=True)
class AnalyticsActorContext:
    """Verified actor shape structurally compatible with `app.core.security.ActorContext`."""

    actor_type: str
    actor_id: str
    department_id: str | None = None
    session_id: str | None = None


@dataclass(frozen=True)
class AnalyticsAuthPolicy:
    """Server-side authorization and privacy policy for analytics routes.

    Defaults fail closed:
    - `district_wide_roles` is intentionally empty until the team confirms the
      exact authoritative district-administrator role(s).
    - `department_scoped_roles` allows only `OFFICER`, strictly restricted to the
      authenticated actor's verified `department_id`.
    """

    district_wide_roles: frozenset[str] = frozenset()
    department_scoped_roles: frozenset[str] = frozenset({"OFFICER"})
    min_group_size: int = DEFAULT_MIN_GROUP_SIZE

    def __post_init__(self) -> None:
        if self.min_group_size < MIN_PRIVACY_GROUP_SIZE:
            raise ValueError(
                f"AnalyticsAuthPolicy.min_group_size must be >= {MIN_PRIVACY_GROUP_SIZE}."
            )


def get_analytics_actor() -> AnalyticsActorContext:
    """Placeholder auth dependency that fails closed until wired to `get_current_actor`."""
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="AUTHENTICATION_REQUIRED: Analytics authentication dependency is not configured.",
        headers={**_SECURITY_HEADERS, "WWW-Authenticate": "Bearer"},
    )


def get_analytics_db() -> Session:
    """Placeholder DB dependency that fails closed until wired to `app.db.session.get_db`."""
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="ANALYTICS_DB_UNAVAILABLE: Analytics database dependency is not configured.",
        headers=_SECURITY_HEADERS,
    )


def get_analytics_policy() -> AnalyticsAuthPolicy:
    """Return the default fail-closed server-side authorization & privacy policy."""
    return AnalyticsAuthPolicy()


def _apply_security_headers(response: Response) -> None:
    for header_name, header_val in _SECURITY_HEADERS.items():
        response.headers[header_name] = header_val


def _reject_unexpected_query_params(request: Request) -> None:
    unexpected = sorted(set(request.query_params.keys()) - _ALLOWED_QUERY_PARAMS)
    if unexpected:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Unsupported or server-controlled query parameter(s): {', '.join(unexpected)}."
            ),
            headers=_SECURITY_HEADERS,
        )


def _authorize_analytics_actor(
    actor: AnalyticsActorContext,
    policy: AnalyticsAuthPolicy,
) -> str | None:
    """Authorize caller and return enforced department scope (None for district-wide).

    Denies by default for any role not explicitly listed in `policy`.
    """
    role = (actor.actor_type or "").strip().upper()
    if role in policy.district_wide_roles:
        return None

    if role in policy.department_scoped_roles:
        raw_dept = actor.department_id.strip() if isinstance(actor.department_id, str) else ""
        if not raw_dept or raw_dept.upper() == UNASSIGNED_DEPARTMENT_ID:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "ANALYTICS_DEPARTMENT_SCOPE_REQUIRED: Department-scoped caller lacks a "
                    "valid authorized department assignment."
                ),
                headers=_SECURITY_HEADERS,
            )
        return raw_dept

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            f"ANALYTICS_ACCESS_DENIED: Role '{role or 'UNKNOWN'}' is not authorized "
            "for analytics access."
        ),
        headers=_SECURITY_HEADERS,
    )


def _build_validated_filters(
    *,
    request: Request,
    dataset: AnalyticsDataset,
    date_from: date | None,
    date_to: date | None,
    department_id: str | None,
    category_id: str | None,
    taluka: str | None,
    locality: str | None,
    status_filter: str | None,
) -> AnalyticsFilterParams:
    _reject_unexpected_query_params(request)
    try:
        return AnalyticsFilterParams(
            dataset=dataset,
            date_from=date_from,
            date_to=date_to,
            department_id=department_id,
            category_id=category_id,
            taluka=taluka,
            locality=locality,
            status=status_filter,
        )
    except ValidationError as exc:
        messages = [err.get("msg", "Invalid parameter value.") for err in exc.errors()]
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="; ".join(messages),
            headers=_SECURITY_HEADERS,
        ) from exc


def _compute_authorized_summary(
    *,
    db: Session,
    filters: AnalyticsFilterParams,
    enforced_department_id: str | None,
    policy: AnalyticsAuthPolicy,
) -> AnalyticsSummaryOut:
    try:
        return compute_analytics_summary(
            db,
            filters,
            enforced_department_id=enforced_department_id,
            min_group_size=policy.min_group_size,
        )
    except AnalyticsAccessScopeError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            headers=_SECURITY_HEADERS,
        ) from exc
    except ValueError as exc:
        logger.warning("Analytics configuration/validation error: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="ANALYTICS_CONFIGURATION_ERROR: Unable to compute analytics safely.",
            headers=_SECURITY_HEADERS,
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected read-only analytics query failure")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="ANALYTICS_QUERY_FAILED: Unable to compute analytics summary.",
            headers=_SECURITY_HEADERS,
        ) from exc


@router.get("/summary", response_model=AnalyticsSummaryOut)
def get_analytics_summary(
    request: Request,
    response: Response,
    dataset: AnalyticsDataset = Query(default="live"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    department_id: str | None = Query(default=None, max_length=32),
    category_id: str | None = Query(default=None, max_length=32),
    taluka: str | None = Query(default=None, max_length=80),
    locality: str | None = Query(default=None, max_length=120),
    status_filter: str | None = Query(default=None, alias="status", max_length=32),
    actor: AnalyticsActorContext = Depends(get_analytics_actor),
    policy: AnalyticsAuthPolicy = Depends(get_analytics_policy),
    db: Session = Depends(get_analytics_db),
) -> AnalyticsSummaryOut:
    """Return read-only, aggregate-only grievance analytics (Asia/Kolkata reporting boundaries)."""
    _apply_security_headers(response)
    enforced_dept = _authorize_analytics_actor(actor, policy)
    filters = _build_validated_filters(
        request=request,
        dataset=dataset,
        date_from=date_from,
        date_to=date_to,
        department_id=department_id,
        category_id=category_id,
        taluka=taluka,
        locality=locality,
        status_filter=status_filter,
    )
    return _compute_authorized_summary(
        db=db,
        filters=filters,
        enforced_department_id=enforced_dept,
        policy=policy,
    )


@router.get("/export-bundle", response_model=AnalyticsExportBundleOut)
def get_analytics_export_bundle(
    request: Request,
    response: Response,
    dataset: AnalyticsDataset = Query(default="live"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    department_id: str | None = Query(default=None, max_length=32),
    category_id: str | None = Query(default=None, max_length=32),
    taluka: str | None = Query(default=None, max_length=80),
    locality: str | None = Query(default=None, max_length=120),
    status_filter: str | None = Query(default=None, alias="status", max_length=32),
    actor: AnalyticsActorContext = Depends(get_analytics_actor),
    policy: AnalyticsAuthPolicy = Depends(get_analytics_policy),
    db: Session = Depends(get_analytics_db),
) -> AnalyticsExportBundleOut:
    """Return sanitized aggregate tables ready for CSV export using identical filtering & privacy."""
    _apply_security_headers(response)
    enforced_dept = _authorize_analytics_actor(actor, policy)
    filters = _build_validated_filters(
        request=request,
        dataset=dataset,
        date_from=date_from,
        date_to=date_to,
        department_id=department_id,
        category_id=category_id,
        taluka=taluka,
        locality=locality,
        status_filter=status_filter,
    )
    summary = _compute_authorized_summary(
        db=db,
        filters=filters,
        enforced_department_id=enforced_dept,
        policy=policy,
    )
    return build_analytics_export_bundle(summary)
