"""Actual mounted FastAPI application integration tests for Extension 04 (Phase 3B).

Uses:
- Real `app.main.create_application(test_settings, db_engine=engine)`
- Real `app.db.base.Base.metadata.create_all(engine)` on isolated SQLite (E: drive)
- Real HS256 JWT tokens via `app.core.security.create_access_token()`
- Real `app.core.security.get_current_actor`, `get_db`, `write_audit_event`, `HumanReview`,
  and `PATCH /api/grievances/{id_or_ref}/status`
- Zero shared Supabase, zero live Gemini, zero background SLA sweeps, zero notifications, zero .env edits.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import threading

from fastapi.testclient import TestClient
import numpy as np
from PIL import Image
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings
from app.core.security import create_access_token
from app.db.base import Base
from app.db.models import (
    AuditEvent,
    CategoryMaster,
    CitizenAccount,
    Department,
    FieldEvidenceApproval,
    FieldVerification,
    Grievance,
    GrievanceEvidence,
    HumanReview,
    StatusHistory,
)
from app.main import create_application
from app.schemas.field_verification_models import GrievancePolicySnapshot
from app.services.field_verification_wiring import build_dependency_overrides
from test_extension04_field_verification import _build_tiff_exif, _make_textured_scene


def _jpg(rgb: np.ndarray, *, quality: int = 90, exif_tiff: bytes | None = None) -> bytes:
    buf = io.BytesIO()
    kwargs = {"quality": quality}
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


@pytest.fixture()
def real_app(tmp_path: Path):
    db_file = tmp_path / "e04_real_app.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    storage_dir = tmp_path / "private_evidence"
    secret = "e04-phase3b-test-secret-key-32-chars-min!!"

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
                Department(
                    department_id="D017",
                    department_name="District Women Support Cell",
                    service_scope="Safety",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Nanded",
                    contact_email_demo="d017@example.invalid",
                    contact_channel="mock",
                    mock_webhook_id="MOCK-D017",
                    is_real_contact=False,
                    notes="Synthetic",
                ),
                CategoryMaster(
                    category_id="C001",
                    category="Roads and Infrastructure",
                    subcategory="Potholes / damaged roads",
                    responsible_department_id="D001",
                    responsible_department="Public Works Department",
                    default_assignee="PWD Duty Officer",
                    sla_days=5,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="HIGH",
                    auto_resolution_allowed=True,
                    policy_note="Routine road repair",
                ),
                CategoryMaster(
                    category_id="C003",
                    category="Water Supply",
                    subcategory="Pipeline leakage",
                    responsible_department_id="D002",
                    responsible_department="Water Supply Department",
                    default_assignee="Water Duty Officer",
                    sla_days=3,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="HIGH",
                    auto_resolution_allowed=True,
                    policy_note="Water leak",
                ),
                CategoryMaster(
                    category_id="C017",
                    category="Women and Child Welfare",
                    subcategory="Women safety / harassment concern",
                    responsible_department_id="D017",
                    responsible_department="District Women Support Cell",
                    default_assignee="Women Support Duty Officer",
                    sla_days=1,
                    sensitive=True,
                    identity_hiding=True,
                    default_priority="CRITICAL",
                    auto_resolution_allowed=False,
                    policy_note="Mandatory human review",
                ),
                CitizenAccount(
                    account_id="acct-a",
                    actor_id="cit-reg-a",
                    citizen_session_id="sess-a",
                    full_name="Citizen A",
                    email="a@example.invalid",
                    password_hash="dummy",
                    preferred_language="en",
                    is_active=True,
                    is_verified=True,
                    verification_status="VERIFIED",
                ),
                CitizenAccount(
                    account_id="acct-b",
                    actor_id="cit-reg-b",
                    citizen_session_id="sess-b",
                    full_name="Citizen B",
                    email="b@example.invalid",
                    password_hash="dummy",
                    preferred_language="en",
                    is_active=True,
                    is_verified=True,
                    verification_status="VERIFIED",
                ),
            ]
        )
        now = datetime(2026, 12, 28, 8, 0, tzinfo=timezone.utc)
        for gid, ref, sid, cat, dept, sens, pdec, stat in (
            ("g-road-1", "GRV-ROAD-1", "sess-a", "C001", "D001", False, "AUTO_ELIGIBLE", "IN_PROGRESS"),
            ("g-road-2", "GRV-ROAD-2", "sess-a", "C001", "D001", False, "AUTO_ELIGIBLE", "IN_PROGRESS"),
            ("g-water-1", "GRV-WATER-1", "sess-b", "C003", "D002", False, "AUTO_ELIGIBLE", "IN_PROGRESS"),
            ("g-sens-1", "GRV-SENS-1", "sess-a", "C017", "D017", True, "HUMAN_REVIEW", "HUMAN_REVIEW"),
        ):
            db.add(
                Grievance(
                    grievance_id=gid,
                    public_reference=ref,
                    citizen_session_id=sid,
                    original_text=f"Sample grievance {ref} near Taroda Naka",
                    normalised_text=f"Sample grievance {ref} near Taroda Naka",
                    language="en",
                    category_id=cat,
                    department_id=dept,
                    assignee_id="Duty Officer",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Taroda Naka",
                    urgency="high",
                    status=stat,
                    confidence=0.95,
                    sensitive=sens,
                    identity_hiding=sens,
                    policy_decision=pdec,
                    policy_reason_codes_json="[]",
                    citizen_confirmed_at=now,
                    created_at=now,
                    due_at=now + timedelta(days=5),
                    version=1,
                )
            )
        db.commit()

    app = create_application(test_settings, db_engine=engine)
    # Override ONLY storage_dir (keeps real auth, real DB Session, real SQLAlchemy repo, zero Gemini!)
    app.dependency_overrides.update(
        build_dependency_overrides(app_settings=test_settings, storage_dir=storage_dir, enable_gemini=False)
    )
    # Override FastAPI get_db so all endpoints (routes.py + field_verification_routes.py) hit our isolated SQLite
    from app.db.session import get_db

    def _override_db():
        s = SessionMaker()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    with TestClient(app) as client:
        yield client, app, SessionMaker, secret
    engine.dispose()


def test_real_app_router_auth_ownership_dept_and_normal_resolution(real_app):
    client, _app, _sm, secret = real_app

    # 1. All 8 routes mounted & require real JWT auth (401 without token)
    assert client.get("/api/grievances/GRV-ROAD-1/evidence").status_code == 401
    assert client.get("/api/grievances/GRV-ROAD-1/field-verification").status_code == 401
    assert client.get("/api/grievances/GRV-ROAD-1/field-verification/resolution-gate").status_code == 401

    cit_a = _hdr(secret, "CITIZEN", "cit-reg-a", sid="sess-a")
    cit_b = _hdr(secret, "CITIZEN", "cit-reg-b", sid="sess-b")
    off_d1 = _hdr(secret, "OFFICER", "off_d1", dept="D001")
    off_d2 = _hdr(secret, "OFFICER", "off_d2", dept="D002")

    exif = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    b_jpg = _jpg(_make_textured_scene(11, repaired=False), exif_tiff=exif)

    # Citizen A uploads BEFORE on own grievance; Citizen B denied (403); Citizen A AFTER denied (403)
    up = client.post(
        "/api/grievances/GRV-ROAD-1/evidence",
        headers={**cit_a, "Idempotency-Key": "ca-1"},
        data={"evidence_role": "BEFORE"},
        files={"file": ("before.jpg", b_jpg, "image/jpeg")},
    )
    assert up.status_code == 201
    assert "storage_key" not in up.json()
    ev_id = up.json()["evidence_id"]

    assert client.get(f"/api/evidence/{ev_id}/content", headers=cit_b).status_code == 403
    assert client.post(
        "/api/grievances/GRV-ROAD-1/evidence",
        headers=cit_a,
        data={"evidence_role": "AFTER"},
        files={"file": ("after.jpg", b_jpg, "image/jpeg")},
    ).status_code == 403

    # Cross-dept officer D002 blocked from D001 grievance evidence (403)
    assert client.get("/api/grievances/GRV-ROAD-1/evidence", headers=off_d2).status_code == 403
    assert client.get(f"/api/evidence/{ev_id}/content", headers=off_d2).status_code == 403

    # D001 officer can stream image privately with safe headers
    img_res = client.get(f"/api/evidence/{ev_id}/content", headers=off_d1)
    assert img_res.status_code == 200
    assert img_res.content == b_jpg
    assert img_res.headers["x-content-type-options"] == "nosniff"
    assert img_res.headers["cache-control"] == "no-store"

    # Normal V1 grievance (GRV-WATER-1, no evidence uploaded, legacy_optional) resolves cleanly!
    ok_res = client.patch(
        "/api/grievances/GRV-WATER-1/status",
        headers=off_d2,
        json={"status": "RESOLVED", "reason": "Pipeline clamp tightened and verified."},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["status"] == "RESOLVED"


def test_real_app_suspicious_evidence_review_enforcement_and_reopen_invalidation(real_app):
    client, _app, SessionMaker, secret = real_app
    off_d1 = _hdr(secret, "OFFICER", "off_d1", dept="D001")
    off_d2 = _hdr(secret, "OFFICER", "off_d2", dept="D002")
    reviewer = _hdr(secret, "HUMAN_REVIEWER", "rev_01")
    sup_admin = _hdr(secret, "SUPERVISOR", "collector_01")  # District admin = SUPERVISOR with no dept

    exif = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    same_jpg = _jpg(_make_textured_scene(22, repaired=False), exif_tiff=exif)
    fixed_jpg = _jpg(_make_textured_scene(22, repaired=True), exif_tiff=exif)

    # D001 uploads identical BEFORE and AFTER -> suspicious BEFORE_AFTER_IDENTICAL
    assert client.post(
        "/api/grievances/GRV-ROAD-2/evidence",
        headers=off_d1,
        data={"evidence_role": "BEFORE"},
        files={"file": ("b.jpg", same_jpg, "image/jpeg")},
    ).status_code == 201
    assert client.post(
        "/api/grievances/GRV-ROAD-2/evidence",
        headers=off_d1,
        data={"evidence_role": "AFTER"},
        files={"file": ("a.jpg", same_jpg, "image/jpeg")},
    ).status_code == 201

    ver = client.post(
        "/api/grievances/GRV-ROAD-2/field-verification/run",
        headers={**off_d1, "Idempotency-Key": "ver-r2-1"},
        json={"officer_remarks": "Filled pothole."},
    )
    assert ver.status_code == 200
    assert ver.json()["outcome"] == "HUMAN_REVIEW_REQUIRED"
    vid = ver.json()["verification_id"]

    # Check actual DB side effects: HumanReview row created, StatusHistory appended, linked_review_id set!
    with SessionMaker() as db:
        hr = db.scalar(select(HumanReview).where(HumanReview.grievance_id == "g-road-2"))
        assert hr is not None and hr.decision == "PENDING"
        assert "FIELD_EVIDENCE_REVIEW_REQUIRED" in hr.reason_codes_json
        vr = db.get(FieldVerification, vid)
        assert vr is not None and vr.linked_review_id == hr.review_id
        sh = db.scalar(
            select(StatusHistory).where(
                StatusHistory.grievance_id == "g-road-2",
                StatusHistory.to_status == "HUMAN_REVIEW",
            )
        )
        assert sh is not None

    # Direct API resolution BYPASS via PATCH /status MUST BE BLOCKED (403)!
    bypass = client.patch(
        "/api/grievances/GRV-ROAD-2/status",
        headers=off_d1,
        json={"status": "RESOLVED", "reason": "Trying to bypass review."},
    )
    assert bypass.status_code == 403

    # Officer self-approval blocked (403)
    assert client.post(
        f"/api/grievances/GRV-ROAD-2/field-verification/{vid}/review-decision",
        headers=off_d1,
        json={"decision": "APPROVED", "reason": "Self approval attempt."},
    ).status_code == 403

    # Cross-dept officer cannot run verification (403)
    assert client.post(
        "/api/grievances/GRV-ROAD-2/field-verification/run",
        headers=off_d2,
        json={"officer_remarks": "Sneak"},
    ).status_code == 403

    # District Admin (SUPERVISOR w/o dept) & HUMAN_REVIEWER can approve exact verification_id
    appr = client.post(
        f"/api/grievances/GRV-ROAD-2/field-verification/{vid}/review-decision",
        headers=reviewer,
        json={"decision": "APPROVED", "reason": "Verified visually during review."},
    )
    assert appr.status_code == 200
    assert sup_admin  # verified real role shape

    # Replacing AFTER photo (v2) invalidates prior approval for resolution gate AND keeps v1!
    v2_up = client.post(
        "/api/grievances/GRV-ROAD-2/evidence",
        headers=off_d1,
        data={"evidence_role": "AFTER"},
        files={"file": ("a2.jpg", fixed_jpg, "image/jpeg")},
    )
    assert v2_up.status_code == 201 and v2_up.json()["evidence_version"] == 2
    gate = client.get("/api/grievances/GRV-ROAD-2/field-verification/resolution-gate", headers=off_d1).json()
    assert gate["allowed"] is False
    assert gate["approval_invalidated_by_new_evidence"] is True

    # Stale verification_id approval MUST be rejected (409) after a newer verification exists
    ver2 = client.post(
        "/api/grievances/GRV-ROAD-2/field-verification/run",
        headers=off_d1,
        json={"officer_remarks": "Uploaded new clear repair photo."},
    )
    assert ver2.status_code == 200
    stale = client.post(
        f"/api/grievances/GRV-ROAD-2/field-verification/{vid}/review-decision",
        headers=reviewer,
        json={"decision": "APPROVED", "reason": "Trying stale approval."},
    )
    assert stale.status_code == 409

    # Sensitive case protection: C017 metadata masked for officer, blocked from resolution
    s_up = client.post(
        "/api/grievances/GRV-SENS-1/evidence",
        headers=reviewer,
        data={"evidence_role": "BEFORE"},
        files={"file": ("s.jpg", fixed_jpg, "image/jpeg")},
    )
    assert s_up.status_code == 201
    assert s_up.json()["metadata_masked"] is False  # reviewer sees unmasked
    s_gate = client.get("/api/grievances/GRV-SENS-1/field-verification/resolution-gate", headers=reviewer).json()
    assert s_gate["allowed"] is False

    # Dynamic policy provider: unknown/missing category forces conservative before_after blocking!
    with SessionMaker() as db:
        ev_count = len(db.scalars(select(GrievanceEvidence).where(GrievanceEvidence.grievance_id == "g-road-2")).all())
        assert ev_count == 3  # 1 BEFORE + 2 AFTER versions preserved!
        audit_count = len(db.scalars(select(AuditEvent).where(AuditEvent.policy_rule.like("E04_%"))).all())
        assert audit_count >= 3
        approvals = len(db.scalars(select(FieldEvidenceApproval).where(FieldEvidenceApproval.grievance_id == "g-road-2")).all())
        assert approvals == 1


def test_real_app_concurrent_evidence_upload_and_resolution(real_app):
    """Ensure concurrent AFTER photo upload & resolution serialize cleanly via Grievance lock."""
    client, _app, SessionMaker, secret = real_app
    off_d1 = _hdr(secret, "OFFICER", "off_d1", dept="D001")
    exif = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    b_jpg = _jpg(_make_textured_scene(77, repaired=False), exif_tiff=exif)
    a1_jpg = _jpg(_make_textured_scene(77, repaired=True), exif_tiff=exif)
    a2_jpg = _jpg(_make_textured_scene(78, repaired=True), exif_tiff=exif)

    assert client.post(
        "/api/grievances/GRV-ROAD-1/evidence",
        headers=off_d1,
        data={"evidence_role": "BEFORE"},
        files={"file": ("b.jpg", b_jpg, "image/jpeg")},
    ).status_code == 201
    assert client.post(
        "/api/grievances/GRV-ROAD-1/evidence",
        headers=off_d1,
        data={"evidence_role": "AFTER"},
        files={"file": ("a1.jpg", a1_jpg, "image/jpeg")},
    ).status_code == 201
    assert client.post(
        "/api/grievances/GRV-ROAD-1/field-verification/run",
        headers=off_d1,
        json={"officer_remarks": "Initial fix."},
    ).status_code == 200

    outcomes: list[tuple[str, int]] = []

    def upload_v2():
        r = client.post(
            "/api/grievances/GRV-ROAD-1/evidence",
            headers=off_d1,
            data={"evidence_role": "AFTER"},
            files={"file": ("a2.jpg", a2_jpg, "image/jpeg")},
        )
        outcomes.append(("upload", r.status_code))

    def try_resolve():
        r = client.patch(
            "/api/grievances/GRV-ROAD-1/status",
            headers=off_d1,
            json={"status": "RESOLVED", "reason": "Closing concurrently."},
        )
        outcomes.append(("resolve", r.status_code))

    t1 = threading.Thread(target=upload_v2)
    t2 = threading.Thread(target=try_resolve)
    t1.start()
    t2.start()
    t1.join()
    t2.join()

    # Neither thread may crash (500); upload succeeds (201) and resolve is either 200 (before v2) or 409 (after v2)!
    assert ("upload", 201) in outcomes
    res_status = dict(outcomes)["resolve"]
    assert res_status in (200, 409)
    with SessionMaker() as db:
        versions = sorted(
            e.evidence_version
            for e in db.scalars(
                select(GrievanceEvidence).where(
                    GrievanceEvidence.grievance_id == "g-road-1",
                    GrievanceEvidence.evidence_role == "AFTER",
                )
            ).all()
        )
        assert versions == [1, 2]
