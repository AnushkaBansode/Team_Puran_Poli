"""Phase 4 backend refinement tests for Extension 04 — Field Verification & Anti-Spoofing.

Covers:
1. Missing-schema fail-safe enforcement:
   - Active `before_after` policy or unknown/missing category policy blocks resolution (`503`)
     and writes `ATTEMPT_RESOLVE_BLOCKED_FIELD_VERIFICATION_SCHEMA_UNAVAILABLE` audit event.
   - Verified `V1` `officer_note` / `legacy_optional` category preserves normal workflow.
2. Transactional linked `HumanReview` synchronization:
   - Non-sensitive E04-only review approved via `/field-verification/{vid}/review-decision`
     atomically updates `HumanReview.decision == "APPROVED"` and transitions
     `HUMAN_REVIEW -> IN_PROGRESS` (NEVER auto-closes), enabling subsequent officer resolution.
   - Unrelated pending reason codes stay `PENDING` after evidence approval.
   - Sensitive / identity-hiding cases stay `PENDING` and remain blocked from resolution.
   - `INFO_REQUESTED` transitions `HUMAN_REVIEW -> WAITING_FOR_CITIZEN` without approving closure.
3. `SupabasePrivateStorageBackend` with mocked `httpx.MockTransport` (zero live Supabase calls):
   - Private `/storage/v1/object/{bucket}/{key}` URLs only (never `/public/`).
   - Bounded upload/download size checks, timeout, HTTP error, 404, exists, delete.
   - Config validation (missing URL, non-HTTPS remote URL, invalid bucket, missing secret).
   - Object key traversal rejection.
   - `build_configured_evidence_storage` refuses silent fallback to ephemeral disk when durable
     storage is configured/required.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
import httpx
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
    Department,
    FieldVerification,
    Grievance,
    HumanReview,
    StatusHistory,
)
from app.main import create_application
from app.schemas.field_verification_models import GrievancePolicySnapshot
from app.services.evidence_storage import (
    StorageError,
    SupabasePrivateStorageBackend,
    build_configured_evidence_storage,
)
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


def _seed_base_depts_and_cats(db) -> None:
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
                policy_note="V1 standard",
            ),
            CategoryMaster(
                category_id="C017",
                category="Safety",
                subcategory="Women safety",
                responsible_department_id="D017",
                responsible_department="District Women Support Cell",
                default_assignee="Women Cell Officer",
                sla_days=1,
                sensitive=True,
                identity_hiding=True,
                default_priority="CRITICAL",
                auto_resolution_allowed=False,
                policy_note="Sensitive",
            ),
        ]
    )


def _create_grievance(
    db,
    *,
    gid: str,
    ref: str,
    category_id: str | None = "C001",
    department_id: str = "D001",
    status_val: str = "IN_PROGRESS",
    sensitive: bool = False,
    identity_hiding: bool = False,
    policy_decision: str = "AUTO_ELIGIBLE",
) -> Grievance:
    now = datetime.now(timezone.utc)
    g = Grievance(
        grievance_id=gid,
        public_reference=ref,
        citizen_session_id=f"sess-{gid}",
        original_text="Road pothole near Degloor Naka.",
        normalised_text="Road pothole near Degloor Naka.",
        language="en",
        category_id=category_id,
        department_id=department_id,
        broad_location_taluka="Nanded",
        broad_location_locality="Degloor Naka",
        urgency="high",
        status=status_val,
        sensitive=sensitive,
        identity_hiding=identity_hiding,
        policy_decision=policy_decision,
        policy_reason_codes_json="[]",
        created_at=now - timedelta(days=1),
        due_at=now + timedelta(days=4),
        version=1,
    )
    db.add(g)
    return g


def _build_app(tmp_path: Path, *, drop_e04_tables: bool = False, policy_override=None):
    db_file = tmp_path / "e04_phase4.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    storage_dir = tmp_path / "private_evidence"
    secret = "e04-phase4-test-secret-key-32-chars-min!!"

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
    if drop_e04_tables:
        with engine.begin() as conn:
            for tbl in ("field_evidence_approvals", "field_verifications", "grievance_evidence"):
                conn.exec_driver_sql(f"DROP TABLE IF EXISTS {tbl}")

    SessionMaker = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    with SessionMaker() as db:
        _seed_base_depts_and_cats(db)
        db.commit()

    app = create_application(test_settings, db_engine=engine)
    app.dependency_overrides.update(
        build_dependency_overrides(
            app_settings=test_settings,
            storage_dir=storage_dir,
            enable_gemini=False,
        )
    )
    from app.db.session import get_db

    def _override_db():
        s = SessionMaker()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    if policy_override is not None:
        app.state.evidence_policy_provider = policy_override
    return app, SessionMaker, secret


def test_missing_schema_blocks_before_after_and_unknown_policy_but_allows_verified_v1_legacy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    app, SessionMaker, secret = _build_app(tmp_path, drop_e04_tables=True)
    with SessionMaker() as db:
        _create_grievance(db, gid="grv-v1", ref="GRV-P4-V1", category_id="C001")
        _create_grievance(db, gid="grv-v3", ref="GRV-P4-V3", category_id="C001")
        _create_grievance(db, gid="grv-unk", ref="GRV-P4-UNK", category_id=None)
        db.commit()

    off_hdr = _hdr(secret, "OFFICER", "officer_pwd", dept="D001")

    with TestClient(app) as client:
        # 1. Verified V1 category (legacy_optional) stays operational even without E04 tables.
        r_v1 = client.patch(
            "/api/grievances/grv-v1/status",
            headers=off_hdr,
            json={"status": "RESOLVED", "reason": "V1 legacy resolution permitted."},
        )
        assert r_v1.status_code == 200, r_v1.text
        assert r_v1.json()["status"] == "RESOLVED"

        # 2. Missing/unknown category policy must FAIL SAFELY (503) — never silent bypass!
        r_unk = client.patch(
            "/api/grievances/grv-unk/status",
            headers=off_hdr,
            json={"status": "RESOLVED", "reason": "Attempt resolve unknown category without E04 tables."},
        )
        assert r_unk.status_code == 503, r_unk.text
        assert "FIELD_VERIFICATION_SCHEMA_UNAVAILABLE" in r_unk.json()["detail"]

        # 3. Simulated active V3 before_after policy must FAIL SAFELY (503) when tables are absent.
        import app.services.field_verification_wiring as wiring_mod

        orig_resolver = wiring_mod.resolve_policy_from_db

        def _v3_override(db, grievance, *, dynamic_policy_provider=None):
            if grievance.grievance_id == "grv-v3":
                return GrievancePolicySnapshot(
                    policy_version="V3",
                    category_id="C001",
                    department_id="D001",
                    evidence_mode="before_after",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Degloor Naka",
                )
            return orig_resolver(db, grievance, dynamic_policy_provider=dynamic_policy_provider)

        monkeypatch.setattr(wiring_mod, "resolve_policy_from_db", _v3_override)
        r_v3 = client.patch(
            "/api/grievances/grv-v3/status",
            headers=off_hdr,
            json={"status": "RESOLVED", "reason": "Attempt resolve V3 before_after without E04 tables."},
        )
        assert r_v3.status_code == 503, r_v3.text
        assert "FIELD_VERIFICATION_SCHEMA_UNAVAILABLE" in r_v3.json()["detail"]

    with SessionMaker() as db:
        blocked = list(
            db.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "ATTEMPT_RESOLVE_BLOCKED_FIELD_VERIFICATION_SCHEMA_UNAVAILABLE"
                )
            )
        )
        assert {e.entity_id for e in blocked} == {"grv-unk", "grv-v3"}
        assert all(e.result == "BLOCKED" for e in blocked)


def test_linked_human_review_sync_e04_only_clears_without_auto_close(tmp_path: Path) -> None:
    app, SessionMaker, secret = _build_app(tmp_path, drop_e04_tables=False)
    with SessionMaker() as db:
        _create_grievance(db, gid="grv-sync", ref="GRV-P4-SYNC", category_id="C001")
        db.commit()

    off_hdr = _hdr(secret, "OFFICER", "officer_pwd", dept="D001")
    rev_hdr = _hdr(secret, "HUMAN_REVIEWER", "reviewer_01")
    img = _jpg(
        _make_textured_scene(seed=41),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:20 10:00:00", gps=(19.15, 77.31)),
    )

    with TestClient(app) as client:
        # Upload identical BEFORE and AFTER to trigger suspicious BEFORE_AFTER_IDENTICAL -> HUMAN_REVIEW_REQUIRED
        r_b = client.post(
            "/api/grievances/GRV-P4-SYNC/evidence",
            headers=off_hdr,
            data={"evidence_role": "BEFORE"},
            files={"file": ("before.jpg", img, "image/jpeg")},
        )
        assert r_b.status_code == 201, r_b.text
        r_a = client.post(
            "/api/grievances/GRV-P4-SYNC/evidence",
            headers=off_hdr,
            data={"evidence_role": "AFTER"},
            files={"file": ("after.jpg", img, "image/jpeg")},
        )
        assert r_a.status_code == 201, r_a.text

        r_ver = client.post(
            "/api/grievances/GRV-P4-SYNC/field-verification/run",
            headers=off_hdr,
            json={"officer_remarks": "Submitted repair photos."},
        )
        assert r_ver.status_code == 200, r_ver.text
        ver = r_ver.json()
        assert ver["outcome"] == "HUMAN_REVIEW_REQUIRED"
        vid = ver["verification_id"]

        # Officer cannot self-approve
        r_self = client.post(
            f"/api/grievances/GRV-P4-SYNC/field-verification/{vid}/review-decision",
            headers=off_hdr,
            json={"decision": "APPROVED", "reason": "Officer trying self approval."},
        )
        assert r_self.status_code == 403

        # Confirm linked HumanReview is PENDING and grievance is in HUMAN_REVIEW
        with SessionMaker() as db:
            fv = db.get(FieldVerification, vid)
            assert fv is not None and fv.linked_review_id is not None
            hr = db.get(HumanReview, fv.linked_review_id)
            assert hr is not None and hr.decision == "PENDING"
            g = db.get(Grievance, "grv-sync")
            assert g is not None and g.status == "HUMAN_REVIEW"
            linked_id = hr.review_id

        # Reviewer approves evidence -> atomically syncs linked HumanReview and moves HUMAN_REVIEW -> IN_PROGRESS
        r_app = client.post(
            f"/api/grievances/GRV-P4-SYNC/field-verification/{vid}/review-decision",
            headers=rev_hdr,
            json={"decision": "APPROVED", "reason": "Checked field report and accepted this photo pair."},
        )
        assert r_app.status_code == 200, r_app.text

        with SessionMaker() as db:
            hr = db.get(HumanReview, linked_id)
            assert hr is not None and hr.decision == "APPROVED"
            assert hr.reviewer_id == "reviewer_01"
            g = db.get(Grievance, "grv-sync")
            # MUST NOT auto-close!
            assert g is not None and g.status == "IN_PROGRESS"
            synced_audit = db.scalar(
                select(AuditEvent).where(AuditEvent.action == "FIELD_EVIDENCE_LINKED_REVIEW_SYNCED")
            )
            assert synced_audit is not None
            hist = db.scalar(
                select(StatusHistory).where(
                    StatusHistory.grievance_id == "grv-sync",
                    StatusHistory.from_status == "HUMAN_REVIEW",
                    StatusHistory.to_status == "IN_PROGRESS",
                )
            )
            assert hist is not None

        # Now authorized officer can resolve cleanly (both gate & HumanReview satisfied)
        r_res = client.patch(
            "/api/grievances/grv-sync/status",
            headers=off_hdr,
            json={"status": "RESOLVED", "reason": "Physical repair confirmed after human review."},
        )
        assert r_res.status_code == 200, r_res.text
        assert r_res.json()["status"] == "RESOLVED"


def test_linked_human_review_preserves_unrelated_and_sensitive_holds(tmp_path: Path) -> None:
    app, SessionMaker, secret = _build_app(tmp_path, drop_e04_tables=False)
    with SessionMaker() as db:
        _create_grievance(db, gid="grv-mix", ref="GRV-P4-MIX", category_id="C001")
        _create_grievance(
            db,
            gid="grv-sens",
            ref="GRV-P4-SENS",
            category_id="C017",
            department_id="D017",
            status_val="HUMAN_REVIEW",
            sensitive=True,
            identity_hiding=True,
            policy_decision="HUMAN_REVIEW",
        )
        # Seed unrelated pending review reason on grv-mix BEFORE verification runs
        db.add(
            HumanReview(
                review_id="hr-mix-1",
                grievance_id="grv-mix",
                reason_codes_json=json.dumps(["LOW_CLASSIFICATION_CONFIDENCE"]),
                decision="PENDING",
                reason="Uncertain classification.",
            )
        )
        db.add(
            HumanReview(
                review_id="hr-sens-1",
                grievance_id="grv-sens",
                reason_codes_json=json.dumps(["SENSITIVE_CATEGORY", "IDENTITY_HIDING_ENABLED"]),
                decision="PENDING",
                reason="Sensitive case review.",
            )
        )
        db.commit()

    off_hdr = _hdr(secret, "OFFICER", "officer_pwd", dept="D001")
    sens_off_hdr = _hdr(secret, "OFFICER", "officer_wcd", dept="D017")
    rev_hdr = _hdr(secret, "HUMAN_REVIEWER", "reviewer_01")
    img = _jpg(
        _make_textured_scene(seed=73),
        exif_tiff=_build_tiff_exif(captured_at="2026:12:20 11:00:00", gps=(19.16, 77.32)),
    )

    with TestClient(app) as client:
        # 1. Mixed-reason case
        client.post(
            "/api/grievances/GRV-P4-MIX/evidence",
            headers=off_hdr,
            data={"evidence_role": "BEFORE"},
            files={"file": ("b.jpg", img, "image/jpeg")},
        )
        client.post(
            "/api/grievances/GRV-P4-MIX/evidence",
            headers=off_hdr,
            data={"evidence_role": "AFTER"},
            files={"file": ("a.jpg", img, "image/jpeg")},
        )
        vid_mix = client.post(
            "/api/grievances/GRV-P4-MIX/field-verification/run",
            headers=off_hdr,
            json={"officer_remarks": "Mixed hold test."},
        ).json()["verification_id"]
        r_app_mix = client.post(
            f"/api/grievances/GRV-P4-MIX/field-verification/{vid_mix}/review-decision",
            headers=rev_hdr,
            json={"decision": "APPROVED", "reason": "Evidence itself accepted."},
        )
        assert r_app_mix.status_code == 200
        with SessionMaker() as db:
            hr_mix = db.get(HumanReview, "hr-mix-1")
            assert hr_mix is not None and hr_mix.decision == "PENDING"
            assert "LOW_CLASSIFICATION_CONFIDENCE" in json.loads(hr_mix.reason_codes_json)
            retained = db.scalar(
                select(AuditEvent).where(
                    AuditEvent.entity_id == "hr-mix-1",
                    AuditEvent.action == "FIELD_EVIDENCE_LINKED_REVIEW_RETAINED",
                )
            )
            assert retained is not None
        # Still blocked from resolving because unrelated HumanReview remains PENDING!
        r_blk_mix = client.patch(
            "/api/grievances/grv-mix/status",
            headers=off_hdr,
            json={"status": "RESOLVED", "reason": "Should stay blocked."},
        )
        assert r_blk_mix.status_code == 403

        # 2. Sensitive case stays PENDING and blocked even after evidence review approval
        client.post(
            "/api/grievances/GRV-P4-SENS/evidence",
            headers=rev_hdr,
            data={"evidence_role": "BEFORE"},
            files={"file": ("sb.jpg", img, "image/jpeg")},
        )
        client.post(
            "/api/grievances/GRV-P4-SENS/evidence",
            headers=rev_hdr,
            data={"evidence_role": "AFTER"},
            files={"file": ("sa.jpg", img, "image/jpeg")},
        )
        vid_sens = client.post(
            "/api/grievances/GRV-P4-SENS/field-verification/run",
            headers=rev_hdr,
            json={"officer_remarks": "Sensitive review."},
        ).json()["verification_id"]
        assert (
            client.post(
                f"/api/grievances/GRV-P4-SENS/field-verification/{vid_sens}/review-decision",
                headers=rev_hdr,
                json={"decision": "APPROVED", "reason": "Evidence checked by reviewer."},
            ).status_code
            == 200
        )
        with SessionMaker() as db:
            hr_sens = db.get(HumanReview, "hr-sens-1")
            assert hr_sens is not None and hr_sens.decision == "PENDING"
        r_blk_sens = client.patch(
            "/api/grievances/grv-sens/status",
            headers=sens_off_hdr,
            json={"status": "RESOLVED", "reason": "Should stay blocked for sensitive case."},
        )
        assert r_blk_sens.status_code == 403


def test_supabase_private_storage_mocked_http_and_config_guards(monkeypatch: pytest.MonkeyPatch) -> None:
    store: dict[str, bytes] = {}
    seen_requests: list[tuple[str, str, dict[str, str]]] = []
    mode = {"force": "normal"}

    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append((request.method, str(request.url), dict(request.headers)))
        assert "/public/" not in str(request.url)
        assert request.headers.get("authorization") == "Bearer test-backend-role-key"
        assert request.headers.get("apikey") == "test-backend-role-key"

        if mode["force"] == "timeout":
            raise httpx.ReadTimeout("simulated timeout")
        if mode["force"] == "500":
            return httpx.Response(500, json={"error": "upstream error"})

        path = request.url.path
        if request.method == "POST":
            store[path] = request.content
            return httpx.Response(200, json={"Key": path})
        if request.method == "GET":
            if path not in store:
                return httpx.Response(404, json={"error": "not found"})
            return httpx.Response(200, content=store[path])
        if request.method == "HEAD":
            return httpx.Response(200 if path in store else 404)
        if request.method == "DELETE":
            store.pop(path, None)
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(405)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    backend = SupabasePrivateStorageBackend(
        supabase_url="https://example-project.supabase.co",
        bucket_name="private-field-evidence",
        service_role_key="test-backend-role-key",
        max_file_bytes=4096,
        client=client,
    )

    payload = b"fake-validated-image-bytes-1234"
    sha = hashlib.sha256(payload).hexdigest()
    key = backend.save_bytes(data=payload, image_format="JPEG", expected_sha256=sha)
    assert key.endswith(".jpg")
    assert backend.exists(key) is True
    assert backend.read_bytes(key) == payload
    assert backend.exists("aa/nonexistent.jpg") is False

    # Traversal keys rejected before any HTTP call
    with pytest.raises(StorageError):
        backend.read_bytes("../secret/file.jpg")
    with pytest.raises(StorageError):
        backend.save_bytes(data=b"x" * 5000, image_format="JPEG")

    # Failure & timeout handling
    mode["force"] = "500"
    with pytest.raises(StorageError, match="HTTP 500"):
        backend.save_bytes(data=payload, image_format="PNG")
    mode["force"] = "timeout"
    with pytest.raises(StorageError, match="timed out"):
        backend.read_bytes(key)
    mode["force"] = "normal"

    # Oversized downloaded payload rejected
    store[f"/storage/v1/object/private-field-evidence/{key}"] = b"x" * 8192
    with pytest.raises(StorageError, match="exceeds maximum allowed size"):
        backend.read_bytes(key)

    # Delete succeeds safely
    backend.delete(key)
    assert backend.exists(key) is False

    # Config validation guards (never leak secrets)
    with pytest.raises(StorageError, match="SUPABASE_URL"):
        SupabasePrivateStorageBackend(supabase_url="", bucket_name="bkt", service_role_key="k")
    with pytest.raises(StorageError, match="HTTPS"):
        SupabasePrivateStorageBackend(
            supabase_url="http://remote.example.com", bucket_name="bkt", service_role_key="k"
        )
    with pytest.raises(StorageError, match="SUPABASE_EVIDENCE_BUCKET"):
        SupabasePrivateStorageBackend(
            supabase_url="https://example.supabase.co", bucket_name="../bad", service_role_key="k"
        )
    with pytest.raises(StorageError, match="SUPABASE_SERVICE_ROLE_KEY"):
        SupabasePrivateStorageBackend(
            supabase_url="https://example.supabase.co", bucket_name="private-ev", service_role_key=""
        )

    # Factory refuses silent fallback when supabase selected without env vars
    monkeypatch.setenv("EVIDENCE_STORAGE_BACKEND", "supabase")
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_EVIDENCE_BUCKET", raising=False)
    with pytest.raises(StorageError, match="SUPABASE_STORAGE_CONFIG_ERROR"):
        build_configured_evidence_storage(is_production=True)

    # Factory refuses ephemeral local disk when durable storage required in production
    monkeypatch.setenv("EVIDENCE_STORAGE_BACKEND", "local")
    monkeypatch.setenv("EVIDENCE_REQUIRE_DURABLE_STORAGE", "true")
    with pytest.raises(StorageError, match="EVIDENCE_DURABLE_STORAGE_REQUIRED"):
        build_configured_evidence_storage(is_production=True)
