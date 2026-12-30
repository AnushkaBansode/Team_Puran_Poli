"""Comprehensive backend test suite for Extension 01: Live Policy & Schema Changes."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, inspect as sa_inspect, select
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.agents.intake_state import IntakeState  # noqa: E402
from app.agents.policy_agent import validate_intake_policy  # noqa: E402
from app.core.config import Settings, settings as live_settings  # noqa: E402
from app.core.security import ActorContext, create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    AuditEvent,
    CategoryMaster,
    Grievance,
    HistoricalGrievance,
    PolicyVersion,
    StatusHistory,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.escalation_service import escalate_grievance_on_missed_deadline  # noqa: E402
from app.services.grievance_service import create_confirmed_grievance, update_grievance_status  # noqa: E402
from app.services.live_policy_service import (  # noqa: E402
    DEFAULT_POLICY_UPDATES_DIR,
    ensure_baseline_policy_version,
    evaluate_effective_category_policy,
)

# Reuse Layer 1 CSV importer from scripts/
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))
from import_data import import_data  # noqa: E402

TEST_AUTH_SECRET = "ext1-live-policy-test-secret-0123456789"


def _build_env(tmp_path: Path, seed_layer1: bool = True):
    db_file = tmp_path / "ext1_test.db"
    db_url = f"sqlite:///{db_file}"
    if seed_layer1:
        import_data(database_url=db_url)

    engine = build_engine(db_url)
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    cfg = Settings(
        app_env="testing",
        database_url=db_url,
        auth_secret_key=TEST_AUTH_SECRET,
        sla_sweep_enabled=False,
        rate_limit_enabled=False,
        master_cache_enabled=False,
    )
    app = create_application(app_settings=cfg, db_engine=engine)
    app.state.settings = cfg

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)
    return engine, SessionLocal, cfg, client


def _token(role: str, actor_id: str, dept: str | None = None, session_id: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        session_id=session_id,
        auth_secret=TEST_AUTH_SECRET,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_alembic_migration_0014_upgrade_and_downgrade(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = tmp_path / "alembic_ext1.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("MIGRATION_DATABASE_URL", db_url)
    monkeypatch.setattr(live_settings, "migration_database_url", db_url)
    monkeypatch.setattr(live_settings, "database_url", db_url)
    alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(alembic_cfg, "0014_extension01_live_policy")
    eng = create_engine(db_url)
    try:
        insp = sa_inspect(eng)
        tables = set(insp.get_table_names())
        assert {"policy_versions", "policy_field_definitions", "policy_local_rules"}.issubset(tables)
        cat_cols = {c["name"] for c in insp.get_columns("categories")}
        assert {"required_fields", "evidence_mode", "escalation_hours"}.issubset(cat_cols)
        grv_cols = {c["name"] for c in insp.get_columns("grievances")}
        assert {
            "policy_version_number",
            "policy_history_json",
            "answers_json",
            "missing_required_fields_json",
            "evidence_mode",
            "escalation_hours",
        }.issubset(grv_cols)
    finally:
        eng.dispose()

    command.downgrade(alembic_cfg, "0013_reconcile_ext07_disputes")
    eng2 = create_engine(db_url)
    try:
        insp2 = sa_inspect(eng2)
        tables2 = set(insp2.get_table_names())
        assert "policy_versions" not in tables2
        assert "policy_field_definitions" not in tables2
        assert "policy_local_rules" not in tables2
    finally:
        eng2.dispose()

    command.upgrade(alembic_cfg, "head")


def test_policy_rbac_blocks_non_district_admin(tmp_path: Path) -> None:
    engine, _SL, _cfg, client = _build_env(tmp_path)
    try:
        # Public / citizen read of active schema works
        res_schema = client.get("/api/policies/active-schema")
        assert res_schema.status_code == 200
        assert res_schema.json()["version_label"] == "V1"

        non_admins = [
            _token("CITIZEN", "cit-1", session_id="cit-sess-1"),
            _token("OFFICER", "off-1", dept="D001"),
            _token("SUPERVISOR", "sup-d001", dept="D001"),
            _token("HUMAN_REVIEWER", "hr-1"),
        ]
        for hdrs in non_admins:
            assert client.get("/api/policies/versions", headers=hdrs).status_code == 403
            assert client.get("/api/policies/datasets", headers=hdrs).status_code == 403
            assert (
                client.post("/api/policies/activate-dataset", json={"version_name": "V2"}, headers=hdrs).status_code
                == 403
            )
            assert (
                client.post("/api/policies/evaluate-cases", json={"version_name": "V2"}, headers=hdrs).status_code
                == 403
            )

        admin_hdrs = _token("SUPERVISOR", "collector_nanded", dept=None)
        ds_res = client.get("/api/policies/datasets", headers=admin_hdrs)
        assert ds_res.status_code == 200
        assert ds_res.json()["dataset_root_available"] is True
        assert [v["version_name"] for v in ds_res.json()["valid_versions"]] == ["V2", "V3", "V4"]
    finally:
        engine.dispose()


def test_sequential_v2_v3_v4_and_all_invalid_v3_rollbacks(tmp_path: Path) -> None:
    engine, SessionLocal, _cfg, client = _build_env(tmp_path)
    admin_hdrs = _token("SUPERVISOR", "collector_nanded", dept=None)
    try:
        # Step 1: Activate V2
        r_v2 = client.post(
            "/api/policies/activate-dataset",
            json={"version_name": "V2"},
            headers={**admin_hdrs, "Idempotency-Key": "k-v2"},
        )
        assert r_v2.status_code == 200, r_v2.text
        assert r_v2.json()["version"]["version_label"] == "V2"
        assert r_v2.json()["version"]["version_number"] == 2

        # Step 2: Try ALL 4 invalid_V3 scenarios -> must fail & preserve V2 cleanly
        expected_codes = {
            "duplicate_id.csv": "DUPLICATE_CATEGORY_ID",
            "unknown_department.csv": "UNKNOWN_DEPARTMENT",
            "unknown_field.csv": "UNKNOWN_REQUIRED_FIELD",
            "unsafe_closure.csv": "UNSAFE_PROTECTED_AUTO_CLOSURE",
        }
        for filename, err_code in expected_codes.items():
            bad_res = client.post(
                "/api/policies/activate-dataset",
                json={"version_name": "V3", "invalid_scenario": filename},
                headers={**admin_hdrs, "Idempotency-Key": f"k-bad-{filename}"},
            )
            assert bad_res.status_code == 422, f"{filename}: {bad_res.text}"
            detail = bad_res.json()["detail"]
            assert isinstance(detail, str) and detail.startswith(err_code)
            active_now = client.get("/api/policies/active-schema").json()
            assert active_now["version_label"] == "V2"

        # Verify rejected attempts logged in audit_events and never burned V3
        with SessionLocal() as db:
            v_labels = [v.version_label for v in db.scalars(select(PolicyVersion)).all()]
            assert v_labels == ["V1", "V2"]
            rej_count = len(
                db.scalars(select(AuditEvent).where(AuditEvent.action == "POLICY_UPDATE_REJECTED")).all()
            )
            assert rej_count == 4

        # Out-of-order V4 before V3 must be blocked
        r_v4_early = client.post(
            "/api/policies/activate-dataset",
            json={"version_name": "V4"},
            headers={**admin_hdrs, "Idempotency-Key": "k-v4-early"},
        )
        assert r_v4_early.status_code == 409
        assert r_v4_early.json()["detail"].startswith("POLICY_SEQUENCE_ERROR")

        # Step 3: Activate valid V3
        r_v3 = client.post(
            "/api/policies/activate-dataset",
            json={"version_name": "V3"},
            headers={**admin_hdrs, "Idempotency-Key": "k-v3"},
        )
        assert r_v3.status_code == 200, r_v3.text
        assert r_v3.json()["version"]["version_label"] == "V3"
        assert r_v3.json()["version"]["version_number"] == 3

        # Step 4: Duplicate V3 replay (different idempotency key, identical snapshot) is idempotent no-op
        r_v3_dup = client.post(
            "/api/policies/activate-dataset",
            json={"version_name": "V3"},
            headers={**admin_hdrs, "Idempotency-Key": "k-v3-duplicate-attempt"},
        )
        assert r_v3_dup.status_code == 200
        assert r_v3_dup.json()["idempotent_replay"] is True
        assert r_v3_dup.json()["re_evaluated_count"] == 0
        assert r_v3_dup.json()["updated_grievance_refs"] == []
        with SessionLocal() as db:
            assert [v.version_label for v in db.scalars(select(PolicyVersion)).all()] == ["V1", "V2", "V3"]

        # Step 5: Activate V4
        r_v4 = client.post(
            "/api/policies/activate-dataset",
            json={"version_name": "V4"},
            headers={**admin_hdrs, "Idempotency-Key": "k-v4"},
        )
        assert r_v4.status_code == 200, r_v4.text
        assert r_v4.json()["version"]["version_label"] == "V4"
        assert r_v4.json()["version"]["version_number"] == 4

        # Verify V4 field schema & escalation_hours + 800 historical rows untouched
        schema_v4 = client.get("/api/policies/active-schema").json()
        fields_map = {f["field_id"]: f for f in schema_v4["fields"]}
        assert fields_map["affected_sites"]["constraint_spec"] == "1..100"
        cats_map = {c["category_id"]: c for c in schema_v4["categories"]}
        assert any((c.get("escalation_hours") or "").startswith("12|6") for c in cats_map.values())

        with SessionLocal() as db:
            hist_count = len(db.scalars(select(HistoricalGrievance)).all())
            assert hist_count == 800
    finally:
        engine.dispose()


def test_demo_open_grievance_reevaluation_and_supplement_flow(tmp_path: Path) -> None:
    engine, SessionLocal, _cfg, client = _build_env(tmp_path)
    cit_hdrs = _token("CITIZEN", "cit-demo-1", session_id="cit-demo-sess-1")
    other_cit_hdrs = _token("CITIZEN", "cit-other", session_id="cit-other-sess")
    admin_hdrs = _token("SUPERVISOR", "collector_nanded", dept=None)
    officer_hdrs = _token("OFFICER", "off_admin_override", dept="D021")
    try:
        # Check V1 C001 initial baseline before activating V2
        v1_schema = client.get("/api/policies/active-schema").json()
        v1_c001 = next(c for c in v1_schema["categories"] if c["category_id"] == "C001")
        v1_dept = v1_c001["responsible_department_id"]
        v1_sla = v1_c001["sla_days"]

        # Create Open C001 grievance + Resolved C001 grievance under V1
        open_res = client.post(
            "/api/grievances",
            json={
                "citizen_session_id": "cit-demo-sess-1",
                "original_text": "Deep pothole near Station Road bus stop.",
                "normalised_text": "Deep pothole near Station Road bus stop.",
                "language": "en",
                "category_id": "C001",
                "broad_location_taluka": "Nanded",
                "broad_location_locality": "Station Road",
                "urgency": "high",
                "confidence": 0.95,
                "citizen_confirmed": True,
            },
            headers={**cit_hdrs, "Idempotency-Key": "g-open-c001"},
        )
        assert open_res.status_code == 201, open_res.text
        open_data = open_res.json()
        assert open_data["department_id"] == v1_dept
        assert open_data["policy_version_number"] == 1

        closed_res = client.post(
            "/api/grievances",
            json={
                "citizen_session_id": "cit-demo-sess-1",
                "original_text": "Older repaired pothole case.",
                "normalised_text": "Older repaired pothole case.",
                "language": "en",
                "category_id": "C001",
                "broad_location_taluka": "Nanded",
                "broad_location_locality": "Vazirabad",
                "urgency": "medium",
                "confidence": 0.95,
                "citizen_confirmed": True,
            },
            headers={**cit_hdrs, "Idempotency-Key": "g-closed-c001"},
        )
        assert closed_res.status_code == 201
        closed_id = closed_res.json()["grievance_id"]
        with SessionLocal() as db:
            update_grievance_status(
                db,
                id_or_ref=closed_id,
                new_status="RESOLVED",
                reason="Repaired before V2 update.",
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-init", department_id=None),
            )

        # Backdate open grievance created_at by 2 days to prove due_at = created_at + effective_sla_days
        with SessionLocal() as db:
            grv = db.get(Grievance, open_data["grievance_id"])
            assert grv is not None
            fixed_created = datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc)
            grv.created_at = fixed_created
            grv.due_at = fixed_created + timedelta(days=v1_sla)
            grv.original_due_at = grv.due_at
            db.commit()

        # Activate V2!
        v2_res = client.post(
            "/api/policies/activate-dataset",
            json={"version_name": "V2"},
            headers={**admin_hdrs, "Idempotency-Key": "activate-v2-demo"},
        )
        assert v2_res.status_code == 200, v2_res.text
        assert open_data["public_reference"] in v2_res.json()["updated_grievance_refs"]
        assert closed_res.json()["public_reference"] not in v2_res.json()["updated_grievance_refs"]

        # Verify Open grievance retains reference/id/created_at/history, adopts D021 + created_at+4d + missing landmark
        tracked_open = client.get(f"/api/grievances/{open_data['public_reference']}", headers=cit_hdrs).json()
        assert tracked_open["grievance_id"] == open_data["grievance_id"]
        assert tracked_open["public_reference"] == open_data["public_reference"]
        assert tracked_open["department_id"] == "D021"
        assert tracked_open["policy_version_number"] == 2
        assert len(tracked_open["policy_history"]) == 1
        assert tracked_open["policy_history"][0]["department_id"] == v1_dept
        assert tracked_open["due_at"].startswith("2026-12-24T10:00:00")
        assert [m["field_id"] for m in tracked_open["missing_required_fields"]] == ["landmark"]

        # Verify Completed grievance was untouched
        tracked_closed = client.get(f"/api/grievances/{closed_res.json()['public_reference']}", headers=cit_hdrs).json()
        assert tracked_closed["status"] == "RESOLVED"
        assert tracked_closed["policy_version_number"] == 1
        assert tracked_closed["department_id"] == v1_dept

        # Other citizen cannot supplement another citizen's grievance
        forb = client.post(
            f"/api/grievances/{open_data['public_reference']}/supplement",
            json={"answers": {"landmark": "Spoof"}},
            headers=other_cit_hdrs,
        )
        assert forb.status_code == 403

        # Owner supplements missing landmark -> clears missing_required_fields without creating a new ticket
        supp = client.post(
            f"/api/grievances/{open_data['public_reference']}/supplement",
            json={"answers": {"landmark": "Near Clock Tower"}},
            headers=cit_hdrs,
        )
        assert supp.status_code == 200, supp.text
        supp_data = supp.json()
        assert supp_data["public_reference"] == open_data["public_reference"]
        assert supp_data["answers"]["landmark"] == "Near Clock Tower"
        assert supp_data["missing_required_fields"] == []

        # New C001 grievance with empty answers fails 422; with valid landmark passes 201 directly under V2
        bad_new = client.post(
            "/api/grievances",
            json={
                "citizen_session_id": "cit-demo-sess-1",
                "original_text": "Another road pothole near Market Yard.",
                "normalised_text": "Another road pothole near Market Yard.",
                "language": "en",
                "category_id": "C001",
                "broad_location_taluka": "Nanded",
                "broad_location_locality": "Market Yard",
                "urgency": "medium",
                "confidence": 0.92,
                "citizen_confirmed": True,
                "answers": {},
            },
            headers={**cit_hdrs, "Idempotency-Key": "new-v2-missing"},
        )
        assert bad_new.status_code == 422

        ok_new = client.post(
            "/api/grievances",
            json={
                "citizen_session_id": "cit-demo-sess-1",
                "original_text": "Another road pothole near Market Yard.",
                "normalised_text": "Another road pothole near Market Yard.",
                "language": "en",
                "category_id": "C001",
                "broad_location_taluka": "Nanded",
                "broad_location_locality": "Market Yard",
                "urgency": "medium",
                "confidence": 0.92,
                "citizen_confirmed": True,
                "answers": {"landmark": "Opposite Bus Depot"},
            },
            headers={**cit_hdrs, "Idempotency-Key": "new-v2-ok"},
        )
        assert ok_new.status_code == 201
        assert ok_new.json()["department_id"] == "D021"
        assert ok_new.json()["answers"] == {"landmark": "Opposite Bus Depot"}
        assert officer_hdrs  # confirms token helper exercised
    finally:
        engine.dispose()


def test_v4_escalation_hours_local_rules_and_manual_update(tmp_path: Path) -> None:
    engine, SessionLocal, cfg, client = _build_env(tmp_path)
    admin_hdrs = _token("SUPERVISOR", "collector_nanded", dept=None)
    cit_hdrs = _token("CITIZEN", "cit-v4", session_id="cit-v4-sess")
    try:
        assert client.post("/api/policies/activate-dataset", json={"version_name": "V2"}, headers=admin_hdrs).status_code == 200
        assert client.post("/api/policies/activate-dataset", json={"version_name": "V3"}, headers=admin_hdrs).status_code == 200
        assert client.post("/api/policies/activate-dataset", json={"version_name": "V4"}, headers=admin_hdrs).status_code == 200

        schema_v4 = client.get("/api/policies/active-schema").json()
        # Pick a category under V4 with before_after & 12|6 escalation hours
        target_cat = next(c for c in schema_v4["categories"] if c.get("escalation_hours") == "12|6")
        valid_answers: dict[str, object] = {}
        fields_by_id = {f["field_id"]: f for f in schema_v4["fields"]}
        for fid in target_cat["required_fields"]:
            fdef = fields_by_id[fid]
            if fdef["field_type"] == "integer":
                valid_answers[fid] = 10
            elif fdef["field_type"] == "boolean":
                valid_answers[fid] = True
            elif fdef["field_type"] == "enum":
                valid_answers[fid] = fdef["constraint_spec"].split("|")[0]
            else:
                valid_answers[fid] = "Verified Sample"

        # If category requires affected_sites (1..100 in V4), confirm out-of-range 150 fails 422
        if "affected_sites" in target_cat["required_fields"]:
            bad_range = {**valid_answers, "affected_sites": 150}
            r_bad = client.post(
                "/api/grievances",
                json={
                    "citizen_session_id": "cit-v4-sess",
                    "original_text": "Pipeline burst affecting multiple lanes.",
                    "normalised_text": "Pipeline burst affecting multiple lanes.",
                    "language": "en",
                    "category_id": target_cat["category_id"],
                    "broad_location_taluka": "Nanded",
                    "broad_location_locality": "Shivaji Nagar",
                    "urgency": "high",
                    "confidence": 0.95,
                    "citizen_confirmed": True,
                    "answers": bad_range,
                },
                headers={**cit_hdrs, "Idempotency-Key": "v4-bad-range"},
            )
            assert r_bad.status_code == 422

        r_ok = client.post(
            "/api/grievances",
            json={
                "citizen_session_id": "cit-v4-sess",
                "original_text": "Verified V4 grievance requiring 12|6 escalation.",
                "normalised_text": "Verified V4 grievance requiring 12|6 escalation.",
                "language": "en",
                "category_id": target_cat["category_id"],
                "broad_location_taluka": "Nanded",
                "broad_location_locality": "Shivaji Nagar",
                "urgency": "high",
                "confidence": 0.95,
                "citizen_confirmed": True,
                "answers": valid_answers,
            },
            headers={**cit_hdrs, "Idempotency-Key": "v4-ok"},
        )
        assert r_ok.status_code == 201, r_ok.text
        gid = r_ok.json()["grievance_id"]
        assert r_ok.json()["escalation_hours"] == "12|6"

        # Verify escalation_service honors grievance.escalation_hours ("12|6" -> +12h, not default +24h)
        with SessionLocal() as db:
            g = db.get(Grievance, gid)
            assert g is not None
            g.due_at = datetime.now(timezone.utc) - timedelta(hours=1)
            db.commit()
            ev = escalate_grievance_on_missed_deadline(
                db,
                grievance_id=gid,
                now=datetime.now(timezone.utc),
                app_settings=cfg,
            )
            assert ev is not None
            db.refresh(g)
            assert g.escalation_level == "SUPERVISOR"
            assert g.due_at is not None
            due_utc = g.due_at.replace(tzinfo=timezone.utc) if g.due_at.tzinfo is None else g.due_at
            delta_hrs = (due_utc - datetime.now(timezone.utc)).total_seconds() / 3600.0
            assert 11.0 <= delta_hrs <= 12.2

        # Manual live policy update adds taluka override + LangGraph policy_agent picks it up live!
        r_manual = client.post(
            "/api/policies/manual-update",
            json={
                "description": "Add Degloor urgent override for C001",
                "expected_base_version": 4,
                "category_updates": [
                    {
                        "category_id": "C001",
                        "responsible_department_id": "D021",
                        "sla_days": 3,
                        "required_fields": ["landmark"],
                        "evidence_mode": "before_after",
                        "escalation_hours": "12|6",
                    }
                ],
                "field_updates": schema_v4["fields"],
                "local_rule_updates": [
                    {
                        "category_id": "C001",
                        "taluka": "Degloor",
                        "department_id": "D021",
                        "sla_days": 1,
                        "require_review": True,
                    }
                ],
            },
            headers={**admin_hdrs, "Idempotency-Key": "manual-degloor"},
        )
        assert r_manual.status_code == 200, r_manual.text
        assert r_manual.json()["version"]["version_number"] == 5

        with SessionLocal() as db:
            intake_state: IntakeState = {
                "request_id": "req-degloor-1",
                "category_id": "C001",
                "classification_confidence": 0.96,
                "broad_location_taluka": "Degloor",
                "original_text": "Bridge approach pothole",
                "normalised_text": "Bridge approach pothole",
                "clarification_required": False,
                "clarification_complete": True,
            }
            p_res, _ = validate_intake_policy(db, state=intake_state, app_settings=cfg)
            assert p_res.human_review_required is True
            assert "LOCAL_RULE_REVIEW_REQUIRED" in p_res.policy_reason_codes
            eff, _missing = evaluate_effective_category_policy(db, category_id="C001", taluka="Degloor", app_settings=cfg)
            assert eff.sla_days == 1
            assert eff.responsible_department_id == "D021"

        # Evaluate read-only policy_cases sample
        eval_res = client.post(
            "/api/policies/evaluate-cases",
            json={"version_name": "V4", "limit": 5},
            headers=admin_hdrs,
        )
        assert eval_res.status_code == 200
        assert eval_res.json()["evaluated_count"] == 5
    finally:
        engine.dispose()
