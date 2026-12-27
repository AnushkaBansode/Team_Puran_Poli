from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timedelta, timezone
from pathlib import Path
import secrets
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import pytest
from pydantic import BaseModel
from sqlalchemy import create_engine, func, select
from sqlalchemy.exc import (
    OperationalError as SAOperationalError,
    ProgrammingError as SAProgrammingError,
    TimeoutError as SATimeoutError,
)
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for _p in (str(PROJECT_ROOT), str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from app.agents.classification_agent import category_classification_node  # noqa: E402
from app.core.config import DEFAULT_RAW_DIR, Settings  # noqa: E402
from app.core.security import ActorContext, create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.checkpointer import CheckpointManager  # noqa: E402
from app.db.models import CategoryMaster, Escalation, Grievance, HistoricalGrievance, SchedulerLease  # noqa: E402
from app.db.session import execute_with_retry, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.cache_service import (  # noqa: E402
    clear_master_cache,
    get_cache_metrics,
    get_cached_categories,
    invalidate_master_cache,
)
from app.services.grievance_service import create_confirmed_grievance  # noqa: E402
from app.services.llm_client import (  # noqa: E402
    GeminiInvocationError,
    GeminiStructuredClient,
    GeminiUnavailableError,
    clear_gemini_client_cache,
    get_ai_telemetry_snapshot,
)
from app.services.rag_service import (  # noqa: E402
    clear_rag_cache,
    index_historical_grievances,
    retrieve_historical_precedents,
)
from app.services.rate_limit_service import DistributedRateLimiter  # noqa: E402
from app.services.scheduler_lease_service import acquire_or_refresh_scheduler_lease  # noqa: E402
from app.services.sla_service import (  # noqa: E402
    SlaSweepScheduler,
    clear_sla_artifact_cache,
    predict_sla_breach,
    train_and_evaluate_sla_models,
)
from import_data import import_data  # noqa: E402


def _make_key_b64() -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")


def _setup_ready_env(tmp_path: Path):
    db_file = tmp_path / "phase8.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    chroma_dir = tmp_path / "chroma_p8"
    model_path = tmp_path / "models" / "sla_p8.joblib"

    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    engine = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=3,
        max_overflow=2,
        pool_timeout=5.0,
        connect_args={"check_same_thread": False},
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    with TestingSession() as db:
        index_historical_grievances(db, persist_directory=chroma_dir, batch_size=250)
        hist_rows = list(db.scalars(select(HistoricalGrievance)).all())
        train_and_evaluate_sla_models(hist_rows, model_output_path=model_path, random_state=42)

    return db_url, chroma_dir, model_path, engine, TestingSession


def test_lifecycle_startup_shutdown_pool_cleanup_and_checkpointer_restart(tmp_path: Path):
    clear_master_cache(reset_metrics=True)
    clear_sla_artifact_cache()
    clear_rag_cache()
    get_ai_telemetry_snapshot(reset=True)

    db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    key_b64 = _make_key_b64()
    secret = "phase8-secret-lifecycle-never-expose!!"

    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=db_url,
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        rate_limit_enabled=True,
        rate_limit_backend="memory",
    )
    app = create_application(app_settings, db_engine=engine)

    def _yield_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _yield_db
    # Build separate engine for post-shutdown verification because create_application disposes owned db_engine
    with TestClient(app) as client:
        live = client.get("/api/health")
        assert live.status_code == 200
        assert live.json()["health_state"] == "operational"

        ready = client.get("/api/health/ready?strict=true")
        assert ready.status_code == 200
        rj = ready.json()
        assert rj["status"] == "ready"
        assert rj["health_state"] == "operational"
        assert rj["degraded_components"] == []
        assert rj["checks"]["database"]["pool"]["size"] == 3
        assert 1 <= rj["checks"]["database"]["pool"]["checkedout"] <= 3
        assert rj["checks"]["ai_services"]["gemini_configured"] is False
        assert rj["checks"]["performance"]["queries"]["total_requests"] >= 1
        assert secret not in str(rj)
        assert key_b64 not in str(rj)

    # Owned engine disposed on shutdown cleanly; checkpointer handles reset cleanly
    mgr = CheckpointManager(app_settings=app_settings, allow_in_memory_fallback=True)
    cp1 = mgr.startup()
    assert cp1 is not None
    mgr.shutdown()
    assert mgr._pool is None and mgr._checkpointer is None
    cp2 = mgr.startup()
    assert cp2 is not None
    mgr.shutdown()

    # Check startup fails fast when production DATABASE_URL or secrets missing
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        CheckpointManager(
            Settings(_env_file=None, app_env="production", auth_secret_key=secret, checkpoint_encryption_key=key_b64, database_url="")
        ).startup()


def test_db_transient_retry_outage_503_pool_exhaustion_and_recovery(tmp_path: Path):
    clear_master_cache(reset_metrics=True)
    db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    secret = "phase8-db-recovery-secret-32chars!!"
    key_b64 = _make_key_b64()

    # 1. Bounded execute_with_retry recovers from transient OperationalError on 2nd attempt
    attempts = {"n": 0}

    def _flaky_op() -> str:
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise SAOperationalError("SELECT 1", {}, Exception("transient reset"))
        return "recovered"

    assert execute_with_retry(_flaky_op, max_attempts=2, base_delay_seconds=0.01) == "recovered"
    assert attempts["n"] == 2

    # 2. Checkpointer startup retries transient PG failure once before succeeding
    pg_settings = Settings(
        _env_file=None,
        app_env="production",
        database_url="postgresql://user:PGSecretPass@db.host.example.com:5432/postgres",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        db_startup_retry_attempts=2,
    )
    pool_calls = {"n": 0}

    class _FakePool:
        def close(self) -> None:
            return None

    def _flaky_pool(*_args, **_kwargs):
        pool_calls["n"] += 1
        if pool_calls["n"] == 1:
            raise OSError("temporary network hiccup")
        return _FakePool()

    with patch("app.db.checkpointer.ConnectionPool", side_effect=_flaky_pool), patch(
        "app.db.checkpointer.PostgresSaver", return_value=MagicMock()
    ):
        mgr = CheckpointManager(pg_settings)
        mgr.startup()
        assert pool_calls["n"] == 2
        mgr.shutdown()

    # 3. Runtime DB interruption, QueuePool timeout -> 503 with zero secret leaks, then full recovery
    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        rate_limit_enabled=True,
        rate_limit_backend="memory",
        sla_sweep_enabled=False,
    )
    app = create_application(app_settings)

    def _ok_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    class _OutageDb:
        bind = SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def execute(self, *_args, **_kwargs):
            raise SAOperationalError("SELECT 1", {}, Exception("postgresql://admin:TopSecretPW@host/db down"))

    class _PoolTimeoutDb:
        bind = engine

        def execute(self, *_args, **_kwargs):
            raise SATimeoutError("QueuePool limit of size 3 overflow 2 reached, connection timed out")

        def scalars(self, *_args, **_kwargs):
            raise SATimeoutError("QueuePool limit reached")

    try:
        app.dependency_overrides[get_db] = _ok_db
        with TestClient(app, raise_server_exceptions=False) as client:
            assert client.get("/api/health/ready").json()["health_state"] == "operational"

            # Simulate temporary DB disconnect during readiness & endpoint access
            app.dependency_overrides[get_db] = lambda: _OutageDb()
            down_live = client.get("/api/health")
            assert down_live.status_code == 503
            assert down_live.json()["health_state"] == "unavailable"
            assert "TopSecretPW" not in down_live.text

            down_ready = client.get("/api/health/ready")
            assert down_ready.status_code == 503
            assert down_ready.json()["health_state"] == "unavailable"

            # Trigger middleware QueuePool timeout handling -> clean 503 Retry-After: 5
            sup_tok = create_access_token(actor_type="SUPERVISOR", actor_id="sup-p8", auth_secret=secret)
            app.dependency_overrides[get_db] = lambda: _PoolTimeoutDb()
            pool_resp = client.get("/api/grievances", headers={"Authorization": f"Bearer {sup_tok}"})
            assert pool_resp.status_code == 503
            assert pool_resp.json()["error"] == "database_pool_exhausted"
            assert pool_resp.headers.get("Retry-After") == "5"
            assert pool_resp.json().get("request_id")

            # Reconnect DB -> full automatic recovery back to operational
            app.dependency_overrides[get_db] = _ok_db
            rec_live = client.get("/api/health")
            assert rec_live.status_code == 200 and rec_live.json()["health_state"] == "operational"
            rec_ready = client.get("/api/health/ready")
            assert rec_ready.status_code == 200
            assert rec_ready.json()["checks"]["performance"]["queries"]["pool_timeouts"] >= 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_scheduler_schema_pending_and_self_healing_never_stuck_degraded(tmp_path: Path):
    """Ensure missing scheduler_leases (pre-0009) or recovered transient errors never keep Service Degraded stuck."""
    clear_master_cache(reset_metrics=True)
    clear_sla_artifact_cache()
    clear_rag_cache()
    get_ai_telemetry_snapshot(reset=True)

    _db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    secret = "phase8-self-heal-secret-32chars!!"
    key_b64 = _make_key_b64()
    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        rate_limit_enabled=False,
    )
    app = create_application(app_settings, db_engine=engine)

    def _yield_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _yield_db

    try:
        sched = SlaSweepScheduler(
            session_factory=TestingSession,
            app_settings=app_settings.model_copy(update={"sla_scheduler_lease_name": "p8_self_heal"}),
        )
        with TestClient(app) as client:
            app.state.sla_scheduler = sched

            # 1. Pre-0009 missing scheduler_leases table -> graceful pause, errors stays 0, environment-aware readiness
            missing_tbl_err = SAProgrammingError(
                "SELECT * FROM scheduler_leases",
                {},
                Exception('relation "scheduler_leases" does not exist'),
            )
            with patch("app.services.sla_service.acquire_or_refresh_scheduler_lease", side_effect=missing_tbl_err), patch(
                "app.api.routes.read_scheduler_lease_snapshot", return_value=None
            ):
                out_pending = sched.run_once_sync()
                assert out_pending.get("schema_pending") is True
                assert out_pending.get("errors_count") == 0

                # Non-strict development preserves operational landing experience while disclosing monitoring_active=False
                r_dev = client.get("/api/health/ready")
                assert r_dev.status_code == 200
                pj = r_dev.json()
                assert pj["status"] == "ready"
                assert pj["health_state"] == "operational"
                assert pj["degraded_components"] == []
                assert pj["checks"]["sla_scheduler"]["ownership_status"] == "schema_pending"
                assert pj["checks"]["sla_scheduler"]["monitoring_active"] is False
                assert pj["checks"]["sla_scheduler"]["schema_pending"] is True
                assert pj["checks"]["sla_scheduler"]["errors"] == 0

                # Strict readiness fails closed (503) when schema_pending
                r_strict = client.get("/api/health/ready?strict=true")
                assert r_strict.status_code == 503
                sj = r_strict.json()
                assert sj["status"] == "not_ready"
                assert sj["health_state"] == "unavailable"
                assert "sla_scheduler_schema_pending" in sj["degraded_components"]
                assert sj["checks"]["sla_scheduler"]["monitoring_active"] is False

                # Production (APP_ENV=production) non-strict reports degraded + sla_scheduler_schema_pending
                app.state.settings = app_settings.model_copy(
                    update={
                        "app_env": "production",
                        "officer_login_password": "off-pass-phase8",
                        "supervisor_login_password": "sup-pass-phase8",
                        "human_reviewer_login_password": "rev-pass-phase8",
                    }
                )
                r_prod = client.get("/api/health/ready")
                assert r_prod.status_code == 200
                prod_j = r_prod.json()
                assert prod_j["health_state"] == "degraded"
                assert "sla_scheduler_schema_pending" in prod_j["degraded_components"]
                assert prod_j["checks"]["sla_scheduler"]["monitoring_active"] is False

                # Restore development settings
                app.state.settings = app_settings

            # 2. Transient DB hiccup -> actively degraded (errors=1), then auto-heals to operational on next sweep!
            with patch(
                "app.services.sla_service.acquire_or_refresh_scheduler_lease",
                side_effect=SAOperationalError("SELECT", {}, Exception("temporary connection drop")),
            ):
                sched.run_once_sync()

            r_err = client.get("/api/health/ready")
            assert r_err.status_code == 200
            ej = r_err.json()
            assert ej["health_state"] == "degraded"
            assert ej["checks"]["sla_scheduler"]["errors"] == 1
            assert "sla_scheduler" in ej["degraded_components"]

            # Next sweep succeeds -> consecutive errors reset to 0 while total_errors stays 1!
            sched.run_once_sync()
            r_healed = client.get("/api/health/ready?strict=true")
            assert r_healed.status_code == 200
            hj = r_healed.json()
            assert hj["health_state"] == "operational"
            assert hj["degraded_components"] == []
            assert hj["checks"]["sla_scheduler"]["errors"] == 0
            assert hj["checks"]["sla_scheduler"]["total_errors"] == 1
            assert hj["checks"]["sla_scheduler"]["monitoring_active"] is True
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_live_in_place_0009_migration_standby_and_leader_recovery_without_restart(tmp_path: Path):
    """Simulate real in-place 0009 migration without restarting workers: verifies precedence, leader & standby recovery."""
    clear_master_cache(reset_metrics=True)
    clear_sla_artifact_cache()
    clear_rag_cache()

    _db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    secret = "phase8-live-mig-secret-32chars!!"
    key_b64 = _make_key_b64()

    # Seed one urgent grievance so SLA sweep work is measurable (must run strictly ONCE on leader, never on standby)
    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="CITIZEN", actor_id="cit-p8-mig", session_id="sess-p8-mig"),
            citizen_session_id="sess-p8-mig",
            original_text="Urgent water pipeline leak near Hazur Sahib road Nanded",
            normalised_text="Urgent water pipeline leak near Hazur Sahib road Nanded",
            language="en",
            category_id="C003",
            broad_location_taluka="Nanded",
            broad_location_locality="Hazur Sahib",
            urgency="high",
            confidence=0.95,
            citizen_confirmed=True,
            idempotency_key="p8-mig-0009-g1",
        )
        g.due_at = datetime.now(timezone.utc) + timedelta(hours=2)
        db.commit()
        gid = g.grievance_id

    # Drop scheduler_leases genuinely to simulate pre-0009 database schema
    SchedulerLease.__table__.drop(bind=engine)

    dev_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        sla_scheduler_lease_name="p8_in_place_0009",
        sla_scheduler_lease_ttl_seconds=30.0,
        rate_limit_enabled=False,
    )
    prod_settings = dev_settings.model_copy(
        update={
            "app_env": "production",
            "officer_login_password": "off-pass-phase8",
            "supervisor_login_password": "sup-pass-phase8",
            "human_reviewer_login_password": "rev-pass-phase8",
        }
    )

    app = create_application(dev_settings, db_engine=engine)

    def _yield_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _yield_db

    sched_leader = SlaSweepScheduler(session_factory=TestingSession, app_settings=dev_settings, owner_id="worker-leader")
    sched_standby = SlaSweepScheduler(session_factory=TestingSession, app_settings=dev_settings, owner_id="worker-standby")

    try:
        with TestClient(app) as client:
            app.state.sla_scheduler = sched_standby

            # Pre-0009: both workers pause cleanly with schema_pending=True, errors=0
            res_l0 = sched_leader.run_once_sync()
            res_s0 = sched_standby.run_once_sync()
            assert res_l0.get("schema_pending") is True and res_l0.get("errors_count") == 0
            assert res_s0.get("schema_pending") is True and res_s0.get("errors_count") == 0
            assert sched_leader.schema_pending is True and sched_standby.schema_pending is True

            # Pre-0009 readiness across dev, strict, and prod
            dev_pre = client.get("/api/health/ready").json()
            assert dev_pre["health_state"] == "operational"
            assert dev_pre["checks"]["sla_scheduler"]["ownership_status"] == "schema_pending"
            assert dev_pre["checks"]["sla_scheduler"]["monitoring_active"] is False

            strict_pre = client.get("/api/health/ready?strict=true")
            assert strict_pre.status_code == 503
            assert "sla_scheduler_schema_pending" in strict_pre.json()["degraded_components"]

            app.state.settings = prod_settings
            prod_pre = client.get("/api/health/ready").json()
            assert prod_pre["health_state"] == "degraded"
            assert "sla_scheduler_schema_pending" in prod_pre.json() if isinstance(prod_pre, str) else "sla_scheduler_schema_pending" in prod_pre["degraded_components"]
            assert prod_pre["checks"]["sla_scheduler"]["monitoring_active"] is False
            app.state.settings = dev_settings

            # Apply migration 0009 IN-PLACE WITHOUT restarting workers or FastAPI app
            SchedulerLease.__table__.create(bind=engine)

            # Precedence fix: even while sched_standby.schema_pending is still stale locally,
            # valid DB lease_snapshot wins over stale schema_pending immediately!
            r_pre_tick = client.get("/api/health/ready")
            assert r_pre_tick.status_code == 200
            ptj = r_pre_tick.json()
            assert ptj["checks"]["sla_scheduler"]["ownership_status"] == "unowned"
            assert ptj["checks"]["sla_scheduler"]["monitoring_active"] is True
            assert ptj["checks"]["sla_scheduler"]["schema_pending"] is False

            # Inject a transient error onto standby BEFORE recovery to confirm standby resets consecutive errors too
            with patch(
                "app.services.sla_service.acquire_or_refresh_scheduler_lease",
                side_effect=SAOperationalError("SELECT", {}, Exception("transient blip")),
            ):
                sched_standby.run_once_sync()
            assert sched_standby.consecutive_error_count == 1

            # Leader wakes and acquires lease + runs sweep once
            res_l1 = sched_leader.run_once_sync()
            assert not res_l1.get("skipped_not_leader")
            assert sched_leader.is_leader is True
            assert sched_leader.schema_pending is False
            assert sched_leader.run_count == 1

            # Standby wakes while leader holds lease -> must clear schema_pending & consecutive_error_count and NEVER run sweep!
            res_s1 = sched_standby.run_once_sync()
            assert res_s1.get("skipped_not_leader") is True
            assert sched_standby.is_leader is False
            assert sched_standby.schema_pending is False
            assert sched_standby.consecutive_error_count == 0
            assert sched_standby.active_fencing_loss is False
            assert sched_standby.run_count == 0
            assert sched_standby.skipped_not_leader_count == 1

            # Strict readiness on standby returns 200 operational + ownership_status="standby"
            r_standby = client.get("/api/health/ready?strict=true")
            assert r_standby.status_code == 200
            stj = r_standby.json()
            assert stj["status"] == "ready"
            assert stj["health_state"] == "operational"
            assert stj["degraded_components"] == []
            assert stj["checks"]["sla_scheduler"]["ownership_status"] == "standby"
            assert stj["checks"]["sla_scheduler"]["monitoring_active"] is True
            assert stj["checks"]["sla_scheduler"]["schema_pending"] is False
            assert stj["checks"]["sla_scheduler"]["errors"] == 0

            # Strict production readiness also passes now with zero degraded_components
            app.state.settings = prod_settings
            r_prod_ok = client.get("/api/health/ready?strict=true")
            assert r_prod_ok.status_code == 200
            assert r_prod_ok.json()["health_state"] == "operational"
            assert r_prod_ok.json()["checks"]["sla_scheduler"]["ownership_status"] == "standby"

            # Verify zero duplicate escalations created by leader vs standby
            with TestingSession() as db:
                assert db.scalar(select(func.count()).select_from(Escalation).where(Escalation.grievance_id == gid)) == 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_gemini_retry_fallback_privacy_and_telemetry(tmp_path: Path):
    clear_gemini_client_cache()
    get_ai_telemetry_snapshot(reset=True)
    db_url, _chroma_dir, _model_path, engine, TestingSession = _setup_ready_env(tmp_path)

    class _MiniOut(BaseModel):
        answer: str

    try:
        # 1. Transient timeout recovers on retry without failing caller
        calls = {"n": 0}

        class _FakeModelsRecover:
            def generate_content(self, **_kwargs):
                calls["n"] += 1
                if calls["n"] == 1:
                    raise TimeoutError("Gemini RPC timed out")
                return SimpleNamespace(parsed={"answer": "water_supply"}, text="")

        fake_client = SimpleNamespace(models=_FakeModelsRecover())
        s_retry = Settings(_env_file=None, gemini_api_key="test-key-never-logged", gemini_max_retries=1)
        cli = GeminiStructuredClient(app_settings=s_retry, client_factory=lambda _k, _t: fake_client)
        out = cli.generate_structured(
            system_instruction="test",
            prompt="test",
            response_schema=_MiniOut,
            allow_external=True,
        )
        assert out.answer == "water_supply"
        assert calls["n"] == 2

        # 2. Persistent timeout exhausts retries cleanly, updates counters, activates classification fallback
        class _FakeModelsTimeout:
            def generate_content(self, **_kwargs):
                raise TimeoutError("Gemini sustained timeout")

        cli_down = GeminiStructuredClient(
            app_settings=s_retry,
            client_factory=lambda _k, _t: SimpleNamespace(models=_FakeModelsTimeout()),
        )
        with TestingSession() as db:
            cls_res = category_classification_node(
                {
                    "request_id": "p8-cls-timeout",
                    "original_text": "Major water pipeline leakage and pipe leak near Wazirabad Nanded",
                    "normalised_text": "Water pipeline leakage and pipe leak near Wazirabad Nanded",
                    "language_hint": "en",
                    "detected_language": "en",
                    "issue_type": "water_supply_or_leakage",
                    "grievance_description": "Water pipeline leakage on main supply line",
                },
                config={"configurable": {"db": db, "llm_client": cli_down, "app_settings": s_retry}},
            )
        assert cls_res["classification_fallback_used"] is True
        assert cls_res["category_id"] == "C003"

        # 3. Privacy gate blocks external call even if client configured
        with pytest.raises(GeminiUnavailableError):
            cli.generate_structured(
                system_instruction="test",
                prompt="sensitive",
                response_schema=_MiniOut,
                allow_external=False,
            )

        snap = get_ai_telemetry_snapshot()
        assert snap["gemini_retries"] >= 2
        assert snap["gemini_timeouts"] >= 2
        assert snap["gemini_successes"] >= 1
        assert snap["gemini_blocked_privacy"] >= 1
        assert snap["fallbacks"]["classification"] >= 1
        assert "test-key-never-logged" not in str(snap)
    finally:
        clear_gemini_client_cache()
        engine.dispose()


def test_rag_sla_scheduler_cache_and_rate_limiter_degradation_and_recovery(tmp_path: Path):
    clear_master_cache(reset_metrics=True)
    clear_sla_artifact_cache()
    clear_rag_cache()
    get_ai_telemetry_snapshot(reset=True)

    db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    secret = "phase8-degraded-secret-32chars!!"
    key_b64 = _make_key_b64()

    # 1. Standby scheduler remains healthy/operational when peer holds valid lease; leader lease loss tracked
    with TestingSession() as db:
        grant_peer = acquire_or_refresh_scheduler_lease(
            db,
            lease_name="sla_periodic_sweep",
            owner_id="peer-worker-1",
            lease_ttl_seconds=60.0,
        )
        assert grant_peer.acquired is True

    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        rate_limit_enabled=True,
        rate_limit_backend="database",
    )
    def _yield_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app = create_application(app_settings, db_engine=engine)
    app.dependency_overrides[get_db] = _yield_db

    try:
        with TestClient(app) as client:
            standby_ready = client.get("/api/health/ready?strict=true")
            assert standby_ready.status_code == 200
            sj = standby_ready.json()
            assert sj["health_state"] == "operational"
            assert sj["checks"]["sla_scheduler"]["ownership_status"] == "standby"

            # 2. Simulate missing SLA + RAG artifacts -> degraded (HTTP 200 non-strict, HTTP 503 strict)
            broken_settings = app_settings.model_copy(
                update={
                    "chroma_persist_directory": str(tmp_path / "missing_chroma"),
                    "sla_model_path": str(tmp_path / "missing_sla.joblib"),
                }
            )
            app.state.settings = broken_settings
            deg_resp = client.get("/api/health/ready")
            assert deg_resp.status_code == 200
            dj = deg_resp.json()
            assert dj["status"] == "ready"
            assert dj["health_state"] == "degraded"
            assert set(dj["degraded_components"]) >= {"sla_model", "rag_vector_store"}

            strict_deg = client.get("/api/health/ready?strict=true")
            assert strict_deg.status_code == 503
            assert strict_deg.json()["health_state"] == "unavailable"

            # Deterministic fallbacks work without crashing when RAG/SLA are degraded
            with TestingSession() as db:
                rag_empty = retrieve_historical_precedents(
                    query_text="water leakage",
                    db=db,
                    persist_directory=broken_settings.chroma_persist_directory,
                )
                assert rag_empty == []
                g = create_confirmed_grievance(
                    db,
                    actor=ActorContext(actor_type="CITIZEN", actor_id="cit-p8", session_id="sess-p8"),
                    citizen_session_id="sess-p8",
                    original_text="Broken drain near station road Nanded",
                    normalised_text="Broken drain near station road Nanded",
                    language="en",
                    category_id="C004",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Station Road",
                    urgency="medium",
                    confidence=0.90,
                    citizen_confirmed=True,
                    idempotency_key="p8-recovery-g1",
                )
                db.commit()
                sla_fb = predict_sla_breach(db, grievance=g, model_path=broken_settings.sla_model_path)
                assert sla_fb.model_source == "deterministic_fallback"

            # Restore valid RAG + SLA -> recovers back to operational cleanly
            app.state.settings = app_settings
            rec_resp = client.get("/api/health/ready?strict=true")
            assert rec_resp.status_code == 200
            assert rec_resp.json()["health_state"] == "operational"
            ai_fb = rec_resp.json()["checks"]["ai_services"]["telemetry"]["fallbacks"]
            assert ai_fb["rag"] >= 1 and ai_fb["sla"] >= 1

        # 3. Cache resilient fallback on DB error & reload after recovery
        clear_master_cache(reset_metrics=False)
        short_cache = app_settings.model_copy(update={"master_cache_ttl_seconds": 0.08, "master_cache_sync_interval_seconds": 0.0})
        with TestingSession() as db:
            warm_cats = get_cached_categories(db, app_settings=short_cache)
            assert len(warm_cats) == 30
            import time as _t
            _t.sleep(0.12)
            # Simulate transient loader DB error after TTL expires -> serves stale cached snapshot safely
            with patch("app.services.cache_service._load_categories", side_effect=SAOperationalError("SELECT", {}, Exception("db blip"))):
                stale_cats = get_cached_categories(db, app_settings=short_cache)
                assert len(stale_cats) == 30
                assert get_cache_metrics()["errors"] >= 1

            row = db.get(CategoryMaster, "C001")
            assert row is not None
            orig_days = row.sla_days
            row.sla_days = orig_days + 1
            db.commit()
            invalidate_master_cache(db)
            reloaded = get_cached_categories(db, app_settings=app_settings)
            assert next(c.sla_days for c in reloaded if c.category_id == "C001") == orig_days + 1

        # 4. Distributed rate-limiter DB outage behavior (fail-closed auth, fail-open public)
        broken_rl = DistributedRateLimiter(
            app_settings=app_settings.model_copy(update={"app_env": "production", "rate_limit_sensitive_fail_closed": True}),
            db_engine=engine,
        )
        broken_rl._atomic_db_increment = MagicMock(side_effect=OSError("db unreachable"))  # type: ignore[method-assign]
        auth_dec = broken_rl.check_request(path="/api/auth/login", client_ip="198.51.100.10", method="POST")
        pub_dec = broken_rl.check_request(path="/api/categories", client_ip="198.51.100.10", method="GET")
        assert auth_dec.allowed is False and auth_dec.fail_closed is True
        assert pub_dec.allowed is True and pub_dec.fail_closed is False
        assert broken_rl.get_metrics()["db_errors"] >= 2

        # 5. Graceful scheduler start & stop releases owned lease cleanly
        sched = SlaSweepScheduler(
            session_factory=TestingSession,
            app_settings=app_settings.model_copy(update={"sla_sweep_enabled": True, "sla_scheduler_lease_name": "p8_sched_stop"}),
        )
        summary = sched.run_once_sync()
        assert not summary.get("skipped_not_leader")
        assert summary["scanned_count"] >= 1
        assert sched.is_leader is True

        async def _stop_sched() -> None:
            await sched.start()
            await sched.stop()

        asyncio.run(_stop_sched())
        assert sched.is_leader is False
        with TestingSession() as db:
            lease_row = db.scalar(select(SchedulerLease).where(SchedulerLease.lease_name == "p8_sched_stop"))
            assert lease_row is not None and lease_row.owner_id is None
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_scheduler_schema_pending_and_self_healing_never_stuck_degraded(tmp_path: Path):
    """Ensure missing scheduler_leases (pre-0009) or recovered transient errors never keep Service Degraded stuck."""
    clear_master_cache(reset_metrics=True)
    clear_sla_artifact_cache()
    clear_rag_cache()
    get_ai_telemetry_snapshot(reset=True)

    _db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    secret = "phase8-self-heal-secret-32chars!!"
    key_b64 = _make_key_b64()
    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        rate_limit_enabled=False,
    )
    app = create_application(app_settings, db_engine=engine)

    def _yield_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _yield_db

    try:
        sched = SlaSweepScheduler(
            session_factory=TestingSession,
            app_settings=app_settings.model_copy(update={"sla_scheduler_lease_name": "p8_self_heal"}),
        )
        with TestClient(app) as client:
            app.state.sla_scheduler = sched

            # 1. Pre-0009 missing scheduler_leases table -> graceful pause, errors stays 0, environment-aware readiness
            missing_tbl_err = SAProgrammingError(
                "SELECT * FROM scheduler_leases",
                {},
                Exception('relation "scheduler_leases" does not exist'),
            )
            with patch("app.services.sla_service.acquire_or_refresh_scheduler_lease", side_effect=missing_tbl_err), patch(
                "app.api.routes.read_scheduler_lease_snapshot", return_value=None
            ):
                out_pending = sched.run_once_sync()
                assert out_pending.get("schema_pending") is True
                assert out_pending.get("errors_count") == 0

                # Non-strict development preserves operational landing experience while disclosing monitoring_active=False
                r_dev = client.get("/api/health/ready")
                assert r_dev.status_code == 200
                pj = r_dev.json()
                assert pj["status"] == "ready"
                assert pj["health_state"] == "operational"
                assert pj["degraded_components"] == []
                assert pj["checks"]["sla_scheduler"]["ownership_status"] == "schema_pending"
                assert pj["checks"]["sla_scheduler"]["monitoring_active"] is False
                assert pj["checks"]["sla_scheduler"]["schema_pending"] is True
                assert pj["checks"]["sla_scheduler"]["errors"] == 0

                # Strict readiness fails closed (503) when schema_pending
                r_strict = client.get("/api/health/ready?strict=true")
                assert r_strict.status_code == 503
                sj = r_strict.json()
                assert sj["status"] == "not_ready"
                assert sj["health_state"] == "unavailable"
                assert "sla_scheduler_schema_pending" in sj["degraded_components"]
                assert sj["checks"]["sla_scheduler"]["monitoring_active"] is False

                # Production (APP_ENV=production) non-strict reports degraded + sla_scheduler_schema_pending
                app.state.settings = app_settings.model_copy(
                    update={
                        "app_env": "production",
                        "officer_login_password": "off-pass-phase8",
                        "supervisor_login_password": "sup-pass-phase8",
                        "human_reviewer_login_password": "rev-pass-phase8",
                    }
                )
                r_prod = client.get("/api/health/ready")
                assert r_prod.status_code == 200
                prod_j = r_prod.json()
                assert prod_j["health_state"] == "degraded"
                assert "sla_scheduler_schema_pending" in prod_j["degraded_components"]
                assert prod_j["checks"]["sla_scheduler"]["monitoring_active"] is False

                # Restore development settings
                app.state.settings = app_settings

            # 2. Transient DB hiccup -> actively degraded (errors=1), then auto-heals to operational on next sweep!
            with patch(
                "app.services.sla_service.acquire_or_refresh_scheduler_lease",
                side_effect=SAOperationalError("SELECT", {}, Exception("temporary connection drop")),
            ):
                sched.run_once_sync()

            r_err = client.get("/api/health/ready")
            assert r_err.status_code == 200
            ej = r_err.json()
            assert ej["health_state"] == "degraded"
            assert ej["checks"]["sla_scheduler"]["errors"] == 1
            assert "sla_scheduler" in ej["degraded_components"]

            # Next sweep succeeds -> consecutive errors reset to 0 while total_errors stays 1!
            sched.run_once_sync()
            r_healed = client.get("/api/health/ready?strict=true")
            assert r_healed.status_code == 200
            hj = r_healed.json()
            assert hj["health_state"] == "operational"
            assert hj["degraded_components"] == []
            assert hj["checks"]["sla_scheduler"]["errors"] == 0
            assert hj["checks"]["sla_scheduler"]["total_errors"] == 1
            assert hj["checks"]["sla_scheduler"]["monitoring_active"] is True
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_live_in_place_0009_migration_standby_and_leader_recovery_without_restart(tmp_path: Path):
    """Simulate real in-place 0009 migration without restarting workers: verifies precedence, leader & standby recovery."""
    clear_master_cache(reset_metrics=True)
    clear_sla_artifact_cache()
    clear_rag_cache()

    _db_url, chroma_dir, model_path, engine, TestingSession = _setup_ready_env(tmp_path)
    secret = "phase8-live-mig-secret-32chars!!"
    key_b64 = _make_key_b64()

    # Seed one urgent grievance so SLA sweep work is measurable (must run strictly ONCE on leader, never on standby)
    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="CITIZEN", actor_id="cit-p8-mig", session_id="sess-p8-mig"),
            citizen_session_id="sess-p8-mig",
            original_text="Urgent water pipeline leak near Hazur Sahib road Nanded",
            normalised_text="Urgent water pipeline leak near Hazur Sahib road Nanded",
            language="en",
            category_id="C003",
            broad_location_taluka="Nanded",
            broad_location_locality="Hazur Sahib",
            urgency="high",
            confidence=0.95,
            citizen_confirmed=True,
            idempotency_key="p8-mig-0009-g1",
        )
        g.due_at = datetime.now(timezone.utc) + timedelta(hours=2)
        db.commit()
        gid = g.grievance_id

    # Drop scheduler_leases genuinely to simulate pre-0009 database schema
    SchedulerLease.__table__.drop(bind=engine)

    dev_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=secret,
        checkpoint_encryption_key=key_b64,
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        sla_scheduler_lease_name="p8_in_place_0009",
        sla_scheduler_lease_ttl_seconds=30.0,
        rate_limit_enabled=False,
    )
    prod_settings = dev_settings.model_copy(
        update={
            "app_env": "production",
            "officer_login_password": "off-pass-phase8",
            "supervisor_login_password": "sup-pass-phase8",
            "human_reviewer_login_password": "rev-pass-phase8",
        }
    )

    app = create_application(dev_settings, db_engine=engine)

    def _yield_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _yield_db

    sched_leader = SlaSweepScheduler(session_factory=TestingSession, app_settings=dev_settings, owner_id="worker-leader")
    sched_standby = SlaSweepScheduler(session_factory=TestingSession, app_settings=dev_settings, owner_id="worker-standby")

    try:
        with TestClient(app) as client:
            app.state.sla_scheduler = sched_standby

            # Pre-0009: both workers pause cleanly with schema_pending=True, errors=0
            res_l0 = sched_leader.run_once_sync()
            res_s0 = sched_standby.run_once_sync()
            assert res_l0.get("schema_pending") is True and res_l0.get("errors_count") == 0
            assert res_s0.get("schema_pending") is True and res_s0.get("errors_count") == 0
            assert sched_leader.schema_pending is True and sched_standby.schema_pending is True

            # Pre-0009 readiness across dev, strict, and prod
            dev_pre = client.get("/api/health/ready").json()
            assert dev_pre["health_state"] == "operational"
            assert dev_pre["checks"]["sla_scheduler"]["ownership_status"] == "schema_pending"
            assert dev_pre["checks"]["sla_scheduler"]["monitoring_active"] is False

            strict_pre = client.get("/api/health/ready?strict=true")
            assert strict_pre.status_code == 503
            assert "sla_scheduler_schema_pending" in strict_pre.json()["degraded_components"]

            app.state.settings = prod_settings
            prod_pre = client.get("/api/health/ready").json()
            assert prod_pre["health_state"] == "degraded"
            assert "sla_scheduler_schema_pending" in prod_pre.json() if isinstance(prod_pre, str) else "sla_scheduler_schema_pending" in prod_pre["degraded_components"]
            assert prod_pre["checks"]["sla_scheduler"]["monitoring_active"] is False
            app.state.settings = dev_settings

            # Apply migration 0009 IN-PLACE WITHOUT restarting workers or FastAPI app
            SchedulerLease.__table__.create(bind=engine)

            # Precedence fix: even while sched_standby.schema_pending is still stale locally,
            # valid DB lease_snapshot wins over stale schema_pending immediately!
            r_pre_tick = client.get("/api/health/ready")
            assert r_pre_tick.status_code == 200
            ptj = r_pre_tick.json()
            assert ptj["checks"]["sla_scheduler"]["ownership_status"] == "unowned"
            assert ptj["checks"]["sla_scheduler"]["monitoring_active"] is True
            assert ptj["checks"]["sla_scheduler"]["schema_pending"] is False

            # Inject a transient error onto standby BEFORE recovery to confirm standby resets consecutive errors too
            with patch(
                "app.services.sla_service.acquire_or_refresh_scheduler_lease",
                side_effect=SAOperationalError("SELECT", {}, Exception("transient blip")),
            ):
                sched_standby.run_once_sync()
            assert sched_standby.consecutive_error_count == 1

            # Leader wakes and acquires lease + runs sweep once
            res_l1 = sched_leader.run_once_sync()
            assert not res_l1.get("skipped_not_leader")
            assert sched_leader.is_leader is True
            assert sched_leader.schema_pending is False
            assert sched_leader.run_count == 1

            # Standby wakes while leader holds lease -> must clear schema_pending & consecutive_error_count and NEVER run sweep!
            res_s1 = sched_standby.run_once_sync()
            assert res_s1.get("skipped_not_leader") is True
            assert sched_standby.is_leader is False
            assert sched_standby.schema_pending is False
            assert sched_standby.consecutive_error_count == 0
            assert sched_standby.active_fencing_loss is False
            assert sched_standby.run_count == 0
            assert sched_standby.skipped_not_leader_count == 1

            # Strict readiness on standby returns 200 operational + ownership_status="standby"
            r_standby = client.get("/api/health/ready?strict=true")
            assert r_standby.status_code == 200
            stj = r_standby.json()
            assert stj["status"] == "ready"
            assert stj["health_state"] == "operational"
            assert stj["degraded_components"] == []
            assert stj["checks"]["sla_scheduler"]["ownership_status"] == "standby"
            assert stj["checks"]["sla_scheduler"]["monitoring_active"] is True
            assert stj["checks"]["sla_scheduler"]["schema_pending"] is False
            assert stj["checks"]["sla_scheduler"]["errors"] == 0

            # Strict production readiness also passes now with zero degraded_components
            app.state.settings = prod_settings
            r_prod_ok = client.get("/api/health/ready?strict=true")
            assert r_prod_ok.status_code == 200
            assert r_prod_ok.json()["health_state"] == "operational"
            assert r_prod_ok.json()["checks"]["sla_scheduler"]["ownership_status"] == "standby"

            # Verify zero duplicate escalations created by leader vs standby
            with TestingSession() as db:
                assert db.scalar(select(func.count()).select_from(Escalation).where(Escalation.grievance_id == gid)) == 1
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
