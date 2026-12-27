"""Isolated FastAPI endpoint tests for the unmounted analytics router (Phase 2B).

Mounts ONLY `app.api.analytics_routes.router` onto a temporary FastAPI app with
dependency overrides and an ephemeral SQLite database. Never imports `app.main`,
never reads `.env`, never connects to Supabase, and makes zero network calls.
"""

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.analytics_routes import (  # noqa: E402
    AnalyticsActorContext,
    AnalyticsAuthPolicy,
    get_analytics_actor,
    get_analytics_db,
    get_analytics_policy,
    router as analytics_router,
)
from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    CategoryMaster,
    Department,
    Grievance,
    HistoricalGrievance,
    SlaPrediction,
)
from app.schemas.analytics_models import EXCLUDED_PII_FIELDS, MIN_PRIVACY_GROUP_SIZE  # noqa: E402


def _build_test_app() -> FastAPI:
    app = FastAPI(title="Isolated Analytics API Test App")
    app.include_router(analytics_router)
    return app


@pytest.fixture()
def api_db_factory(tmp_path: Path):
    db_file = tmp_path / "analytics_api_phase2b.db"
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
                    service_scope="Water",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Nanded",
                    contact_email_demo="demo-d001@example.invalid",
                    contact_channel="Mock email",
                    mock_webhook_id="MOCK-D001",
                    is_real_contact=False,
                    notes="Fixture",
                ),
                Department(
                    department_id="D002",
                    department_name="Public Works Department",
                    service_scope="Roads",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="Biloli",
                    contact_email_demo="demo-d002@example.invalid",
                    contact_channel="Mock email",
                    mock_webhook_id="MOCK-D002",
                    is_real_contact=False,
                    notes="Fixture",
                ),
                Department(
                    department_id="D009",
                    department_name="Women and Child Development Department",
                    service_scope="Zero-case dept",
                    jurisdiction_type="District-wide",
                    jurisdiction_mapping="District-wide",
                    contact_email_demo="demo-d009@example.invalid",
                    contact_channel="Mock email",
                    mock_webhook_id="MOCK-D009",
                    is_real_contact=False,
                    notes="Fixture",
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
                    policy_note="Standard",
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
                    policy_note="Standard",
                ),
            ]
        )
        db.commit()

    yield SessionLocal
    engine.dispose()


def _seed_api_fixtures(SessionLocal) -> None:
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        g_rows = [
            *[
                Grievance(
                    grievance_id=str(uuid4()),
                    public_reference=f"GRV-API-W-{i}",
                    citizen_session_id=f"sess-api-secret-w-{i}",
                    original_text="PRIVATE_API_COMPLAINT_TEXT",
                    normalised_text="PRIVATE_API_COMPLAINT_TEXT",
                    ai_summary="PRIVATE_API_SUMMARY",
                    language="en",
                    category_id="C001",
                    department_id="D001",
                    assignee_id="private_assignee_1",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Taroda",
                    urgency="medium",
                    status="SUBMITTED" if i < 4 else "RESOLVED",
                    confidence=0.9,
                    sensitive=False,
                    identity_hiding=False,
                    policy_decision="AUTO_ELIGIBLE",
                    policy_reason_codes_json="[]",
                    citizen_confirmed_at=now - timedelta(days=5),
                    created_at=datetime(2026, 2, 10 + i, 6, 0, 0, tzinfo=timezone.utc),
                    due_at=now + timedelta(days=5) if i < 4 else datetime(2026, 2, 20, 6, 0, 0, tzinfo=timezone.utc),
                    resolved_at=None if i < 4 else datetime(2026, 2, 18, 6, 0, 0, tzinfo=timezone.utc),
                )
                for i in range(6)
            ],
            *[
                Grievance(
                    grievance_id=str(uuid4()),
                    public_reference=f"GRV-API-R-{i}",
                    citizen_session_id=f"sess-api-secret-r-{i}",
                    original_text="PRIVATE_ROAD_COMPLAINT_TEXT",
                    normalised_text="PRIVATE_ROAD_COMPLAINT_TEXT",
                    ai_summary="PRIVATE_ROAD_SUMMARY",
                    language="en",
                    category_id="C002",
                    department_id="D002",
                    assignee_id="private_assignee_2",
                    broad_location_taluka="Biloli",
                    broad_location_locality="Main Road",
                    urgency="high",
                    status="IN_PROGRESS",
                    confidence=0.88,
                    sensitive=False,
                    identity_hiding=False,
                    policy_decision="AUTO_ELIGIBLE",
                    policy_reason_codes_json="[]",
                    citizen_confirmed_at=now - timedelta(days=2),
                    created_at=datetime(2026, 2, 12, 8, 0, 0, tzinfo=timezone.utc),
                    due_at=now - timedelta(hours=4),  # confirmed overdue open
                )
                for i in range(5)
            ],
            # Masked rare sensitive grievance
            Grievance(
                grievance_id=str(uuid4()),
                public_reference="GRV-API-MASK-1",
                citizen_session_id="sess-api-secret-mask",
                original_text="HIGHLY_SENSITIVE_TEXT",
                normalised_text="HIGHLY_SENSITIVE_TEXT",
                ai_summary="HIGHLY_SENSITIVE_SUMMARY",
                language="en",
                category_id=None,
                department_id=None,
                assignee_id=None,
                broad_location_taluka="MaskedApiTaluka",
                broad_location_locality="MaskedApiLocality",
                urgency="high",
                status="HUMAN_REVIEW",
                confidence=0.5,
                sensitive=True,
                identity_hiding=True,
                policy_decision="HUMAN_REVIEW",
                policy_reason_codes_json='["SENSITIVE_CASE"]',
                citizen_confirmed_at=datetime(2026, 3, 1, 9, 0, 0, tzinfo=timezone.utc),
                created_at=datetime(2026, 3, 1, 9, 0, 0, tzinfo=timezone.utc),
                due_at=None,
            ),
        ]
        db.add_all(g_rows)
        db.flush()
        db.add(
            SlaPrediction(
                id="pred-api-1",
                grievance_id=g_rows[0].grievance_id,
                predicted_risk=0.82,
                risk_band="HIGH",
                model_version="sklearn-sla-predictor-v1-random_forest",
                drivers_json="[]",
                created_at=now - timedelta(hours=1),
            )
        )
        db.add_all(
            [
                HistoricalGrievance(
                    grievance_id=f"GRV-API-H-{i}",
                    complaint_text="SYNTHETIC_API_SECRET_TEXT",
                    category_id="C001",
                    category="Water Supply",
                    subcategory="Pipeline Leak",
                    department_id="D001",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Taroda",
                    submission_date=date(2025, 1, 1 + i),
                    resolution_date=date(2025, 1, 10 + i),
                    status="Closed",
                    resolution_text="SYNTHETIC_API_RESOLUTION",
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
            ]
        )
        db.commit()


def _make_db_override(SessionLocal):
    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    return _override_db


def test_unconfigured_router_fails_closed(api_db_factory):
    app = _build_test_app()
    client = TestClient(app)

    # Without auth override -> 401
    res = client.get("/api/analytics/summary")
    assert res.status_code == 401
    assert res.headers["cache-control"] == "no-store"
    assert res.headers["x-content-type-options"] == "nosniff"
    assert client.get("/api/analytics/export-bundle").status_code == 401

    # With auth override but without DB override -> 503
    app.dependency_overrides[get_analytics_actor] = lambda: AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="off_d001",
        department_id="D001",
    )
    res_db = client.get("/api/analytics/summary")
    assert res_db.status_code == 503


@pytest.mark.parametrize(
    "actor",
    [
        AnalyticsActorContext(actor_type="SUPERVISOR", actor_id="sup_01"),
        AnalyticsActorContext(actor_type="HUMAN_REVIEWER", actor_id="rev_01"),
        AnalyticsActorContext(actor_type="CITIZEN", actor_id="cit_01", session_id="sess_01"),
        AnalyticsActorContext(actor_type="AI_SYSTEM", actor_id="ai_01"),
        AnalyticsActorContext(actor_type="UNKNOWN_ROLE", actor_id="unk_01"),
        # Department-scoped OFFICER without valid department_id MUST be rejected
        AnalyticsActorContext(actor_type="OFFICER", actor_id="off_none", department_id=None),
        AnalyticsActorContext(actor_type="OFFICER", actor_id="off_blank", department_id="   "),
        AnalyticsActorContext(actor_type="OFFICER", actor_id="off_unassigned", department_id="UNASSIGNED"),
    ],
)
def test_default_policy_denies_unapproved_roles_and_missing_dept_scope(api_db_factory, actor):
    app = _build_test_app()
    app.dependency_overrides[get_analytics_db] = _make_db_override(api_db_factory)
    app.dependency_overrides[get_analytics_actor] = lambda: actor
    client = TestClient(app)

    assert client.get("/api/analytics/summary").status_code == 403
    assert client.get("/api/analytics/export-bundle").status_code == 403


def test_policy_rejects_lowering_privacy_threshold():
    with pytest.raises(ValueError):
        AnalyticsAuthPolicy(min_group_size=4)
    with pytest.raises(ValueError):
        AnalyticsAuthPolicy(min_group_size=0)


def test_officer_department_scoped_access_and_cross_dept_rejection(api_db_factory):
    _seed_api_fixtures(api_db_factory)
    app = _build_test_app()
    app.dependency_overrides[get_analytics_db] = _make_db_override(api_db_factory)
    app.dependency_overrides[get_analytics_actor] = lambda: AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="off_d001",
        department_id="D001",
    )
    client = TestClient(app)

    res = client.get("/api/analytics/summary")
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    assert res.headers["x-content-type-options"] == "nosniff"
    body = res.json()
    assert body["data_source"] == "LIVE"
    assert body["is_synthetic_data"] is False
    assert body["timezone"] == "Asia/Kolkata"
    assert body["applied_filters"]["enforced_department_id"] == "D001"
    assert body["status_summary"]["total_count"] == 6
    assert [d["department_id"] for d in body["department_stats"]] == ["D001"]
    assert [d["department_id"] for d in body["filter_options"]["departments"]] == ["D001"]
    assert body["privacy"]["min_group_size"] == MIN_PRIVACY_GROUP_SIZE
    assert body["sla_performance"]["predicted_at_risk_open_non_overdue_count"] == 1
    assert body["sla_performance"]["confirmed_overdue_open_count"] == 0

    # Cross-department query parameters blocked with 403
    assert client.get("/api/analytics/summary?department_id=D002").status_code == 403
    assert client.get("/api/analytics/summary?department_id=UNASSIGNED").status_code == 403
    assert client.get("/api/analytics/export-bundle?department_id=D002").status_code == 403


def test_district_admin_policy_filters_dataset_separation_and_export_consistency(api_db_factory):
    _seed_api_fixtures(api_db_factory)
    app = _build_test_app()
    app.dependency_overrides[get_analytics_db] = _make_db_override(api_db_factory)
    app.dependency_overrides[get_analytics_actor] = lambda: AnalyticsActorContext(
        actor_type="DISTRICT_ADMIN",
        actor_id="admin_nanded_01",
    )
    app.dependency_overrides[get_analytics_policy] = lambda: AnalyticsAuthPolicy(
        district_wide_roles=frozenset({"DISTRICT_ADMIN"}),
        department_scoped_roles=frozenset({"OFFICER"}),
        min_group_size=MIN_PRIVACY_GROUP_SIZE,
    )
    client = TestClient(app)

    # District-wide live summary
    live_res = client.get("/api/analytics/summary?dataset=live")
    assert live_res.status_code == 200
    live = live_res.json()
    assert live["data_source"] == "LIVE"
    assert live["status_summary"]["total_count"] == 12
    assert live["sla_performance"]["confirmed_overdue_open_count"] == 5
    assert live["sla_performance"]["predicted_at_risk_open_non_overdue_count"] == 1
    assert live["privacy"]["has_masked_identity_records"] is True
    assert live["privacy"]["masked_identity_display_count"] == "<5"
    assert "suppressed_locality_records_count" not in live_res.text
    for secret in ("MaskedApiTaluka", "MaskedApiLocality", "PRIVATE_API_COMPLAINT_TEXT", "HIGHLY_SENSITIVE_TEXT", "sess-api-secret-", "GRV-API-W-0"):
        assert secret not in live_res.text

    # Filtered Feb 2026 IST event-date query
    feb_res = client.get("/api/analytics/summary?dataset=live&date_from=2026-02-01&date_to=2026-02-28&taluka=Nanded")
    assert feb_res.status_code == 200
    feb = feb_res.json()
    assert feb["status_summary"]["total_count"] == 6
    assert [m["month"] for m in feb["monthly_trends"]] == ["2026-02"]
    assert feb["monthly_trends"][0]["submissions"] == 6
    assert feb["monthly_trends"][0]["resolutions"] == 2

    # Export bundle matches summary identically with zero PII
    exp_res = client.get("/api/analytics/export-bundle?dataset=live&date_from=2026-02-01&date_to=2026-02-28&taluka=Nanded")
    assert exp_res.status_code == 200
    exp = exp_res.json()
    assert exp["data_source"] == "LIVE"
    assert exp["timezone"] == "Asia/Kolkata"
    assert set(exp["tables"].keys()) == {
        "summary",
        "departments",
        "statuses",
        "talukas",
        "localities",
        "categories",
        "monthly_trends",
        "sla_performance",
    }
    dept_rows = exp["tables"]["departments"]["rows"]
    assert sum(r["total_count"] for r in dept_rows if r["total_count"] is not None) == feb["status_summary"]["total_count"]
    for table in exp["tables"].values():
        for pii in EXCLUDED_PII_FIELDS:
            assert pii not in table["columns"]

    # Synthetic archive strictly separate
    hist_res = client.get("/api/analytics/summary?dataset=synthetic_history")
    assert hist_res.status_code == 200
    hist = hist_res.json()
    assert hist["data_source"] == "SYNTHETIC_DEMO"
    assert hist["is_synthetic_data"] is True
    assert hist["status_summary"]["total_count"] == 5
    assert hist["sla_performance"]["predicted_at_risk_available"] is False
    assert "SYNTHETIC_API_SECRET_TEXT" not in hist_res.text


@pytest.mark.parametrize(
    "query",
    [
        "min_group_size=0",
        "min_group_size=1",
        "min_group_size=10",
        "enforced_department_id=D001",
        "unknown_param=abc",
        "date_from=2026-03-10&date_to=2026-03-01",
        "dataset=live&status=Closed",
        "dataset=synthetic_history&status=HUMAN_REVIEW",
        "dataset=invalid_source",
        "date_from=not-a-date",
    ],
)
def test_invalid_params_and_privacy_bypass_attempts_return_422(api_db_factory, query):
    app = _build_test_app()
    app.dependency_overrides[get_analytics_db] = _make_db_override(api_db_factory)
    app.dependency_overrides[get_analytics_actor] = lambda: AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="off_d001",
        department_id="D001",
    )
    client = TestClient(app)

    assert client.get(f"/api/analytics/summary?{query}").status_code == 422
    assert client.get(f"/api/analytics/export-bundle?{query}").status_code == 422


def test_empty_datasets_and_internal_error_redaction(api_db_factory):
    app = _build_test_app()
    app.dependency_overrides[get_analytics_db] = _make_db_override(api_db_factory)
    app.dependency_overrides[get_analytics_actor] = lambda: AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="off_d001",
        department_id="D001",
    )
    client = TestClient(app)

    empty_live = client.get("/api/analytics/summary?dataset=live")
    assert empty_live.status_code == 200
    assert empty_live.json()["status_summary"]["total_count"] == 0

    empty_hist = client.get("/api/analytics/summary?dataset=synthetic_history")
    assert empty_hist.status_code == 200
    assert empty_hist.json()["data_source"] == "SYNTHETIC_DEMO"
    assert empty_hist.json()["status_summary"]["total_count"] == 0

    # Broken DB must return sanitized 500 without leaking internal exception/secret
    class _BrokenSession:
        def get_bind(self):
            return None

        def scalars(self, *_args, **_kwargs):
            raise RuntimeError("SECRET_DB_PASSWORD_LEAK_CHECK")

        def execute(self, *_args, **_kwargs):
            raise RuntimeError("SECRET_DB_PASSWORD_LEAK_CHECK")

    app.dependency_overrides[get_analytics_db] = lambda: _BrokenSession()
    err_res = client.get("/api/analytics/summary")
    assert err_res.status_code == 500
    assert "SECRET_DB_PASSWORD_LEAK_CHECK" not in err_res.text
    assert "ANALYTICS_QUERY_FAILED" in err_res.text
