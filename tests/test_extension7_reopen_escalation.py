"""Comprehensive backend test suite for Extension 07: Citizen Reopening & Progressive Escalation."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, inspect as sa_inspect, select
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings, settings as live_settings  # noqa: E402
from app.core.security import ActorContext, create_access_token, hash_password  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    AuditEvent,
    CategoryMaster,
    Department,
    Escalation,
    EscalationEvent,
    Grievance,
    GrievanceDispute,
    HumanReview,
    Notification,
    SlaPrediction,
    StaffAccount,
    StatusHistory,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.escalation_service import (  # noqa: E402
    escalate_grievance_on_missed_deadline,
    review_citizen_dispute_decision,
    submit_citizen_dispute,
)
from app.services.grievance_service import (  # noqa: E402
    create_confirmed_grievance,
    record_human_review_decision_tx,
    update_grievance_status,
)
from app.services.sla_service import predict_sla_breach, persist_sla_prediction_and_escalation, run_periodic_sla_sweep  # noqa: E402

TEST_AUTH_SECRET = "ext7-reopen-escalation-secret-0123456789"


def _build_env(tmp_path: Path, **setting_overrides):
    db_file = tmp_path / "ext7_test.db"
    engine = build_engine(f"sqlite:///{db_file}")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    cfg = Settings(
        app_env="testing",
        database_url=f"sqlite:///{db_file}",
        auth_secret_key=TEST_AUTH_SECRET,
        sla_sweep_enabled=False,
        rate_limit_enabled=False,
        master_cache_enabled=False,
        **setting_overrides,
    )
    app = create_application(app_settings=cfg, db_engine=engine)
    app.state.settings = cfg

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)

    with SessionLocal() as db:
        db.add_all(
            [
                Department(
                    department_id="D001",
                    department_name="Public Works",
                    service_scope="Roads",
                    jurisdiction_type="District",
                    jurisdiction_mapping="Nanded",
                    contact_email_demo="pw@example.invalid",
                    contact_channel="SIMULATED_EMAIL",
                    mock_webhook_id="hook-d001",
                    is_real_contact=False,
                    notes="Seed D001",
                ),
                Department(
                    department_id="D005",
                    department_name="Electricity",
                    service_scope="Streetlights",
                    jurisdiction_type="District",
                    jurisdiction_mapping="Nanded",
                    contact_email_demo="elec@example.invalid",
                    contact_channel="SIMULATED_EMAIL",
                    mock_webhook_id="hook-d005",
                    is_real_contact=False,
                    notes="Seed D005",
                ),
            ]
        )
        db.add_all(
            [
                CategoryMaster(
                    category_id="C001",
                    category="Roads",
                    subcategory="Potholes",
                    responsible_department_id="D001",
                    responsible_department="Public Works",
                    default_assignee="Duty Officer D001",
                    sla_days=5,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="medium",
                    auto_resolution_allowed=True,
                    policy_note="Standard road SLA",
                ),
                CategoryMaster(
                    category_id="C009",
                    category="Electricity",
                    subcategory="Streetlight outage",
                    responsible_department_id="D005",
                    responsible_department="Electricity",
                    default_assignee="Duty Officer D005",
                    sla_days=4,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="high",
                    auto_resolution_allowed=True,
                    policy_note="Standard streetlight SLA",
                ),
                CategoryMaster(
                    category_id="C099",
                    category="Women & Child Safety",
                    subcategory="Protected harassment report",
                    responsible_department_id="D001",
                    responsible_department="Public Works",
                    default_assignee="Protected Desk",
                    sla_days=2,
                    sensitive=True,
                    identity_hiding=True,
                    default_priority="high",
                    auto_resolution_allowed=False,
                    policy_note="Mandatory Human Review",
                ),
            ]
        )
        db.add_all(
            [
                StaffAccount(
                    staff_id=str(uuid4()),
                    username="off_d001",
                    full_name="Officer D1",
                    role="OFFICER",
                    staff_tier="DEPARTMENT_OFFICER",
                    department_id="D001",
                    password_hash=hash_password("pw"),
                    is_active=True,
                ),
                StaffAccount(
                    staff_id=str(uuid4()),
                    username="sup_d001",
                    full_name="Supervisor D1",
                    role="SUPERVISOR",
                    staff_tier="DEPARTMENT_SUPERVISOR",
                    department_id="D001",
                    password_hash=hash_password("pw"),
                    is_active=True,
                ),
                StaffAccount(
                    staff_id=str(uuid4()),
                    username="sup_d005",
                    full_name="Supervisor D5",
                    role="SUPERVISOR",
                    staff_tier="DEPARTMENT_SUPERVISOR",
                    department_id="D005",
                    password_hash=hash_password("pw"),
                    is_active=True,
                ),
                StaffAccount(
                    staff_id=str(uuid4()),
                    username="collector_admin",
                    full_name="District Collector",
                    role="SUPERVISOR",
                    staff_tier="DISTRICT_ADMIN",
                    department_id=None,
                    password_hash=hash_password("pw"),
                    is_active=True,
                ),
                StaffAccount(
                    staff_id=str(uuid4()),
                    username="reviewer_01",
                    full_name="Human Reviewer",
                    role="HUMAN_REVIEWER",
                    staff_tier="HUMAN_REVIEWER",
                    department_id=None,
                    password_hash=hash_password("pw"),
                    is_active=True,
                ),
            ]
        )
        db.commit()

    return client, SessionLocal, engine, cfg


def _auth_header(role: str, actor_id: str, department_id: str | None = None, session_id: str | None = None):
    tok = create_access_token(
        role,  # type: ignore[arg-type]
        actor_id,
        department_id=department_id,
        session_id=session_id,
        auth_secret=TEST_AUTH_SECRET,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_alembic_migration_0012_chains_cleanly_from_0011_and_upgrades_downgrades(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    cfg = Config(str(PROJECT_ROOT / "backend" / "alembic.ini"))
    script = ScriptDirectory.from_config(cfg)
    revisions = {r.revision for r in script.walk_revisions()}
    assert "0012_extension07_reopen_esc" in revisions
    assert len(script.get_heads()) == 1
    rev = script.get_revision("0012_extension07_reopen_esc")
    assert rev is not None and rev.down_revision == "0011_staff_accounts"

    db_path = tmp_path / "alembic_0012.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    monkeypatch.setattr(live_settings, "database_url", db_url)
    monkeypatch.setattr(live_settings, "migration_database_url", "")
    command.upgrade(cfg, "0012_extension07_reopen_esc")

    eng = create_engine(db_url)
    insp = sa_inspect(eng)
    assert "grievance_disputes" in insp.get_table_names()
    assert "escalation_events" in insp.get_table_names()
    g_cols = {c["name"] for c in insp.get_columns("grievances")}
    assert {
        "original_due_at",
        "resolution_note",
        "escalation_level",
        "reopened_count",
        "human_intervention_required",
    }.issubset(g_cols)
    eng.dispose()

    command.downgrade(cfg, "0011_staff_accounts")
    eng2 = create_engine(db_url)
    insp2 = sa_inspect(eng2)
    assert "grievance_disputes" not in insp2.get_table_names()
    assert "escalation_events" not in insp2.get_table_names()
    assert "staff_accounts" in insp2.get_table_names()
    eng2.dispose()


def test_dispute_submission_rbac_states_idempotency_approval_and_rejection(tmp_path: Path):
    client, SessionLocal, engine, _cfg = _build_env(tmp_path)
    try:
        with SessionLocal() as db:
            g = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
                citizen_session_id="cit-sess-1",
                original_text="Large pothole on Station Road",
                normalised_text="Large pothole on Station Road",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Station Road",
                urgency="medium",
                confidence=0.92,
                citizen_confirmed=True,
            )
            ref = g.public_reference
            gid = g.grievance_id
            orig_due = g.due_at
            orig_created = g.created_at

        cit1_hdr = _auth_header("CITIZEN", "cit-1", session_id="cit-sess-1")
        cit2_hdr = _auth_header("CITIZEN", "cit-2", session_id="cit-sess-2")
        sup_d1_hdr = _auth_header("SUPERVISOR", "sup_d001", department_id="D001")
        sup_d5_hdr = _auth_header("SUPERVISOR", "sup_d005", department_id="D005")
        off_d1_hdr = _auth_header("OFFICER", "off_d001", department_id="D001")

        # 3. Invalid state (ASSIGNED) -> 409
        bad_state = client.post(
            f"/api/grievances/{ref}/dispute",
            json={"dispute_reason": "PROBLEM_NOT_FIXED", "explanation": "Not resolved yet."},
            headers=cit1_hdr,
        )
        assert bad_state.status_code == 409

        # Resolve case canonically
        res_resp = client.patch(
            f"/api/grievances/{ref}/status",
            json={"status": "RESOLVED", "reason": "Asphalt patch laid on road."},
            headers=off_d1_hdr,
        )
        assert res_resp.status_code == 200
        assert res_resp.json()["resolution_note"] == "Asphalt patch laid on road."

        # 2. Another citizen cannot dispute -> 403
        wrong_owner = client.post(
            f"/api/grievances/{ref}/dispute",
            json={"dispute_reason": "PROBLEM_NOT_FIXED", "explanation": "Still broken."},
            headers=cit2_hdr,
        )
        assert wrong_owner.status_code == 403

        # 1 & 4. Owning citizen submits dispute with Idempotency-Key -> stays RESOLVED while PENDING!
        d1 = client.post(
            f"/api/grievances/{ref}/dispute",
            json={
                "dispute_reason": "PROBLEM_RETURNED",
                "explanation": "Patch washed away after rain.",
                "evidence_reference": "photo_pothole_2.jpg",
            },
            headers={**cit1_hdr, "Idempotency-Key": "idem-disp-001"},
        )
        assert d1.status_code == 200
        body1 = d1.json()
        assert body1["status"] == "RESOLVED"
        assert body1["reopened_count"] == 0
        assert len(body1["disputes"]) == 1
        dispute_id = body1["disputes"][0]["dispute_id"]
        assert body1["disputes"][0]["status"] == "PENDING"

        # Same Idempotency-Key returns same dispute
        d1_idem = client.post(
            f"/api/grievances/{ref}/dispute",
            json={
                "dispute_reason": "PROBLEM_RETURNED",
                "explanation": "Patch washed away after rain.",
            },
            headers={**cit1_hdr, "Idempotency-Key": "idem-disp-001"},
        )
        assert d1_idem.status_code == 200
        assert len(d1_idem.json()["disputes"]) == 1

        # Different request while PENDING -> duplicate prevented (409)
        dup_disp = client.post(
            f"/api/grievances/{ref}/dispute",
            json={"dispute_reason": "OTHER", "explanation": "Duplicate submission attempt."},
            headers={**cit1_hdr, "Idempotency-Key": "idem-disp-002"},
        )
        assert dup_disp.status_code == 409

        # Cross-department supervisor cannot approve/list disputes -> 403
        cross_dept = client.post(
            f"/api/grievances/{ref}/disputes/{dispute_id}/approve",
            json={"reason": "Should fail cross-department."},
            headers=sup_d5_hdr,
        )
        assert cross_dept.status_code == 403
        assert (
            client.get("/api/disputes?department_id=D001", headers=sup_d5_hdr).status_code == 403
        )

        # 8. Reject first dispute -> preserves RESOLVED status & records rationale
        rej = client.post(
            f"/api/grievances/{ref}/disputes/{dispute_id}/reject",
            json={"reason": "Inspection photo shows different street."},
            headers=sup_d1_hdr,
        )
        assert rej.status_code == 200
        rej_body = rej.json()
        assert rej_body["status"] == "RESOLVED"
        assert rej_body["reopened_count"] == 0
        assert rej_body["disputes"][0]["status"] == "REJECTED"
        assert "different street" in rej_body["disputes"][0]["review_decision_note"]

        # Submit second dispute with evidence and APPROVE -> canonically reopens ticket!
        d2 = client.post(
            f"/api/grievances/{ref}/dispute",
            json={
                "dispute_reason": "PROBLEM_RETURNED",
                "explanation": "Confirmed Station Road junction crater returned.",
                "evidence_reference": "station_road_verified.jpg",
            },
            headers={**cit1_hdr, "Idempotency-Key": "idem-disp-003"},
        )
        assert d2.status_code == 200
        dispute_2_id = [x for x in d2.json()["disputes"] if x["status"] == "PENDING"][0]["dispute_id"]

        # 7. Approve reopening
        app_resp = client.post(
            f"/api/grievances/{ref}/disputes/{dispute_2_id}/approve",
            json={"reason": "Verified field return; escalating to department supervisor."},
            headers=sup_d1_hdr,
        )
        assert app_resp.status_code == 200
        reopened = app_resp.json()
        assert reopened["grievance_id"] == gid
        assert reopened["public_reference"] == ref
        assert reopened["status"] == "ASSIGNED"
        assert reopened["escalation_level"] == "SUPERVISOR"
        assert reopened["reopened_count"] == 1
        assert reopened["resolved_at"] is None
        assert reopened["original_due_at"] is not None
        assert orig_due is not None and reopened["original_due_at"].startswith(orig_due.isoformat()[:19])
        assert reopened["created_at"].startswith(orig_created.isoformat()[:19])
        assert len(reopened["escalation_events"]) == 1
        assert reopened["escalation_events"][0]["trigger_type"] == "CITIZEN_DISPUTE_APPROVED"
    finally:
        engine.dispose()


def test_reopening_window_max_limit_and_sensitive_review_safeguards(tmp_path: Path):
    client, SessionLocal, engine, cfg = _build_env(
        tmp_path, reopen_eligibility_days=14, max_reopen_count=1
    )
    try:
        with SessionLocal() as db:
            # A. Expired eligibility window + max reopen count
            g_exp = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-exp",
                original_text="Old streetlight complaint",
                normalised_text="Old streetlight complaint",
                language="en",
                category_id="C009",
                broad_location_taluka="Nanded",
                broad_location_locality="Market Road",
                urgency="low",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g_exp.status = "CLOSED"
            old_resolved = datetime.now(timezone.utc) - timedelta(days=30)
            g_exp.resolved_at = old_resolved
            g_exp.reopened_count = 1
            db.commit()
            exp_ref, exp_gid = g_exp.public_reference, g_exp.grievance_id

            # B. Protected/sensitive grievance previously approved and resolved once
            g_sens = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-sens",
                original_text="Protected complaint from citizen Meera near Temple Lane",
                normalised_text="Protected complaint near Temple Lane",
                language="en",
                category_id="C099",
                broad_location_taluka="Nanded",
                broad_location_locality="Temple Lane",
                urgency="high",
                confidence=0.95,
                citizen_confirmed=True,
            )
            sens_ref, sens_gid = g_sens.public_reference, g_sens.grievance_id
            db.commit()

        # Approve first review via canonical lifecycle helper & resolve sensitive case via SUPERVISOR
        with SessionLocal() as db:
            hr = db.scalar(select(HumanReview).where(HumanReview.grievance_id == sens_gid))
            assert hr is not None
            record_human_review_decision_tx(
                db,
                review_id=hr.review_id,
                decision="APPROVED",
                reason="Initial review approved.",
                actor=ActorContext(actor_type="HUMAN_REVIEWER", actor_id="reviewer_01"),
            )
            update_grievance_status(
                db,
                id_or_ref=sens_gid,
                new_status="RESOLVED",
                reason="Protected action recorded for Meera.",
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup_d001", department_id="D001"),
            )

        # 5 & 6. Expired/excessive dispute routed safely to HumanReview without reopening
        cit_exp_hdr = _auth_header("CITIZEN", "cit-exp", session_id="cit-exp")
        r_exp = client.post(
            f"/api/grievances/{exp_ref}/dispute",
            json={"dispute_reason": "PROBLEM_NOT_FIXED", "explanation": "Reopening 30 days later."},
            headers=cit_exp_hdr,
        )
        assert r_exp.status_code == 200
        exp_data = r_exp.json()
        assert exp_data["status"] == "CLOSED"
        assert exp_data["reopened_count"] == 1
        assert exp_data["human_intervention_required"] is True
        disp_exp_id = exp_data["disputes"][0]["dispute_id"]

        with SessionLocal() as db:
            hr_exp = db.scalar(select(HumanReview).where(HumanReview.grievance_id == exp_gid))
            assert hr_exp is not None and hr_exp.decision == "PENDING"
            assert "REOPEN_WINDOW_EXPIRED" in hr_exp.reason_codes_json
            assert "MAX_REOPEN_LIMIT_REACHED" in hr_exp.reason_codes_json

        # Standard supervisor approval blocked with 409; HumanReviewer can override if allow_policy_exception=True
        sup_d5_hdr = _auth_header("SUPERVISOR", "sup_d005", department_id="D005")
        rev_hdr = _auth_header("HUMAN_REVIEWER", "reviewer_01")
        blocked_std = client.post(
            f"/api/grievances/{exp_ref}/disputes/{disp_exp_id}/approve",
            json={"reason": "Attempt standard reopen."},
            headers=sup_d5_hdr,
        )
        assert blocked_std.status_code == 409
        override_ok = client.post(
            f"/api/grievances/{exp_ref}/disputes/{disp_exp_id}/approve",
            json={"reason": "Reviewer grants policy exception.", "allow_policy_exception": True},
            headers=rev_hdr,
        )
        assert override_ok.status_code == 200
        assert override_ok.json()["reopened_count"] == 2

        # 15 & 17. Sensitive grievance dispute: Officer blocked (403); Reviewer approval enforces fresh HUMAN_REVIEW gate & PII redaction
        cit_sens_hdr = _auth_header("CITIZEN", "cit-sens", session_id="cit-sens")
        off_d1_hdr = _auth_header("OFFICER", "off_d001", department_id="D001")
        d_sens = client.post(
            f"/api/grievances/{sens_ref}/dispute",
            json={
                "dispute_reason": "INCORRECT_RESOLUTION",
                "explanation": "Contact phone 9876543210 still exposed at Temple Lane.",
            },
            headers=cit_sens_hdr,
        )
        assert d_sens.status_code == 200
        # PII redaction on identity_hiding ticket for citizen response
        assert "9876543210" not in (d_sens.json().get("resolution_note") or "")
        assert "Temple Lane" not in (d_sens.json().get("resolution_note") or "")
        assert "9876543210" not in d_sens.json()["disputes"][0]["explanation"]
        sens_disp_id = d_sens.json()["disputes"][0]["dispute_id"]

        off_try = client.post(
            f"/api/grievances/{sens_ref}/disputes/{sens_disp_id}/approve",
            json={"reason": "Officer shouldn't approve sensitive dispute."},
            headers=off_d1_hdr,
        )
        assert off_try.status_code == 403

        rev_sens_ok = client.post(
            f"/api/grievances/{sens_ref}/disputes/{sens_disp_id}/approve",
            json={"reason": "Reopening under protected human review."},
            headers=rev_hdr,
        )
        assert rev_sens_ok.status_code == 200
        assert rev_sens_ok.json()["status"] == "HUMAN_REVIEW"

        # Officer escalation timeline must redact PII on identity_hiding ticket
        esc_tl = client.get(f"/api/grievances/{sens_ref}/escalations", headers=off_d1_hdr)
        assert esc_tl.status_code == 200
        assert "9876543210" not in esc_tl.json()[0]["reason"]
        assert "Temple Lane" not in esc_tl.json()[0]["reason"]

        # Fresh PENDING HumanReview prevents bypassing human review before resolving again
        resolve_bypass = client.patch(
            f"/api/grievances/{sens_ref}/status",
            json={"status": "RESOLVED", "reason": "Attempt resolve without fresh review"},
            headers=_auth_header("SUPERVISOR", "sup_d001", department_id="D001"),
        )
        assert resolve_bypass.status_code == 403
    finally:
        engine.dispose()


def test_progressive_escalation_hierarchy_protected_states_and_savepoint_safety(tmp_path: Path):
    client, SessionLocal, engine, cfg = _build_env(tmp_path)
    try:
        base_now = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
        with SessionLocal() as db:
            # 9. Standard open ticket -> 3 levels
            g_std = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-esc",
                original_text="Broken drain cover",
                normalised_text="Broken drain cover",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Shivaji Nagar",
                urgency="high",
                confidence=0.95,
                citizen_confirmed=True,
            )
            std_gid = g_std.grievance_id

            # 13. Protected HUMAN_REVIEW ticket overdue
            g_hr = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-hr",
                original_text="Sensitive overdue issue",
                normalised_text="Sensitive overdue issue",
                language="en",
                category_id="C099",
                broad_location_taluka="Nanded",
                broad_location_locality="Hidden Area",
                urgency="high",
                confidence=0.95,
                citizen_confirmed=True,
            )
            hr_gid = g_hr.grievance_id

            # 14. WAITING_FOR_CITIZEN ticket overdue
            g_wait = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-wait",
                original_text="Needs ward landmark",
                normalised_text="Needs ward landmark",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Main Road",
                urgency="medium",
                confidence=0.9,
                citizen_confirmed=True,
            )
            wait_gid = g_wait.grievance_id
            db.commit()
            update_grievance_status(
                db,
                id_or_ref=wait_gid,
                new_status="WAITING_FOR_CITIZEN",
                reason="Awaiting photo landmark.",
                actor=ActorContext(actor_type="OFFICER", actor_id="off_d001", department_id="D001"),
            )

            # Force past deadlines deterministically (no global clock!)
            for gid in (std_gid, hr_gid, wait_gid):
                row = db.get(Grievance, gid)
                assert row is not None
                row.due_at = base_now - timedelta(hours=2)
                row.original_due_at = row.due_at
            db.commit()

            # 13 & 14: Escalating overdue HUMAN_REVIEW and WAITING_FOR_CITIZEN preserves statuses!
            ev_hr = escalate_grievance_on_missed_deadline(db, grievance_id=hr_gid, now=base_now, app_settings=cfg)
            ev_wait = escalate_grievance_on_missed_deadline(db, grievance_id=wait_gid, now=base_now, app_settings=cfg)
            db.commit()
            assert ev_hr is not None and db.get(Grievance, hr_gid).status == "HUMAN_REVIEW"
            assert ev_wait is not None and db.get(Grievance, wait_gid).status == "WAITING_FOR_CITIZEN"
            assert db.get(Grievance, hr_gid).escalation_level == "SUPERVISOR"
            assert db.get(Grievance, wait_gid).escalation_level == "SUPERVISOR"

            # 9 & 10: 3-level progression DUTY_OFFICER -> SUPERVISOR -> SENIOR_OFFICER -> HUMAN_INTERVENTION
            s1 = run_periodic_sla_sweep(db, now=base_now)
            assert s1["overdue_count"] >= 1
            assert db.get(Grievance, std_gid).escalation_level == "SUPERVISOR"
            assert "sup_d001" in (db.get(Grievance, std_gid).assignee_id or "")

            # Repeat immediate sweep produces zero duplicate escalations
            s2 = run_periodic_sla_sweep(db, now=base_now)
            assert s2["new_escalations_created"] == 0

            # Advance time past Supervisor 48h SLA
            t2 = base_now + timedelta(hours=49)
            s3 = run_periodic_sla_sweep(db, now=t2)
            assert db.get(Grievance, std_gid).escalation_level == "SENIOR_OFFICER"
            assert "collector_admin" in (db.get(Grievance, std_gid).assignee_id or "")

            # Advance time past Senior Officer 24h SLA -> HUMAN_INTERVENTION
            t3 = t2 + timedelta(hours=25)
            s4 = run_periodic_sla_sweep(db, now=t3)
            g_final = db.get(Grievance, std_gid)
            assert g_final.escalation_level == "HUMAN_INTERVENTION"
            assert g_final.status == "HUMAN_REVIEW"
            assert g_final.human_intervention_required is True
            assert g_final.due_at is None
            events = db.scalars(select(EscalationEvent).where(EscalationEvent.grievance_id == std_gid)).all()
            assert len(events) == 3

            # 12. SAVEPOINT safety: simulate IntegrityError on pre-existing trigger_id while outer SlaPrediction exists
            g_sp = db.get(Grievance, std_gid)
            g_sp.human_intervention_required = False
            g_sp.escalation_level = "DUTY_OFFICER"
            g_sp.due_at = base_now - timedelta(hours=2)  # exact same trigger_id already exists in DB!
            db.commit()

            pred_res = predict_sla_breach(db, grievance=g_sp)
            pred_res.risk_level = "CRITICAL"
            pred_res.escalation_triggered = True
            persist_sla_prediction_and_escalation(db, grievance=g_sp, prediction=pred_res, commit_audit=False)
            pred_count_before = db.query(SlaPrediction).filter(SlaPrediction.grievance_id == std_gid).count()
            dup_esc = escalate_grievance_on_missed_deadline(db, grievance_id=std_gid, now=base_now, app_settings=cfg)
            assert dup_esc is None
            db.commit()
            assert db.query(SlaPrediction).filter(SlaPrediction.grievance_id == std_gid).count() == pred_count_before

            # Restore one D001 ticket to SUPERVISOR level cleanly for department overview check
            g_sp.escalation_level = "SUPERVISOR"
            g_sp.due_at = t3 + timedelta(hours=24)
            db.commit()

        # 16. RBAC on Admin vs Department Escalation Overview routes
        sup_d1_hdr = _auth_header("SUPERVISOR", "sup_d001", department_id="D001")
        sup_d5_hdr = _auth_header("SUPERVISOR", "sup_d005", department_id="D005")
        admin_hdr = _auth_header("SUPERVISOR", "collector_admin", department_id=None)

        assert client.get("/api/admin/escalations/overview", headers=sup_d1_hdr).status_code == 403
        assert client.get("/api/department/escalations/overview?department_id=D001", headers=sup_d5_hdr).status_code == 403

        admin_ov = client.get("/api/admin/escalations/overview", headers=admin_hdr)
        assert admin_ov.status_code == 200
        assert admin_ov.json()["human_intervention_required_count"] >= 1

        dept_ov = client.get("/api/department/escalations/overview", headers=sup_d1_hdr)
        assert dept_ov.status_code == 200
        assert dept_ov.json()["supervisor_pending"] >= 1
    finally:
        engine.dispose()


def test_concurrent_missed_deadline_escalation_executes_once(tmp_path: Path):
    _client, SessionLocal, engine, cfg = _build_env(tmp_path)
    try:
        now = datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc)
        with SessionLocal() as db:
            g = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-conc",
                original_text="Concurrent deadline breach test",
                normalised_text="Concurrent deadline breach test",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Main Chowk",
                urgency="high",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g.due_at = now - timedelta(minutes=30)
            db.commit()
            gid = g.grievance_id

        def _worker():
            with SessionLocal() as wdb:
                ev = escalate_grievance_on_missed_deadline(wdb, grievance_id=gid, now=now, app_settings=cfg)
                wdb.commit()
                return ev is not None

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: _worker(), range(4)))

        assert sum(1 for ok in results if ok) == 1
        with SessionLocal() as db:
            assert db.query(EscalationEvent).filter(EscalationEvent.grievance_id == gid).count() == 1
    finally:
        engine.dispose()


def test_idempotency_key_ownership_and_grievance_isolation(tmp_path: Path):
    client, SessionLocal, engine, _cfg = _build_env(tmp_path)
    try:
        with SessionLocal() as db:
            g_a1 = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-a-sess",
                original_text="Citizen A broken pipe",
                normalised_text="Citizen A broken pipe",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Ward 1",
                urgency="medium",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g_a2 = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-a-sess",
                original_text="Citizen A second drain issue",
                normalised_text="Citizen A second drain issue",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Ward 2",
                urgency="medium",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g_b = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-b-sess",
                original_text="Citizen B pothole issue",
                normalised_text="Citizen B pothole issue",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Ward 3",
                urgency="medium",
                confidence=0.9,
                citizen_confirmed=True,
            )
            for row in (g_a1, g_a2, g_b):
                row.status = "RESOLVED"
                row.resolved_at = datetime.now(timezone.utc) - timedelta(hours=1)
            db.commit()
            ref_a1, ref_a2, ref_b = g_a1.public_reference, g_a2.public_reference, g_b.public_reference

        cit_a_hdr = _auth_header("CITIZEN", "cit-a", session_id="cit-a-sess")
        cit_b_hdr = _auth_header("CITIZEN", "cit-b", session_id="cit-b-sess")

        created = client.post(
            f"/api/grievances/{ref_a1}/dispute",
            json={"dispute_reason": "PROBLEM_NOT_FIXED", "explanation": "Citizen A secret leak details."},
            headers={**cit_a_hdr, "Idempotency-Key": "shared-idem-key-1"},
        )
        assert created.status_code == 200
        assert created.json()["public_reference"] == ref_a1

        # Citizen B using Citizen A's key on Citizen A's grievance -> 403 (never replays A's dispute)
        b_on_a = client.post(
            f"/api/grievances/{ref_a1}/dispute",
            json={"dispute_reason": "OTHER", "explanation": "Attempt replay on Citizen A ticket."},
            headers={**cit_b_hdr, "Idempotency-Key": "shared-idem-key-1"},
        )
        assert b_on_a.status_code == 403

        # Citizen B using Citizen A's key on Citizen B's own grievance -> 409 Conflict (no cross-citizen leak)
        b_on_b = client.post(
            f"/api/grievances/{ref_b}/dispute",
            json={"dispute_reason": "OTHER", "explanation": "Attempt replay using Citizen A key."},
            headers={**cit_b_hdr, "Idempotency-Key": "shared-idem-key-1"},
        )
        assert b_on_b.status_code == 409
        assert "Citizen A" not in b_on_b.text

        # Citizen A reusing the same key on Citizen A's second grievance -> 409 Conflict
        a_on_a2 = client.post(
            f"/api/grievances/{ref_a2}/dispute",
            json={"dispute_reason": "OTHER", "explanation": "Reusing key across two grievances."},
            headers={**cit_a_hdr, "Idempotency-Key": "shared-idem-key-1"},
        )
        assert a_on_a2.status_code == 409
        assert ref_a1 not in a_on_a2.text
    finally:
        engine.dispose()


def test_exception_dispute_human_review_lifecycle_and_authorization(tmp_path: Path):
    client, SessionLocal, engine, _cfg = _build_env(
        tmp_path, reopen_eligibility_days=10, max_reopen_count=1
    )
    try:
        with SessionLocal() as db:
            # 1) Case for Human Reviewer exception approval -> direct ASSIGNED -> subsequent RESOLVED
            g_rev = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-rev-exc",
                original_text="Expired drain cover dispute",
                normalised_text="Expired drain cover dispute",
                language="en",
                category_id="C009",
                broad_location_taluka="Nanded",
                broad_location_locality="Station Area",
                urgency="medium",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g_rev.status = "RESOLVED"
            g_rev.resolved_at = datetime.now(timezone.utc) - timedelta(days=25)
            g_rev.reopened_count = 1

            # 2) Case for District Admin exception approval + rejection RBAC verification
            g_adm = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-adm-exc",
                original_text="Over-limit pole lamp dispute",
                normalised_text="Over-limit pole lamp dispute",
                language="en",
                category_id="C009",
                broad_location_taluka="Nanded",
                broad_location_locality="Clock Tower",
                urgency="medium",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g_adm.status = "CLOSED"
            g_adm.resolved_at = datetime.now(timezone.utc) - timedelta(days=20)
            g_adm.reopened_count = 1

            # 3) Case for District Admin authorized rejection -> clears HumanReview cleanly
            g_rej = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake"),
                citizen_session_id="cit-rej-exc",
                original_text="Expired repeat dispute to reject",
                normalised_text="Expired repeat dispute to reject",
                language="en",
                category_id="C009",
                broad_location_taluka="Nanded",
                broad_location_locality="College Road",
                urgency="low",
                confidence=0.9,
                citizen_confirmed=True,
            )
            g_rej.status = "RESOLVED"
            g_rej.resolved_at = datetime.now(timezone.utc) - timedelta(days=30)
            db.commit()
            rev_ref, rev_gid = g_rev.public_reference, g_rev.grievance_id
            adm_ref, adm_gid = g_adm.public_reference, g_adm.grievance_id
            rej_ref, rej_gid = g_rej.public_reference, g_rej.grievance_id

        cit_rev_hdr = _auth_header("CITIZEN", "cit-rev", session_id="cit-rev-exc")
        cit_adm_hdr = _auth_header("CITIZEN", "cit-adm", session_id="cit-adm-exc")
        cit_rej_hdr = _auth_header("CITIZEN", "cit-rej", session_id="cit-rej-exc")
        sup_d5_hdr = _auth_header("SUPERVISOR", "sup_d005", department_id="D005")
        admin_hdr = _auth_header("SUPERVISOR", "collector_admin", department_id=None)
        rev_hdr = _auth_header("HUMAN_REVIEWER", "reviewer_01")

        # Submit all three exception-gated disputes
        d_rev = client.post(
            f"/api/grievances/{rev_ref}/dispute",
            json={"dispute_reason": "PROBLEM_RETURNED", "explanation": "Problem came back after 25 days."},
            headers=cit_rev_hdr,
        )
        d_adm = client.post(
            f"/api/grievances/{adm_ref}/dispute",
            json={"dispute_reason": "PROBLEM_NOT_FIXED", "explanation": "Still dark after prior reopenings."},
            headers=cit_adm_hdr,
        )
        d_rej = client.post(
            f"/api/grievances/{rej_ref}/dispute",
            json={"dispute_reason": "OTHER", "explanation": "Duplicate claim 30 days later."},
            headers=cit_rej_hdr,
        )
        assert d_rev.status_code == 200
        assert d_adm.status_code == 200
        assert d_rej.status_code == 200
        disp_rev_id = d_rev.json()["disputes"][0]["dispute_id"]
        disp_adm_id = d_adm.json()["disputes"][0]["dispute_id"]
        disp_rej_id = d_rej.json()["disputes"][0]["dispute_id"]

        # Department Supervisor cannot approve (409 standard / 403 exception) or reject (403) exception-gated disputes
        assert client.post(
            f"/api/grievances/{rev_ref}/disputes/{disp_rev_id}/approve",
            json={"reason": "Supervisor trying standard reopen."},
            headers=sup_d5_hdr,
        ).status_code == 409
        assert client.post(
            f"/api/grievances/{rev_ref}/disputes/{disp_rev_id}/approve",
            json={"reason": "Supervisor trying policy exception.", "allow_policy_exception": True},
            headers=sup_d5_hdr,
        ).status_code == 403
        assert client.post(
            f"/api/grievances/{rev_ref}/disputes/{disp_rev_id}/reject",
            json={"reason": "Supervisor trying to reject HumanReview gate."},
            headers=sup_d5_hdr,
        ).status_code == 403

        # Pending HumanReview must still be untouched after blocked Department Supervisor calls
        with SessionLocal() as db:
            hr_before = db.scalar(select(HumanReview).where(HumanReview.grievance_id == rev_gid))
            assert hr_before is not None and hr_before.decision == "PENDING"
            assert hr_before.version == 1

        # Human Reviewer approves policy exception -> reopens to ASSIGNED AND resolves pending CITIZEN_DISPUTE HumanReview
        hr_app = client.post(
            f"/api/grievances/{rev_ref}/disputes/{disp_rev_id}/approve",
            json={"reason": "Verified field hazard; exception granted.", "allow_policy_exception": True},
            headers=rev_hdr,
        )
        assert hr_app.status_code == 200
        assert hr_app.json()["status"] == "ASSIGNED"
        assert hr_app.json()["escalation_level"] == "SUPERVISOR"

        with SessionLocal() as db:
            hr_after = db.scalar(select(HumanReview).where(HumanReview.grievance_id == rev_gid))
            assert hr_after is not None
            assert hr_after.decision == "APPROVED"
            assert hr_after.reviewer_id == "reviewer_01"
            assert hr_after.reviewed_at is not None
            assert hr_after.version == 2

        # Subsequent resolution of the reopened grievance succeeds cleanly (not blocked by orphaned pending HumanReview)
        res_after_reopen = client.patch(
            f"/api/grievances/{rev_ref}/status",
            json={"status": "RESOLVED", "reason": "Drain cover welded permanently."},
            headers=sup_d5_hdr,
        )
        assert res_after_reopen.status_code == 200
        assert res_after_reopen.json()["status"] == "RESOLVED"

        # District Admin retains authorization to approve exception -> ASSIGNED -> RESOLVED
        adm_app = client.post(
            f"/api/grievances/{adm_ref}/disputes/{disp_adm_id}/approve",
            json={"reason": "Collector authorized reopening exception.", "allow_policy_exception": True},
            headers=admin_hdr,
        )
        assert adm_app.status_code == 200
        assert adm_app.json()["status"] == "ASSIGNED"
        with SessionLocal() as db:
            hr_adm = db.scalar(select(HumanReview).where(HumanReview.grievance_id == adm_gid))
            assert hr_adm is not None and hr_adm.decision == "APPROVED" and hr_adm.reviewer_id == "collector_admin"
        assert client.patch(
            f"/api/grievances/{adm_ref}/status",
            json={"status": "RESOLVED", "reason": "Lamp fixture replaced by Collector directive."},
            headers=admin_hdr,
        ).status_code == 200

        # District Admin retains authorization to reject exception dispute & resolve HumanReview gate
        adm_rej = client.post(
            f"/api/grievances/{rej_ref}/disputes/{disp_rej_id}/reject",
            json={"reason": "Confirmed resolved via field inspection report."},
            headers=admin_hdr,
        )
        assert adm_rej.status_code == 200
        assert adm_rej.json()["status"] == "RESOLVED"
        assert adm_rej.json()["human_intervention_required"] is False
        with SessionLocal() as db:
            hr_rej = db.scalar(select(HumanReview).where(HumanReview.grievance_id == rej_gid))
            assert hr_rej is not None and hr_rej.decision == "APPROVED" and hr_rej.reviewer_id == "collector_admin"
    finally:
        engine.dispose()
