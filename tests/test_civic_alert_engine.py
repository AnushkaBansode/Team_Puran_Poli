"""Isolated Phase 2 tests for Zero-Complaint Civic Alerts backend engine.

Covers all 25 mandatory scenarios using strictly isolated per-test SQLite
databases — never connects to production PostgreSQL, never calls live Gemini,
and never starts a local backend server.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from fastapi import HTTPException
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Import isolated civic alert models so Base.metadata registers their tables
from app.core.security import ActorContext  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db import civic_alert_models as _ca_models  # noqa: E402, F401
from app.db.civic_alert_models import CivicAlert, CivicAlertAffectedCitizen  # noqa: E402
from app.db.models import (  # noqa: E402
    CategoryMaster,
    Department,
    Grievance,
    Incident,
    SlaPrediction,
    StatusHistory,
)
from app.db.session import build_engine  # noqa: E402
from app.services import civic_alert_service as svc  # noqa: E402

WATER_OFFICER = ActorContext(actor_type="OFFICER", actor_id="off_water_1", department_id="D002")
WATER_SUPERVISOR = ActorContext(actor_type="SUPERVISOR", actor_id="sup_water_1", department_id="D002")
ROADS_SUPERVISOR = ActorContext(actor_type="SUPERVISOR", actor_id="sup_roads_1", department_id="D001")
DISTRICT_ADMIN = ActorContext(actor_type="SUPERVISOR", actor_id="admin_1", department_id=None)
REVIEWER = ActorContext(actor_type="HUMAN_REVIEWER", actor_id="rev_1", department_id=None)
CITIZEN_A = ActorContext(actor_type="CITIZEN", actor_id="cit_a", session_id="sess-cit-a")
CITIZEN_B = ActorContext(actor_type="CITIZEN", actor_id="cit_b", session_id="sess-cit-b")


def _utc(year: int, month: int, day: int, hour: int = 10) -> datetime:
    return datetime(year, month, day, hour, 0, 0, tzinfo=timezone.utc)


@pytest.fixture()
def isolated_db(tmp_path: Path):
    db_file = tmp_path / "civic_alerts_test.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    db = SessionLocal()
    try:
        _seed_masters(db)
        yield db, SessionLocal
    finally:
        db.close()
        engine.dispose()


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
                service_scope="Certificates & Protection",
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
                subcategory="Road damage and potholes",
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
                category_id="C010",
                category="Personal Documents",
                subcategory="Individual ration card correction",
                responsible_department_id="D009",
                responsible_department="Citizen Welfare Office",
                default_assignee="Welfare Clerk",
                sla_days=14,
                sensitive=False,
                identity_hiding=False,
                default_priority="low",
                auto_resolution_allowed=True,
                policy_note="Personal",
            ),
            CategoryMaster(
                category_id="C099",
                category="Safety & Protection",
                subcategory="Sensitive harassment complaint",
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


def _create_incident_with_grievances(
    db: Session,
    *,
    incident_id: str | None = None,
    title: str = "Water pipeline failure",
    taluka: str = "Nanded",
    locality: str = "Taroda Naka",
    category_id: str = "C003",
    department_id: str = "D002",
    citizen_sessions: list[str] | None = None,
    sensitive: bool = False,
    identity_hiding: bool = False,
    status_val: str = "ASSIGNED",
    original_text: str = "Major pipeline burst disrupting water supply near Taroda Naka.",
    add_sla_row: bool = False,
    add_internal_note: str | None = None,
) -> tuple[Incident, list[Grievance]]:
    inc = Incident(
        incident_id=incident_id or str(uuid4()),
        incident_title=title,
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        status="ACTIVE",
        first_seen_at=_utc(2026, 3, 1),
        last_seen_at=_utc(2026, 3, 2),
    )
    db.add(inc)
    db.flush()
    sessions = citizen_sessions or ["sess-1"]
    g_rows: list[Grievance] = []
    for idx, sess in enumerate(sessions, start=1):
        gid = str(uuid4())
        g = Grievance(
            grievance_id=gid,
            public_reference=f"GRV-CA-{uuid4().hex[:8].upper()}",
            citizen_session_id=sess,
            original_text=f"{original_text} (secret phone 9876543210)",
            normalised_text=original_text,
            ai_summary=f"Summary {idx}: {original_text}",
            language="en",
            category_id=category_id,
            department_id=department_id,
            broad_location_taluka=taluka,
            broad_location_locality=locality,
            urgency="high",
            status=status_val,
            confidence=0.92,
            sensitive=sensitive,
            identity_hiding=identity_hiding,
            policy_decision="HUMAN_REVIEW" if sensitive else "AUTO_ELIGIBLE",
            due_at=_utc(2026, 3, 5),
            root_incident_id=inc.incident_id,
        )
        db.add(g)
        db.flush()
        if add_sla_row:
            db.add(
                SlaPrediction(
                    grievance_id=gid,
                    predicted_risk=0.45,
                    risk_band="MEDIUM",
                    predicted_resolution_hours=36.0,
                    model_version="sla-test-v1",
                    drivers_json='["test"]',
                )
            )
        if add_internal_note:
            db.add(
                StatusHistory(
                    grievance_id=gid,
                    from_status="SUBMITTED",
                    to_status=status_val,
                    actor_type="OFFICER",
                    actor_id="off_water_1",
                    note=add_internal_note,
                )
            )
        g_rows.append(g)
    db.commit()
    return inc, g_rows


class _FailingLlmClient:
    def generate_structured(self, **kwargs):
        raise RuntimeError("Gemini quota exhausted")


def test_01_eligible_public_civic_incident_detected(isolated_db):
    db, _ = isolated_db
    inc, _ = _create_incident_with_grievances(
        db,
        locality="Taroda Naka",
        citizen_sessions=["sess-1", "sess-2"],
    )
    candidates = svc.list_eligible_incident_candidates(db, actor=WATER_OFFICER)
    assert len(candidates) == 1
    assert candidates[0].incident_id == inc.incident_id
    assert candidates[0].eligible is True
    assert candidates[0].eligibility_basis == "BOTH_MULTI_CITIZEN_AND_CATEGORY"
    assert candidates[0].requires_authorized_approval is True


def test_02_ineligible_personal_complaint_excluded(isolated_db):
    db, _ = isolated_db
    inc, _ = _create_incident_with_grievances(
        db,
        title="Ration card correction",
        category_id="C010",
        department_id="D009",
        citizen_sessions=["sess-only-one"],
        original_text="My personal ration card spelling is wrong.",
    )
    verdict = svc.evaluate_incident_eligibility(db, incident_id=inc.incident_id)
    assert verdict.eligible is False
    assert verdict.reason_code == "INELIGIBLE_PERSONAL_OR_SINGLE_SCOPE"


def test_03_multiple_reports_one_incident_no_duplicate_advisories(isolated_db):
    db, _ = isolated_db
    inc, _ = _create_incident_with_grievances(
        db,
        citizen_sessions=["sess-1", "sess-2", "sess-3"],
    )
    first, created_first = svc.draft_civic_alert_for_incident(
        db, incident_id=inc.incident_id, actor=WATER_OFFICER
    )
    second, created_second = svc.draft_civic_alert_for_incident(
        db, incident_id=inc.incident_id, actor=WATER_OFFICER
    )
    assert created_first is True
    assert created_second is False
    assert first.alert_id == second.alert_id
    assert db.scalar(select(func.count(CivicAlert.alert_id))) == 1


def test_04_separate_incidents_remain_distinguishable(isolated_db):
    db, _ = isolated_db
    inc1, _ = _create_incident_with_grievances(db, locality="Taroda Naka", citizen_sessions=["s1", "s2"])
    inc2, _ = _create_incident_with_grievances(
        db, locality="Cidco", category_id="C001", department_id="D001", citizen_sessions=["s3", "s4"]
    )
    a1, c1 = svc.draft_civic_alert_for_incident(db, incident_id=inc1.incident_id, actor=WATER_OFFICER)
    a2, c2 = svc.draft_civic_alert_for_incident(db, incident_id=inc2.incident_id, actor=ROADS_SUPERVISOR)
    assert c1 and c2
    assert a1.alert_id != a2.alert_id
    assert a1.incident_id == inc1.incident_id
    assert a2.incident_id == inc2.incident_id


def test_05_06_07_locality_matching_and_ambiguous_locations(isolated_db):
    db, _ = isolated_db
    # Case & whitespace + verified alias ("Rd" -> "Road")
    assert svc.match_locality(
        subscriber_taluka="nanded",
        subscriber_locality="  Station   Rd  ",
        alert_taluka="Nanded",
        alert_locality="Station Road",
    ).matched is True
    # Different locality in same taluka -> NO match
    assert svc.match_locality(
        subscriber_taluka="Nanded",
        subscriber_locality="Vazirabad",
        alert_taluka="Nanded",
        alert_locality="Taroda Naka",
    ).matched is False
    # Same locality name in different taluka -> NO match
    assert svc.match_locality(
        subscriber_taluka="Loha",
        subscriber_locality="Main Road",
        alert_taluka="Nanded",
        alert_locality="Main Road",
    ).matched is False
    # Missing / masked / district-only locations -> INVALID_LOCATION
    for bad_loc in ("", "Unspecified", "Protected (Identity Masked)", "Nanded", "District"):
        res = svc.match_locality(
            subscriber_taluka="Nanded",
            subscriber_locality=bad_loc,
            alert_taluka="Nanded",
            alert_locality="Taroda Naka",
        )
        assert res.matched is False
        assert res.match_type == "INVALID_LOCATION"

    # Unsubscribed citizen gets empty list (never assumes locality)
    inc, _ = _create_incident_with_grievances(db, locality="Taroda Naka", citizen_sessions=["s1", "s2"])
    draft, _ = svc.draft_civic_alert_for_incident(db, incident_id=inc.incident_id, actor=WATER_OFFICER)
    svc.approve_and_publish_alert(db, alert_id=draft.alert_id, actor=WATER_SUPERVISOR)
    assert svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A) == []

    # Subscribe to unrelated locality -> empty
    svc.subscribe_citizen_locality(db, actor=CITIZEN_A, taluka="Nanded", locality="Vazirabad")
    assert svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A) == []

    # Subscribe to Taroda Naka -> receives alert
    svc.subscribe_citizen_locality(db, actor=CITIZEN_B, taluka="nanded", locality="  taroda naka ")
    alerts_b = svc.list_active_alerts_for_citizen(db, actor=CITIZEN_B)
    assert len(alerts_b) == 1
    assert alerts_b[0].alert_id == draft.alert_id


def test_08_09_sensitive_and_identity_hiding_excluded(isolated_db):
    db, _ = isolated_db
    sens_inc, _ = _create_incident_with_grievances(
        db, category_id="C099", department_id="D009", sensitive=True, identity_hiding=False
    )
    mask_inc, _ = _create_incident_with_grievances(
        db, category_id="C003", department_id="D002", sensitive=False, identity_hiding=True
    )
    assert svc.evaluate_incident_eligibility(db, incident_id=sens_inc.incident_id).reason_code == (
        "RESTRICTED_SENSITIVE_OR_MASKED"
    )
    assert svc.evaluate_incident_eligibility(db, incident_id=mask_inc.incident_id).reason_code == (
        "RESTRICTED_SENSITIVE_OR_MASKED"
    )
    with pytest.raises(HTTPException) as exc:
        svc.draft_civic_alert_for_incident(db, incident_id=mask_inc.incident_id, actor=WATER_OFFICER)
    assert exc.value.status_code == 422

    # Post-publication safeguard: if a sensitive ticket is linked later, citizen list hides it!
    clean_inc, _ = _create_incident_with_grievances(db, locality="Taroda Naka", citizen_sessions=["s1", "s2"])
    draft, _ = svc.draft_civic_alert_for_incident(db, incident_id=clean_inc.incident_id, actor=WATER_OFFICER)
    svc.approve_and_publish_alert(db, alert_id=draft.alert_id, actor=WATER_SUPERVISOR)
    svc.subscribe_citizen_locality(db, actor=CITIZEN_A, taluka="Nanded", locality="Taroda Naka")
    assert len(svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A)) == 1
    db.add(
        Grievance(
            grievance_id=str(uuid4()),
            public_reference="GRV-SENS-LATE",
            citizen_session_id="sess-prot",
            original_text="Protected incident",
            normalised_text="Protected incident",
            language="en",
            category_id="C003",
            department_id="D002",
            broad_location_taluka="Nanded",
            broad_location_locality="Taroda Naka",
            urgency="high",
            status="HUMAN_REVIEW",
            sensitive=True,
            identity_hiding=True,
            root_incident_id=clean_inc.incident_id,
        )
    )
    db.commit()
    assert svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A) == []


def test_10_11_12_13_approval_rbac_and_department_isolation(isolated_db):
    db, _ = isolated_db
    inc, _ = _create_incident_with_grievances(db, locality="Taroda Naka", citizen_sessions=["s1", "s2"])
    draft, _ = svc.draft_civic_alert_for_incident(
        db, incident_id=inc.incident_id, actor=WATER_OFFICER, submit_for_approval=False
    )
    assert draft.lifecycle_status == "DRAFT"
    svc.subscribe_citizen_locality(db, actor=CITIZEN_A, taluka="Nanded", locality="Taroda Naka")
    assert svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A) == []
    with pytest.raises(HTTPException) as e_track:
        svc.get_public_incident_progress(db, alert_id=draft.alert_id, actor=CITIZEN_A)
    assert e_track.value.status_code == 404

    # Submit for approval
    pending = svc.submit_alert_for_approval(db, alert_id=draft.alert_id, actor=WATER_OFFICER)
    assert pending.lifecycle_status == "PENDING_APPROVAL"

    # Officer, Citizen, Reviewer, and wrong-dept Supervisor cannot publish (403)
    for unauthorized in (WATER_OFFICER, CITIZEN_A, REVIEWER, ROADS_SUPERVISOR):
        with pytest.raises(HTTPException) as e_unauth:
            svc.approve_and_publish_alert(db, alert_id=pending.alert_id, actor=unauthorized)
        assert e_unauth.value.status_code == 403

    # Authorized department supervisor CAN publish
    published = svc.approve_and_publish_alert(
        db, alert_id=pending.alert_id, actor=WATER_SUPERVISOR
    )
    assert published.lifecycle_status == "PUBLISHED"
    assert published.approved_by_actor_id == WATER_SUPERVISOR.actor_id
    assert len(svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A)) == 1


def test_14_15_16_17_18_affected_registration_idempotency_concurrency_and_isolation(isolated_db):
    db, SessionLocal = isolated_db
    inc, grievances = _create_incident_with_grievances(
        db, locality="Taroda Naka", citizen_sessions=["s1"], add_sla_row=True
    )
    orig_grievance_count = db.scalar(select(func.count(Grievance.grievance_id)))
    orig_due_at = grievances[0].due_at
    orig_sla_count = db.scalar(select(func.count(SlaPrediction.id)))

    draft, _ = svc.draft_civic_alert_for_incident(db, incident_id=inc.incident_id, actor=WATER_OFFICER)
    svc.approve_and_publish_alert(db, alert_id=draft.alert_id, actor=WATER_SUPERVISOR)

    # First registration
    r1 = svc.register_citizen_affected(db, alert_id=draft.alert_id, actor=CITIZEN_A)
    assert r1.registered is True and r1.already_registered is False
    assert r1.affected_citizen_count == 1
    assert r1.grievance_created is False
    assert r1.sla_modified is False

    # Repeated registration is idempotent
    r2 = svc.register_citizen_affected(db, alert_id=draft.alert_id, actor=CITIZEN_A)
    assert r2.registered is True and r2.already_registered is True
    assert r2.affected_citizen_count == 1

    # Concurrent registrations from same citizen (CITIZEN_B) using separate DB sessions
    def _worker(_idx: int):
        s = SessionLocal()
        try:
            return svc.register_citizen_affected(s, alert_id=draft.alert_id, actor=CITIZEN_B)
        finally:
            s.close()

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_worker, range(6)))

    assert sum(1 for r in results if not r.already_registered) == 1
    assert max(r.affected_citizen_count for r in results) == 2
    assert db.scalar(select(func.count(CivicAlertAffectedCitizen.id))) == 2

    # Verify zero side effects on grievances & SLA
    assert db.scalar(select(func.count(Grievance.grievance_id))) == orig_grievance_count
    assert db.scalar(select(func.count(SlaPrediction.id))) == orig_sla_count
    db.refresh(grievances[0])
    assert grievances[0].due_at == orig_due_at


def test_19_public_progress_excludes_private_data(isolated_db):
    db, _ = isolated_db
    inc, g_rows = _create_incident_with_grievances(
        db,
        locality="Taroda Naka",
        citizen_sessions=["secret-sess-999"],
        original_text="Private complaint line with Ramesh Sharma",
        add_internal_note="CONFIDENTIAL INTERNAL NOTE: pipe contractor dispute",
    )
    draft, _ = svc.draft_civic_alert_for_incident(db, incident_id=inc.incident_id, actor=WATER_OFFICER)
    svc.approve_and_publish_alert(db, alert_id=draft.alert_id, actor=WATER_SUPERVISOR)
    svc.update_alert_public_progress(
        db,
        alert_id=draft.alert_id,
        actor=WATER_OFFICER,
        public_progress_status="WORK_IN_PROGRESS",
        public_message="Field crew has begun valve isolation and inspection.",
    )
    progress = svc.get_public_incident_progress(db, alert_id=draft.alert_id, actor=CITIZEN_A)
    blob = progress.model_dump_json()
    assert "9876543210" not in blob
    assert "Ramesh Sharma" not in blob
    assert "CONFIDENTIAL INTERNAL NOTE" not in blob
    assert "secret-sess-999" not in blob
    assert g_rows[0].public_reference not in blob
    assert progress.can_still_file_individual_grievance is True
    assert progress.physical_repair_verified is False


def test_20_advisory_resolution_withdrawal_and_expiry_leave_grievances_unchanged(isolated_db):
    db, _ = isolated_db
    inc, g_rows = _create_incident_with_grievances(
        db, locality="Taroda Naka", citizen_sessions=["s1", "s2"], status_val="IN_PROGRESS"
    )
    draft, _ = svc.draft_civic_alert_for_incident(db, incident_id=inc.incident_id, actor=WATER_OFFICER)
    svc.approve_and_publish_alert(db, alert_id=draft.alert_id, actor=WATER_SUPERVISOR)
    resolved = svc.update_alert_public_progress(
        db,
        alert_id=draft.alert_id,
        actor=WATER_OFFICER,
        public_progress_status="RESOLVED",
        public_message="Supply restored provisionally pending monitoring.",
        physical_repair_verified=False,
    )
    assert resolved.lifecycle_status == "RESOLVED"
    assert resolved.physical_repair_verified is False
    # Grievance itself MUST NOT be auto-closed!
    db.refresh(g_rows[0])
    assert g_rows[0].status == "IN_PROGRESS"
    assert g_rows[0].resolved_at is None

    # After expiry window, alert is no longer returned as active & rejects affected registration
    svc.subscribe_citizen_locality(db, actor=CITIZEN_A, taluka="Nanded", locality="Taroda Naka")
    future = datetime.now(timezone.utc) + timedelta(days=30)
    assert svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A, now=future) == []
    with pytest.raises(HTTPException) as e_exp:
        svc.register_citizen_affected(db, alert_id=draft.alert_id, actor=CITIZEN_A, now=future)
    assert e_exp.value.status_code == 409

    # Withdrawal flow on a second incident
    inc2, _ = _create_incident_with_grievances(db, locality="Cidco", citizen_sessions=["s3", "s4"])
    draft2, _ = svc.draft_civic_alert_for_incident(db, incident_id=inc2.incident_id, actor=WATER_OFFICER)
    svc.approve_and_publish_alert(db, alert_id=draft2.alert_id, actor=DISTRICT_ADMIN)
    withdrawn = svc.withdraw_civic_alert(
        db, alert_id=draft2.alert_id, actor=DISTRICT_ADMIN, reason="Issued in error after field check."
    )
    assert withdrawn.lifecycle_status == "WITHDRAWN"
    with pytest.raises(HTTPException) as e_w:
        svc.register_citizen_affected(db, alert_id=draft2.alert_id, actor=CITIZEN_A)
    assert e_w.value.status_code == 409


def test_21_22_23_empty_dataset_new_records_and_incomplete_records(isolated_db):
    db, _ = isolated_db
    # Empty dataset
    assert svc.list_eligible_incident_candidates(db, actor=DISTRICT_ADMIN) == []
    svc.subscribe_citizen_locality(db, actor=CITIZEN_A, taluka="Nanded", locality="Taroda Naka")
    assert svc.list_active_alerts_for_citizen(db, actor=CITIZEN_A) == []

    # Incomplete record (missing location) handled safely
    bad_inc, _ = _create_incident_with_grievances(
        db, taluka="Nanded", locality="Unspecified", citizen_sessions=["s1", "s2"]
    )
    assert svc.evaluate_incident_eligibility(db, incident_id=bad_inc.incident_id).reason_code == (
        "MISSING_OR_AMBIGUOUS_LOCATION"
    )

    # New grievance record appears dynamically in subsequent scan
    new_inc, _ = _create_incident_with_grievances(db, locality="New Extension", citizen_sessions=["s5"])
    cands = svc.list_eligible_incident_candidates(db, actor=DISTRICT_ADMIN)
    assert any(c.incident_id == new_inc.incident_id for c in cands)


def test_24_25_gemini_unavailable_fallback_and_existing_grievances_unchanged(isolated_db):
    db, _ = isolated_db
    inc, g_rows = _create_incident_with_grievances(
        db, locality="Taroda Naka", citizen_sessions=["s1", "s2"], status_val="ASSIGNED"
    )
    orig_text = g_rows[0].original_text
    orig_status = g_rows[0].status
    orig_due = g_rows[0].due_at

    draft, created = svc.draft_civic_alert_for_incident(
        db,
        incident_id=inc.incident_id,
        actor=WATER_OFFICER,
        llm_client=_FailingLlmClient(),  # type: ignore[arg-type]
    )
    assert created is True
    assert draft.generation_source == "DETERMINISTIC_FALLBACK"
    assert "Taroda Naka" in draft.public_title
    assert draft.lifecycle_status == "PENDING_APPROVAL"

    # Existing grievance untouched
    db.refresh(g_rows[0])
    assert g_rows[0].original_text == orig_text
    assert g_rows[0].status == orig_status
    assert g_rows[0].due_at == orig_due


def test_26_taluka_fallback_handles_unspecified_consistent_and_conflicting_grievances(isolated_db):
    db, _ = isolated_db

    # 1. Incident taluka = 'Unspecified', first linked = 'Unspecified', second linked = 'Nanded'
    inc_recover, grvs_recover = _create_incident_with_grievances(
        db,
        taluka="Unspecified",
        locality="Station Road",
        category_id="C003",
        department_id="D002",
        citizen_sessions=["s-unspec-1", "s-unspec-2"],
        status_val="HUMAN_REVIEW",
    )
    grvs_recover[1].broad_location_taluka = "Nanded"
    db.commit()
    res_recover = svc.evaluate_incident_eligibility(db, incident_id=inc_recover.incident_id)
    assert res_recover.eligible is True
    assert res_recover.broad_location_taluka == "Nanded"
    assert res_recover.normalized_taluka == "nanded"
    assert res_recover.broad_location_locality == "Station Road"

    # 2. Multiple linked grievances with same valid taluka (case/whitespace differences normalized)
    inc_consistent, grvs_consistent = _create_incident_with_grievances(
        db,
        taluka="Unspecified",
        locality="Taroda Naka",
        citizen_sessions=["s-cons-1", "s-cons-2"],
    )
    grvs_consistent[0].broad_location_taluka = "Nanded"
    grvs_consistent[1].broad_location_taluka = " nanded "
    db.commit()
    res_consistent = svc.evaluate_incident_eligibility(db, incident_id=inc_consistent.incident_id)
    assert res_consistent.eligible is True
    assert res_consistent.normalized_taluka == "nanded"

    # 3. Conflicting talukas across linked grievances -> reject safely
    inc_conflict, grvs_conflict = _create_incident_with_grievances(
        db,
        taluka="Unspecified",
        locality="Station Road",
        citizen_sessions=["s-conf-1", "s-conf-2"],
    )
    grvs_conflict[0].broad_location_taluka = "Nanded"
    grvs_conflict[1].broad_location_taluka = "Kinwat"
    db.commit()
    res_conflict = svc.evaluate_incident_eligibility(db, incident_id=inc_conflict.incident_id)
    assert res_conflict.eligible is False
    assert res_conflict.reason_code == "MISSING_OR_AMBIGUOUS_LOCATION"

    # 4. All linked grievances have 'Unspecified' -> reject safely
    inc_all_unspec, _ = _create_incident_with_grievances(
        db,
        taluka="Unspecified",
        locality="Ward 6",
        citizen_sessions=["s-none-1", "s-none-2"],
    )
    res_all_unspec = svc.evaluate_incident_eligibility(db, incident_id=inc_all_unspec.incident_id)
    assert res_all_unspec.eligible is False
    assert res_all_unspec.reason_code == "MISSING_OR_AMBIGUOUS_LOCATION"

    # 5. Existing valid incident taluka accepted directly
    inc_valid, grvs_valid = _create_incident_with_grievances(
        db,
        taluka="Nanded",
        locality="Cidco",
        citizen_sessions=["s-valid-1", "s-valid-2"],
    )
    grvs_valid[0].broad_location_taluka = "Unspecified"
    db.commit()
    res_valid = svc.evaluate_incident_eligibility(db, incident_id=inc_valid.incident_id)
    assert res_valid.eligible is True
    assert res_valid.broad_location_taluka == "Nanded"
    assert res_valid.broad_location_locality == "Cidco"
