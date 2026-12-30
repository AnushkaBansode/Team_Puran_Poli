"""Comprehensive unit & edge-case tests for Phase 2A Hardened Analytics Module.

Uses ephemeral SQLite databases only (zero Supabase connections, zero network calls,
zero .env reads, zero writes to production data).
"""

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    CategoryMaster,
    Department,
    Grievance,
    HistoricalGrievance,
    SlaPrediction,
)
from app.schemas.analytics_models import (  # noqa: E402
    EXCLUDED_PII_FIELDS,
    MIN_PRIVACY_GROUP_SIZE,
    PROTECTED_LOCATION_LABEL,
    UNASSIGNED_DEPARTMENT_ID,
    UNRESOLVED_CATEGORY_ID,
    AnalyticsFilterParams,
)
from app.services.analytics_service import (  # noqa: E402
    AnalyticsAccessScopeError,
    _load_latest_sla_predictions,
    build_analytics_export_bundle,
    compute_analytics_summary,
)

SLA_FALLBACK_MODEL_VERSION = "deterministic-sla-fallback-v1"
SLA_ML_MODEL_VERSION = "sklearn-sla-predictor-v1-random_forest"


@pytest.fixture()
def analytics_db(tmp_path: Path):
    db_file = tmp_path / "analytics_phase2a_hardened.db"
    engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        future=True,
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _enable_sqlite_fk(dbapi_conn, _conn_record) -> None:
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    with SessionLocal() as db:
        db.add_all(
            [
                Department(
                    department_id="D001",
                    department_name="Water Supply Department",
                    service_scope="Drinking water",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Nanded, Biloli",
                    contact_email_demo="demo-d001@example.invalid",
                    contact_channel="Mock email",
                    mock_webhook_id="MOCK-D001",
                    is_real_contact=False,
                    notes="Test fixture",
                ),
                Department(
                    department_id="D002",
                    department_name="Public Works Department",
                    service_scope="Roads and bridges",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Nanded, Mukhed",
                    contact_email_demo="demo-d002@example.invalid",
                    contact_channel="Mock email",
                    mock_webhook_id="MOCK-D002",
                    is_real_contact=False,
                    notes="Test fixture",
                ),
                Department(
                    department_id="D009",
                    department_name="Women and Child Development Department",
                    service_scope="Zero-case dept fixture",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="District-wide",
                    contact_email_demo="demo-d009@example.invalid",
                    contact_channel="Mock email",
                    mock_webhook_id="MOCK-D009",
                    is_real_contact=False,
                    notes="Zero-case dept fixture",
                ),
                CategoryMaster(
                    category_id="C001",
                    category="Water Supply",
                    subcategory="Pipeline Leak",
                    responsible_department_id="D001",
                    responsible_department="Water Supply Department",
                    default_assignee="Officer D001",
                    sla_days=3,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="HIGH",
                    auto_resolution_allowed=True,
                    policy_note="Standard SLA",
                ),
                CategoryMaster(
                    category_id="C002",
                    category="Roads",
                    subcategory="Pothole Repair",
                    responsible_department_id="D002",
                    responsible_department="Public Works Department",
                    default_assignee="Officer D002",
                    sla_days=5,
                    sensitive=False,
                    identity_hiding=False,
                    default_priority="MEDIUM",
                    auto_resolution_allowed=True,
                    policy_note="Standard SLA",
                ),
                CategoryMaster(
                    category_id="C010",
                    category="Integrity & Vigilance",
                    subcategory="Protected Complaint",
                    responsible_department_id="D001",
                    responsible_department="Water Supply Department",
                    default_assignee="Reviewer",
                    sla_days=2,
                    sensitive=True,
                    identity_hiding=True,
                    default_priority="CRITICAL",
                    auto_resolution_allowed=False,
                    policy_note="Masked sensitive category",
                ),
            ]
        )
        db.commit()
        yield db

    engine.dispose()


def _make_live(
    *,
    public_ref: str,
    dept_id: str | None,
    cat_id: str | None,
    taluka: str,
    locality: str,
    status: str,
    created_at: datetime,
    due_at: datetime | None,
    resolved_at: datetime | None = None,
    sensitive: bool = False,
    identity_hiding: bool = False,
) -> Grievance:
    return Grievance(
        grievance_id=str(uuid4()),
        public_reference=public_ref,
        citizen_session_id=f"sess-secret-{public_ref}",
        original_text="SECRET_CITIZEN_COMPLAINT_TEXT",
        normalised_text="SECRET_CITIZEN_COMPLAINT_TEXT",
        ai_summary="SECRET_SUMMARY_TEXT",
        language="en",
        category_id=cat_id,
        department_id=dept_id,
        assignee_id="secret_assignee_01",
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        urgency="medium",
        status=status,
        confidence=0.9,
        sensitive=sensitive,
        identity_hiding=identity_hiding,
        policy_decision="HUMAN_REVIEW" if sensitive else "AUTO_ELIGIBLE",
        policy_reason_codes_json="[]",
        citizen_confirmed_at=created_at,
        created_at=created_at,
        due_at=due_at,
        resolved_at=resolved_at,
    )


def _seed_standard_live_set(db) -> datetime:
    """Seed 12 live records (>= 5 in Nanded/Taroda, >= 5 in Biloli/Main, 1 masked, 1 rare)."""
    as_of = datetime(2026, 3, 15, 12, 0, 0, tzinfo=timezone.utc)
    rows = [
        # --- Nanded / Taroda (6 rows, incl. case variant "taroda") ---
        # 1. Submitted 2026-01-31T20:00Z == 2026-02-01T01:30 IST (Feb IST!), overdue open + CRITICAL pred
        _make_live(
            public_ref="GRV-S-01",
            dept_id="D001",
            cat_id="C001",
            taluka="Nanded",
            locality="Taroda",
            status="ASSIGNED",
            created_at=datetime(2026, 1, 31, 20, 0, 0, tzinfo=timezone.utc),
            due_at=as_of - timedelta(hours=5),
        ),
        # 2. Submitted Jan 2026, resolved Feb 2026 IST (tests event-date resolution!)
        _make_live(
            public_ref="GRV-S-02",
            dept_id="D001",
            cat_id="C001",
            taluka="Nanded",
            locality="taroda",
            status="RESOLVED",
            created_at=datetime(2026, 1, 10, 6, 0, 0, tzinfo=timezone.utc),
            due_at=datetime(2026, 2, 15, 6, 0, 0, tzinfo=timezone.utc),
            resolved_at=datetime(2026, 2, 12, 6, 0, 0, tzinfo=timezone.utc),
        ),
        # 3. Submitted Feb 2026, closed late Mar 2026 IST (event-date Mar, NOT Feb!)
        _make_live(
            public_ref="GRV-S-03",
            dept_id="D002",
            cat_id="C002",
            taluka="Nanded",
            locality="Taroda",
            status="CLOSED",
            created_at=datetime(2026, 2, 20, 10, 0, 0, tzinfo=timezone.utc),
            due_at=datetime(2026, 2, 25, 10, 0, 0, tzinfo=timezone.utc),
            resolved_at=datetime(2026, 3, 2, 10, 0, 0, tzinfo=timezone.utc),
        ),
        # 4. Reopened case with stale resolved_at
        _make_live(
            public_ref="GRV-S-04",
            dept_id="D001",
            cat_id="C001",
            taluka="Nanded",
            locality="Taroda",
            status="IN_PROGRESS",
            created_at=datetime(2026, 2, 1, 10, 0, 0, tzinfo=timezone.utc),
            due_at=as_of + timedelta(days=2),
            resolved_at=datetime(2026, 2, 3, 10, 0, 0, tzinfo=timezone.utc),
        ),
        # 5. Open non-overdue with superseded LOW -> HIGH ML prediction
        _make_live(
            public_ref="GRV-S-05",
            dept_id="D001",
            cat_id="C001",
            taluka="Nanded",
            locality="Taroda",
            status="SUBMITTED",
            created_at=datetime(2026, 3, 5, 4, 0, 0, tzinfo=timezone.utc),
            due_at=as_of + timedelta(days=3),
        ),
        # 6. Open with fallback LOW prediction, exact due_at == as_of (NOT overdue)
        _make_live(
            public_ref="GRV-S-06",
            dept_id="D001",
            cat_id="C001",
            taluka="Nanded",
            locality="Taroda",
            status="WAITING_FOR_CITIZEN",
            created_at=datetime(2026, 3, 10, 4, 0, 0, tzinfo=timezone.utc),
            due_at=as_of,
        ),
        # --- Biloli / Main Road (5 rows -> visible >= 5) ---
        *[
            _make_live(
                public_ref=f"GRV-B-0{i}",
                dept_id="D002",
                cat_id="C002",
                taluka="Biloli",
                locality="Main Road",
                status="RESOLVED",
                created_at=datetime(2026, 2, 5 + i, 5, 0, 0, tzinfo=timezone.utc),
                due_at=datetime(2026, 2, 10 + i, 5, 0, 0, tzinfo=timezone.utc),
                resolved_at=datetime(2026, 2, 10 + i, 5, 0, 0, tzinfo=timezone.utc),  # exact == due_at (within SLA)
            )
            for i in range(1, 6)
        ],
        # --- Single rare location (1 row -> primary suppressed) ---
        _make_live(
            public_ref="GRV-R-01",
            dept_id="D002",
            cat_id="C002",
            taluka="Degloor",
            locality="RareLane",
            status="RESOLVED",
            created_at=datetime(2026, 2, 14, 5, 0, 0, tzinfo=timezone.utc),
            due_at=None,  # missing SLA baseline on resolved case
            resolved_at=datetime(2026, 2, 16, 5, 0, 0, tzinfo=timezone.utc),
        ),
        # --- Single masked identity-hidden case (1 row -> protected + suppressed + unassigned/unresolved) ---
        _make_live(
            public_ref="GRV-M-01",
            dept_id=None,
            cat_id=None,
            taluka="SecretTalukaXYZ",
            locality="SecretLocalityXYZ",
            status="HUMAN_REVIEW",
            created_at=datetime(2026, 3, 1, 9, 0, 0, tzinfo=timezone.utc),
            due_at=None,
            sensitive=True,
            identity_hiding=True,
        ),
    ]
    db.add_all(rows)
    db.flush()

    db.add_all(
        [
            # Overdue open case has CRITICAL prediction -> must NOT count in non-overdue predicted risk
            SlaPrediction(
                id=str(uuid4()),
                grievance_id=rows[0].grievance_id,
                predicted_risk=0.95,
                risk_band="CRITICAL",
                model_version=SLA_ML_MODEL_VERSION,
                drivers_json="[]",
                created_at=as_of - timedelta(hours=10),
            ),
            # Prediction on RESOLVED grievance -> must be ignored
            SlaPrediction(
                id=str(uuid4()),
                grievance_id=rows[1].grievance_id,
                predicted_risk=0.99,
                risk_band="CRITICAL",
                model_version=SLA_ML_MODEL_VERSION,
                drivers_json="[]",
                created_at=as_of - timedelta(hours=1),
            ),
            # Superseded LOW -> newer HIGH ML prediction
            SlaPrediction(
                id=str(uuid4()),
                grievance_id=rows[4].grievance_id,
                predicted_risk=0.10,
                risk_band="LOW",
                model_version=SLA_ML_MODEL_VERSION,
                drivers_json="[]",
                created_at=as_of - timedelta(days=2),
            ),
            SlaPrediction(
                id=str(uuid4()),
                grievance_id=rows[4].grievance_id,
                predicted_risk=0.81,
                risk_band="HIGH",
                model_version=SLA_ML_MODEL_VERSION,
                drivers_json="[]",
                created_at=as_of - timedelta(hours=2),
            ),
            # Fallback LOW prediction
            SlaPrediction(
                id=str(uuid4()),
                grievance_id=rows[5].grievance_id,
                predicted_risk=0.22,
                risk_band="LOW",
                model_version=SLA_FALLBACK_MODEL_VERSION,
                drivers_json="[]",
                created_at=as_of - timedelta(hours=1),
            ),
        ]
    )
    db.commit()
    return as_of


def test_min_group_size_is_server_controlled_and_cannot_be_bypassed(analytics_db):
    # Callers CANNOT pass min_group_size in AnalyticsFilterParams (extra="forbid")
    with pytest.raises(ValidationError):
        AnalyticsFilterParams(dataset="live", min_group_size=0)  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        AnalyticsFilterParams(dataset="live", min_group_size=1)  # type: ignore[call-arg]

    # Service itself rejects values below MIN_PRIVACY_GROUP_SIZE (5)
    for invalid_threshold in (0, 1, 4, -3):
        with pytest.raises(ValueError):
            compute_analytics_summary(analytics_db, min_group_size=invalid_threshold)

    summary = compute_analytics_summary(analytics_db)
    assert summary.privacy.min_group_size == MIN_PRIVACY_GROUP_SIZE == 5


def test_empty_live_and_empty_historical_databases(analytics_db):
    live = compute_analytics_summary(analytics_db, AnalyticsFilterParams(dataset="live"))
    hist = compute_analytics_summary(analytics_db, AnalyticsFilterParams(dataset="synthetic_history"))

    assert live.status_summary.total_count == 0
    assert live.status_summary.other_count == 0
    assert live.sla_performance.is_synthetic_model is None
    assert live.monthly_trends == []
    assert {d.department_id for d in live.department_stats} == {"D001", "D002", "D009"}
    assert any("No live grievance records" in w for w in live.warnings)

    assert hist.data_source == "SYNTHETIC_DEMO"
    assert hist.is_synthetic_data is True
    assert hist.status_summary.total_count == 0
    assert hist.sla_performance.predicted_at_risk_available is False
    assert hist.sla_performance.confirmed_overdue_open_count is None
    assert any("SYNTHETIC_DEMO" in w for w in hist.warnings)


def test_live_reconciliation_sla_boundaries_and_case_grouping(analytics_db):
    as_of = _seed_standard_live_set(analytics_db)
    summary = compute_analytics_summary(analytics_db, as_of=as_of)

    assert summary.status_summary.total_count == 13
    assert summary.status_summary.pending_count == 5
    assert summary.status_summary.resolved_count == 8
    assert summary.status_summary.other_count == 0
    assert summary.status_summary.pending_count + summary.status_summary.resolved_count + summary.status_summary.other_count == 13

    # Department reconciliation including zero-case D009 and UNASSIGNED
    dept_by_id = {d.department_id: d for d in summary.department_stats}
    for d in summary.department_stats:
        assert d.pending_count + d.resolved_count + d.other_count == d.total_count
        assert sum(v for v in d.status_breakdown.values() if v is not None) == d.total_count
    assert dept_by_id["D001"].total_count == 5
    assert dept_by_id["D001"].confirmed_overdue_open_count == 1
    assert dept_by_id["D001"].predicted_at_risk_open_count == 1
    assert dept_by_id["D002"].total_count == 7
    assert dept_by_id["D009"].total_count == 0
    assert dept_by_id[UNASSIGNED_DEPARTMENT_ID].total_count == 1
    assert dept_by_id[UNASSIGNED_DEPARTMENT_ID].human_review_count == 1
    assert UNRESOLVED_CATEGORY_ID in {c.category_id for c in summary.category_distribution}

    # Case-insensitive locality grouping merges "Taroda" (5) + "taroda" (1) = 6
    loc_by_key = {(loc.taluka, loc.locality): loc for loc in summary.locality_distribution}
    assert loc_by_key[("Nanded", "Taroda")].count == 6
    assert loc_by_key[("Nanded", "Taroda")].suppressed is False

    # SLA exact boundary checks:
    # - GRV-S-06 (due_at == as_of) is WITHIN deadline (NOT overdue)
    # - GRV-B-01..05 (resolved_at == due_at) are WITHIN SLA
    # - GRV-R-01 (resolved, due_at=None) counts as resolved_missing_sla_baseline_count
    # - GRV-M-01 (open, due_at=None) counts as open_missing_due_at_count
    # - GRV-S-01 (overdue open + CRITICAL pred) NOT in non-overdue predicted risk
    # - GRV-S-02 (resolved + CRITICAL pred) completely ignored
    sla = summary.sla_performance
    assert sla.confirmed_overdue_open_count == 1
    assert sla.confirmed_overdue_resolved_count == 1
    assert sla.resolved_within_sla_count == 6
    assert sla.resolved_missing_sla_baseline_count == 1
    assert sla.open_within_deadline_count == 3
    assert sla.open_missing_due_at_count == 1
    assert sla.predicted_at_risk_open_non_overdue_count == 1
    assert sla.predicted_high_risk_open_including_overdue_count == 2
    assert sla.open_without_prediction_count == 2
    assert sla.has_fallback_predictions is True
    assert sla.is_synthetic_model is True
    assert any("resolved_at timestamp" in w for w in summary.warnings)


def test_event_date_monthly_trends_and_exact_ist_bounds(analytics_db):
    as_of = _seed_standard_live_set(analytics_db)

    # Filter strictly Feb 2026 IST:
    # - Submissions in Feb: GRV-S-01 (Jan31 20:00Z = Feb01 01:30 IST), GRV-S-03, GRV-S-04, GRV-B-01..05, GRV-R-01 => 9
    # - Resolutions in Feb: GRV-S-02 (submitted Jan, resolved Feb!), GRV-B-01..05, GRV-R-01 => 7
    # - GRV-S-03 resolved Mar 2 MUST NOT appear or add a 2026-03 bar!
    feb = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="live", date_from=date(2026, 2, 1), date_to=date(2026, 2, 28)),
        as_of=as_of,
    )
    assert [m.month for m in feb.monthly_trends] == ["2026-02"]
    assert feb.monthly_trends[0].submissions == 9
    assert feb.monthly_trends[0].resolutions == 7
    assert feb.monthly_trends[0].net_change == 2
    assert feb.status_summary.total_count == 9
    assert "event-date semantics" in feb.date_filter_semantics

    # Single-day IST boundary test (exact start == included, exact next-day midnight == excluded)
    analytics_db.add_all(
        [
            _make_live(
                public_ref="GRV-EXACT-IN",
                dept_id="D001",
                cat_id="C001",
                taluka="Nanded",
                locality="Taroda",
                status="SUBMITTED",
                created_at=datetime(2026, 4, 1, 0, 0, 0, tzinfo=timezone(timedelta(hours=5, minutes=30))).astimezone(timezone.utc),
                due_at=None,
            ),
            _make_live(
                public_ref="GRV-EXACT-OUT",
                dept_id="D001",
                cat_id="C001",
                taluka="Nanded",
                locality="Taroda",
                status="SUBMITTED",
                created_at=datetime(2026, 4, 2, 0, 0, 0, tzinfo=timezone(timedelta(hours=5, minutes=30))).astimezone(timezone.utc),
                due_at=None,
            ),
        ]
    )
    analytics_db.commit()

    single = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="live", date_from=date(2026, 4, 1), date_to=date(2026, 4, 1)),
        as_of=as_of,
    )
    assert single.status_summary.total_count == 1
    assert single.privacy.narrow_query_suppressed is True
    assert [m.month for m in single.monthly_trends] == ["2026-04"]

    # date_to == date.max must not raise OverflowError
    max_bound = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="live", date_from=date(2026, 4, 1), date_to=date.max),
        as_of=as_of,
    )
    assert max_bound.status_summary.total_count >= 2


def test_privacy_complementary_suppression_filter_options_and_narrow_sensitive_query(analytics_db):
    as_of = _seed_standard_live_set(analytics_db)

    # Add a 2nd rare location so only 1 test below triggers single-cell complementary suppression separately
    summary = compute_analytics_summary(analytics_db, as_of=as_of)
    raw_json = summary.model_dump_json()

    # Zero PII or exact suppressed-record-count field leaked
    assert "suppressed_locality_records_count" not in raw_json
    for secret in ("SecretTalukaXYZ", "SecretLocalityXYZ", "SECRET_CITIZEN_COMPLAINT_TEXT", "sess-secret-", "GRV-S-01", "secret_assignee_01"):
        assert secret not in raw_json

    # Rare & masked locations omitted from filter_options
    assert summary.filter_options.talukas == ["Biloli", "Nanded"]
    assert summary.filter_options.localities == ["Main Road", "Taroda"]
    assert summary.privacy.has_masked_identity_records is True
    assert summary.privacy.masked_identity_display_count == "<5"

    # Anti-oracle: filtering by masked raw location returns 0
    probe = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="live", taluka="SecretTalukaXYZ"),
        as_of=as_of,
    )
    assert probe.status_summary.total_count == 0

    # Narrow query containing sensitive/masked record (GRV-M-01 on 2026-03-01) suppresses ALL exact counts!
    narrow_sensitive = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="live", date_from=date(2026, 3, 1), date_to=date(2026, 3, 1)),
        as_of=as_of,
    )
    assert narrow_sensitive.privacy.narrow_query_suppressed is True
    assert narrow_sensitive.status_summary.suppressed is True
    assert narrow_sensitive.status_summary.total_count is None
    assert narrow_sensitive.status_summary.display_total_count == "<5"
    assert narrow_sensitive.sla_performance.suppressed is True
    assert narrow_sensitive.sla_performance.confirmed_overdue_open_count is None
    assert narrow_sensitive.monthly_trends[0].suppressed is True
    assert narrow_sensitive.monthly_trends[0].submissions is None

    # Complementary suppression check: 1 rare group (Degloor=1) + 2 visible groups (Nanded=6, Biloli=5)
    # -> Degloor primary suppressed AND Biloli complementary suppressed!
    comp_db = analytics_db
    comp_db.query(Grievance).filter(Grievance.public_reference == "GRV-M-01").delete()
    comp_db.commit()
    comp_summary = compute_analytics_summary(comp_db, as_of=as_of)
    by_taluka = {item.taluka: item for item in comp_summary.taluka_distribution}
    assert by_taluka["Degloor"].suppressed is True
    assert by_taluka["Degloor"].is_complementary_suppression is False
    assert by_taluka["Biloli"].suppressed is True
    assert by_taluka["Biloli"].is_complementary_suppression is True
    assert by_taluka["Nanded"].suppressed is False
    assert comp_summary.privacy.complementary_suppression_applied is True
    assert any("cross-query differencing" in n for n in comp_summary.privacy.notices)


def test_resolution_only_narrow_sensitive_query_suppresses_trends(analytics_db):
    as_of = datetime(2026, 5, 20, 12, 0, 0, tzinfo=timezone.utc)
    analytics_db.add(
        _make_live(
            public_ref="GRV-RES-MASK",
            dept_id="D001",
            cat_id="C010",
            taluka="SecretTaluka",
            locality="SecretLoc",
            status="RESOLVED",
            created_at=datetime(2026, 1, 5, 6, 0, 0, tzinfo=timezone.utc),
            due_at=datetime(2026, 1, 7, 6, 0, 0, tzinfo=timezone.utc),
            resolved_at=datetime(2026, 5, 10, 6, 0, 0, tzinfo=timezone.utc),
            sensitive=True,
            identity_hiding=True,
        )
    )
    analytics_db.commit()

    may = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="live", date_from=date(2026, 5, 1), date_to=date(2026, 5, 31)),
        as_of=as_of,
    )
    assert may.monthly_trends[0].month == "2026-05"
    assert may.monthly_trends[0].suppressed is True
    assert may.monthly_trends[0].resolutions is None


def test_unexpected_status_reconciles_under_other_bucket(analytics_db):
    as_of = datetime(2026, 3, 15, 12, 0, 0, tzinfo=timezone.utc)
    analytics_db.add_all(
        [
            *[
                _make_live(
                    public_ref=f"GRV-OK-{i}",
                    dept_id="D001",
                    cat_id="C001",
                    taluka="Nanded",
                    locality="Taroda",
                    status="SUBMITTED",
                    created_at=as_of - timedelta(days=2),
                    due_at=as_of + timedelta(days=2),
                )
                for i in range(5)
            ],
            _make_live(
                public_ref="GRV-ODD-1",
                dept_id="D001",
                cat_id="C001",
                taluka="Nanded",
                locality="Taroda",
                status="LEGACY_HOLD",
                created_at=as_of - timedelta(days=1),
                due_at=as_of + timedelta(days=2),
            ),
        ]
    )
    analytics_db.commit()

    summary = compute_analytics_summary(analytics_db, as_of=as_of)
    assert summary.status_summary.total_count == 6
    assert summary.status_summary.pending_count == 5
    assert summary.status_summary.resolved_count == 0
    assert summary.status_summary.other_count == 1
    assert any("LEGACY_HOLD" in w for w in summary.warnings)

    d1 = {d.department_id: d for d in summary.department_stats}["D001"]
    assert d1.other_count == 1
    assert d1.status_breakdown["LEGACY_HOLD"] == 1
    assert d1.pending_count + d1.resolved_count + d1.other_count == d1.total_count
    assert sum(v for v in d1.status_breakdown.values() if v is not None) == d1.total_count


def test_deterministic_prediction_tiebreak_fallback_only_and_batching(analytics_db):
    as_of = datetime(2026, 3, 15, 12, 0, 0, tzinfo=timezone.utc)
    same_ts = as_of - timedelta(hours=3)
    g_tie = _make_live(
        public_ref="GRV-TIE-1",
        dept_id="D001",
        cat_id="C001",
        taluka="Nanded",
        locality="Taroda",
        status="IN_PROGRESS",
        created_at=as_of - timedelta(days=1),
        due_at=as_of + timedelta(days=2),
    )
    analytics_db.add(g_tie)
    analytics_db.flush()
    analytics_db.add_all(
        [
            SlaPrediction(
                id="pred-aaa",
                grievance_id=g_tie.grievance_id,
                predicted_risk=0.20,
                risk_band="LOW",
                model_version=SLA_FALLBACK_MODEL_VERSION,
                drivers_json="[]",
                created_at=same_ts,
            ),
            SlaPrediction(
                id="pred-zzz",
                grievance_id=g_tie.grievance_id,
                predicted_risk=0.80,
                risk_band="HIGH",
                model_version=SLA_FALLBACK_MODEL_VERSION,
                drivers_json="[]",
                created_at=same_ts,
            ),
        ]
    )
    analytics_db.commit()

    # Deterministic tie-breaker picks id DESC ("pred-zzz" -> HIGH)
    summary = compute_analytics_summary(analytics_db, as_of=as_of)
    assert summary.sla_performance.predicted_at_risk_open_non_overdue_count == 1
    assert summary.sla_performance.has_fallback_predictions is True
    assert summary.sla_performance.is_synthetic_model is False

    # Bounded IN-clause batch test across > 500 IDs
    many_grievances = [
        _make_live(
            public_ref=f"GRV-M-{i:04d}",
            dept_id="D001",
            cat_id="C001",
            taluka="Nanded",
            locality="Taroda",
            status="SUBMITTED",
            created_at=as_of - timedelta(days=1),
            due_at=as_of + timedelta(days=2),
        )
        for i in range(520)
    ]
    analytics_db.add_all(many_grievances)
    analytics_db.flush()
    analytics_db.add_all(
        [
            SlaPrediction(
                id=f"p-{i:04d}",
                grievance_id=g.grievance_id,
                predicted_risk=0.3,
                risk_band="MEDIUM",
                model_version=SLA_FALLBACK_MODEL_VERSION,
                drivers_json="[]",
                created_at=same_ts,
            )
            for i, g in enumerate(many_grievances)
        ]
    )
    analytics_db.commit()
    loaded = _load_latest_sla_predictions(analytics_db, [g.grievance_id for g in many_grievances])
    assert len(loaded) == 520


def test_blank_and_spelling_preserved_locations(analytics_db):
    as_of = datetime(2026, 3, 15, 12, 0, 0, tzinfo=timezone.utc)
    analytics_db.add_all(
        [
            *[
                _make_live(
                    public_ref=f"GRV-VZ-{i}",
                    dept_id="D001",
                    cat_id="C001",
                    taluka="Nanded",
                    locality="Vazirabad",
                    status="SUBMITTED",
                    created_at=as_of - timedelta(days=1),
                    due_at=as_of + timedelta(days=2),
                )
                for i in range(5)
            ],
            *[
                _make_live(
                    public_ref=f"GRV-WZ-{i}",
                    dept_id="D001",
                    cat_id="C001",
                    taluka="Nanded",
                    locality="Wazirabad",
                    status="SUBMITTED",
                    created_at=as_of - timedelta(days=1),
                    due_at=as_of + timedelta(days=2),
                )
                for i in range(5)
            ],
            *[
                _make_live(
                    public_ref=f"GRV-BL-{i}",
                    dept_id="D001",
                    cat_id="C001",
                    taluka="   ",
                    locality="",
                    status="SUBMITTED",
                    created_at=as_of - timedelta(days=1),
                    due_at=as_of + timedelta(days=2),
                )
                for i in range(5)
            ],
        ]
    )
    analytics_db.commit()

    summary = compute_analytics_summary(analytics_db, as_of=as_of)
    keys = {(loc.taluka, loc.locality): loc.count for loc in summary.locality_distribution}
    assert keys[("Nanded", "Vazirabad")] == 5
    assert keys[("Nanded", "Wazirabad")] == 5
    assert keys[("Unspecified", "Unspecified")] == 5


def test_enforced_department_scope_rejects_invalid_and_cross_dept(analytics_db):
    _seed_standard_live_set(analytics_db)

    for bad_scope in ("", "   ", UNASSIGNED_DEPARTMENT_ID):
        with pytest.raises(AnalyticsAccessScopeError):
            compute_analytics_summary(analytics_db, enforced_department_id=bad_scope)

    with pytest.raises(AnalyticsAccessScopeError):
        compute_analytics_summary(
            analytics_db,
            AnalyticsFilterParams(dataset="live", department_id="D001"),
            enforced_department_id="D002",
        )
    with pytest.raises(AnalyticsAccessScopeError):
        compute_analytics_summary(
            analytics_db,
            AnalyticsFilterParams(dataset="live", department_id=UNASSIGNED_DEPARTMENT_ID),
            enforced_department_id="D002",
        )

    scoped = compute_analytics_summary(analytics_db, enforced_department_id="D002")
    assert [d.department_id for d in scoped.department_stats] == ["D002"]
    assert [d.department_id for d in scoped.filter_options.departments] == ["D002"]


def test_historical_anti_oracle_separation_and_event_dates(analytics_db):
    _seed_standard_live_set(analytics_db)
    analytics_db.add_all(
        [
            *[
                HistoricalGrievance(
                    grievance_id=f"GRV-H-{i:02d}",
                    complaint_text="SYNTHETIC_SECRET",
                    category_id="C001",
                    category="Water Supply",
                    subcategory="Pipeline Leak",
                    department_id="D001",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Vazirabad",
                    submission_date=date(2025, 1, 1),
                    resolution_date=date(2025, 2, 10) if i == 0 else date(2025, 1, 3),
                    status="Closed",
                    resolution_text="SYNTHETIC_RES",
                    citizen_feedback="Satisfied",
                    priority="HIGH",
                    sla_days=3,
                    sensitive=False,
                    identity_hiding=False,
                    resolution_actor="HUMAN_OFFICER",
                    ai_auto_closed=False,
                    data_origin="SYNTHETIC_DEMO",
                )
                for i in range(5)
            ],
            HistoricalGrievance(
                grievance_id="GRV-H-MASK",
                complaint_text="SYNTHETIC_MASK_SECRET",
                category_id="C010",
                category="Integrity & Vigilance",
                subcategory="Protected Complaint",
                department_id="D001",
                broad_location_taluka="HistSecretTaluka",
                broad_location_locality="HistSecretLocality",
                submission_date=date(2025, 2, 5),
                resolution_date=None,
                status="In Progress",
                resolution_text=None,
                citizen_feedback="Not yet provided",
                priority="CRITICAL",
                sla_days=2,
                sensitive=True,
                identity_hiding=True,
                resolution_actor="NOT_RESOLVED",
                ai_auto_closed=False,
                data_origin="SYNTHETIC_DEMO",
            ),
        ]
    )
    analytics_db.commit()

    hist_feb = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="synthetic_history", date_from=date(2025, 2, 1), date_to=date(2025, 2, 28)),
    )
    assert hist_feb.data_source == "SYNTHETIC_DEMO"
    assert hist_feb.is_synthetic_data is True
    assert hist_feb.sla_performance.predicted_at_risk_available is False
    # GRV-H-MASK is on 2025-02-05 -> narrow sensitive query suppresses exact counts
    assert hist_feb.status_summary.suppressed is True
    assert hist_feb.monthly_trends[0].suppressed is True
    assert "HistSecretTaluka" not in hist_feb.model_dump_json()

    probe = compute_analytics_summary(
        analytics_db,
        AnalyticsFilterParams(dataset="synthetic_history", taluka="HistSecretTaluka"),
    )
    assert probe.status_summary.total_count == 0
    assert "HistSecretTaluka" not in probe.filter_options.talukas


def test_read_only_export_bundle_reconciliation_and_zero_pii(analytics_db):
    as_of = _seed_standard_live_set(analytics_db)
    before_count = analytics_db.scalar(select(func.count()).select_from(Grievance))
    before_preds = analytics_db.scalar(select(func.count()).select_from(SlaPrediction))

    summary = compute_analytics_summary(analytics_db, as_of=as_of)
    bundle = build_analytics_export_bundle(summary)

    # Strictly read-only
    assert analytics_db.scalar(select(func.count()).select_from(Grievance)) == before_count
    assert analytics_db.scalar(select(func.count()).select_from(SlaPrediction)) == before_preds

    # Export sections, reconciliation & zero PII
    assert set(bundle.tables.keys()) == {
        "summary",
        "departments",
        "statuses",
        "talukas",
        "localities",
        "categories",
        "monthly_trends",
        "sla_performance",
    }
    dept_rows = bundle.tables["departments"].rows
    assert sum(int(r["total_count"]) for r in dept_rows if r["total_count"] is not None) == summary.status_summary.total_count
    assert sum(int(r["pending_count"]) for r in dept_rows if r["pending_count"] is not None) == summary.status_summary.pending_count
    assert sum(int(r["resolved_count"]) for r in dept_rows if r["resolved_count"] is not None) == summary.status_summary.resolved_count

    bundle_json = bundle.model_dump_json()
    for table in bundle.tables.values():
        assert table.data_source == "LIVE"
        assert table.timezone == "Asia/Kolkata"
        assert any("event-date semantics" in note for note in table.metadata_notes)
        for pii in EXCLUDED_PII_FIELDS:
            assert pii not in table.columns
    for secret in ("SECRET_CITIZEN_COMPLAINT_TEXT", "SecretTalukaXYZ", "sess-secret-", "GRV-S-01", "secret_assignee_01"):
        assert secret not in bundle_json
    assert "suppressed_locality_records_count" not in bundle_json
