"""Isolated Phase 2 tests for Extension 6 Recurring Hotspots detection engine.

Covers all 16 mandatory scenarios plus RBAC enforcement, date-only same-day
boundary uncertainty, location canonicalization safeguards, and compatibility
with the bundled historical CSV corpus. Uses strictly isolated per-test SQLite
databases — never touches production databases or modifies shared files.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from pathlib import Path
import sys
from uuid import uuid4

from fastapi import HTTPException
import pytest
from sqlalchemy.orm import Session, sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for p in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.core.config import DEFAULT_RAW_DIR, Settings  # noqa: E402
from app.core.security import ActorContext  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    CaseLink,
    CategoryMaster,
    Department,
    Grievance,
    HistoricalGrievance,
    Incident,
    StatusHistory,
)
from app.db.session import build_engine  # noqa: E402
from app.schemas.recurrence_models import RecurrenceDetectionConfig  # noqa: E402
from app.services.recurrence_service import detect_recurring_hotspots  # noqa: E402
from import_data import import_data  # noqa: E402

AS_OF = datetime(2026, 12, 30, 12, 0, 0, tzinfo=timezone.utc)
DISTRICT_ADMIN = ActorContext(actor_type="SUPERVISOR", actor_id="admin_test", department_id=None)


def _utc(year: int, month: int, day: int, hour: int = 9) -> datetime:
    return datetime(year, month, day, hour, 0, 0, tzinfo=timezone.utc)


@pytest.fixture()
def empty_db(tmp_path: Path):
    db_file = tmp_path / "ext6_empty.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
        engine.dispose()


@pytest.fixture()
def seeded_db(tmp_path: Path):
    db_file = tmp_path / "ext6_seeded.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
        engine.dispose()


def _seed_minimal_master(db: Session) -> None:
    depts = [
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
            department_id="D012",
            department_name="Transport Department",
            service_scope="Transport",
            jurisdiction_type="District",
            jurisdiction_mapping="All",
            contact_email_demo="trans@demo.local",
            contact_channel="portal",
            mock_webhook_id="WH-D012",
            is_real_contact=False,
            notes="Test",
        ),
        Department(
            department_id="D018",
            department_name="District Child Protection Unit",
            service_scope="Child protection",
            jurisdiction_type="District",
            jurisdiction_mapping="All",
            contact_email_demo="dcpu@demo.local",
            contact_channel="restricted",
            mock_webhook_id="WH-D018",
            is_real_contact=False,
            notes="Sensitive",
        ),
    ]
    cats = [
        CategoryMaster(
            category_id="C001",
            category="Roads and Infrastructure",
            subcategory="Potholes / damaged roads",
            responsible_department_id="D001",
            responsible_department="Public Works Department",
            default_assignee="Officer D001",
            sla_days=5,
            sensitive=False,
            identity_hiding=False,
            default_priority="HIGH",
            auto_resolution_allowed=True,
            policy_note="Standard",
        ),
        CategoryMaster(
            category_id="C003",
            category="Water Supply",
            subcategory="Pipeline leakage",
            responsible_department_id="D002",
            responsible_department="Water Supply Department",
            default_assignee="Officer D002",
            sla_days=3,
            sensitive=False,
            identity_hiding=False,
            default_priority="HIGH",
            auto_resolution_allowed=True,
            policy_note="Standard",
        ),
        CategoryMaster(
            category_id="C021",
            category="Transport",
            subcategory="Bus stop / public transport facility issue",
            responsible_department_id="D012",
            responsible_department="Transport Department",
            default_assignee="Officer D012",
            sla_days=5,
            sensitive=False,
            identity_hiding=False,
            default_priority="MEDIUM",
            auto_resolution_allowed=True,
            policy_note="Standard",
        ),
        CategoryMaster(
            category_id="C018",
            category="Women and Child Welfare",
            subcategory="Child safety / protection concern",
            responsible_department_id="D018",
            responsible_department="District Child Protection Unit",
            default_assignee="Reviewer D018",
            sla_days=1,
            sensitive=True,
            identity_hiding=True,
            default_priority="CRITICAL",
            auto_resolution_allowed=False,
            policy_note="Mandatory human review",
        ),
    ]
    db.add_all(depts)
    db.add_all(cats)
    db.commit()


def _add_incident(db: Session, inc_id: str, taluka: str, locality: str, first_seen: datetime, last_seen: datetime) -> Incident:
    inc = Incident(
        incident_id=inc_id,
        incident_title=f"Cluster {inc_id}",
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        status="ACTIVE",
        first_seen_at=first_seen,
        last_seen_at=last_seen,
    )
    db.add(inc)
    db.flush()
    return inc


def _add_live(
    db: Session,
    *,
    ref: str,
    text: str,
    category_id: str | None = "C003",
    department_id: str | None = "D002",
    taluka: str = "SampleTaluka",
    locality: str = "Ward Alpha",
    created_at: datetime,
    resolved_at: datetime | None = None,
    status: str = "ASSIGNED",
    root_incident_id: str | None = None,
    sensitive: bool = False,
    identity_hiding: bool = False,
) -> Grievance:
    g = Grievance(
        grievance_id=str(uuid4()),
        public_reference=ref,
        citizen_session_id=f"sess-{ref}",
        original_text=text,
        normalised_text=text,
        ai_summary=None,
        language="en",
        category_id=category_id,
        department_id=department_id,
        assignee_id="officer_test",
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        urgency="high",
        status=status,
        confidence=0.9,
        sensitive=sensitive,
        identity_hiding=identity_hiding,
        policy_decision="HUMAN_REVIEW" if sensitive else "AUTO_ELIGIBLE",
        policy_reason_codes_json="[]",
        citizen_confirmed_at=created_at,
        created_at=created_at,
        due_at=created_at,
        resolved_at=resolved_at,
        root_incident_id=root_incident_id,
    )
    db.add(g)
    db.flush()
    return g


# Scenario 1 — Multiple reports linked to ONE unresolved incident -> NO recurrence
def test_01_single_unresolved_incident_multiple_reports_no_recurrence(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_incident(empty_db, "INC-BURST-1", "TestTaluka", "Sector East", _utc(2026, 1, 10), _utc(2026, 1, 11))
    _add_live(empty_db, ref="REF-A", text="Main water pipeline leaking near crossing.", created_at=_utc(2026, 1, 10, 9), root_incident_id="INC-BURST-1")
    _add_live(empty_db, ref="REF-B", text="Water pipeline leak at crossing continues.", created_at=_utc(2026, 1, 10, 14), root_incident_id="INC-BURST-1")
    _add_live(empty_db, ref="REF-C", text="Same pipeline leakage still flooding road.", created_at=_utc(2026, 1, 11, 10), root_incident_id="INC-BURST-1")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)

    assert res.hotspots == []
    assert len(res.single_incident_clusters) == 1
    cluster = res.single_incident_clusters[0]
    assert cluster.recurrence_status == "SINGLE_INCIDENT_CLUSTER"
    assert cluster.is_recurring_hotspot is False
    assert cluster.total_grievance_count == 3
    assert cluster.distinct_incident_count == 1
    assert cluster.same_incident_duplicate_count == 2
    assert cluster.previous_resolution_count == 0
    assert cluster.post_resolution_recurrence_count == 0


# Scenario 2 — Separate incidents after earlier resolutions -> genuine recurrence
def test_02_separate_incidents_after_earlier_resolutions_detected(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_incident(empty_db, "INC-REC-1", "TestTaluka", "Canal Road", _utc(2026, 1, 10), _utc(2026, 1, 10))
    _add_incident(empty_db, "INC-REC-2", "TestTaluka", "Canal Road", _utc(2026, 2, 15), _utc(2026, 2, 15))
    _add_incident(empty_db, "INC-REC-3", "TestTaluka", "Canal Road", _utc(2026, 3, 20), _utc(2026, 3, 20))
    _add_live(empty_db, ref="REF-1", text="Pipeline leakage on Canal Road.", created_at=_utc(2026, 1, 10), resolved_at=_utc(2026, 1, 12), status="RESOLVED", root_incident_id="INC-REC-1")
    _add_live(empty_db, ref="REF-2", text="New pipeline leakage returned on Canal Road.", created_at=_utc(2026, 2, 15), resolved_at=_utc(2026, 2, 17), status="CLOSED", root_incident_id="INC-REC-2")
    _add_live(empty_db, ref="REF-3", text="Third pipeline leakage reported on Canal Road.", created_at=_utc(2026, 3, 20), status="IN_PROGRESS", root_incident_id="INC-REC-3")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)

    assert len(res.hotspots) == 1
    hs = res.hotspots[0]
    assert hs.recurrence_status == "RECURRING_AFTER_REPAIR"
    assert hs.is_recurring_hotspot is True
    assert hs.total_grievance_count == 3
    assert hs.distinct_incident_count == 3
    assert hs.previous_resolution_count == 2
    assert hs.post_resolution_recurrence_count == 2
    assert hs.evidence.physical_repair_independently_verified is False
    assert hs.supporting_incident_refs == ["INC-REC-1", "INC-REC-2", "INC-REC-3"]
    assert hs.chronological_incidents[1].days_since_prior_resolution == 34.0
    assert hs.chronological_incidents[2].days_since_prior_resolution == 31.0


# Scenario 3 — Multiple duplicate reports inside EACH repeated incident
def test_03_duplicate_reports_within_each_repeated_incident(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_incident(empty_db, "INC-M1", "TestTaluka", "Bazar Chowk", _utc(2026, 1, 5), _utc(2026, 1, 6))
    _add_incident(empty_db, "INC-M2", "TestTaluka", "Bazar Chowk", _utc(2026, 2, 10), _utc(2026, 2, 11))
    _add_incident(empty_db, "INC-M3", "TestTaluka", "Bazar Chowk", _utc(2026, 3, 25), _utc(2026, 3, 26))

    _add_live(empty_db, ref="M1-A", text="Water pipe burst at Bazar Chowk.", created_at=_utc(2026, 1, 5), resolved_at=_utc(2026, 1, 8), status="RESOLVED", root_incident_id="INC-M1")
    _add_live(empty_db, ref="M1-B", text="Duplicate water pipe burst Bazar Chowk.", created_at=_utc(2026, 1, 6), resolved_at=_utc(2026, 1, 8), status="RESOLVED", root_incident_id="INC-M1")

    _add_live(empty_db, ref="M2-A", text="Pipe leakage returned at Bazar Chowk.", created_at=_utc(2026, 2, 10), resolved_at=_utc(2026, 2, 13), status="CLOSED", root_incident_id="INC-M2")
    _add_live(empty_db, ref="M2-B", text="Second report pipe leakage Bazar Chowk.", created_at=_utc(2026, 2, 10, 15), resolved_at=_utc(2026, 2, 13), status="CLOSED", root_incident_id="INC-M2")
    _add_live(empty_db, ref="M2-C", text="Third report leakage Bazar Chowk.", created_at=_utc(2026, 2, 11), resolved_at=_utc(2026, 2, 13), status="CLOSED", root_incident_id="INC-M2")

    _add_live(empty_db, ref="M3-A", text="Again pipeline leak at Bazar Chowk.", created_at=_utc(2026, 3, 25), status="ASSIGNED", root_incident_id="INC-M3")
    _add_live(empty_db, ref="M3-B", text="Water flowing from broken pipe Bazar Chowk.", created_at=_utc(2026, 3, 26), status="ASSIGNED", root_incident_id="INC-M3")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)

    assert len(res.hotspots) == 1
    hs = res.hotspots[0]
    assert hs.total_grievance_count == 7
    assert hs.distinct_incident_count == 3
    assert hs.same_incident_duplicate_count == 4
    assert hs.previous_resolution_count == 2
    assert [ep.grievance_count for ep in hs.chronological_incidents] == [2, 3, 2]


# Scenario 4 — Same category in different localities -> no incorrect grouping
def test_04_same_category_different_localities_not_grouped(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="LOC-1", text="Pipeline leakage.", taluka="TalukaOne", locality="Sector 1", created_at=_utc(2026, 1, 10), resolved_at=_utc(2026, 1, 12), status="RESOLVED")
    _add_live(empty_db, ref="LOC-2", text="Pipeline leakage.", taluka="TalukaOne", locality="Sector 2", created_at=_utc(2026, 2, 10), status="IN_PROGRESS")
    _add_live(empty_db, ref="LOC-3", text="Pipeline leakage.", taluka="TalukaTwo", locality="Sector 1", created_at=_utc(2026, 3, 10), status="IN_PROGRESS")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.hotspots == []
    assert len(res.other_groups) == 3


# Scenario 5 — Unrelated categories in the same locality -> no incorrect grouping or cross-link
def test_05_unrelated_categories_same_locality_not_linked(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="CAT-W1", category_id="C003", department_id="D002", text="Water pipeline leaking badly.", locality="Green Park", created_at=_utc(2026, 1, 10), resolved_at=_utc(2026, 1, 12), status="RESOLVED")
    _add_live(empty_db, ref="CAT-W2", category_id="C003", department_id="D002", text="Water pipeline leaking again.", locality="Green Park", created_at=_utc(2026, 2, 10), status="ASSIGNED")
    _add_live(empty_db, ref="CAT-T1", category_id="C021", department_id="D012", text="Bus shelter roof missing bench.", locality="Green Park", created_at=_utc(2026, 2, 12), status="ASSIGNED")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert len(res.hotspots) == 1
    assert res.hotspots[0].primary_category_id == "C003"
    assert res.hotspots[0].cross_category_associations == []


# Scenario 6 — Potentially related categories in same locality -> possible association with uncertainty
def test_06_related_categories_same_locality_possible_association(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="REL-W1", category_id="C003", department_id="D002", text="Water pipe leak near lane.", locality="Market Lane", created_at=_utc(2026, 1, 10), resolved_at=_utc(2026, 1, 12), status="RESOLVED")
    _add_live(empty_db, ref="REL-W2", category_id="C003", department_id="D002", text="Water pipe leak returned at lane.", locality="Market Lane", created_at=_utc(2026, 2, 10), status="IN_PROGRESS")
    _add_live(empty_db, ref="REL-R1", category_id="C001", department_id="D001", text="Deep potholes formed along Market Lane.", locality="Market Lane", created_at=_utc(2026, 2, 20), status="ASSIGNED")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert len(res.hotspots) == 1
    assoc = res.hotspots[0].cross_category_associations
    assert len(assoc) == 1
    assert assoc[0].related_category_id == "C001"
    assert assoc[0].relationship_status == "POSSIBLE_ASSOCIATION_UNCONFIRMED"
    assert assoc[0].causality_confirmed is False
    assert assoc[0].requires_officer_review is True
    assert assoc[0].supporting_grievance_refs == ["REL-R1"]


# Scenario 7 — Missing / district-only / masked location safely excluded
def test_07_missing_or_district_only_location_handled_safely(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="MISS-1", text="Leakage.", taluka="TestTaluka", locality="", created_at=_utc(2026, 1, 10))
    _add_live(empty_db, ref="MISS-2", text="Leakage.", taluka="TestTaluka", locality="Unknown", created_at=_utc(2026, 1, 15))
    _add_live(empty_db, ref="DIST-3", text="Leakage.", taluka="Nanded", locality="Nanded District", created_at=_utc(2026, 2, 1))
    _add_live(empty_db, ref="TALU-4", text="Leakage.", taluka="Ardhapur", locality="Ardhapur", created_at=_utc(2026, 2, 5))
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.total_records_evaluated == 0
    assert res.hotspots == []
    assert res.excluded_summary.excluded_missing_location == 4


# Scenario 8 — Missing resolution history -> no unsupported recurrence-after-repair claim
def test_08_missing_resolution_history_no_false_recurrence(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="NR-1", text="Leakage report one.", created_at=_utc(2026, 1, 10), status="IN_PROGRESS", resolved_at=None)
    _add_live(empty_db, ref="NR-2", text="Leakage report two later.", created_at=_utc(2026, 3, 25), status="ASSIGNED", resolved_at=None)
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.hotspots == []
    assert len(res.other_groups) == 1
    grp = res.other_groups[0]
    assert grp.recurrence_status == "DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION"
    assert grp.is_recurring_hotspot is False
    assert "MISSING_RESOLUTION_HISTORY" in grp.evidence.uncertainty_flags


# Scenario 9 — Reopened live grievance -> NOT automatically a new incident
def test_09_reopened_grievance_not_counted_as_new_incident(empty_db: Session):
    _seed_minimal_master(empty_db)
    g = _add_live(empty_db, ref="REOP-1", text="Water line issue.", created_at=_utc(2026, 1, 10), status="IN_PROGRESS", resolved_at=_utc(2026, 1, 12))
    empty_db.add_all(
        [
            StatusHistory(grievance_id=g.grievance_id, from_status="ASSIGNED", to_status="RESOLVED", actor_type="OFFICER", actor_id="off_1", note="Temporary patch applied.", created_at=_utc(2026, 1, 12)),
            StatusHistory(grievance_id=g.grievance_id, from_status="RESOLVED", to_status="IN_PROGRESS", actor_type="CITIZEN", actor_id="cit_1", note="Leak returned, reopened.", created_at=_utc(2026, 1, 20)),
        ]
    )
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.hotspots == []
    assert len(res.single_incident_clusters) == 1
    item = res.single_incident_clusters[0]
    assert item.recurrence_status == "REOPENED_SINGLE_INCIDENT"
    assert item.distinct_incident_count == 1
    assert item.reopened_grievance_count == 1
    assert item.is_recurring_hotspot is False


# Scenario 10 — Invalid chronological ordering -> no false recurrence
def test_10_invalid_chronology_does_not_trigger_false_recurrence(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="BAD-1", text="Pipeline leak.", created_at=_utc(2026, 2, 10), resolved_at=_utc(2026, 1, 5), status="RESOLVED")
    _add_live(empty_db, ref="BAD-2", text="Another pipeline leak.", created_at=_utc(2026, 4, 1), status="ASSIGNED")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.hotspots == []
    assert res.excluded_summary.excluded_invalid_chronology_timestamps == 1
    assert any("INVALID_CHRONOLOGY_DETECTED" in g.evidence.uncertainty_flags for g in res.other_groups)


# Scenario 11 — Empty dataset -> valid empty result
def test_11_empty_dataset_returns_valid_empty_result(empty_db: Session):
    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.total_records_evaluated == 0
    assert res.hotspots == []
    assert res.single_incident_clusters == []
    assert res.other_groups == []


# Scenario 12 — Unauthorized department records excluded & cross-dept filter denied
def test_12_department_isolation_and_rbac_enforced(empty_db: Session):
    _seed_minimal_master(empty_db)
    # D002 recurring water hotspot
    _add_live(empty_db, ref="D2-1", category_id="C003", department_id="D002", text="Pipe leak.", locality="Station Rd", created_at=_utc(2026, 1, 1), resolved_at=_utc(2026, 1, 3), status="RESOLVED")
    _add_live(empty_db, ref="D2-2", category_id="C003", department_id="D002", text="Pipe leak again.", locality="Station Rd", created_at=_utc(2026, 2, 1), status="ASSIGNED")
    # D001 related road issue (must NOT leak into D002 officer view or cross-category associations!)
    _add_live(empty_db, ref="D1-1", category_id="C001", department_id="D001", text="Potholes at Station Rd.", locality="Station Rd", created_at=_utc(2026, 2, 5), status="ASSIGNED")
    empty_db.commit()

    water_officer = ActorContext(actor_type="OFFICER", actor_id="off_w", department_id="D002")
    water_res = detect_recurring_hotspots(empty_db, actor=water_officer, as_of=AS_OF)
    assert len(water_res.hotspots) == 1
    assert water_res.hotspots[0].departments_involved == ["D002"]
    assert water_res.hotspots[0].cross_category_associations == []

    # Cross-department request denied
    with pytest.raises(HTTPException) as exc:
        detect_recurring_hotspots(empty_db, actor=water_officer, requested_department_id="D001", as_of=AS_OF)
    assert exc.value.status_code == 403

    # Production officer missing department denied
    prod_settings = Settings(app_env="production", auth_secret_key="x" * 40)
    with pytest.raises(HTTPException) as exc2:
        detect_recurring_hotspots(
            empty_db,
            actor=ActorContext(actor_type="OFFICER", actor_id="off_nodept", department_id=None),
            active_settings=prod_settings,
            as_of=AS_OF,
        )
    assert exc2.value.status_code == 403

    # Unauthorized roles denied
    for bad_role in ("CITIZEN", "AI_SYSTEM", "HUMAN_REVIEWER"):
        with pytest.raises(HTTPException) as exc3:
            detect_recurring_hotspots(empty_db, actor=ActorContext(actor_type=bad_role, actor_id="bad"), as_of=AS_OF)
        assert exc3.value.status_code == 403


# Scenario 13 — Sensitive / identity-hiding records excluded before grouping
def test_13_sensitive_and_identity_hiding_records_excluded(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="SENS-1", category_id="C018", department_id="D018", text="Confidential concern 1.", locality="Ward Secret", created_at=_utc(2026, 1, 10), resolved_at=_utc(2026, 1, 12), status="RESOLVED", sensitive=True, identity_hiding=True)
    _add_live(empty_db, ref="SENS-2", category_id="C018", department_id="D018", text="Confidential concern 2.", locality="Ward Secret", created_at=_utc(2026, 2, 10), status="HUMAN_REVIEW", sensitive=True, identity_hiding=True)
    # Even if a flag is missing on row, CategoryMaster sensitive=True still blocks it
    _add_live(empty_db, ref="SENS-3", category_id="C018", department_id="D018", text="Flag omitted.", locality="Ward Secret", created_at=_utc(2026, 3, 10), status="HUMAN_REVIEW", sensitive=False, identity_hiding=False)
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.total_records_evaluated == 0
    assert res.hotspots == []
    assert res.excluded_summary.excluded_sensitive_or_masked == 3


# Scenario 14 — Dynamic updates when new records are inserted later (ZIP dataset compatibility)
def test_14_additional_records_dynamically_update_results(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="DYN-1", text="Pipeline leak on New Colony Rd.", locality="New Colony", created_at=_utc(2026, 1, 10), resolved_at=_utc(2026, 1, 12), status="RESOLVED")
    empty_db.commit()

    first = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert first.hotspots == []

    # Simulate later batch import of a new record after earlier resolution
    _add_live(empty_db, ref="DYN-2", text="Pipeline leak returned on New Colony Rd.", locality="New Colony", created_at=_utc(2026, 2, 20), status="ASSIGNED")
    empty_db.commit()

    second = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert len(second.hotspots) == 1
    assert second.hotspots[0].distinct_incident_count == 2
    assert second.hotspots[0].supporting_grievance_refs == ["DYN-1", "DYN-2"]


# Scenario 15 — Repeated executions yield identical hotspot IDs and output
def test_15_repeated_analysis_is_deterministic_and_stable(empty_db: Session):
    _seed_minimal_master(empty_db)
    _add_live(empty_db, ref="STAB-1", text="Pipe leakage.", locality="Civic Nagar", created_at=_utc(2026, 1, 5), resolved_at=_utc(2026, 1, 8), status="RESOLVED")
    _add_live(empty_db, ref="STAB-2", text="Pipe leakage again.", locality="Civic Nagar", created_at=_utc(2026, 3, 5), status="ASSIGNED")
    empty_db.commit()

    r1 = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    r2 = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert r1.model_dump() == r2.model_dump()
    assert r1.hotspots[0].hotspot_id == r2.hotspots[0].hotspot_id
    assert r1.hotspots[0].hotspot_id.startswith("HS-")


# Scenario 16 — Missing incident linkage -> conservative heuristic grouping + uncertainty flag
def test_16_missing_incident_linkage_conservative_grouping_with_uncertainty(empty_db: Session):
    _seed_minimal_master(empty_db)
    # Two unlinked unresolved reports 1 day apart -> collapsed conservatively with uncertainty flag
    _add_live(empty_db, ref="UL-1", text="Major water pipeline leak flooding junction.", locality="Link Nagar", created_at=_utc(2026, 1, 10), status="ASSIGNED")
    _add_live(empty_db, ref="UL-2", text="Water pipeline leak flooding same junction.", locality="Link Nagar", created_at=_utc(2026, 1, 11), status="ASSIGNED")
    empty_db.commit()

    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.hotspots == []
    assert len(res.single_incident_clusters) == 1
    cluster = res.single_incident_clusters[0]
    assert cluster.distinct_incident_count == 1
    assert cluster.total_grievance_count == 2
    assert cluster.chronological_incidents[0].link_source == "conservative_heuristic_grouped"
    assert "MISSING_INCIDENT_LINKAGE" in cluster.evidence.uncertainty_flags


# Extra: Date-only historical same-day boundary produces UNCERTAIN_BOUNDARY (no false claim)
def test_extra_date_only_same_day_boundary_is_uncertain(empty_db: Session):
    _seed_minimal_master(empty_db)
    empty_db.add_all(
        [
            HistoricalGrievance(
                grievance_id="HIST-B1",
                complaint_text="Pipeline leakage near depot.",
                category_id="C003",
                category="Water Supply",
                subcategory="Pipeline leakage",
                department_id="D002",
                broad_location_taluka="TestTaluka",
                broad_location_locality="Depot Area",
                submission_date=date(2026, 4, 1),
                resolution_date=date(2026, 4, 5),
                status="Resolved",
                resolution_text="Valve adjusted.",
                citizen_feedback="Partially satisfied",
                priority="HIGH",
                sla_days=3,
                sensitive=False,
                identity_hiding=False,
                resolution_actor="HUMAN_OFFICER",
                ai_auto_closed=False,
                data_origin="SYNTHETIC_DEMO",
            ),
            HistoricalGrievance(
                grievance_id="HIST-B2",
                complaint_text="Pipeline leakage returned near depot.",
                category_id="C003",
                category="Water Supply",
                subcategory="Pipeline leakage",
                department_id="D002",
                broad_location_taluka="TestTaluka",
                broad_location_locality="Depot Area",
                submission_date=date(2026, 4, 5),
                resolution_date=None,
                status="In Progress",
                resolution_text=None,
                citizen_feedback="Not yet provided",
                priority="HIGH",
                sla_days=3,
                sensitive=False,
                identity_hiding=False,
                resolution_actor="NOT_RESOLVED",
                ai_auto_closed=False,
                data_origin="SYNTHETIC_DEMO",
            ),
        ]
    )
    empty_db.commit()

    # Disable fallback collapse so we isolate the exact same-day resolution boundary check
    cfg = RecurrenceDetectionConfig(conservative_fallback_grouping=False)
    res = detect_recurring_hotspots(empty_db, actor=DISTRICT_ADMIN, config=cfg, as_of=AS_OF)
    assert res.hotspots == []
    assert len(res.other_groups) == 1
    assert res.other_groups[0].recurrence_status == "UNCERTAIN_BOUNDARY"
    assert "DATE_ONLY_SAME_DAY_BOUNDARY" in res.other_groups[0].evidence.uncertainty_flags


# Extra: Bundled CSV corpus end-to-end check (dataset-independent + zero sensitive leakage)
def test_extra_seeded_corpus_detects_post_repair_recurrences_safely(seeded_db: Session):
    res = detect_recurring_hotspots(seeded_db, actor=DISTRICT_ADMIN, as_of=AS_OF)
    assert res.historical_records_evaluated > 0
    assert res.excluded_summary.excluded_sensitive_or_masked > 0
    assert len(res.hotspots) > 0

    for hs in res.hotspots:
        assert hs.is_recurring_hotspot is True
        assert hs.recurrence_status == "RECURRING_AFTER_REPAIR"
        assert hs.post_resolution_recurrence_count >= 1
        assert hs.evidence.physical_repair_independently_verified is False
        assert hs.evidence.contains_synthetic_data is True
        assert "SYNTHETIC_DEMO_ORIGIN" in hs.evidence.uncertainty_flags
        # Sensitive categories must never appear in hotspot findings
        assert hs.primary_category_id not in {"C010", "C017", "C018", "C026", "C030"}
        for ep in hs.chronological_incidents:
            for ref in ep.grievances:
                assert ref.category_id not in {"C010", "C017", "C018", "C026", "C030"}
