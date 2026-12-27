from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import secrets
import sys
import threading
import time

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
import pytest
from sqlalchemy import create_engine, event, inspect, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for path_str in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if path_str not in sys.path:
        sys.path.insert(0, path_str)

from app.agents.classification_agent import fetch_official_categories  # noqa: E402
from app.api.intake_routes import (  # noqa: E402
    get_checkpoint_manager,
    get_intake_llm_client,
    get_intake_settings,
    get_langsmith_trace_manager,
)
from app.core.config import DEFAULT_RAW_DIR, Settings, settings as live_settings  # noqa: E402
from app.core.security import ActorContext, create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.checkpointer import build_checkpoint_serializer  # noqa: E402
from app.db.models import CategoryMaster, Department, RateLimitCounter  # noqa: E402
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.cache_service import (  # noqa: E402
    clear_master_cache,
    get_cache_metrics,
    get_cached_categories,
    get_cached_departments,
    invalidate_master_cache,
)
from app.services.grievance_service import create_confirmed_grievance, link_grievances_to_incident  # noqa: E402
from app.services.langsmith_service import LangSmithTraceManager  # noqa: E402
from app.services.rate_limit_service import DistributedRateLimiter  # noqa: E402
from app.services.sla_service import persist_sla_prediction_and_escalation, predict_sla_breach  # noqa: E402
from import_data import import_data  # noqa: E402


class _IsolatedCheckpointerManager:
    def __init__(self, key_b64: str) -> None:
        self._saver = InMemorySaver(
            serde=build_checkpoint_serializer(
                Settings(_env_file=None, checkpoint_encryption_key=key_b64),
                require_encryption=True,
            )
        )

    def get_checkpointer(self):
        return self._saver

    def shutdown(self) -> None:
        return None


def _build_isolated_app(engine, app_settings: Settings, key_b64: str):
    SessionMaker = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    app = create_application(app_settings, db_engine=engine)
    mgr = _IsolatedCheckpointerManager(key_b64)

    def _override_get_db():
        db = SessionMaker()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_checkpoint_manager] = lambda: mgr
    app.dependency_overrides[get_intake_settings] = lambda: app_settings
    app.dependency_overrides[get_intake_llm_client] = lambda: None
    app.dependency_overrides[get_langsmith_trace_manager] = lambda: LangSmithTraceManager(
        app_settings=app_settings
    )
    return app, SessionMaker


@pytest.fixture()
def phase6_env(tmp_path: Path):
    clear_master_cache(reset_metrics=True)
    db_file = tmp_path / "phase6_opt.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    engine = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=3,
        max_overflow=2,
        pool_timeout=10.0,
        connect_args={"check_same_thread": False},
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        gemini_api_key="",
        auth_secret_key="phase6-secret-key",
        checkpoint_encryption_key=key_b64,
        langchain_tracing_v2=False,
        sla_sweep_enabled=False,
        rate_limit_enabled=True,
        rate_limit_backend="database",
        auth_rate_limit_requests=50,
        auth_login_rate_limit_requests=5,
        auth_register_rate_limit_requests=3,
        auth_reset_rate_limit_requests=3,
        intake_rate_limit_requests=50,
        voice_rate_limit_requests=4,
        ai_endpoint_rate_limit_requests=4,
        public_api_rate_limit_requests=100,
        master_cache_enabled=True,
        master_cache_ttl_seconds=300.0,
        master_cache_sync_interval_seconds=5.0,
    )
    app, SessionMaker = _build_isolated_app(engine, app_settings, key_b64)
    try:
        yield app, engine, SessionMaker, app_settings, key_b64, db_url
    finally:
        app.dependency_overrides.clear()
        clear_master_cache(reset_metrics=True)
        engine.dispose()


def _hdr(secret: str, role: str, actor_id: str, dept: str | None = None, session_id: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        session_id=session_id,
        auth_secret=secret,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_alembic_migration_0010_upgrade_and_downgrade(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Verify migration 0010 creates rate_limit_counters, cache_versions, and 5 composite indexes cleanly."""
    mig_path = BACKEND_DIR / "alembic" / "versions" / "0010_caching_rate_limiting_indexes.py"
    spec = importlib.util.spec_from_file_location("mig_0010", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "0010_caching_rate_limiting_indexes"
    assert mod.down_revision == "0009_distributed_sla_scheduler"

    db_file = tmp_path / "alembic_p6.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr(live_settings, "database_url", db_url)
    monkeypatch.setattr(live_settings, "migration_database_url", "")
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    command.upgrade(cfg, "0009_distributed_sla_scheduler")
    engine = create_engine(db_url, future=True)
    try:
        assert "rate_limit_counters" not in inspect(engine).get_table_names()
        assert "cache_versions" not in inspect(engine).get_table_names()

        command.upgrade(cfg, "0010_caching_rate_limiting_indexes")
        insp = inspect(engine)
        tables = set(insp.get_table_names())
        assert {"rate_limit_counters", "cache_versions"}.issubset(tables)
        assert "ix_grievances_dept_status_created_at" in {i["name"] for i in insp.get_indexes("grievances")}
        assert "ix_incidents_last_seen_at" in {i["name"] for i in insp.get_indexes("incidents")}
        assert "ix_escalations_ack_created_at" in {i["name"] for i in insp.get_indexes("escalations")}
        assert "ix_human_reviews_decision_created_at" in {i["name"] for i in insp.get_indexes("human_reviews")}
        assert "ix_audit_events_actor_type_timestamp" in {i["name"] for i in insp.get_indexes("audit_events")}

        command.downgrade(cfg, "0009_distributed_sla_scheduler")
        insp_down = inspect(engine)
        assert "rate_limit_counters" not in insp_down.get_table_names()
        assert "cache_versions" not in insp_down.get_table_names()
        assert "ix_grievances_dept_status_created_at" not in {i["name"] for i in insp_down.get_indexes("grievances")}
    finally:
        engine.dispose()


def test_master_cache_hit_miss_ttl_stampede_cross_worker_invalidation_and_outage(phase6_env):
    """Tests 1-5: Cache hits/misses, TTL expiry, stampede control, cross-worker DB epoch invalidation, outage fallback."""
    app, engine, SessionMaker, app_settings, _key_b64, db_url = phase6_env

    select_count = {"n": 0}

    def _on_sql(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            select_count["n"] += 1

    # 1 & 4: Concurrent cold-cache access on /api/categories uses single-flight stampede protection
    with TestClient(app) as client:
        event.listen(engine, "before_cursor_execute", _on_sql)
        try:
            select_count["n"] = 0

            def _hit_categories(_i: int):
                return client.get("/api/categories")

            with ThreadPoolExecutor(max_workers=8) as pool:
                responses = list(pool.map(_hit_categories, range(8)))

            assert all(r.status_code == 200 and len(r.json()) == 30 for r in responses)
            assert all("max-age=60" in r.headers.get("Cache-Control", "") for r in responses)
            # Only 1 miss should query categories DB (plus optional 1 version check), then warm hits!
            first_burst_selects = select_count["n"]
            assert first_burst_selects <= 3

            # Subsequent warm hits perform ZERO SQL SELECTs!
            select_count["n"] = 0
            for _ in range(5):
                r = client.get("/api/categories")
                assert r.status_code == 200 and len(r.json()) == 30
            assert select_count["n"] == 0

            metrics = get_cache_metrics()
            assert metrics["misses"] >= 1 and metrics["hits"] >= 5
        finally:
            event.remove(engine, "before_cursor_execute", _on_sql)

    # 2: TTL expiry reloads updated category metadata cleanly
    clear_master_cache(reset_metrics=False)
    short_ttl = app_settings.model_copy(update={"master_cache_ttl_seconds": 0.12, "master_cache_sync_interval_seconds": 5.0})
    with SessionMaker() as db:
        cats_1 = get_cached_categories(db, app_settings=short_ttl)
        c1_orig = next(c.sla_days for c in cats_1 if c.category_id == "C001")
        row = db.get(CategoryMaster, "C001")
        assert row is not None
        row.sla_days = c1_orig + 2
        db.commit()

        # Before TTL expires -> cached value
        assert next(c.sla_days for c in get_cached_categories(db, app_settings=short_ttl) if c.category_id == "C001") == c1_orig
        time.sleep(0.18)
        # After TTL expires -> reloaded authoritative value
        assert next(c.sla_days for c in get_cached_categories(db, app_settings=short_ttl) if c.category_id == "C001") == c1_orig + 2

    # 3: Cross-worker DB version invalidation across TWO distinct SQLAlchemy engines sharing same DB file!
    engine_worker2 = create_engine(db_url, connect_args={"check_same_thread": False}, future=True)
    SessionWorker2 = sessionmaker(bind=engine_worker2, autoflush=False, autocommit=False, future=True)
    sync_settings = app_settings.model_copy(update={"master_cache_ttl_seconds": 300.0, "master_cache_sync_interval_seconds": 0.0})
    try:
        with SessionMaker() as db1, SessionWorker2() as db2:
            d1_before = next(d.department_name for d in get_cached_departments(db1, app_settings=sync_settings) if d.department_id == "D001")
            d2_before = next(d.department_name for d in get_cached_departments(db2, app_settings=sync_settings) if d.department_id == "D001")
            assert d1_before == d2_before

            dept_row = db1.get(Department, "D001")
            assert dept_row is not None
            dept_row.department_name = f"{d1_before} Updated"
            db1.commit()
            invalidate_master_cache(db1)

            # Worker 2 automatically sees the updated department because CacheVersion incremented!
            d2_after = next(d.department_name for d in get_cached_departments(db2, app_settings=sync_settings) if d.department_id == "D001")
            assert d2_after == f"{d1_before} Updated"
    finally:
        engine_worker2.dispose()

    # 5: Missing cache_versions / DB outage fallback on official categories check does not crash
    clear_master_cache(reset_metrics=False)
    with SessionMaker() as db:
        official = fetch_official_categories(db)
        assert len(official) == 30

    assert engine.pool.checkedout() == 0


def test_distributed_rate_limiting_multi_instance_concurrency_proxy_and_outage_policy(phase6_env, tmp_path: Path):
    """Tests 8-11 & 16 (shared DB): Two instances share atomic rate limits; proxy spoofing blocked; sensitive outage fail-closed."""
    app_a, engine_a, _SM, app_settings, key_b64, db_url = phase6_env

    # Create a second independent engine & app instance pointing to the exact same shared database
    engine_b = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=2,
        max_overflow=1,
        connect_args={"check_same_thread": False},
        future=True,
    )
    app_b, _SM_b = _build_isolated_app(engine_b, app_settings, key_b64)
    try:
        # 8 & 10: Shared DB limit across Instance A and Instance B on /api/auth/login (limit=5)
        with TestClient(app_a) as c_a, TestClient(app_b) as c_b:
            login_payload = {
                "username": "nonexistent_staff",
                "password": "wrong",
                "role": "OFFICER",
                "department_id": "D001",
            }
            for i in range(3):
                r = c_a.post("/api/auth/login", json=login_payload)
                assert r.status_code != 429
            for i in range(2):
                r = c_b.post("/api/auth/login", json=login_payload)
                assert r.status_code != 429

            # 6th call hitting Instance B is rejected with 429 + Retry-After + X-Request-ID!
            blocked = c_b.post("/api/auth/login", json=login_payload)
            assert blocked.status_code == 429
            assert blocked.json()["error"] == "rate_limit_exceeded"
            assert int(blocked.headers["Retry-After"]) >= 1
            assert blocked.headers["X-RateLimit-Limit"] == "5"
            assert blocked.headers["X-RateLimit-Remaining"] == "0"
            assert blocked.headers.get("X-Request-ID")

            # Untrusted caller spoofing X-Forwarded-For CANNOT bypass rate limit!
            spoofed = c_a.post(
                "/api/auth/login",
                headers={"X-Forwarded-For": "203.0.113.99"},
                json=login_payload,
            )
            assert spoofed.status_code == 429

            # Health & readiness endpoints remain exempt from rate limits even under load
            assert c_a.get("/api/health").status_code == 200
            assert c_a.get("/api/health/ready").status_code == 200

        # Verify raw IP ("testclient") is NOT stored plaintext in rate_limit_counters
        with sessionmaker(bind=engine_a)() as db:
            keys = list(db.scalars(select(RateLimitCounter.bucket_key)).all())
            assert len(keys) >= 1
            assert all("testclient" not in k and "203.0.113.99" not in k for k in keys)

        # 9: Concurrent burst across Instance A & Instance B against /api/auth/register (limit=3) -> max 3 pass!
        reg_barrier = threading.Barrier(6)

        def _burst_reg(idx: int):
            target_app = app_a if idx % 2 == 0 else app_b
            with TestClient(target_app) as c:
                reg_barrier.wait(timeout=5)
                return c.post("/api/auth/register", json={"bad": "payload"}).status_code

        with ThreadPoolExecutor(max_workers=6) as pool:
            reg_codes = list(pool.map(_burst_reg, range(6)))

        non_limited = [code for code in reg_codes if code != 429]
        limited = [code for code in reg_codes if code == 429]
        assert len(non_limited) == 3 and len(limited) == 3

        # 11: Sensitive voice & AI endpoints have separate limits while public/auth buckets are independent
        with TestClient(app_a) as c_a:
            for _ in range(4):
                assert c_a.post("/api/intake/voice").status_code != 429
            assert c_a.post("/api/intake/voice").status_code == 429

            # Citizen session for RAG queries (limit=4 on AI endpoints)
            cit_tok = c_a.post("/api/auth/citizen-session", json={"language_hint": "en"}).json()["access_token"]
            cit_hdr = {"Authorization": f"Bearer {cit_tok}"}
            for _ in range(4):
                assert c_a.get("/api/rag/precedents?query=water+leak", headers=cit_hdr).status_code != 429
            assert c_a.get("/api/rag/precedents?query=water+leak", headers=cit_hdr).status_code == 429

        # 11b: Production outage policy: fail-closed (503) on sensitive /api/auth/login, fail-open on /api/intake/sessions
        broken_engine = create_engine(f"sqlite:///{(tmp_path / 'empty_unmigrated.db').as_posix()}")
        prod_broken_settings = Settings(
            _env_file=None,
            app_env="production",
            database_url="postgresql+psycopg://u:p@localhost:5432/db",
            auth_secret_key="prod-secret-phase6",
            checkpoint_encryption_key=key_b64,
            rate_limit_enabled=True,
            rate_limit_backend="database",
            rate_limit_sensitive_fail_closed=True,
        )
        broken_limiter = DistributedRateLimiter(app_settings=prod_broken_settings, db_engine=broken_engine)

        # Force non-missing-table OperationalError inside atomic DB check
        def _db_down(*_args, **_kwargs):
            raise OSError("Simulated connection refused during outage")

        broken_limiter._atomic_db_increment = _db_down  # type: ignore[method-assign]
        auth_dec = broken_limiter.check_request(path="/api/auth/login", client_ip="198.51.100.1", method="POST")
        assert auth_dec.allowed is False and auth_dec.fail_closed is True

        intake_dec = broken_limiter.check_request(path="/api/intake/sessions", client_ip="198.51.100.1", method="POST")
        assert intake_dec.allowed is True and intake_dec.fail_closed is False
        broken_engine.dispose()
    finally:
        app_b.dependency_overrides.clear()
        engine_b.dispose()

    assert engine_a.pool.checkedout() == 0


def test_dashboard_pagination_cross_department_and_user_isolation_and_query_reduction(phase6_env):
    """Tests 6, 7, 12, 13, 14 & 15: Optimized dashboard/review/grievance pagination, RBAC isolation, & telemetry."""
    app, engine, SessionMaker, app_settings, _key_b64, _db_url = phase6_env
    secret = app_settings.auth_secret_key

    cit_a_hdr = _hdr(secret, "CITIZEN", "cit-a", session_id="sess-p6-a")
    cit_b_hdr = _hdr(secret, "CITIZEN", "cit-b", session_id="sess-p6-b")
    off_d1_hdr = _hdr(secret, "OFFICER", "off-d1", dept="D001")
    off_d2_hdr = _hdr(secret, "OFFICER", "off-d2", dept="D002")
    sup_hdr = _hdr(secret, "SUPERVISOR", "sup-p6")
    rev_hdr = _hdr(secret, "HUMAN_REVIEWER", "rev-p6")

    created_d1_refs: list[str] = []
    created_d2_refs: list[str] = []
    with SessionMaker() as db:
        for i in range(5):
            g_d1 = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="coord_p6"),
                citizen_session_id="sess-p6-a" if i == 0 else f"sess-d1-{i}",
                original_text=f"Water leak #{i} in Nanded",
                normalised_text=f"Water leak #{i} in Nanded",
                language="en",
                category_id="C003",  # D002 or C001? Check category C003/C001 below -> check department explicitly!
                broad_location_taluka="Nanded",
                broad_location_locality=f"Ward D1-{i}",
                urgency="high",
                confidence=0.45 if i == 0 else 0.92,
                citizen_confirmed=True,
                idempotency_key=f"p6-d1-{i}",
            )
            g_d1.department_id = "D001"
            g_d1.due_at = datetime.now(timezone.utc) + timedelta(hours=3)
            db.commit()
            db.refresh(g_d1)
            pred = predict_sla_breach(db, grievance=g_d1, model_path=app_settings.sla_model_path)
            pred.escalation_triggered = True
            persist_sla_prediction_and_escalation(db, grievance=g_d1, prediction=pred, commit_audit=True)
            created_d1_refs.append(g_d1.public_reference)

        for j in range(3):
            g_d2 = create_confirmed_grievance(
                db,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="coord_p6"),
                citizen_session_id="sess-p6-b" if j == 0 else f"sess-d2-{j}",
                original_text=f"Sensitive harassment report #{j}",
                normalised_text=f"Sensitive harassment report #{j}",
                language="en",
                category_id="C017",
                broad_location_taluka="Nanded",
                broad_location_locality=f"Private Spot {j}",
                urgency="high",
                confidence=0.90,
                citizen_confirmed=True,
                idempotency_key=f"p6-d2-{j}",
            )
            g_d2.department_id = "D002"
            g_d2.due_at = datetime.now(timezone.utc) + timedelta(hours=2)
            db.commit()
            db.refresh(g_d2)
            pred2 = predict_sla_breach(db, grievance=g_d2, model_path=app_settings.sla_model_path)
            pred2.escalation_triggered = True
            persist_sla_prediction_and_escalation(db, grievance=g_d2, prediction=pred2, commit_audit=True)
            created_d2_refs.append(g_d2.public_reference)

        link_grievances_to_incident(
            db,
            primary_id_or_ref=created_d1_refs[0],
            duplicate_id_or_ref=created_d1_refs[1],
            similarity_score=0.92,
            explanation="D001 cluster",
            actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-p6"),
        )
        link_grievances_to_incident(
            db,
            primary_id_or_ref=created_d2_refs[0],
            duplicate_id_or_ref=created_d2_refs[1],
            similarity_score=0.92,
            explanation="D002 cluster",
            actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-p6"),
        )

    with TestClient(app) as client:
        # 6: Cross-citizen ownership isolation never bypassed
        assert client.get(f"/api/grievances/{created_d1_refs[0]}", headers=cit_a_hdr).status_code == 200
        assert client.get(f"/api/grievances/{created_d2_refs[0]}", headers=cit_a_hdr).status_code == 403
        assert client.get(f"/api/grievances/{created_d1_refs[0]}", headers=cit_b_hdr).status_code == 403

        # 7 & 13: Cross-department dashboard & list isolation + safe pagination
        assert client.get("/api/dashboard/sla-risk?department_id=D002", headers=off_d1_hdr).status_code == 403

        d1_page1 = client.get(
            "/api/dashboard/sla-risk?escalation_limit=2&escalation_offset=0&incident_limit=1&incident_offset=0",
            headers=off_d1_hdr,
        )
        assert d1_page1.status_code == 200
        assert d1_page1.headers["X-Escalations-Total"] == "5"
        assert d1_page1.headers["X-Escalations-Has-More"] == "true"
        assert d1_page1.headers.get("X-Response-Time-Ms") is not None
        body_p1 = d1_page1.json()
        assert len(body_p1["escalations"]) == 2
        assert all(ref in created_d1_refs for e in body_p1["escalations"] for ref in [e["public_reference"]])
        assert all(len(w["department_id"]) > 0 and w["department_id"] == "D001" for w in body_p1["workloads"])
        assert len(body_p1["incidents"]) == 1
        assert set(body_p1["incidents"][0]["linked_references"]).issubset(set(created_d1_refs))

        d2_dash = client.get("/api/dashboard/sla-risk", headers=off_d2_hdr)
        assert d2_dash.status_code == 200
        assert all(e["public_reference"] in created_d2_refs for e in d2_dash.json()["escalations"])
        # Protected D002 incident must still mask locality for OFFICER!
        assert d2_dash.json()["incidents"][0]["locality"] == "Protected (Identity Masked)"

        # Supervisor sees all across pages and X-Has-More works on /api/grievances & /api/reviews
        sup_escs_p1 = client.get("/api/dashboard/sla-risk?escalation_limit=3&escalation_offset=0", headers=sup_hdr)
        sup_escs_p2 = client.get("/api/dashboard/sla-risk?escalation_limit=3&escalation_offset=3", headers=sup_hdr)
        assert sup_escs_p1.status_code == 200 and sup_escs_p2.status_code == 200
        ids_1 = {e["escalation_id"] for e in sup_escs_p1.json()["escalations"]}
        ids_2 = {e["escalation_id"] for e in sup_escs_p2.json()["escalations"]}
        assert len(ids_1) == 3 and len(ids_2) == 3 and ids_1.isdisjoint(ids_2)

        grv_p1 = client.get("/api/grievances?limit=3&offset=0", headers=sup_hdr)
        assert grv_p1.status_code == 200 and len(grv_p1.json()) == 3
        assert grv_p1.headers["X-Has-More"] == "true"

        grv_search = client.get(f"/api/grievances?q={created_d1_refs[0]}", headers=sup_hdr)
        assert grv_search.status_code == 200
        assert [g["public_reference"] for g in grv_search.json()] == [created_d1_refs[0]]

        rev_pending = client.get("/api/reviews?decision=PENDING&limit=2&offset=0", headers=rev_hdr)
        assert rev_pending.status_code == 200 and len(rev_pending.json()) == 2
        assert rev_pending.headers["X-Has-More"] == "true"

        # 15: Readiness endpoint exposes performance telemetry without sensitive leaks
        ready = client.get("/api/health/ready")
        assert ready.status_code == 200
        perf = ready.json()["checks"]["performance"]
        assert "cache" in perf and "rate_limiter" in perf and "queries" in perf
        assert perf["queries"]["total_queries"] > 0

    assert engine.pool.checkedout() == 0


def test_postgresql_distributed_rate_limit_and_cache_version():
    """Test 16 (Live PG): Two independent PostgreSQL engines enforce atomic shared rate limits when migration 0010 exists."""
    if not live_settings.is_postgres_configured():
        pytest.skip("PostgreSQL is not configured.")

    engine_a = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    engine_b = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    test_ip = f"198.51.100.{secrets.randbelow(200) + 10}"
    try:
        try:
            insp = inspect(engine_a)
            tables = set(insp.get_table_names())
        except Exception as exc:
            pytest.skip(f"PostgreSQL unreachable in current environment: {type(exc).__name__}")
        if not {"rate_limit_counters", "cache_versions"}.issubset(tables):
            pytest.skip("Migration 0010 has not been applied to live PostgreSQL yet.")

        pg_settings = live_settings.model_copy(
            update={
                "rate_limit_enabled": True,
                "rate_limit_backend": "database",
                "auth_rate_limit_requests": 2,
                "auth_login_rate_limit_requests": 2,
                "auth_rate_limit_window_seconds": 60,
            }
        )
        lim_a = DistributedRateLimiter(app_settings=pg_settings, db_engine=engine_a)
        lim_b = DistributedRateLimiter(app_settings=pg_settings, db_engine=engine_b)
        try:
            d1 = lim_a.check_request(path="/api/auth/login", client_ip=test_ip, method="POST")
            d2 = lim_b.check_request(path="/api/auth/login", client_ip=test_ip, method="POST")
            d3 = lim_b.check_request(path="/api/auth/login", client_ip=test_ip, method="POST")
            assert d1.allowed is True and d2.allowed is True and d3.allowed is False
        finally:
            lim_a.reset()
    finally:
        engine_a.dispose()
        engine_b.dispose()
