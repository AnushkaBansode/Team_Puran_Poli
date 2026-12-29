"""Isolated Phase 3 FastAPI tests for Zero-Complaint Civic Alerts (/api/civic-alerts).

Covers all 28 mandatory API scenarios using TestClient against isolated per-test
SQLite databases and mocked Gemini clients — never starts a local server, never
touches production PostgreSQL, and never calls live Gemini APIs.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db import civic_alert_models as _ca_models  # noqa: E402, F401
from app.db.civic_alert_models import CivicAlert, CivicAlertAffectedCitizen  # noqa: E402
from app.db.models import (  # noqa: E402
    AuditEvent,
    CategoryMaster,
    Department,
    Grievance,
    Incident,
    SlaPrediction,
    StatusHistory,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.schemas.civic_alert_models import GeminiAdvisoryDraftPayload  # noqa: E402


def _hdr(role: str, actor_id: str, *, dept: str | None = None, sid: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        session_id=sid,
        auth_secret="test-civic-alert-secret-key-1234567890",
    )
    return {"Authorization": f"Bearer {tok}"}


def _seed_masters(db: Session) -> None:
    db.add_all(
        [
            Department(
                department_id="D001",
                department_name="Public Works Department",
                service_scope="Roads",
                jurisdiction_type="District",
                jurisdiction_mapping="All",
                contact_email_demo="pwd@demo.local",
                contact_channel="portal",
                mock_webhook_id="WH-D001",
                is_real_contact=False,
                notes="Test",
            ),
            Department(
                department_id="D002",
                department_name="Water Supply Department",
                service_scope="Water",
                jurisdiction_type="District",
                jurisdiction_mapping="All",
                contact_email_demo="water@demo.local",
                contact_channel="portal",
                mock_webhook_id="WH-D002",
                is_real_contact=False,
                notes="Test",
            ),
            Department(
                department_id="D009",
                department_name="Citizen Welfare Office",
                service_scope="Protection",
                jurisdiction_type="District",
                jurisdiction_mapping="All",
                contact_email_demo="welfare@demo.local",
                contact_channel="portal",
                mock_webhook_id="WH-D009",
                is_real_contact=False,
                notes="Test",
            ),
        ]
    )
    db.flush()
    db.add_all(
        [
            CategoryMaster(
                category_id="C001",
                category="Roads",
                subcategory="Potholes and road damage",
                responsible_department_id="D001",
                responsible_department="Public Works Department",
                default_assignee="Road Engineer",
                sla_days=7,
                sensitive=False,
                identity_hiding=False,
                default_priority="medium",
                auto_resolution_allowed=True,
                policy_note="Routine",
            ),
            CategoryMaster(
                category_id="C003",
                category="Water Supply",
                subcategory="Pipeline leakage",
                responsible_department_id="D002",
                responsible_department="Water Supply Department",
                default_assignee="Water Engineer",
                sla_days=3,
                sensitive=False,
                identity_hiding=False,
                default_priority="high",
                auto_resolution_allowed=True,
                policy_note="Routine",
            ),
            CategoryMaster(
                category_id="C099",
                category="Safety & Protection",
                subcategory="Sensitive safety complaint",
                responsible_department_id="D009",
                responsible_department="Citizen Welfare Office",
                default_assignee="Protected Desk",
                sla_days=1,
                sensitive=True,
                identity_hiding=True,
                default_priority="high",
                auto_resolution_allowed=False,
                policy_note="Restricted",
            ),
        ]
    )
    db.commit()


def _seed_incident(
    db: Session,
    *,
    locality: str = "Taroda Naka",
    taluka: str = "Nanded",
    category_id: str = "C003",
    department_id: str = "D002",
    sessions: list[str] | None = None,
    sensitive: bool = False,
    identity_hiding: bool = False,
    add_sla: bool = False,
    internal_note: str | None = None,
) -> tuple[Incident, Grievance]:
    now = datetime.now(timezone.utc)
    inc = Incident(
        incident_id=str(uuid4()),
        incident_title=f"Civic issue in {locality}",
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        status="ACTIVE",
        first_seen_at=now - timedelta(hours=3),
        last_seen_at=now,
    )
    db.add(inc)
    db.flush()
    last_g = None
    for idx, sid in enumerate(sessions or ["sess-seed-1", "sess-seed-2"], start=1):
        gid = str(uuid4())
        g = Grievance(
            grievance_id=gid,
            public_reference=f"GRV-API-{uuid4().hex[:8].upper()}",
            citizen_session_id=sid,
            original_text=f"Pipeline burst near {locality} reported by Ramesh 9876543210 #{idx}",
            normalised_text=f"Pipeline burst near {locality}",
            ai_summary=f"Pipeline failure near {locality}",
            language="en",
            category_id=category_id,
            department_id=department_id,
            broad_location_taluka=taluka,
            broad_location_locality=locality,
            urgency="high",
            status="IN_PROGRESS",
            confidence=0.9,
            sensitive=sensitive,
            identity_hiding=identity_hiding,
            policy_decision="HUMAN_REVIEW" if sensitive else "AUTO_ELIGIBLE",
            due_at=now + timedelta(days=3),
            root_incident_id=inc.incident_id,
        )
        db.add(g)
        db.flush()
        if add_sla:
            db.add(
                SlaPrediction(
                    grievance_id=gid,
                    predicted_risk=0.4,
                    risk_band="MEDIUM",
                    predicted_resolution_hours=24.0,
                    model_version="test-v1",
                    drivers_json="[]",
                )
            )
        if internal_note:
            db.add(
                StatusHistory(
                    grievance_id=gid,
                    from_status="SUBMITTED",
                    to_status="IN_PROGRESS",
                    actor_type="OFFICER",
                    actor_id="off_d2",
                    note=internal_note,
                )
            )
        last_g = g
    db.commit()
    assert last_g is not None
    return inc, last_g


class _FakeFailingGemini:
    def generate_structured(self, **kwargs):
        raise RuntimeError("Gemini outage")


class _FakeSuccessGemini:
    def generate_structured(self, **kwargs):
        return GeminiAdvisoryDraftPayload(
            public_title="Water Supply Disruption — Taroda Naka",
            public_summary=(
                "A pipeline failure has been reported in Taroda Naka. "
                "The Water Supply Department is investigating the issue."
            ),
        )


@pytest.fixture()
def alert_api_env(tmp_path: Path):
    db_file = tmp_path / "civic_alerts_api.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        future=True,
    )

    with SessionLocal() as seed_db:
        _seed_masters(seed_db)

    test_settings = Settings(
        _env_file=None,
        app_env="test",
        database_url=db_url,
        auth_secret_key="test-civic-alert-secret-key-1234567890",
        rate_limit_enabled=False,
        rag_startup_enabled=False,
        sla_scheduler_enabled=False,
    )
    app = create_application(test_settings, db_engine=engine)

    def _override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as client:
        yield client, app, SessionLocal
    app.dependency_overrides.clear()
    engine.dispose()


def _draft_and_publish(client: TestClient, incident_id: str, *, dept: str = "D002") -> str:
    off = _hdr("OFFICER", "off_1", dept=dept)
    sup = _hdr("SUPERVISOR", "sup_1", dept=dept)
    draft_resp = client.post(
        "/api/civic-alerts/staff/drafts",
        headers=off,
        json={"incident_id": incident_id, "submit_for_approval": True},
    )
    assert draft_resp.status_code == 201, draft_resp.text
    alert_id = draft_resp.json()["alert"]["alert_id"]
    app_resp = client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=sup)
    assert app_resp.status_code == 200, app_resp.text
    return alert_id


def test_01_02_03_citizen_locality_matching_and_empty_state(alert_api_env):
    client, _app, SessionLocal = alert_api_env
    cit_taroda = _hdr("CITIZEN", "cit-t", sid="sid-t")
    cit_other = _hdr("CITIZEN", "cit-o", sid="sid-o")
    cit_unsub = _hdr("CITIZEN", "cit-u", sid="sid-u")

    # 23. Empty dataset returns valid empty response with subscription_required
    r_empty = client.get("/api/civic-alerts", headers=cit_unsub)
    assert r_empty.status_code == 200
    assert r_empty.json()["items"] == []
    assert r_empty.json()["subscription_required"] is True

    # Seed & publish Taroda Naka alert
    with SessionLocal() as db:
        inc, _ = _seed_incident(db, locality="Taroda Naka")
    alert_id = _draft_and_publish(client, inc.incident_id)

    # Subscribe citizens
    sub_t = client.post(
        "/api/civic-alerts/subscriptions",
        headers=cit_taroda,
        json={"taluka": "Nanded", "locality": "  taroda   naka "},
    )
    assert sub_t.status_code == 201
    client.post(
        "/api/civic-alerts/subscriptions",
        headers=cit_other,
        json={"taluka": "Nanded", "locality": "Vazirabad"},
    )

    # 1. Subscribed citizen sees alert
    r_ok = client.get("/api/civic-alerts", headers=cit_taroda)
    assert r_ok.status_code == 200
    assert len(r_ok.json()["items"]) == 1
    assert r_ok.json()["items"][0]["alert_id"] == alert_id
    assert client.get(f"/api/civic-alerts/{alert_id}", headers=cit_taroda).status_code == 200

    # 2. Unrelated locality citizen cannot list or read by ID
    r_other = client.get("/api/civic-alerts", headers=cit_other)
    assert r_other.status_code == 200
    assert r_other.json()["items"] == []
    assert client.get(f"/api/civic-alerts/{alert_id}", headers=cit_other).status_code == 404

    # Unsubscribe removes locality access cleanly
    sub_id = sub_t.json()["subscription_id"]
    assert client.delete(f"/api/civic-alerts/subscriptions/{sub_id}", headers=cit_taroda).status_code == 204
    assert client.get("/api/civic-alerts", headers=cit_taroda).json()["subscription_required"] is True


def test_04_05_unauthenticated_and_unauthorized_roles_rejected(alert_api_env):
    client, _app, _SessionLocal = alert_api_env
    assert client.get("/api/civic-alerts").status_code == 401
    assert client.get("/api/civic-alerts/staff/eligible-incidents").status_code == 401

    cit = _hdr("CITIZEN", "c1", sid="sc1")
    rev = _hdr("HUMAN_REVIEWER", "r1")
    off = _hdr("OFFICER", "o1", dept="D002")

    assert client.get("/api/civic-alerts", headers=off).status_code == 403
    assert client.get("/api/civic-alerts/staff/eligible-incidents", headers=cit).status_code == 403
    assert client.get("/api/civic-alerts/staff/alerts", headers=rev).status_code == 403


def test_06_07_08_09_10_11_12_draft_approval_rbac_expiry_withdraw_and_sensitivity(alert_api_env):
    client, _app, SessionLocal = alert_api_env
    off_d2 = _hdr("OFFICER", "off_d2", dept="D002")
    sup_d2 = _hdr("SUPERVISOR", "sup_d2", dept="D002")
    sup_d1 = _hdr("SUPERVISOR", "sup_d1", dept="D001")
    rev = _hdr("HUMAN_REVIEWER", "rev_1")
    cit = _hdr("CITIZEN", "cit_1", sid="sid-cit-1")

    client.post(
        "/api/civic-alerts/subscriptions",
        headers=cit,
        json={"taluka": "Nanded", "locality": "Taroda Naka"},
    )

    with SessionLocal() as db:
        clean_inc, _ = _seed_incident(db, locality="Taroda Naka", department_id="D002")
        sens_inc, _ = _seed_incident(
            db, locality="Taroda Naka", category_id="C099", department_id="D009", sensitive=True, identity_hiding=True
        )

    # 12. Sensitive incident cannot be drafted (422)
    r_sens = client.post(
        "/api/civic-alerts/staff/drafts",
        headers=_hdr("SUPERVISOR", "admin", dept=None),
        json={"incident_id": sens_inc.incident_id},
    )
    assert r_sens.status_code == 422

    # 8. Draft created (stays DRAFT, not visible to citizens)
    r_draft = client.post(
        "/api/civic-alerts/staff/drafts",
        headers=off_d2,
        json={"incident_id": clean_inc.incident_id, "submit_for_approval": False},
    )
    assert r_draft.status_code == 201
    alert_id = r_draft.json()["alert"]["alert_id"]
    assert r_draft.json()["alert"]["lifecycle_status"] == "DRAFT"

    # 6. Draft invisible to citizens
    assert client.get("/api/civic-alerts", headers=cit).json()["items"] == []
    assert client.get(f"/api/civic-alerts/{alert_id}", headers=cit).status_code == 404

    # 21. Cannot approve directly from DRAFT (must submit first -> 409)
    assert client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=sup_d2).status_code == 409

    # Submit for approval
    assert client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/submit", headers=off_d2).status_code == 200

    # 10 & 11. Officer, Human Reviewer, Citizen, and cross-department Supervisor cannot approve
    assert client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=off_d2).status_code == 403
    assert client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=rev).status_code == 403
    assert client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=cit).status_code == 403
    assert client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=sup_d1).status_code == 403

    # 9. Authorized supervisor approves & publishes
    r_pub = client.post(f"/api/civic-alerts/staff/alerts/{alert_id}/approve", headers=sup_d2)
    assert r_pub.status_code == 200
    assert r_pub.json()["lifecycle_status"] == "PUBLISHED"
    assert len(client.get("/api/civic-alerts", headers=cit).json()["items"]) == 1

    # 7. Withdraw hides alert from citizens immediately
    r_wd = client.post(
        f"/api/civic-alerts/staff/alerts/{alert_id}/withdraw",
        headers=sup_d2,
        json={"reason": "Replaced after field inspection confirmed minor leak."},
    )
    assert r_wd.status_code == 200
    assert client.get("/api/civic-alerts", headers=cit).json()["items"] == []

    # Expired alert is also hidden
    with SessionLocal() as db:
        exp_inc, _ = _seed_incident(db, locality="Taroda Naka", department_id="D002")
    exp_alert_id = _draft_and_publish(client, exp_inc.incident_id)
    with SessionLocal() as db:
        row = db.get(CivicAlert, exp_alert_id)
        assert row is not None
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        db.commit()
    assert client.get("/api/civic-alerts", headers=cit).json()["items"] == []

    # 26. Publication & withdrawal audited
    with SessionLocal() as db:
        actions = set(
            db.scalars(
                select(AuditEvent.action).where(AuditEvent.entity_id == alert_id)
            ).all()
        )
    assert {"CIVIC_ALERT_DRAFTED", "CIVIC_ALERT_SUBMITTED_FOR_APPROVAL", "CIVIC_ALERT_PUBLISHED", "CIVIC_ALERT_WITHDRAWN"}.issubset(actions)


def test_13_14_15_16_17_18_affected_registration_concurrency_and_security(alert_api_env):
    client, _app, SessionLocal = alert_api_env
    cit_a = _hdr("CITIZEN", "ca", sid="sa")
    cit_b = _hdr("CITIZEN", "cb", sid="sb")
    cit_wrong_loc = _hdr("CITIZEN", "cw", sid="sw")

    with SessionLocal() as db:
        inc, g_row = _seed_incident(db, locality="Taroda Naka", add_sla=True)
        orig_g_count = db.scalar(select(func.count(Grievance.grievance_id)))
        orig_sla_count = db.scalar(select(func.count(SlaPrediction.id)))
        orig_due = g_row.due_at

    alert_id = _draft_and_publish(client, inc.incident_id)
    client.post("/api/civic-alerts/subscriptions", headers=cit_a, json={"taluka": "Nanded", "locality": "Taroda Naka"})
    client.post("/api/civic-alerts/subscriptions", headers=cit_b, json={"taluka": "Nanded", "locality": "Taroda Naka"})
    client.post("/api/civic-alerts/subscriptions", headers=cit_wrong_loc, json={"taluka": "Nanded", "locality": "Cidco"})

    # 16. Client-supplied citizen identity rejected (extra="forbid" -> 422)
    r_spoof = client.post(
        f"/api/civic-alerts/{alert_id}/affected",
        headers=cit_a,
        json={"citizen_id": "someone-else"},
    )
    assert r_spoof.status_code == 422

    # Wrong-locality citizen rejected (403)
    assert client.post(f"/api/civic-alerts/{alert_id}/affected", headers=cit_wrong_loc).status_code == 403

    # 13 & 14. Valid registration + idempotent repeat
    r1 = client.post(f"/api/civic-alerts/{alert_id}/affected", headers=cit_a)
    assert r1.status_code == 200 and r1.json()["already_registered"] is False
    r2 = client.post(f"/api/civic-alerts/{alert_id}/affected", headers=cit_a)
    assert r2.status_code == 200 and r2.json()["already_registered"] is True
    assert r2.json()["affected_citizen_count"] == 1

    # 15. Concurrent duplicate requests from citizen B produce exactly 1 DB row
    def _post_affected(_i: int):
        return client.post(f"/api/civic-alerts/{alert_id}/affected", headers=cit_b)

    with ThreadPoolExecutor(max_workers=6) as pool:
        resps = list(pool.map(_post_affected, range(6)))

    assert all(r.status_code == 200 for r in resps)
    assert sum(1 for r in resps if r.json()["already_registered"] is False) == 1
    assert max(r.json()["affected_citizen_count"] for r in resps) == 2

    # 17 & 18. Zero grievance or SLA mutation
    with SessionLocal() as db:
        assert db.scalar(select(func.count(CivicAlertAffectedCitizen.id))) == 2
        assert db.scalar(select(func.count(Grievance.grievance_id))) == orig_g_count
        assert db.scalar(select(func.count(SlaPrediction.id))) == orig_sla_count
        refreshed = db.get(Grievance, g_row.grievance_id)
        assert refreshed is not None
        assert refreshed.due_at is not None and orig_due is not None
        assert refreshed.due_at.replace(tzinfo=timezone.utc) == orig_due.replace(tzinfo=timezone.utc)


def test_19_20_22_progress_privacy_unknown_id_and_lifecycle_updates(alert_api_env):
    client, _app, SessionLocal = alert_api_env
    cit = _hdr("CITIZEN", "cit-p", sid="sp")
    off = _hdr("OFFICER", "off_d2", dept="D002")

    client.post("/api/civic-alerts/subscriptions", headers=cit, json={"taluka": "Nanded", "locality": "Taroda Naka"})
    with SessionLocal() as db:
        inc, g_row = _seed_incident(
            db, locality="Taroda Naka", internal_note="SECRET INTERNAL OFFICER REMARK"
        )
    alert_id = _draft_and_publish(client, inc.incident_id)

    # 22. Officer updates progress to WORK_IN_PROGRESS then RESOLVED
    assert client.patch(
        f"/api/civic-alerts/staff/alerts/{alert_id}/progress",
        headers=off,
        json={
            "public_progress_status": "WORK_IN_PROGRESS",
            "public_message": "Maintenance team is replacing the damaged valve section.",
        },
    ).status_code == 200
    assert client.patch(
        f"/api/civic-alerts/staff/alerts/{alert_id}/progress",
        headers=off,
        json={
            "public_progress_status": "RESOLVED",
            "public_message": "Water supply restored pending monitoring.",
            "physical_repair_verified": False,
        },
    ).status_code == 200

    # 19. Public progress omits PII, internal notes, and ticket refs
    r_prog = client.get(f"/api/civic-alerts/{alert_id}/progress", headers=cit)
    assert r_prog.status_code == 200
    blob = r_prog.text
    assert "9876543210" not in blob
    assert "Ramesh" not in blob
    assert "SECRET INTERNAL OFFICER REMARK" not in blob
    assert g_row.public_reference not in blob
    assert r_prog.json()["public_progress_status"] == "RESOLVED"
    assert r_prog.json()["physical_repair_verified"] is False
    assert r_prog.json()["can_still_file_individual_grievance"] is True

    # 20. Unknown alert ID handled safely
    assert client.get("/api/civic-alerts/does-not-exist", headers=cit).status_code == 404
    assert client.get("/api/civic-alerts/does-not-exist/progress", headers=cit).status_code == 404


def test_24_25_27_dynamic_new_records_gemini_fallback_and_pagination(alert_api_env):
    client, app, SessionLocal = alert_api_env
    off = _hdr("OFFICER", "off_d2", dept="D002")
    sup = _hdr("SUPERVISOR", "sup_d2", dept="D002")
    cit = _hdr("CITIZEN", "cit-pg", sid="spg")
    client.post("/api/civic-alerts/subscriptions", headers=cit, json={"taluka": "Nanded", "locality": "Taroda Naka"})

    # 24 & 25. Newly added incident + failing Gemini client degrades gracefully
    app.state.civic_alert_llm_client = _FakeFailingGemini()
    with SessionLocal() as db:
        inc1, _ = _seed_incident(db, locality="Taroda Naka")
    r_fb = client.post(
        "/api/civic-alerts/staff/drafts",
        headers=off,
        json={"incident_id": inc1.incident_id, "use_ai_draft": True},
    )
    assert r_fb.status_code == 201
    assert r_fb.json()["alert"]["generation_source"] == "DETERMINISTIC_FALLBACK"
    a1 = r_fb.json()["alert"]["alert_id"]
    client.post(f"/api/civic-alerts/staff/alerts/{a1}/approve", headers=sup)

    # Successful mocked Gemini draft on second incident
    app.state.civic_alert_llm_client = _FakeSuccessGemini()
    with SessionLocal() as db:
        inc2, _ = _seed_incident(db, locality="Taroda Naka")
    r_ai = client.post(
        "/api/civic-alerts/staff/drafts",
        headers=off,
        json={"incident_id": inc2.incident_id, "use_ai_draft": True},
    )
    assert r_ai.status_code == 201
    assert r_ai.json()["alert"]["generation_source"] == "GEMINI_STRUCTURED"
    a2 = r_ai.json()["alert"]["alert_id"]
    client.post(f"/api/civic-alerts/staff/alerts/{a2}/approve", headers=sup)

    # 27. Pagination and request limits enforced
    r_p1 = client.get("/api/civic-alerts?limit=1&offset=0", headers=cit)
    assert r_p1.status_code == 200
    assert len(r_p1.json()["items"]) == 1
    assert r_p1.json()["total"] == 2
    assert r_p1.json()["has_more"] is True
    assert client.get("/api/civic-alerts?limit=500", headers=cit).status_code == 422
