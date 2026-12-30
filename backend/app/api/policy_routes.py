"""Protected FastAPI routes for Extension 01 — Live Policy and Schema Changes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.security import ActorContext, require_district_admin
from app.db.session import get_db
from app.schemas.policy_models import (
    ActivePolicySchemaOut,
    AvailableDatasetsOut,
    CsvBundleActivateRequest,
    DatasetActivateRequest,
    ManualPolicyUpdateRequest,
    PolicyActivationResultOut,
    PolicyCaseCheckOut,
    PolicyCaseCheckRequest,
    PolicyVersionOut,
)
from app.services.live_policy_service import (
    activate_csv_strings_bundle,
    activate_supplied_dataset_version,
    apply_manual_policy_update,
    evaluate_policy_cases_sample,
    get_active_policy_schema,
    list_available_policy_datasets,
    list_policy_versions,
)

router = APIRouter(prefix="/api/policies", tags=["policies"])


def _resolve_runtime_settings(request: Request) -> Settings:
    app_settings = getattr(request.app.state, "settings", None)
    return app_settings if isinstance(app_settings, Settings) else settings


@router.get("/active-schema", response_model=ActivePolicySchemaOut)
def get_active_policy_schema_endpoint(
    response: Response,
    db: Session = Depends(get_db),
) -> ActivePolicySchemaOut:
    """Return the active runtime policy version, category rules, local overrides, and dynamic fields."""
    response.headers["Cache-Control"] = "no-store"
    return get_active_policy_schema(db)


@router.get("/versions", response_model=list[PolicyVersionOut])
def list_policy_versions_endpoint(
    _actor: ActorContext = Depends(require_district_admin),
    db: Session = Depends(get_db),
) -> list[PolicyVersionOut]:
    """List sequential policy versions (District Administrator only)."""
    return list_policy_versions(db)


@router.get("/datasets", response_model=AvailableDatasetsOut)
def list_available_policy_datasets_endpoint(
    _actor: ActorContext = Depends(require_district_admin),
) -> AvailableDatasetsOut:
    """Inspect supplied V2/V3/V4 datasets and invalid_V3 scenarios (District Administrator only)."""
    return list_available_policy_datasets()


@router.post("/activate-dataset", response_model=PolicyActivationResultOut)
def activate_policy_dataset_endpoint(
    payload: DatasetActivateRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorContext = Depends(require_district_admin),
    db: Session = Depends(get_db),
) -> PolicyActivationResultOut:
    """Validate and activate a supplied V2/V3/V4 dataset (or reject an invalid scenario safely)."""
    return activate_supplied_dataset_version(
        db,
        version_name=payload.version_name,
        invalid_scenario=payload.invalid_scenario,
        description=payload.description,
        actor=actor,
        idempotency_key=idempotency_key,
        app_settings=_resolve_runtime_settings(request),
    )


@router.post("/import-files", response_model=PolicyActivationResultOut)
def import_policy_csv_bundle_endpoint(
    payload: CsvBundleActivateRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorContext = Depends(require_district_admin),
    db: Session = Depends(get_db),
) -> PolicyActivationResultOut:
    """Validate and activate a custom 4-CSV policy & schema bundle at runtime."""
    return activate_csv_strings_bundle(
        db,
        version_label=payload.version_label,
        description=payload.description,
        department_csv=payload.department_directory_csv,
        category_csv=payload.category_master_csv,
        fields_csv=payload.fields_csv,
        local_rules_csv=payload.local_rules_csv,
        actor=actor,
        idempotency_key=idempotency_key,
        app_settings=_resolve_runtime_settings(request),
    )


@router.post("/manual-update", response_model=PolicyActivationResultOut)
def manual_policy_update_endpoint(
    payload: ManualPolicyUpdateRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorContext = Depends(require_district_admin),
    db: Session = Depends(get_db),
) -> PolicyActivationResultOut:
    """Apply incremental administrator changes to rules, fields, and taluka overrides."""
    return apply_manual_policy_update(
        db,
        payload=payload,
        actor=actor,
        idempotency_key=idempotency_key,
        app_settings=_resolve_runtime_settings(request),
    )


@router.post("/evaluate-cases", response_model=PolicyCaseCheckOut)
def evaluate_policy_cases_endpoint(
    payload: PolicyCaseCheckRequest,
    _actor: ActorContext = Depends(require_district_admin),
    db: Session = Depends(get_db),
) -> PolicyCaseCheckOut:
    """Read-only evaluation of policy_cases.csv against the currently active DB policy."""
    active = get_active_policy_schema(db)
    samples = evaluate_policy_cases_sample(
        db,
        version_name=payload.version_name,
        limit=payload.limit,
        reference_date=payload.reference_date,
    )
    return PolicyCaseCheckOut(
        version_name=payload.version_name,
        active_version_label=active.version_label,
        evaluated_count=len(samples),
        samples=samples,
    )
