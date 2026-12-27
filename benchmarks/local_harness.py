"""Isolated local FastAPI/Uvicorn server harness with Alembic 0010 schema, seeded test data, and telemetry."""

from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
import httpx
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for _p in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _seed_isolated_benchmark_db(db_url: str, *, grievance_count: int = 36) -> dict[str, Any]:
    """Run real Alembic 0010 upgrade head and seed deterministic zero-PII benchmark data."""
    from app.core.config import DEFAULT_RAW_DIR, Settings, settings as live_settings
    from app.core.security import ActorContext, hash_password
    from app.db.models import CitizenAccount, Escalation, Grievance, HumanReview
    from app.services.grievance_service import create_confirmed_grievance, link_grievances_to_incident
    from app.services.sla_service import persist_sla_prediction_and_escalation, predict_sla_breach
    from import_data import import_data

    prev_db_url = live_settings.database_url
    prev_mig_url = live_settings.migration_database_url
    try:
        live_settings.database_url = db_url
        live_settings.migration_database_url = ""
        cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
        alembic_command.upgrade(cfg, "0010_caching_rate_limiting_indexes")
    finally:
        live_settings.database_url = prev_db_url
        live_settings.migration_database_url = prev_mig_url

    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)

    engine = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=3,
        max_overflow=2,
        connect_args={"check_same_thread": False},
        future=True,
    )
    SessionMaker = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    seed_meta: dict[str, Any] = {
        "citizen_email": "bench.citizen@nanded.example.in",
        "citizen_password": "BenchCitizen#2026",
        "citizen_session_id": "sess-bench-citizen-001",
        "officer_username": "bench_officer_d002",
        "officer_password": "BenchOfficer#2026",
        "supervisor_username": "bench_supervisor",
        "supervisor_password": "BenchSupervisor#2026",
        "reviewer_username": "bench_reviewer",
        "reviewer_password": "BenchReviewer#2026",
        "seed_grievance_refs": [],
        "seed_escalation_ids": [],
    }
    try:
        with SessionMaker() as db:
            # Dedicated verified benchmark citizen account (zero real PII)
            existing_cit = db.scalar(
                select(CitizenAccount).where(CitizenAccount.email == seed_meta["citizen_email"])
            )
            if existing_cit is None:
                db.add(
                    CitizenAccount(
                        account_id="acct-bench-001",
                        actor_id="cit-reg-bench001",
                        citizen_session_id=seed_meta["citizen_session_id"],
                        full_name="Benchmark Synthetic Citizen",
                        email=seed_meta["citizen_email"],
                        mobile_number="9000000001",
                        password_hash=hash_password(seed_meta["citizen_password"]),
                        preferred_language="en",
                        is_active=True,
                        is_verified=True,
                        verification_status="VERIFIED",
                        consent_accepted_at=datetime.now(timezone.utc),
                    )
                )
                db.commit()

            created_objs: list[Grievance] = []
            for idx in range(grievance_count):
                cat_id = "C003" if idx % 3 == 0 else ("C001" if idx % 3 == 1 else "C010")
                sess_id = seed_meta["citizen_session_id"] if idx < 8 else f"sess-bench-{idx:03d}"
                g = create_confirmed_grievance(
                    db,
                    actor=ActorContext(actor_type="AI_SYSTEM", actor_id="bench_seeder"),
                    citizen_session_id=sess_id,
                    original_text=f"Benchmark water pipeline and municipal service check #{idx} near Wazirabad Nanded",
                    normalised_text=f"Benchmark water pipeline and municipal service check #{idx} near Wazirabad Nanded",
                    language="en",
                    category_id=cat_id,
                    broad_location_taluka="Nanded",
                    broad_location_locality=f"Bench Ward {idx % 6}",
                    urgency="high" if idx % 3 == 0 else "medium",
                    confidence=0.92,
                    citizen_confirmed=True,
                    idempotency_key=f"bench-seed-{idx:04d}",
                )
                g.due_at = datetime.now(timezone.utc) + timedelta(hours=3 if idx % 2 == 0 else 48)
                db.commit()
                db.refresh(g)
                pred = predict_sla_breach(db, grievance=g)
                if idx % 2 == 0:
                    pred.escalation_triggered = True
                _pred_row, esc_row = persist_sla_prediction_and_escalation(
                    db, grievance=g, prediction=pred, commit_audit=True
                )
                created_objs.append(g)
                seed_meta["seed_grievance_refs"].append(g.public_reference)
                if esc_row is not None:
                    seed_meta["seed_escalation_ids"].append(esc_row.escalation_id)

            # Create 2 incident clusters for dashboard/duplicate visibility
            if len(created_objs) >= 6:
                link_grievances_to_incident(
                    db,
                    primary_id_or_ref=created_objs[0].grievance_id,
                    duplicate_id_or_ref=created_objs[3].grievance_id,
                    similarity_score=0.89,
                    explanation="Benchmark seeded water supply incident cluster",
                    actor=ActorContext(actor_type="AI_SYSTEM", actor_id="bench_seeder"),
                )
    finally:
        engine.dispose()

    return seed_meta


def build_benchmark_asgi_app(
    *,
    db_url: str,
    auth_secret: str,
    checkpoint_key_b64: str,
    rate_limit_enabled: bool = False,
    pool_size: int = 3,
    max_overflow: int = 2,
    pool_timeout: float = 15.0,
    officer_password: str = "BenchOfficer#2026",
    supervisor_password: str = "BenchSupervisor#2026",
    reviewer_password: str = "BenchReviewer#2026",
):
    """Build an isolated FastAPI app wired to temporary benchmark SQLite + SQL/pool instrumentation."""
    from fastapi import FastAPI
    from app.api.intake_routes import (
        get_checkpoint_manager,
        get_intake_llm_client,
        get_intake_settings,
        get_langsmith_trace_manager,
    )
    from app.core.config import Settings
    from app.db.checkpointer import build_checkpoint_serializer
    from app.db.session import get_db
    from app.main import create_application
    from app.services.langsmith_service import LangSmithTraceManager

    app_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=db_url,
        auth_secret_key=auth_secret,
        checkpoint_encryption_key=checkpoint_key_b64,
        gemini_api_key="",  # Ensures mocked/deterministic local intake with zero external Gemini traffic
        langchain_tracing_v2=False,
        sla_sweep_enabled=False,  # Sweeps tested explicitly by scenarios & concurrency harness
        rate_limit_enabled=rate_limit_enabled,
        rate_limit_backend="database",
        db_pool_size=pool_size,
        db_max_overflow=max_overflow,
        db_pool_timeout_seconds=pool_timeout,
        officer_login_password=officer_password,
        supervisor_login_password=supervisor_password,
        human_reviewer_login_password=reviewer_password,
        master_cache_enabled=True,
        master_cache_ttl_seconds=300.0,
        master_cache_sync_interval_seconds=5.0,
    )
    engine = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=pool_timeout,
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _configure_sqlite_wal(dbapi_conn, _record):
        cur = dbapi_conn.cursor()
        try:
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA journal_mode=WAL")
            cur.execute("PRAGMA busy_timeout=5000")
        finally:
            cur.close()

    sql_samples_ms: list[float] = []
    sql_lock = threading.Lock()
    pool_stats = {"checkouts": 0, "checkins": 0, "connects": 0}

    @event.listens_for(engine, "before_cursor_execute")
    def _before_exec(conn, cursor, statement, parameters, context, executemany):
        context._bench_t0 = time.perf_counter()

    @event.listens_for(engine, "after_cursor_execute")
    def _after_exec(conn, cursor, statement, parameters, context, executemany):
        t0 = getattr(context, "_bench_t0", None)
        if t0 is not None:
            dt_ms = (time.perf_counter() - t0) * 1000.0
            with sql_lock:
                sql_samples_ms.append(dt_ms)

    @event.listens_for(engine, "checkout")
    def _on_checkout(_dbapi_conn, _conn_record, _conn_proxy):
        with sql_lock:
            pool_stats["checkouts"] += 1

    @event.listens_for(engine, "checkin")
    def _on_checkin(_dbapi_conn, _conn_record):
        with sql_lock:
            pool_stats["checkins"] += 1

    @event.listens_for(engine, "connect")
    def _on_connect(_dbapi_conn, _conn_record):
        with sql_lock:
            pool_stats["connects"] += 1

    SessionMaker = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    class _BenchCheckpointer:
        def __init__(self) -> None:
            self._saver = InMemorySaver(
                serde=build_checkpoint_serializer(app_settings, require_encryption=True)
            )

        def get_checkpointer(self):
            return self._saver

        def shutdown(self) -> None:
            return None

    app: FastAPI = create_application(app_settings, db_engine=engine)
    mgr = _BenchCheckpointer()
    app.state.settings = app_settings
    app.state.db_engine = engine
    app.state.checkpoint_manager = mgr
    app.state.langsmith_manager = LangSmithTraceManager(app_settings=app_settings)

    def _override_db():
        s = SessionMaker()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_checkpoint_manager] = lambda: mgr
    app.dependency_overrides[get_intake_settings] = lambda: app_settings
    app.dependency_overrides[get_intake_llm_client] = lambda: None
    app.dependency_overrides[get_langsmith_trace_manager] = lambda: LangSmithTraceManager(app_settings=app_settings)

    @app.get("/__bench/metrics", include_in_schema=False)
    def _bench_metrics() -> dict[str, Any]:
        with sql_lock:
            samples = list(sql_samples_ms)
            p_copy = dict(pool_stats)
        samples_sorted = sorted(samples)
        n = len(samples_sorted)

        def _pct(q: float) -> float:
            if not n:
                return 0.0
            idx = min(n - 1, max(0, int(round((n - 1) * q))))
            return round(samples_sorted[idx], 3)

        pool = engine.pool
        return {
            "pid": os.getpid(),
            "sql": {
                "count": n,
                "p50_ms": _pct(0.50),
                "p95_ms": _pct(0.95),
                "p99_ms": _pct(0.99),
                "max_ms": round(samples_sorted[-1], 3) if n else 0.0,
            },
            "pool": {
                "size": int(pool.size()) if hasattr(pool, "size") else 0,
                "checkedout": int(pool.checkedout()) if hasattr(pool, "checkedout") else 0,
                "checkedin": int(pool.checkedin()) if hasattr(pool, "checkedin") else 0,
                "overflow": int(pool.overflow()) if hasattr(pool, "overflow") else 0,
                **p_copy,
            },
            "perf_metrics": getattr(app.state, "perf_metrics", {}),
        }

    return app, engine, app_settings


def create_uvicorn_bench_app():
    """Factory entry point invoked inside an isolated benchmark Uvicorn worker subprocess."""
    db_url = os.environ["BENCH_DB_URL"]
    auth_secret = os.environ["BENCH_AUTH_SECRET"]
    key_b64 = os.environ["BENCH_CHECKPOINT_KEY"]
    rl_enabled = os.environ.get("BENCH_RATE_LIMIT_ENABLED", "0") == "1"
    pool_size = int(os.environ.get("BENCH_POOL_SIZE", "3"))
    max_overflow = int(os.environ.get("BENCH_MAX_OVERFLOW", "2"))
    app, _engine, _settings = build_benchmark_asgi_app(
        db_url=db_url,
        auth_secret=auth_secret,
        checkpoint_key_b64=key_b64,
        rate_limit_enabled=rl_enabled,
        pool_size=pool_size,
        max_overflow=max_overflow,
    )
    return app


@dataclass
class LocalBenchmarkServer:
    """Context-managed isolated local Uvicorn server backed by a temp migrated SQLite DB."""

    rate_limit_enabled: bool = False
    workers: int = 1
    pool_size: int = 3
    max_overflow: int = 2
    grievance_count: int = 36

    def __post_init__(self) -> None:
        self._tmpdir: Path | None = None
        self._proc: subprocess.Popen[str] | None = None
        self.base_url: str = ""
        self.seed_meta: dict[str, Any] = {}
        self.server_pid: int | None = None

    def __enter__(self) -> "LocalBenchmarkServer":
        self._tmpdir = Path(tempfile.mkdtemp(prefix="mastermind_p7_"))
        db_file = self._tmpdir / "phase7_bench.db"
        db_url = f"sqlite:///{db_file.as_posix()}"
        self.seed_meta = _seed_isolated_benchmark_db(db_url, grievance_count=self.grievance_count)

        port = find_free_port()
        self.base_url = f"http://127.0.0.1:{port}"
        auth_secret = "phase7-isolated-benchmark-secret-key-32bytes!"
        key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")

        env = os.environ.copy()
        env["PYTHONPATH"] = os.pathsep.join([str(PROJECT_ROOT), str(BACKEND_DIR), env.get("PYTHONPATH", "")])
        env["BENCH_DB_URL"] = db_url
        env["BENCH_AUTH_SECRET"] = auth_secret
        env["BENCH_CHECKPOINT_KEY"] = key_b64
        env["BENCH_RATE_LIMIT_ENABLED"] = "1" if self.rate_limit_enabled else "0"
        env["BENCH_POOL_SIZE"] = str(self.pool_size)
        env["BENCH_MAX_OVERFLOW"] = str(self.max_overflow)

        cmd = [
            sys.executable,
            "-m",
            "uvicorn",
            "benchmarks.local_harness:create_uvicorn_bench_app",
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--workers",
            str(max(1, int(self.workers))),
            "--log-level",
            "warning",
        ]
        self._log_file = open(self._tmpdir / "uvicorn.log", "w", encoding="utf-8")
        self._proc = subprocess.Popen(
            cmd,
            cwd=str(PROJECT_ROOT),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=self._log_file,
            text=True,
        )
        self.server_pid = self._proc.pid

        deadline = time.monotonic() + 25.0
        with httpx.Client(timeout=2.0) as client:
            while time.monotonic() < deadline:
                if self._proc.poll() is not None:
                    self._log_file.flush()
                    stderr_out = (self._tmpdir / "uvicorn.log").read_text(encoding="utf-8", errors="replace")
                    raise RuntimeError(f"Benchmark server exited early ({self._proc.returncode}): {stderr_out}")
                try:
                    resp = client.get(f"{self.base_url}/api/health/ready")
                    if resp.status_code == 200:
                        return self
                except Exception:
                    pass
                time.sleep(0.15)
        raise TimeoutError("Timed out waiting for isolated benchmark Uvicorn server readiness.")

    def __exit__(self, exc_type, exc, tb) -> None:
        if self._proc is not None:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=8)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
        if getattr(self, "_log_file", None) is not None:
            try:
                self._log_file.close()
            except Exception:
                pass
        if self._tmpdir is not None:
            shutil.rmtree(self._tmpdir, ignore_errors=True)
