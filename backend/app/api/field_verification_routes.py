"""Dedicated UNMOUNTED FastAPI router for Extension 04 — Field Verification & Anti-Spoofing.

Follows the fail-closed decoupled pattern (just like analytics_routes.py) so we do NOT edit
`backend/app/main.py` or `backend/app/core/security.py` until the team approves mounting.

Every dependency defaults to fail-closed (401 / 503) until wired at mount time to:
- `app.core.security.get_current_actor`
- Configured `FieldVerificationService` instance
- Active grievance/policy resolver (consuming Extension 01 dynamic policy when ready)
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Response, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.field_verification_models import (
    ActorRef,
    EvidencePublicOut,
    EvidenceRole,
    FieldVerificationResult,
    GrievancePolicySnapshot,
    ResolutionGateEvaluation,
    ReviewApprovalRecord,
)
from app.services.evidence_storage import StorageError
from app.services.field_verification_service import (
    EvidenceAccessError,
    FieldVerificationService,
    to_public_evidence,
)
from app.services.image_forensics import ImageValidationError

router = APIRouter(prefix="/api", tags=["Field Verification (Unmounted)"])


@dataclass(frozen=True)
class GrievanceCaseContext:
    """Minimal grievance context passed from mount-time DB lookup."""

    grievance_id: str
    public_reference: str
    complaint_text: str
    category_label: str
    citizen_owner_id: str | None
    policy: GrievancePolicySnapshot


class RunVerificationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    officer_remarks: str = Field(default="", max_length=2000)


class AdditionalEvidenceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=5, max_length=1000)
    requested_items: list[str] = Field(default_factory=list, max_length=10)
    requested_from: Literal["OFFICER_AFTER", "CITIZEN_BEFORE", "BOTH"] = "OFFICER_AFTER"


class EvidenceReviewDecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["APPROVED", "REASSIGNED", "INFO_REQUESTED", "REJECTED"]
    reason: str = Field(min_length=5, max_length=1500)
    evidence_target: Literal["OFFICER_AFTER", "CITIZEN_BEFORE", "BOTH"] | None = None


# ---------------------------------------------------------------------------
# Fail-closed injectable dependencies (overridden on mount or in tests)
# ---------------------------------------------------------------------------


def get_fv_actor() -> ActorRef:
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="AUTHENTICATION_REQUIRED: Field verification router is not wired to auth yet.",
    )


def get_fv_service() -> FieldVerificationService:
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="FIELD_VERIFICATION_UNAVAILABLE: Evidence service is not configured.",
    )


def resolve_fv_case(id_or_ref: str) -> GrievanceCaseContext:  # noqa: ARG001
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="GRIEVANCE_RESOLVER_UNAVAILABLE: Case lookup dependency is not configured.",
    )


def resolve_fv_case_by_evidence_id(evidence_id: str) -> GrievanceCaseContext:  # noqa: ARG001
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="GRIEVANCE_RESOLVER_UNAVAILABLE: Evidence lookup dependency is not configured.",
    )


def _apply_private_headers(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    response.headers["X-Content-Type-Options"] = "nosniff"


@router.post(
    "/grievances/{id_or_ref}/evidence",
    response_model=EvidencePublicOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_grievance_evidence(
    id_or_ref: str,
    response: Response,
    evidence_role: EvidenceRole = Form(...),
    file: UploadFile = File(...),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> EvidencePublicOut:
    """Upload validated BEFORE or AFTER photo evidence to private storage."""
    _apply_private_headers(response)
    max_read = svc.max_file_bytes + 1
    raw_bytes = await file.read(max_read)
    if len(raw_bytes) > svc.max_file_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Evidence image exceeds maximum allowed size ({svc.max_file_bytes} bytes).",
        )
    try:
        record, _replay = svc.upload_evidence(
            grievance_id=case_ctx.grievance_id,
            public_reference=case_ctx.public_reference,
            evidence_role=evidence_role,
            raw_bytes=raw_bytes,
            original_filename=file.filename,
            actor=actor,
            policy=case_ctx.policy,
            citizen_owner_id=case_ctx.citizen_owner_id,
            idempotency_key=idempotency_key,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ImageValidationError as exc:
        code = (
            status.HTTP_413_CONTENT_TOO_LARGE
            if exc.code == "IMAGE_TOO_LARGE"
            else status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
            if exc.code == "UNSUPPORTED_FORMAT"
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=code, detail=f"{exc.code}: {exc}") from exc
    except (ValueError, StorageError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return to_public_evidence(record, actor=actor)


@router.get("/grievances/{id_or_ref}/evidence", response_model=list[EvidencePublicOut])
def list_grievance_evidence(
    response: Response,
    active_only: bool = Query(default=False),
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> list[EvidencePublicOut]:
    _apply_private_headers(response)
    try:
        return svc.list_authorized_evidence(
            grievance_id=case_ctx.grievance_id,
            actor=actor,
            policy=case_ctx.policy,
            citizen_owner_id=case_ctx.citizen_owner_id,
            active_only=active_only,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/evidence/{evidence_id}/content")
def stream_evidence_content(
    evidence_id: str,
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case_by_evidence_id),
) -> Response:
    try:
        data, rec = svc.read_authorized_evidence_bytes(
            evidence_id=evidence_id,
            actor=actor,
            policy=case_ctx.policy,
            citizen_owner_id=case_ctx.citizen_owner_id,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evidence not found.") from exc
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

    return Response(
        content=data,
        media_type=rec.mime_type,
        headers={
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'inline; filename="{rec.original_filename_sanitized}"',
        },
    )


@router.post("/grievances/{id_or_ref}/field-verification/run", response_model=FieldVerificationResult)
def run_verification_endpoint(
    payload: RunVerificationRequest,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> FieldVerificationResult:
    _apply_private_headers(response)
    try:
        res, _replay = svc.run_field_verification(
            grievance_id=case_ctx.grievance_id,
            public_reference=case_ctx.public_reference,
            complaint_text=case_ctx.complaint_text,
            category_label=case_ctx.category_label,
            officer_remarks=payload.officer_remarks,
            actor=actor,
            policy=case_ctx.policy,
            idempotency_key=idempotency_key,
        )
        return res
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/grievances/{id_or_ref}/field-verification", response_model=list[FieldVerificationResult])
def get_verification_results(
    response: Response,
    latest_only: bool = Query(default=False),
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> list[FieldVerificationResult]:
    _apply_private_headers(response)
    try:
        # Enforce read permission before returning verification details
        svc.list_authorized_evidence(
            grievance_id=case_ctx.grievance_id,
            actor=actor,
            policy=case_ctx.policy,
            citizen_owner_id=case_ctx.citizen_owner_id,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    items = svc.repository.list_verifications_for_grievance(case_ctx.grievance_id)
    if latest_only:
        return items[-1:] if items else []
    return items


@router.get("/grievances/{id_or_ref}/field-verification/approvals", response_model=list[ReviewApprovalRecord])
def get_verification_approvals(
    response: Response,
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> list[ReviewApprovalRecord]:
    _apply_private_headers(response)
    try:
        svc.list_authorized_evidence(
            grievance_id=case_ctx.grievance_id,
            actor=actor,
            policy=case_ctx.policy,
            citizen_owner_id=case_ctx.citizen_owner_id,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    return svc.repository.list_review_approvals_for_grievance(case_ctx.grievance_id)


@router.post("/grievances/{id_or_ref}/field-verification/request-evidence")
def request_more_evidence_endpoint(
    payload: AdditionalEvidenceRequest,
    response: Response,
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> dict[str, object]:
    _apply_private_headers(response)
    try:
        return svc.request_additional_evidence(
            grievance_id=case_ctx.grievance_id,
            public_reference=case_ctx.public_reference,
            reason=payload.reason,
            requested_items=payload.requested_items,
            requested_from=payload.requested_from,
            actor=actor,
            policy=case_ctx.policy,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/grievances/{id_or_ref}/field-verification/{verification_id}/review-decision",
    response_model=ReviewApprovalRecord,
)
def submit_evidence_review_decision(
    verification_id: str,
    payload: EvidenceReviewDecisionRequest,
    response: Response,
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> ReviewApprovalRecord:
    _apply_private_headers(response)
    try:
        return svc.record_review_approval(
            grievance_id=case_ctx.grievance_id,
            verification_id=verification_id,
            decision=payload.decision,
            reason=payload.reason,
            evidence_target=payload.evidence_target,
            actor=actor,
            policy=case_ctx.policy,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/grievances/{id_or_ref}/field-verification/resolution-gate", response_model=ResolutionGateEvaluation)
def inspect_resolution_gate(
    response: Response,
    actor: ActorRef = Depends(get_fv_actor),
    svc: FieldVerificationService = Depends(get_fv_service),
    case_ctx: GrievanceCaseContext = Depends(resolve_fv_case),
) -> ResolutionGateEvaluation:
    _apply_private_headers(response)
    try:
        svc.list_authorized_evidence(
            grievance_id=case_ctx.grievance_id,
            actor=actor,
            policy=case_ctx.policy,
            citizen_owner_id=case_ctx.citizen_owner_id,
        )
    except EvidenceAccessError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    return svc.evaluate_resolution_gate(
        grievance_id=case_ctx.grievance_id,
        policy=case_ctx.policy,
        actor=actor,
    )
