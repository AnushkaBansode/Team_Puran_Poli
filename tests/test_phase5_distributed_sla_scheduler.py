from __future__ import annotations

import asyncio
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
from sqlalchemy import create_engine, func, inspect, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for path_str in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if path_str not in sys.path:
        sys.path.insert(0, path_str)

from app.api.intake_routes import (  # noqa: E402
    get_checkpoint_manager,
    get_intake_llm_client,
    get_intake_settings,
    get_langsmith_trace_manager,
)
from app.core.config import DEFAULT_RAW_DIR, Settings, settings as live_settings  # noqa: E402
from app.core.security import ActorContext  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.checkpointer import build_checkpoint_serializer  # noqa: E402
from app.db.models import AuditEvent, Escalation, Grievance, Notification, SchedulerLease, SlaPrediction  # noqa: E402
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.concurrency_service import active_process_lock_count  # noqa: E402
from app.services.grievance_service import create_confirmed_grievance  # noqa: E402
from app.services.langsmith_service import LangSmithTraceManager  # noqa: E402
from app.services.scheduler_lease_service import (  # noqa: E402
    SchedulerLeaseFence,
    SchedulerLeaseHeartbeat,
    SchedulerLeaseLostError,
    acquire_or_refresh_scheduler_lease,
    assert_scheduler_lease_valid,
    finalize_scheduler_lease_execution,
    read_scheduler_lease_snapshot,
    release_scheduler_lease,
    renew_scheduler_lease,
)
from app.services.sla_service import SlaSweepScheduler, run_periodic_sla_sweep  # noqa: E402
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


@pytest.fixture()
def phase5_env(tmp_path: Path):
    db_file = tmp_path / "phase5_scheduler.db"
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
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    test_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        gemini_api_key="",
        auth_secret_key="phase5-scheduler-secret",
        checkpoint_encryption_key=key_b64,
        langchain_tracing_v2=False,
        sla_sweep_enabled=False,
        sla_sweep_interval_seconds=0.05,
        sla_sweep_batch_size=2,
        sla_scheduler_lease_name="sla_periodic_sweep",
        sla_scheduler_lease_ttl_seconds=0.4,
        sla_scheduler_lease_renew_interval_seconds=0.1,
        rate_limit_enabled=False,
    )
    try:
        yield engine, TestingSession, test_settings, key_b64
    finally:
        engine.dispose()


def _seed_urgent_grievance(TestingSession, *, suffix: str, due_in_hours: float = 2.0) -> tuple[str, str]:
    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id=f"cit-p5-{suffix}",
            original_text=f"Critical drain collapse near Vazirabad road #{suffix}.",
            normalised_text=f"Critical drain collapse near Vazirabad road #{suffix}.",
            language="en",
            category_id="C001",
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency="high",
            confidence=0.92,
            citizen_confirmed=True,
            idempotency_key=f"p5-idem-{suffix}",
        )
        g.due_at = datetime.now(timezone.utc) + timedelta(hours=due_in_hours)
        db.commit()
        db.refresh(g)
        return g.grievance_id, g.public_reference


def test_alembic_migration_0009_upgrade_and_downgrade(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Migration 0009 applies cleanly on top of 0008 and downgrades without touching existing data."""
    mig_path = BACKEND_DIR / "alembic" / "versions" / "0009_distributed_sla_scheduler.py"
    spec = importlib.util.spec_from_file_location("mig_0009", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "0009_distributed_sla_scheduler"
    assert mod.down_revision == "0008_grievance_review_concurrency"

    db_file = tmp_path / "alembic_p5.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr(live_settings, "database_url", db_url)
    monkeypatch.setattr(live_settings, "migration_database_url", "")
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    command.upgrade(cfg, "0008_grievance_review_concurrency")
    engine = create_engine(db_url, future=True)
    try:
        assert "scheduler_leases" not in inspect(engine).get_table_names()

        command.upgrade(cfg, "0009_distributed_sla_scheduler")
        insp = inspect(engine)
        assert "scheduler_leases" in insp.get_table_names()
        cols = {c["name"] for c in insp.get_columns("scheduler_leases")}
        assert {
            "lease_name",
            "owner_id",
            "fencing_token",
            "lease_acquired_at",
            "lease_expires_at",
            "last_heartbeat_at",
            "execution_status",
            "last_completed_at",
            "last_failed_at",
            "last_duration_ms",
            "last_processed_count",
            "last_error_summary",
        }.issubset(cols)
        idx_names = {idx["name"] for idx in insp.get_indexes("scheduler_leases")}
        assert {"ix_scheduler_leases_expires_at", "ix_scheduler_leases_owner_token"}.issubset(idx_names)

        command.downgrade(cfg, "0008_grievance_review_concurrency")
        assert "scheduler_leases" not in inspect(engine).get_table_names()
    finally:
        engine.dispose()


def test_atomic_lease_competition_renewal_expiry_takeover_and_fencing(phase5_env):
    """Tests 1-6: Atomic acquisition competition, conditional renewal, expiry takeover, & stale fencing."""
    engine, TestingSession, test_settings, _key = phase5_env
    t0 = datetime.now(timezone.utc)
    barrier = threading.Barrier(2)

    def _compete(idx: int):
        owner = f"worker-{idx}"
        with TestingSession() as db:
            barrier.wait(timeout=5)
            return acquire_or_refresh_scheduler_lease(
                db,
                lease_name=test_settings.sla_scheduler_lease_name,
                owner_id=owner,
                lease_ttl_seconds=10.0,
                now=t0,
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        grants = list(pool.map(_compete, range(2)))

    winners = [g for g in grants if g.acquired]
    losers = [g for g in grants if not g.acquired]
    assert len(winners) == 1 and len(losers) == 1
    win = winners[0]
    lose = losers[0]
    assert win.fencing_token == 1
    assert lose.current_owner_id == win.owner_id

    # Conditional renewal succeeds ONLY for active (owner_id, fencing_token) before expiry
    with TestingSession() as db:
        extended = renew_scheduler_lease(
            db,
            lease_name=win.lease_name,
            owner_id=win.owner_id,
            fencing_token=1,
            lease_ttl_seconds=15.0,
            now=t0 + timedelta(seconds=2),
        )
        assert extended is not None and extended > t0 + timedelta(seconds=15)

        # Wrong owner or wrong fencing_token fails atomically
        assert (
            renew_scheduler_lease(
                db,
                lease_name=win.lease_name,
                owner_id=lose.owner_id,
                fencing_token=1,
                lease_ttl_seconds=15.0,
                now=t0 + timedelta(seconds=3),
            )
            is None
        )
        assert (
            renew_scheduler_lease(
                db,
                lease_name=win.lease_name,
                owner_id=win.owner_id,
                fencing_token=99,
                lease_ttl_seconds=15.0,
                now=t0 + timedelta(seconds=3),
            )
            is None
        )

    # Expired lease takeover bumps fencing_token -> 2, and rejects stale token=1 mutations
    t_expired = t0 + timedelta(seconds=20)
    with TestingSession() as db:
        assert (
            renew_scheduler_lease(
                db,
                lease_name=win.lease_name,
                owner_id=win.owner_id,
                fencing_token=1,
                lease_ttl_seconds=15.0,
                now=t_expired,
            )
            is None
        )
        takeover = acquire_or_refresh_scheduler_lease(
            db,
            lease_name=win.lease_name,
            owner_id=lose.owner_id,
            lease_ttl_seconds=10.0,
            now=t_expired,
        )
        assert takeover.acquired is True
        assert takeover.owner_id == lose.owner_id
        assert takeover.fencing_token == 2

        # Stale worker cannot finalize over newer owner's state or release newer owner's lease
        assert (
            finalize_scheduler_lease_execution(
                db,
                lease_name=win.lease_name,
                owner_id=win.owner_id,
                fencing_token=1,
                success=False,
                error_summary="stale_worker_error",
                now=t_expired + timedelta(seconds=1),
            )
            is False
        )
        assert (
            release_scheduler_lease(
                db,
                lease_name=win.lease_name,
                owner_id=win.owner_id,
                fencing_token=1,
                now=t_expired + timedelta(seconds=1),
            )
            is False
        )

        # New owner state remained intact (still RUNNING under lose.owner_id, token=2)
        snap = read_scheduler_lease_snapshot(
            db,
            lease_name=win.lease_name,
            local_owner_id=lose.owner_id,
            now=t_expired + timedelta(seconds=1),
        )
        assert snap is not None
        assert snap["is_leader"] is True
        assert snap["fencing_token"] == 2
        assert snap["last_error_summary"] is None

        # Fenced transaction assertion rejects stale token=1 cleanly
        stale_fence = SchedulerLeaseFence(
            lease_name=win.lease_name,
            owner_id=win.owner_id,
            fencing_token=1,
        )
        with pytest.raises(SchedulerLeaseLostError):
            assert_scheduler_lease_valid(db, fence=stale_fence, now=t_expired + timedelta(seconds=1))
        db.rollback()

    assert engine.pool.checkedout() == 0
    assert active_process_lock_count() == 0


def test_stale_worker_aborts_sweep_before_fenced_commit(phase5_env, monkeypatch):
    """Verify a stale sweep instance aborts cleanly if ownership is superseded mid-sweep."""
    engine, TestingSession, test_settings, _key = phase5_env
    g1_id, _ = _seed_urgent_grievance(TestingSession, suffix="fence-1")
    g2_id, _ = _seed_urgent_grievance(TestingSession, suffix="fence-2")

    with TestingSession() as db:
        g1 = acquire_or_refresh_scheduler_lease(
            db,
            lease_name=test_settings.sla_scheduler_lease_name,
            owner_id="stale-worker",
            lease_ttl_seconds=0.15,
        )
        assert g1.acquired and g1.fencing_token == 1

    # Wait past short TTL and let worker-2 take over fencing_token=2
    time.sleep(0.2)
    with TestingSession() as db:
        g2 = acquire_or_refresh_scheduler_lease(
            db,
            lease_name=test_settings.sla_scheduler_lease_name,
            owner_id="active-worker",
            lease_ttl_seconds=30.0,
        )
        assert g2.acquired and g2.fencing_token == 2

    # Stale worker attempts run_periodic_sla_sweep with token=1 fence -> aborts with zero committed mutations
    fence_stale = SchedulerLeaseFence(
        lease_name=test_settings.sla_scheduler_lease_name,
        owner_id="stale-worker",
        fencing_token=1,
    )
    with TestingSession() as db:
        with pytest.raises(SchedulerLeaseLostError):
            run_periodic_sla_sweep(
                db,
                model_path=test_settings.sla_model_path,
                batch_size=1,
                lease_fence=fence_stale,
            )

    with TestingSession() as db:
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id.in_([g1_id, g2_id]))) == 0
        assert db.scalar(select(func.count(Escalation.escalation_id)).where(Escalation.grievance_id.in_([g1_id, g2_id]))) == 0

    assert engine.pool.checkedout() == 0


def test_heartbeat_handles_transient_db_blip_and_detects_expiry_takeover(phase5_env):
    """Test 8: Transient DB error recovers cleanly; sustained loss / external takeover sets lease_lost_event."""
    engine, TestingSession, test_settings, _key = phase5_env

    # Part A: Single transient DB exception before expiry keeps heartbeat alive and renews on next beat
    with TestingSession() as db:
        grant = acquire_or_refresh_scheduler_lease(
            db,
            lease_name=test_settings.sla_scheduler_lease_name,
            owner_id="hb-resilient",
            lease_ttl_seconds=0.5,
        )
        assert grant.acquired

    calls = {"n": 0}

    def _blip_once_factory():
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("transient connection reset")
        return TestingSession()

    with SchedulerLeaseHeartbeat(
        _blip_once_factory,
        lease_name=grant.lease_name,
        owner_id=grant.owner_id,
        fencing_token=grant.fencing_token,
        lease_ttl_seconds=0.5,
        renew_interval_seconds=0.05,
        initial_expires_at=grant.lease_expires_at,
    ) as hb:
        time.sleep(0.22)
        assert calls["n"] >= 2
        assert hb.lease_lost_event.is_set() is False

    # Part B: External takeover immediately causes heartbeat to mark lease_lost_event
    with TestingSession() as db:
        # Force expire and claim by peer
        row = db.get(SchedulerLease, grant.lease_name)
        assert row is not None
        row.lease_expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
        peer = acquire_or_refresh_scheduler_lease(
            db,
            lease_name=grant.lease_name,
            owner_id="hb-peer",
            lease_ttl_seconds=10.0,
        )
        assert peer.acquired and peer.fencing_token == grant.fencing_token + 1

    with SchedulerLeaseHeartbeat(
        TestingSession,
        lease_name=grant.lease_name,
        owner_id=grant.owner_id,
        fencing_token=grant.fencing_token,
        lease_ttl_seconds=0.5,
        renew_interval_seconds=0.03,
    ) as hb_lost:
        assert hb_lost.lease_lost_event.wait(timeout=1.5) is True

    assert engine.pool.checkedout() == 0
    assert active_process_lock_count() == 0


def test_multi_scheduler_crash_recovery_graceful_shutdown_partial_failures_and_readiness(phase5_env, monkeypatch):
    """Tests 7, 9, 10, 11, 12, 14 + Readiness: Multi-instance leadership, bounded sweep, crash & shutdown recovery."""
    engine, TestingSession, test_settings, key_b64 = phase5_env

    # Seed 5 open tickets -> exercises bounded batching (batch_size=2 -> 3 batches) + single escalations
    seeded = [_seed_urgent_grievance(TestingSession, suffix=f"multi-{i}") for i in range(5)]

    # Concurrent sweep attempts from two schedulers -> strictly 1 leader runs, standby skips cleanly
    # Use a 15s TTL on s_a/s_b initial competition so TestClient lifespan initialization never outruns the lease,
    # while crash-recovery below exercises short 0.4s TTL expiry explicitly.
    long_ttl_settings = test_settings.model_copy(update={"sla_scheduler_lease_ttl_seconds": 15.0})
    s_a = SlaSweepScheduler(session_factory=TestingSession, app_settings=long_ttl_settings, owner_id="instance-a")
    s_b = SlaSweepScheduler(session_factory=TestingSession, app_settings=long_ttl_settings, owner_id="instance-b")
    b_run = threading.Barrier(2)

    def _run_concurrent(sched: SlaSweepScheduler):
        b_run.wait(timeout=5)
        return sched.run_once_sync()

    with ThreadPoolExecutor(max_workers=2) as pool:
        res_a, res_b = list(pool.map(_run_concurrent, [s_a, s_b]))

    leader_sched, standby_sched = (s_a, s_b) if s_a.is_leader else (s_b, s_a)
    assert leader_sched.is_leader is True and leader_sched.run_count == 1
    assert standby_sched.is_leader is False and standby_sched.run_count == 0
    assert standby_sched.skipped_not_leader_count == 1
    assert res_a.get("skipped_not_leader") != res_b.get("skipped_not_leader")

    # Zero duplicate escalations or notifications across all 5 grievances
    with TestingSession() as db:
        for gid, _ref in seeded:
            assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == gid)) == 1
            assert db.scalar(select(func.count(Escalation.escalation_id)).where(Escalation.grievance_id == gid)) == 1
            notifs = list(db.scalars(select(Notification).where(Notification.grievance_id == gid)).all())
            assert len([n for n in notifs if "SLA_ESCALATED | TO:SUPERVISOR" in n.payload_redacted]) == 1

    # Readiness check: Standby app remains 200 OK ready with accurate ownership_status="standby" & non-secret payload
    standby_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        gemini_api_key="",
        auth_secret_key="phase5-ready-secret",
        checkpoint_encryption_key=key_b64,
        langchain_tracing_v2=False,
        sla_sweep_enabled=True,
        sla_sweep_interval_seconds=60.0,
        rate_limit_enabled=False,
    )
    standby_app = create_application(standby_settings, db_engine=engine)
    mgr = _IsolatedCheckpointerManager(key_b64)
    standby_app.dependency_overrides[get_checkpoint_manager] = lambda: mgr
    standby_app.dependency_overrides[get_intake_settings] = lambda: standby_settings
    standby_app.dependency_overrides[get_intake_llm_client] = lambda: None
    standby_app.dependency_overrides[get_langsmith_trace_manager] = lambda: LangSmithTraceManager(
        app_settings=standby_settings
    )
    standby_app.state.checkpoint_manager = mgr
    standby_app.state.sla_scheduler = standby_sched

    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    standby_app.dependency_overrides[get_db] = _override_db
    with TestClient(standby_app) as client:
        r_ready = client.get("/api/health/ready")
        assert r_ready.status_code == 200
        body = r_ready.json()
        assert body["status"] == "ready"
        sched_chk = body["checks"]["sla_scheduler"]
        assert sched_chk["enabled"] is True
        assert sched_chk["ownership_status"] == "standby"
        assert sched_chk["is_leader"] is False
        assert sched_chk["has_valid_lease"] is True
        assert sched_chk["fencing_token"] == 1
        assert sched_chk["last_processed_count"] == 5
        assert "owner_id" not in sched_chk
    standby_app.dependency_overrides.clear()

    # Graceful shutdown of leader releases lease immediately so standby takes over cleanly with short 0.4s TTL
    asyncio.run(leader_sched.stop())
    assert leader_sched.is_leader is False
    standby_sched._lease_ttl = float(test_settings.sla_scheduler_lease_ttl_seconds)
    standby_takeover = standby_sched.run_once_sync()
    assert standby_takeover.get("skipped_not_leader") is not True
    assert standby_sched.is_leader is True and standby_sched.run_count == 1
    assert standby_sched.current_fencing_token == 2

    # Simulated crash recovery: standby_sched vanishes WITHOUT calling stop(); wait > 0.4s TTL -> third worker recovers!
    time.sleep(0.5)
    s_c = SlaSweepScheduler(session_factory=TestingSession, app_settings=test_settings, owner_id="instance-c")

    # Also test partial sweep failure isolation (1st ticket raises, remaining 4 still succeed)
    import app.services.sla_service as sla_mod

    orig_predict = sla_mod.predict_sla_breach
    failed_once = False

    def _flaky_predict(db, *, grievance, model_path=None):
        nonlocal failed_once
        if not failed_once:
            failed_once = True
            raise RuntimeError("transient inference blip on single ticket")
        return orig_predict(db, grievance=grievance, model_path=model_path)

    monkeypatch.setattr(sla_mod, "predict_sla_breach", _flaky_predict)
    summary_c = s_c.run_once_sync()
    monkeypatch.setattr(sla_mod, "predict_sla_breach", orig_predict)

    assert s_c.is_leader is True
    assert s_c.current_fencing_token == 3
    assert summary_c["scanned_count"] == 5
    assert summary_c["errors_count"] == 1
    assert summary_c["escalated_count"] == 4

    asyncio.run(s_c.stop())
    assert engine.pool.checkedout() == 0
    assert active_process_lock_count() == 0


def test_postgresql_distributed_scheduler_lease_and_fencing():
    """Test 13: Independent PostgreSQL connections verify atomic lease competition & fencing when migration 0009 exists."""
    if not live_settings.is_postgres_configured():
        pytest.skip("PostgreSQL is not configured.")

    engine_a = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    engine_b = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    lease_name = f"pg_test_sched_{secrets.token_hex(6)}"
    try:
        try:
            insp = inspect(engine_a)
            tables = set(insp.get_table_names())
        except Exception as exc:
            pytest.skip(f"PostgreSQL unreachable in current environment: {type(exc).__name__}")
        if "scheduler_leases" not in tables:
            pytest.skip("Migration 0009 (scheduler_leases) has not been applied to live PostgreSQL yet.")

        SessionA = sessionmaker(bind=engine_a, autoflush=False, autocommit=False, future=True)
        SessionB = sessionmaker(bind=engine_b, autoflush=False, autocommit=False, future=True)
        try:
            barrier = threading.Barrier(2)

            def _pg_compete(idx: int):
                Maker = SessionA if idx == 0 else SessionB
                with Maker() as db:
                    barrier.wait(timeout=5)
                    return acquire_or_refresh_scheduler_lease(
                        db,
                        lease_name=lease_name,
                        owner_id=f"pg-worker-{idx}",
                        lease_ttl_seconds=10.0,
                    )

            with ThreadPoolExecutor(max_workers=2) as pool:
                grants = list(pool.map(_pg_compete, range(2)))

            winners = [g for g in grants if g.acquired]
            losers = [g for g in grants if not g.acquired]
            assert len(winners) == 1 and len(losers) == 1
            assert winners[0].fencing_token == 1

            with SessionB() as db_b:
                assert (
                    renew_scheduler_lease(
                        db_b,
                        lease_name=lease_name,
                        owner_id=losers[0].owner_id,
                        fencing_token=1,
                        lease_ttl_seconds=10.0,
                    )
                    is None
                )
        finally:
            with SessionA() as db_clean:
                db_clean.query(SchedulerLease).filter(SchedulerLease.lease_name == lease_name).delete(
                    synchronize_session=False
                )
                db_clean.commit()
    finally:
        engine_a.dispose()
        engine_b.dispose()
