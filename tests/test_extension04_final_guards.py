"""Final targeted mounted-application tests for Extension 04 corrections.

Explicitly validates:
1. Reviewer REJECTED decision moves grievance back to IN_PROGRESS, clears E04-only policy_decision,
   and subsequent direct RESOLVED/CLOSED API calls hit the EXACT Extension 04 resolution guard
   (`HTTP 409 FIELD_VERIFICATION_REJECTED`, NOT generic BR-03 `403 HUMAN_REVIEW_APPROVAL_REQUIRED`).
2. Distinct gate codes/messages for PENDING, REJECTED, INFO_REQUESTED, REASSIGNED, APPROVED, STALE.
3. Repeated reviewer decision on the same verification snapshot is blocked (`409 DECISION_ALREADY_RECORDED`).
4. `ExistingHumanReviewBridge.enqueue_evidence_review()` keeps `HumanReview.reason` synced to the
   latest pinned `verification_id` while preserving non-E04 reason prefixes.
5. `MockVisionClient` refuses contradictory "repair completed" text on byte-identical images, AND
   deterministic forensic reuse conflicts override favourable advisory AI observations
   (`DETERMINISTIC_FORENSIC_OVERRIDE`, zero `AI_REPAIR_CONSISTENT_ADVISORY`).
6. `build_production_fv_service()` never silently instantiates `MockVisionClient` when Gemini key absent.
7. `GET /api/grievances/{id_or_ref}/field-verification/approvals` enforces RBAC and persists reasons.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
import numpy as np
from PIL import Image
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.api.field_verification_routes import (
    GrievanceCaseContext,
    get_fv_actor,
    get_fv_service,
    resolve_fv_case,
    resolve_fv_case_by_evidence_id,
)
from app.core.config import Settings
from app.core.security import ActorContext, create_access_token, get_current_actor
from app.db.base import Base
from app.db.models import (
    AuditEvent,
    CategoryMaster,
    Department,
    FieldVerification,
    Grievance,
    GrievanceEvidence,
    HumanReview,
)
from app.db.session import get_db
from app.main import create_application
from app.schemas.field_verification_models import (
    GeminiVisualComparisonResult,
    GrievancePolicySnapshot,
)
from app.services.evidence_storage import LocalSafeEvidenceStorage
from app.services.field_verification_gemini import MockVisionClient
from app.services.field_verification_orm import SqlAlchemyEvidenceRepository
from app.services.field_verification_wiring import (
    ExistingHumanReviewBridge,
    SqlAlchemyAuditSink,
    TransactionalFieldVerificationService,
    actor_context_to_ref,
    build_production_fv_service,
    resolve_citizen_owner_actor_id,
)
from fastapi import Depends, HTTPException, Request, status
from test_extension04_field_verification import _build_tiff_exif, _make_textured_scene


def _jpg(rgb: np.ndarray, *, exif_tiff: bytes | None = None) -> bytes:
    buf = io.BytesIO()
    kwargs: dict = {"quality": 90}
    if exif_tiff is not None:
        kwargs["exif"] = b"Exif\x00\x00" + exif_tiff
    Image.fromarray(rgb).save(buf, format="JPEG", **kwargs)
    return buf.getvalue()


def _hdr(secret: str, role: str, actor_id: str, *, dept: str | None = None, sid: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        session_id=sid,
        auth_secret=secret,
    )
    return {"Authorization": f"Bearer {tok}"}


class _FavourableVisionDouble:
    """Simulates a vision model that mistakenly reports repair consistency."""

    is_mock = False

    def compare_evidence_images(self, **kwargs) -> GeminiVisualComparisonResult:  # noqa: ARG002
        return GeminiVisualComparisonResult(
            same_issue_or_location=True,
            change_consistent_with_repair=True,
            relevant_to_complaint=True,
            image_clarity_sufficient=True,
            observed_changes="Looks repaired.",
            suspicious_observations=[],
            uncertainties=[],
            prompt_injection_detected=False,
            advisory_confidence=0.95,
        )


def _setup_app(tmp_path: Path, *, vision_client=None):
    db_file = tmp_path / "e04_final_guards.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    storage_dir = tmp_path / "evidence"
    secret = "e04-final-guards-secret-key-32-chars!!"

    test_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=db_url,
        auth_secret_key=secret,
        sla_sweep_enabled=False,
        gemini_api_key="",
        chroma_persist_directory=str(tmp_path / "empty_chroma"),
        sla_model_path=str(tmp_path / "missing_sla.joblib"),
        rate_limit_enabled=False,
    )
    engine = create_engine(db_url, connect_args={"check_same_thread": False}, future=True)
    Base.metadata.create_all(engine)
    SessionMaker = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    storage = LocalSafeEvidenceStorage(storage_dir)

    now = datetime.now(timezone.utc)
    with SessionMaker() as db:
        db.add_all(
            [
                Department(
                    department_id="D001",
                    department_name="Public Works Department",
                    service_scope="Roads",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Nanded",
                    contact_email_demo="d001@example.invalid",
                    contact_channel="mock",
                    mock_webhook_id="MOCK-D001",
                    is_real_contact=False,
                    notes="Synthetic",
                ),
                Department(
                    department_id="D002",
                    department_name="Water Supply Department",
                    service_scope="Water",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Nanded",
                    contact_email_demo="d002@example.invalid",
                    contact_channel="mock",
                    mock_webhook_id="MOCK-D002",
                    is_real_contact=False,
                    notes="Synthetic",
                ),
                CategoryMaster(
                    category_id="C001",
                    category="Roads",
                    subcategory="Pothole repair",
                    responsible_department_id="D001",
                    responsible_department="Public Works Department",
                    default_assignee="PWD Officer",
                    sla_days=5,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="HIGH",
                    auto_resolution_allowed=True,
                    policy_note="Test",
                ),
            ]
        )
        for gid, ref in (
            ("grv-rej", "GRV-FIN-REJ"),
            ("grv-info", "GRV-FIN-INFO"),
            ("grv-reas", "GRV-FIN-REAS"),
            ("grv-id", "GRV-FIN-ID"),
        ):
            db.add(
                Grievance(
                    grievance_id=gid,
                    public_reference=ref,
                    citizen_session_id=f"sess-{gid}",
                    original_text="Pothole near Degloor Naka.",
                    normalised_text="Pothole near Degloor Naka.",
                    language="en",
                    category_id="C001",
                    department_id="D001",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Degloor Naka",
                    urgency="high",
                    status="IN_PROGRESS",
                    sensitive=False,
                    identity_hiding=False,
                    policy_decision="AUTO_ELIGIBLE",
                    policy_reason_codes_json="[]",
                    created_at=now - timedelta(days=1),
                    due_at=now + timedelta(days=4),
                    version=1,
                )
            )
        db.commit()

    app = create_application(test_settings, db_engine=engine)

    def _override_db():
        s = SessionMaker()
        try:
            yield s
        finally:
            s.close()

    def _actor(actor: ActorContext = Depends(get_current_actor)):
        return actor_context_to_ref(actor)

    def _svc(db=Depends(get_db)):
        return TransactionalFieldVerificationService(
            db=db,
            repository=SqlAlchemyEvidenceRepository(session=db, use_app_models=True),
            storage=storage,
            vision_client=vision_client,
            audit_sink=SqlAlchemyAuditSink(db),
            review_bridge=ExistingHumanReviewBridge(db),
        )

    def _case(id_or_ref: str, request: Request, db=Depends(get_db)) -> GrievanceCaseContext:  # noqa: ARG001
        g = db.scalar(
            select(Grievance).where(
                (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
            )
        )
        if g is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
        snap = GrievancePolicySnapshot(
            policy_version="V3_TEST",
            category_id=g.category_id,
            department_id=g.department_id,
            evidence_mode="before_after",
            sensitive=bool(g.sensitive),
            identity_hiding=bool(g.identity_hiding),
            auto_resolution_allowed=True,
            broad_location_taluka=g.broad_location_taluka,
            broad_location_locality=g.broad_location_locality,
        )
        return GrievanceCaseContext(
            grievance_id=g.grievance_id,
            public_reference=g.public_reference,
            complaint_text=g.original_text,
            category_label=g.category_id or "C001",
            citizen_owner_id=resolve_citizen_owner_actor_id(db, g),
            policy=snap,
        )

    def _case_by_ev(evidence_id: str, request: Request, db=Depends(get_db)) -> GrievanceCaseContext:
        ev = db.get(GrievanceEvidence, evidence_id)
        if ev is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
        return _case(ev.grievance_id, request, db)

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_fv_actor] = _actor
    app.dependency_overrides[get_fv_service] = _svc
    app.dependency_overrides[resolve_fv_case] = _case
    app.dependency_overrides[resolve_fv_case_by_evidence_id] = _case_by_ev
    return app, SessionMaker, secret, test_settings, storage_dir


def test_rejection_hits_e04_guard_distinct_states_and_locks_repeat_decisions(tmp_path: Path) -> None:
    app, SessionMaker, secret, _settings, _sdir = _setup_app(
        tmp_path, vision_client=_FavourableVisionDouble()
    )
    off = _hdr(secret, "OFFICER", "officer_pwd", dept="D001")
    off2 = _hdr(secret, "OFFICER", "officer_water", dept="D002")
    rev = _hdr(secret, "HUMAN_REVIEWER", "reviewer_01")
    img = _jpg(
        _make_textured_scene(seed=19),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:20 10:00:00", gps=(19.15, 77.31)),
    )

    with TestClient(app) as client:
        # Upload identical BEFORE & AFTER for GRV-FIN-REJ
        assert client.post("/api/grievances/GRV-FIN-REJ/evidence", headers=off, data={"evidence_role": "BEFORE"}, files={"file": ("b.jpg", img, "image/jpeg")}).status_code == 201
        assert client.post("/api/grievances/GRV-FIN-REJ/evidence", headers=off, data={"evidence_role": "AFTER"}, files={"file": ("a.jpg", img, "image/jpeg")}).status_code == 201

        ver = client.post("/api/grievances/GRV-FIN-REJ/field-verification/run", headers=off, json={"officer_remarks": "Checking identical reuse."}).json()
        vid = ver["verification_id"]
        assert ver["outcome"] == "HUMAN_REVIEW_REQUIRED"

        # Deterministic forensic conflict MUST override favourable advisory AI text!
        assert not any(f["code"] == "AI_REPAIR_CONSISTENT_ADVISORY" for f in ver["matched"])
        assert any(f["code"] == "DETERMINISTIC_FORENSIC_OVERRIDE" for f in ver["uncertain"])

        # Pending state check
        g_pending = client.get("/api/grievances/GRV-FIN-REJ/field-verification/resolution-gate", headers=off).json()
        assert g_pending["blocking_reason_code"] == "FIELD_VERIFICATION_REVIEW_REQUIRED"
        assert g_pending["requires_human_review"] is True
        assert "Pending human review" in g_pending["message"]

        # Reviewer rejects -> grievance returns to IN_PROGRESS (NOT RESOLVED)
        r_rej = client.post(
            f"/api/grievances/GRV-FIN-REJ/field-verification/{vid}/review-decision",
            headers=rev,
            json={"decision": "REJECTED", "reason": "Identical photo submitted; upload actual repair photo."},
        )
        assert r_rej.status_code == 200, r_rej.text

        # Repeated decision on the SAME verification snapshot is blocked (409)!
        r_dup = client.post(
            f"/api/grievances/GRV-FIN-REJ/field-verification/{vid}/review-decision",
            headers=rev,
            json={"decision": "APPROVED", "reason": "Trying to overwrite rejection on same ID."},
        )
        assert r_dup.status_code == 409
        assert "DECISION_ALREADY_RECORDED" in r_dup.json()["detail"]

        # Gate returns EXACT rejected state (NOT "Pending human review"!)
        g_rej = client.get("/api/grievances/GRV-FIN-REJ/field-verification/resolution-gate", headers=off).json()
        assert g_rej["allowed"] is False
        assert g_rej["blocking_reason_code"] == "FIELD_VERIFICATION_REJECTED"
        assert g_rej["requires_human_review"] is False
        assert g_rej["latest_review_decision"] == "REJECTED"
        assert "replacement evidence" in g_rej["message"].lower()

        # Re-running field verification WITHOUT replacing evidence MUST NOT bypass or reset rejection!
        r_ver2 = client.post(
            "/api/grievances/GRV-FIN-REJ/field-verification/run",
            headers=off,
            json={"officer_remarks": "Re-running without replacing rejected photos."},
        )
        assert r_ver2.status_code == 200, r_ver2.text
        ver2 = r_ver2.json()
        vid2 = ver2["verification_id"]
        assert vid2 != vid
        assert any(f["code"] == "PRIOR_REJECTION_STILL_ACTIVE" for f in ver2["suspicious"])

        # Gate MUST stay FIELD_VERIFICATION_REJECTED (NOT "Pending human review"!)
        g_rej_after_rerun = client.get(
            "/api/grievances/GRV-FIN-REJ/field-verification/resolution-gate", headers=off
        ).json()
        assert g_rej_after_rerun["allowed"] is False
        assert g_rej_after_rerun["blocking_reason_code"] == "FIELD_VERIFICATION_REJECTED"
        assert g_rej_after_rerun["requires_human_review"] is False
        assert g_rej_after_rerun["latest_review_decision"] == "REJECTED"

        # No new PENDING HumanReview may be queued for the unchanged rejected pair
        with SessionMaker() as db:
            pending_cnt = len(
                list(
                    db.scalars(
                        select(HumanReview).where(
                            HumanReview.grievance_id == "grv-rej",
                            HumanReview.decision == "PENDING",
                        )
                    )
                )
            )
            assert pending_cnt == 0
            g_state = db.get(Grievance, "grv-rej")
            assert g_state is not None and g_state.status == "IN_PROGRESS"

        # Attempting to APPROVE the newly generated V2 verification ID on the unchanged rejected pair MUST fail (409)!
        r_bypass_approve = client.post(
            f"/api/grievances/GRV-FIN-REJ/field-verification/{vid2}/review-decision",
            headers=rev,
            json={"decision": "APPROVED", "reason": "Trying to bypass rejection via rerun V2."},
        )
        assert r_bypass_approve.status_code == 409
        assert "EVIDENCE_PAIR_PREVIOUSLY_REJECTED" in r_bypass_approve.json()["detail"]

        # Historical verification records and rejection decision remain intact
        all_vers = client.get("/api/grievances/GRV-FIN-REJ/field-verification", headers=off).json()
        assert {v["verification_id"] for v in all_vers} >= {vid, vid2}

        # Approvals read endpoint enforces RBAC and exposes rejection reason
        assert client.get("/api/grievances/GRV-FIN-REJ/field-verification/approvals").status_code == 401
        assert client.get("/api/grievances/GRV-FIN-REJ/field-verification/approvals", headers=off2).status_code == 403
        approvals = client.get("/api/grievances/GRV-FIN-REJ/field-verification/approvals", headers=off).json()
        assert len(approvals) == 1 and approvals[0]["decision"] == "REJECTED"
        assert "actual repair photo" in approvals[0]["reason"]

        # Direct API RESOLVED AND CLOSED attempts MUST hit the Extension 04 guard (`409 FIELD_VERIFICATION_REJECTED`),
        # NOT the generic BR-03 `403 HUMAN_REVIEW_APPROVAL_REQUIRED`!
        for target_status in ("RESOLVED", "CLOSED"):
            r_blk = client.patch(
                "/api/grievances/grv-rej/status",
                headers=off,
                json={"status": target_status, "reason": "Attempting bypass after rejection."},
            )
            assert r_blk.status_code == 409, f"{target_status}: {r_blk.status_code} {r_blk.text}"
            assert "FIELD_VERIFICATION_REJECTED" in r_blk.json()["detail"]

        with SessionMaker() as db:
            g = db.get(Grievance, "grv-rej")
            assert g is not None and g.status == "IN_PROGRESS"
            e04_audits = list(
                db.scalars(
                    select(AuditEvent).where(
                        AuditEvent.entity_id == "grv-rej",
                        AuditEvent.action == "ATTEMPT_RESOLVE_BLOCKED_FIELD_VERIFICATION",
                        AuditEvent.policy_rule == "FIELD_VERIFICATION_REJECTED",
                    )
                )
            )
            assert len(e04_audits) == 2

        # Replacing AFTER photo invalidates old verification/rejection cleanly
        img_new = _jpg(
            _make_textured_scene(seed=91),
            exif_tiff=_build_tiff_exif(captured_at="2026:12:22 10:00:00", gps=(19.1502, 77.3102)),
        )
        assert client.post("/api/grievances/GRV-FIN-REJ/evidence", headers=off, data={"evidence_role": "AFTER"}, files={"file": ("a2.jpg", img_new, "image/jpeg")}).status_code == 201
        g_stale = client.get("/api/grievances/GRV-FIN-REJ/field-verification/resolution-gate", headers=off).json()
        assert g_stale["blocking_reason_code"] == "EVIDENCE_UPDATED_REVERIFICATION_REQUIRED"
        assert g_stale["approval_invalidated_by_new_evidence"] is True

        # INFO_REQUESTED with default OFFICER_AFTER keeps grievance IN_PROGRESS (NOT WAITING_FOR_CITIZEN!)
        client.post("/api/grievances/GRV-FIN-INFO/evidence", headers=off, data={"evidence_role": "BEFORE"}, files={"file": ("b.jpg", img, "image/jpeg")})
        client.post("/api/grievances/GRV-FIN-INFO/evidence", headers=off, data={"evidence_role": "AFTER"}, files={"file": ("a.jpg", img, "image/jpeg")})
        vid_info = client.post("/api/grievances/GRV-FIN-INFO/field-verification/run", headers=off, json={"officer_remarks": "Info test."}).json()["verification_id"]
        assert client.post(
            f"/api/grievances/GRV-FIN-INFO/field-verification/{vid_info}/review-decision",
            headers=rev,
            json={"decision": "INFO_REQUESTED", "reason": "Need wide angle street context photo.", "evidence_target": "OFFICER_AFTER"},
        ).status_code == 200
        with SessionMaker() as db:
            g_i = db.get(Grievance, "grv-info")
            assert g_i is not None and g_i.status == "IN_PROGRESS"
        g_info = client.get("/api/grievances/GRV-FIN-INFO/field-verification/resolution-gate", headers=off).json()
        assert g_info["blocking_reason_code"] == "ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER"
        assert g_info["requires_human_review"] is False
        assert "OFFICER_AFTER" in (g_info["latest_review_reason"] or "")
        r_info_blk = client.patch("/api/grievances/grv-info/status", headers=off, json={"status": "RESOLVED", "reason": "Bypass after info req"})
        assert r_info_blk.status_code == 409 and "ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER" in r_info_blk.json()["detail"]

        # Re-running verification on unchanged INFO_REQUESTED pair preserves request state
        client.post("/api/grievances/GRV-FIN-INFO/field-verification/run", headers=off, json={"officer_remarks": "Rerun after info req."})
        g_info2 = client.get("/api/grievances/GRV-FIN-INFO/field-verification/resolution-gate", headers=off).json()
        assert g_info2["blocking_reason_code"] == "ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER"

        # REASSIGNED distinct state
        client.post("/api/grievances/GRV-FIN-REAS/evidence", headers=off, data={"evidence_role": "BEFORE"}, files={"file": ("b.jpg", img, "image/jpeg")})
        client.post("/api/grievances/GRV-FIN-REAS/evidence", headers=off, data={"evidence_role": "AFTER"}, files={"file": ("a.jpg", img, "image/jpeg")})
        vid_reas = client.post("/api/grievances/GRV-FIN-REAS/field-verification/run", headers=off, json={"officer_remarks": "Reassigned test."}).json()["verification_id"]
        assert client.post(f"/api/grievances/GRV-FIN-REAS/field-verification/{vid_reas}/review-decision", headers=rev, json={"decision": "REASSIGNED", "reason": "Reassigned to senior field engineer."}).status_code == 200
        g_reas = client.get("/api/grievances/GRV-FIN-REAS/field-verification/resolution-gate", headers=off).json()
        assert g_reas["blocking_reason_code"] == "FIELD_VERIFICATION_REASSIGNED"
        assert g_reas["requires_human_review"] is True


def test_human_review_reason_syncs_latest_verification_id_and_preserves_prefix(tmp_path: Path) -> None:
    app, SessionMaker, secret, _settings, _sdir = _setup_app(tmp_path)
    off = _hdr(secret, "OFFICER", "officer_pwd", dept="D001")
    img = _jpg(
        _make_textured_scene(seed=55),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:20 10:00:00", gps=(19.15, 77.31)),
    )
    with SessionMaker() as db:
        db.add(
            HumanReview(
                review_id="hr-pre-id",
                grievance_id="grv-id",
                reason_codes_json=json.dumps(["LOW_CLASSIFICATION_CONFIDENCE"]),
                decision="PENDING",
                reason="Pre-existing classification hold.",
            )
        )
        db.commit()

    with TestClient(app) as client:
        client.post("/api/grievances/GRV-FIN-ID/evidence", headers=off, data={"evidence_role": "BEFORE"}, files={"file": ("b.jpg", img, "image/jpeg")})
        client.post("/api/grievances/GRV-FIN-ID/evidence", headers=off, data={"evidence_role": "AFTER"}, files={"file": ("a.jpg", img, "image/jpeg")})
        vid1 = client.post("/api/grievances/GRV-FIN-ID/field-verification/run", headers=off, json={"officer_remarks": "Run 1"}).json()["verification_id"]
        vid2 = client.post("/api/grievances/GRV-FIN-ID/field-verification/run", headers=off, json={"officer_remarks": "Run 2"}).json()["verification_id"]
        assert vid1 != vid2

    with SessionMaker() as db:
        hr = db.get(HumanReview, "hr-pre-id")
        assert hr is not None
        assert "Pre-existing classification hold." in (hr.reason or "")
        assert vid2 in (hr.reason or "")
        assert vid1 not in (hr.reason or "")


def test_mock_vision_identical_guard_and_production_never_uses_mock(tmp_path: Path) -> None:
    img = _jpg(_make_textured_scene(seed=33))
    mock = MockVisionClient(
        result=GeminiVisualComparisonResult(
            same_issue_or_location=True,
            change_consistent_with_repair=True,
            observed_changes="Dark patch replaces pothole.",
            advisory_confidence=0.9,
        )
    )
    res = mock.compare_evidence_images(
        complaint_text="Pothole",
        category_label="C001",
        officer_remarks="Fixed",
        before_bytes=img,
        before_mime="image/jpeg",
        after_bytes=img,
        after_mime="image/jpeg",
        allow_external=True,
    )
    assert res.change_consistent_with_repair is False
    assert "identical" in res.observed_changes.lower()
    assert "pothole" not in res.observed_changes.lower()

    # Production factory MUST never silently instantiate MockVisionClient
    db_file = tmp_path / "prod_check.db"
    engine = create_engine(f"sqlite:///{db_file.as_posix()}", future=True)
    Base.metadata.create_all(engine)
    SessionMaker = sessionmaker(bind=engine, future=True)
    prod_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=f"sqlite:///{db_file.as_posix()}",
        gemini_api_key="",
        sla_sweep_enabled=False,
    )
    with SessionMaker() as db:
        svc = build_production_fv_service(
            db, app_settings=prod_settings, storage_dir=tmp_path / "ev", enable_gemini=True
        )
        assert svc.vision_client is None
        assert svc.require_officer_department_scope is False


def test_lanczos_crop_ncc_detects_high_frequency_textured_crop_without_lowering_threshold() -> None:
    """High-frequency road-like crops with slight offsets must pass NCC >= 0.85 (no threshold lowering)."""
    from app.services.image_forensics import (
        CROP_NCC_THRESHOLD,
        compute_image_fingerprints,
        detect_cropped_copy_ncc,
        validate_and_decode_image,
    )

    assert CROP_NCC_THRESHOLD == 0.85

    def _make_high_freq_road(seed: int, *, phase_flip: bool = False) -> Image.Image:
        rng = np.random.default_rng(seed)
        # Broad gradient + fine high-frequency gravel noise (reproduces aliasing failure on bilinear resize)
        y, x = np.mgrid[0:675, 0:1200]
        if phase_flip:
            base = (120 + 55 * np.cos(x / 110.0) - 45 * np.sin(y / 95.0)).astype(np.float32)
        else:
            base = (80 + 55 * np.sin(x / 190.0) + 45 * np.cos(y / 140.0)).astype(np.float32)
        gravel = rng.normal(0.0, 28.0, size=(675, 1200)).astype(np.float32)
        gray = np.clip(base + gravel, 0, 255).astype(np.uint8)
        return Image.fromarray(np.stack([gray, gray, gray], axis=-1), mode="RGB")

    src = _make_high_freq_road(seed=101)
    # 75% crop shifted 6px off center (144, 81) — matches realistic demo crop failure mode
    cropped = src.crop((144, 81, 1044, 587))
    unrelated = _make_high_freq_road(seed=202, phase_flip=True)

    b_src = _jpg(np.asarray(src, dtype=np.uint8))
    b_crop = _jpg(np.asarray(cropped, dtype=np.uint8))
    b_unrel = _jpg(np.asarray(unrelated, dtype=np.uint8))

    fp_src = compute_image_fingerprints(b_src, validate_and_decode_image(b_src))
    fp_crop = compute_image_fingerprints(b_crop, validate_and_decode_image(b_crop))
    fp_unrel = compute_image_fingerprints(b_unrel, validate_and_decode_image(b_unrel))

    crop_score, crop_region = detect_cropped_copy_ncc(fp_src, fp_crop)
    unrel_score, _ = detect_cropped_copy_ncc(fp_src, fp_unrel)

    assert crop_score >= CROP_NCC_THRESHOLD, f"Expected >= {CROP_NCC_THRESHOLD}, got {crop_score} ({crop_region})"
    assert unrel_score < CROP_NCC_THRESHOLD, f"Unexpected false positive on unrelated image: {unrel_score}"


def test_officer_department_scope_required_in_production(tmp_path: Path) -> None:
    """Match origin/main grievance_service.py: production OFFICER must have a department_id."""
    import pytest

    from app.schemas.field_verification_models import ActorRef
    from app.services.field_verification_service import (
        EvidenceAccessError,
        _enforce_evidence_access,
    )

    policy = GrievancePolicySnapshot(
        policy_version="V3_TEST",
        evidence_mode="before_after",
        department_id="D001",
    )
    unscoped_officer = ActorRef(actor_type="OFFICER", actor_id="off-unscoped", department_id=None)
    scoped_officer = ActorRef(actor_type="OFFICER", actor_id="off-d001", department_id="D001")
    district_supervisor = ActorRef(actor_type="SUPERVISOR", actor_id="sup-dist", department_id=None)

    with pytest.raises(EvidenceAccessError, match="OFFICER_DEPARTMENT_SCOPE_REQUIRED"):
        _enforce_evidence_access(
            unscoped_officer,
            policy,
            action="read",
            require_officer_department_scope=True,
        )

    # Scoped officer and district-admin supervisor remain authorized
    _enforce_evidence_access(
        scoped_officer,
        policy,
        action="read",
        require_officer_department_scope=True,
    )
    _enforce_evidence_access(
        district_supervisor,
        policy,
        action="read",
        require_officer_department_scope=True,
    )

    # Wiring factory enables the flag automatically in production mode
    db_file = tmp_path / "prod_scope.db"
    engine = create_engine(f"sqlite:///{db_file.as_posix()}", future=True)
    Base.metadata.create_all(engine)
    SessionMaker = sessionmaker(bind=engine, future=True)
    prod_settings = Settings(
        _env_file=None,
        app_env="production",
        database_url=f"sqlite:///{db_file.as_posix()}",
        auth_secret_key="x" * 40,
        checkpoint_encryption_key="y" * 44,
        gemini_api_key="",
        sla_sweep_enabled=False,
    )
    with SessionMaker() as db:
        svc = build_production_fv_service(
            db, app_settings=prod_settings, storage_dir=tmp_path / "ev_prod", enable_gemini=False
        )
        assert svc.require_officer_department_scope is True


def test_historical_review_links_distinct_verifications_and_decisions_across_replacement(tmp_path: Path) -> None:
    """GRV-REAL-GPS regression: historical INFO_REQUESTED review and new REJECTED review must expose
    distinct linked_review_id values on both verifications and approvals, keep both reviews intact,
    block stale snapshot decisions (409), and continue blocking RESOLVED/CLOSED (409)."""
    app, SessionMaker, secret, _settings, _sdir = _setup_app(tmp_path)
    off = _hdr(secret, "OFFICER", "officer_pwd", dept="D001")
    rev = _hdr(secret, "HUMAN_REVIEWER", "rev_1")

    img_before = _jpg(
        _make_textured_scene(seed=11),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:28 10:00:00", gps=(19.1550, 77.3100)),
    )
    img_after_v1_bad_gps = _jpg(
        _make_textured_scene(seed=22),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:29 12:00:00", gps=(18.5204, 73.8567)),  # Pune (~370 km)
    )
    img_after_v2_dup = _jpg(
        _make_textured_scene(seed=33),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:29 15:00:00", gps=(19.1552, 77.3103)),
    )

    with TestClient(app) as client:
        # Another grievance already holds img_after_v2_dup so replacement triggers EXACT_SHA256 reuse
        assert client.post(
            "/api/grievances/GRV-FIN-REAS/evidence",
            headers=off,
            data={"evidence_role": "AFTER"},
            files={"file": ("other.jpg", img_after_v2_dup, "image/jpeg")},
        ).status_code == 201

        # 1. BEFORE v1 + AFTER v1 (bad GPS) -> verify -> Review 1 (INFO_REQUESTED from OFFICER_AFTER)
        assert client.post(
            "/api/grievances/GRV-FIN-INFO/evidence",
            headers=off,
            data={"evidence_role": "BEFORE"},
            files={"file": ("b1.jpg", img_before, "image/jpeg")},
        ).status_code == 201
        assert client.post(
            "/api/grievances/GRV-FIN-INFO/evidence",
            headers=off,
            data={"evidence_role": "AFTER"},
            files={"file": ("a1_bad_gps.jpg", img_after_v1_bad_gps, "image/jpeg")},
        ).status_code == 201
        vr1 = client.post(
            "/api/grievances/GRV-FIN-INFO/field-verification/run",
            headers=off,
            json={"officer_remarks": "Initial v1 upload."},
        ).json()
        vid1 = vr1["verification_id"]
        assert client.post(
            f"/api/grievances/GRV-FIN-INFO/field-verification/{vid1}/review-decision",
            headers=rev,
            json={
                "decision": "INFO_REQUESTED",
                "reason": "GPS mismatch ~370 km; upload actual site photo.",
                "evidence_target": "OFFICER_AFTER",
            },
        ).status_code == 200

        # 2. Officer uploads replacement AFTER v2 (good GPS, exact duplicate of GRV-FIN-REAS) -> verify -> Review 2 (REJECTED)
        assert client.post(
            "/api/grievances/GRV-FIN-INFO/evidence",
            headers=off,
            data={"evidence_role": "AFTER"},
            files={"file": ("a2_dup.jpg", img_after_v2_dup, "image/jpeg")},
        ).status_code == 201
        vr2 = client.post(
            "/api/grievances/GRV-FIN-INFO/field-verification/run",
            headers=off,
            json={"officer_remarks": "Replacement v2 upload."},
        ).json()
        vid2 = vr2["verification_id"]
        assert vid1 != vid2
        assert client.post(
            f"/api/grievances/GRV-FIN-INFO/field-verification/{vid2}/review-decision",
            headers=rev,
            json={
                "decision": "REJECTED",
                "reason": "Replacement v2 matches existing photo on another grievance.",
            },
        ).status_code == 200

        # 3. API responses expose DISTINCT linked_review_id values on both verifications and approvals
        vers = client.get("/api/grievances/GRV-FIN-INFO/field-verification", headers=rev).json()
        ver_by_id = {v["verification_id"]: v for v in vers}
        assert ver_by_id[vid1]["after_evidence_version"] == 1
        assert ver_by_id[vid2]["after_evidence_version"] == 2
        hr1_id = ver_by_id[vid1]["linked_review_id"]
        hr2_id = ver_by_id[vid2]["linked_review_id"]
        assert hr1_id and hr2_id and hr1_id != hr2_id

        approvals = client.get("/api/grievances/GRV-FIN-INFO/field-verification/approvals", headers=rev).json()
        app_by_ver = {a["verification_id"]: a for a in approvals}
        assert app_by_ver[vid1]["decision"] == "INFO_REQUESTED"
        assert app_by_ver[vid1]["linked_review_id"] == hr1_id
        assert app_by_ver[vid2]["decision"] == "REJECTED"
        assert app_by_ver[vid2]["linked_review_id"] == hr2_id

        # 4. Stale historical decision attempt is rejected (409)
        r_stale = client.post(
            f"/api/grievances/GRV-FIN-INFO/field-verification/{vid1}/review-decision",
            headers=rev,
            json={"decision": "APPROVED", "reason": "Attempting stale override."},
        )
        assert r_stale.status_code == 409

        # 5. Unauthorized RESOLVED / CLOSED remain blocked (409 FIELD_VERIFICATION_REJECTED)
        for target_status in ("RESOLVED", "CLOSED"):
            r_blk = client.patch(
                "/api/grievances/grv-info/status",
                headers=off,
                json={"status": target_status, "reason": "Bypass after rejection."},
            )
            assert r_blk.status_code == 409
            assert "FIELD_VERIFICATION_REJECTED" in r_blk.json()["detail"]

    with SessionMaker() as db:
        hr_rows = list(
            db.scalars(select(HumanReview).where(HumanReview.grievance_id == "grv-info"))
        )
        assert {r.review_id for r in hr_rows} == {hr1_id, hr2_id}
        g = db.get(Grievance, "grv-info")
        assert g is not None and g.status == "IN_PROGRESS"
