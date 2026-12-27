"""AI/RAG/Duplicate/SLA microbenchmarks, DB pool saturation probes, and concurrency resilience verification."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import secrets
import sys
import tempfile
import threading
import time
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for _p in (str(PROJECT_ROOT), str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from benchmarks.local_harness import _seed_isolated_benchmark_db, build_benchmark_asgi_app
from benchmarks.runner import percentile


def _summarize_samples(samples_ms: list[float]) -> dict[str, float]:
    s = sorted(samples_ms)
    return {
        "count": len(s),
        "min_ms": round(s[0], 3) if s else 0.0,
        "p50_ms": percentile(s, 0.50),
        "p95_ms": percentile(s, 0.95),
        "p99_ms": percentile(s, 0.99),
        "max_ms": round(s[-1], 3) if s else 0.0,
        "mean_ms": round(sum(s) / len(s), 3) if s else 0.0,
    }


def run_ai_rag_and_db_microbenchmarks(
    *,
    rag_iterations: int = 20,
    sla_iterations: int = 40,
    dup_iterations: int = 20,
    concurrent_rag_workers: int = 8,
) -> dict[str, Any]:
    """Measure pure local AI/RAG/SLA/Duplicate compute times and DB pool behavior cleanly."""
    from app.agents.classification_agent import classify_grievance_category
    from app.core.config import Settings, settings as live_settings
    from app.core.security import ActorContext, create_access_token
    from app.db.models import (
        AuditEvent,
        CaseLink,
        Escalation,
        Grievance,
        Incident,
        SchedulerLease,
    )
    from app.services.cache_service import clear_master_cache, invalidate_master_cache
    from app.services.duplicate_service import detect_and_group_duplicates
    from app.services.grievance_service import (
        create_confirmed_grievance,
        link_grievances_to_incident,
        update_grievance_status,
    )
    from app.services.rag_service import clear_rag_cache, retrieve_historical_precedents
    from app.services.scheduler_lease_service import (
        acquire_or_refresh_scheduler_lease,
        release_scheduler_lease,
    )
    from app.services.sla_service import clear_sla_artifact_cache, predict_sla_breach, run_periodic_sla_sweep

    tmpdir = Path(tempfile.mkdtemp(prefix="mastermind_p7_micro_"))
    db_file = tmpdir / "micro.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    seed_meta = _seed_isolated_benchmark_db(db_url, grievance_count=30)

    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    app, engine, app_settings = build_benchmark_asgi_app(
        db_url=db_url,
        auth_secret="phase7-micro-secret-32chars-min!!",
        checkpoint_key_b64=key_b64,
        rate_limit_enabled=True,
        pool_size=3,
        max_overflow=2,
        pool_timeout=15.0,
    )
    SessionMaker = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    results: dict[str, Any] = {
        "environment": "local-isolated-sqlite-with-real-chromadb-and-sklearn",
        "external_gemini_calls_made": 0,
        "ai_and_rag": {},
        "database_and_pool": {},
        "concurrency_and_resilience": {},
    }

    try:
        # 1. RAG cold vs warm & concurrent local ChromaDB + TF-IDF/SVD benchmark
        clear_rag_cache()
        rag_cold_ms = 0.0
        rag_warm_samples: list[float] = []
        with SessionMaker() as db:
            t0 = time.perf_counter()
            cold_hits = retrieve_historical_precedents(
                query_text="drinking water pipe leakage urgent nanded",
                db=db,
                category_id="C003",
                top_k=3,
                redact_for_citizen=True,
                persist_directory=live_settings.chroma_persist_directory,
            )
            rag_cold_ms = round((time.perf_counter() - t0) * 1000.0, 3)

            for i in range(rag_iterations):
                t1 = time.perf_counter()
                retrieve_historical_precedents(
                    query_text=f"municipal water supply disruption ward {i % 5} nanded",
                    db=db,
                    category_id="C003",
                    top_k=3,
                    redact_for_citizen=(i % 2 == 0),
                    persist_directory=live_settings.chroma_persist_directory,
                )
                rag_warm_samples.append((time.perf_counter() - t1) * 1000.0)

        def _concurrent_rag_worker(idx: int) -> float:
            with SessionMaker() as db_c:
                t_c = time.perf_counter()
                retrieve_historical_precedents(
                    query_text=f"street light or road repair urgent request {idx}",
                    db=db_c,
                    top_k=3,
                    redact_for_citizen=True,
                    persist_directory=live_settings.chroma_persist_directory,
                )
                return (time.perf_counter() - t_c) * 1000.0

        with ThreadPoolExecutor(max_workers=concurrent_rag_workers) as pool:
            rag_conc_samples = list(pool.map(_concurrent_rag_worker, range(concurrent_rag_workers * 2)))

        results["ai_and_rag"]["rag_retrieval"] = {
            "cold_first_load_ms": rag_cold_ms,
            "cold_hits_returned": len(cold_hits),
            "warm_sequential": _summarize_samples(rag_warm_samples),
            "warm_concurrent": {
                "workers": concurrent_rag_workers,
                **_summarize_samples(rag_conc_samples),
            },
        }

        # 2. Local Scikit-Learn SLA prediction cold vs warm benchmark
        clear_sla_artifact_cache()
        sla_warm_samples: list[float] = []
        with SessionMaker() as db:
            sample_g = db.scalar(select(Grievance).limit(1))
            assert sample_g is not None
            t0 = time.perf_counter()
            first_pred = predict_sla_breach(db, grievance=sample_g, model_path=live_settings.sla_model_path)
            sla_cold_ms = round((time.perf_counter() - t0) * 1000.0, 3)

            for _ in range(sla_iterations):
                t1 = time.perf_counter()
                predict_sla_breach(db, grievance=sample_g, model_path=live_settings.sla_model_path)
                sla_warm_samples.append((time.perf_counter() - t1) * 1000.0)

        results["ai_and_rag"]["sla_ml_prediction"] = {
            "predicted_model": first_pred.predicted_model,
            "model_source": first_pred.model_source,
            "cold_load_and_predict_ms": sla_cold_ms,
            "warm_inference": _summarize_samples(sla_warm_samples),
        }

        # 3. Duplicate detection microbenchmark
        dup_samples: list[float] = []
        with SessionMaker() as db:
            sample_g = db.scalar(select(Grievance).where(Grievance.sensitive.is_(False)).limit(1))
            assert sample_g is not None
            for _ in range(dup_iterations):
                t1 = time.perf_counter()
                detect_and_group_duplicates(db, grievance=sample_g, commit_audit=False)
                dup_samples.append((time.perf_counter() - t1) * 1000.0)
        results["ai_and_rag"]["duplicate_detection"] = _summarize_samples(dup_samples)

        # 4. Deterministic classification node (local fallback vs mocked Gemini latency split)
        class_local_samples: list[float] = []
        with SessionMaker() as db:
            for _i in range(15):
                t1 = time.perf_counter()
                classify_grievance_category(
                    db=db,
                    original_text="Drinking water supply pipeline broken near Wazirabad Nanded",
                    normalised_text="Drinking water supply pipeline broken near Wazirabad Nanded",
                    grievance_description="Water pipe broken causing supply disruption",
                    issue_type="water_supply",
                    department_hint="D002",
                    detected_language="en",
                    app_settings=app_settings,
                    llm_client=None,
                )
                class_local_samples.append((time.perf_counter() - t1) * 1000.0)

        results["ai_and_rag"]["classification_local_compute"] = {
            **_summarize_samples(class_local_samples),
            "note": "Local deterministic DB-verified classification only; excludes external Gemini API RTT (which runs unmocked in production).",
        }

        # 5. DB query count & pagination vs legacy baseline comparison check
        sql_counter = {"n": 0, "durations_ms": []}

        def _on_before(conn, cursor, stmt, params, ctx, execmany):
            ctx._micro_t0 = time.perf_counter()

        def _on_after(conn, cursor, stmt, params, ctx, execmany):
            sql_counter["n"] += 1
            t0 = getattr(ctx, "_micro_t0", None)
            if t0 is not None:
                sql_counter["durations_ms"].append((time.perf_counter() - t0) * 1000.0)

        sup_tok = create_access_token(actor_type="SUPERVISOR", actor_id="sup_micro", auth_secret=app_settings.auth_secret_key)
        sup_hdr = {"Authorization": f"Bearer {sup_tok}"}
        event.listen(engine, "before_cursor_execute", _on_before)
        event.listen(engine, "after_cursor_execute", _on_after)
        try:
            clear_master_cache(reset_metrics=True)
            with TestClient(app) as client:
                sql_counter["n"] = 0
                sql_counter["durations_ms"].clear()
                client.get("/api/categories")
                cat_cold_q = sql_counter["n"]

                sql_counter["n"] = 0
                client.get("/api/categories")
                cat_warm_q = sql_counter["n"]

                sql_counter["n"] = 0
                dash_r = client.get("/api/dashboard/sla-risk?escalation_limit=15&incident_limit=10", headers=sup_hdr)
                dash_q = sql_counter["n"]
                sql_stats = _summarize_samples(sql_counter["durations_ms"])
        finally:
            event.remove(engine, "before_cursor_execute", _on_before)
            event.remove(engine, "after_cursor_execute", _on_after)

        results["database_and_pool"]["query_efficiency"] = {
            "categories_cold_queries": cat_cold_q,
            "categories_warm_queries": cat_warm_q,
            "sla_dashboard_paginated_queries": dash_q,
            "sla_dashboard_status": dash_r.status_code,
            "sample_sql_latency": sql_stats,
        }

        # 6. Intentional pool exhaustion / timeout resilience probe on tiny QueuePool(size=1, overflow=0, timeout=0.15s)
        tiny_engine = create_engine(
            db_url,
            poolclass=QueuePool,
            pool_size=1,
            max_overflow=0,
            pool_timeout=0.15,
            connect_args={"check_same_thread": False},
            future=True,
        )
        try:
            c1 = tiny_engine.connect()
            t0 = time.perf_counter()
            timed_out = False
            try:
                c2 = tiny_engine.connect()
                c2.close()
            except SQLAlchemyTimeoutError:
                timed_out = True
            timeout_elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            c1.close()
            # Pool recovers cleanly after connection returned
            with tiny_engine.connect() as c3:
                recovered = c3.exec_driver_sql("SELECT 1").scalar() == 1
            results["database_and_pool"]["pool_exhaustion_probe"] = {
                "pool_size": 1,
                "max_overflow": 0,
                "configured_timeout_ms": 150.0,
                "timeout_raised_cleanly": timed_out,
                "actual_timeout_ms": timeout_elapsed_ms,
                "recovered_after_checkin": recovered,
            }
        finally:
            tiny_engine.dispose()

        # 7. Concurrency & Resilience stress verification:
        #    a) Concurrent identical grievance creation with shared Idempotency-Key -> 1 row only
        cit_tok = create_access_token(
            actor_type="CITIZEN",
            actor_id="cit_conc",
            session_id="sess-conc-001",
            auth_secret=app_settings.auth_secret_key,
        )
        with TestClient(app) as client:
            barrier_g = threading.Barrier(8)

            def _submit_same_idem(_i: int) -> tuple[int, str | None]:
                barrier_g.wait(timeout=5)
                r = client.post(
                    "/api/grievances",
                    headers={"Authorization": f"Bearer {cit_tok}", "Idempotency-Key": "p7-conc-idem-001"},
                    json={
                        "citizen_session_id": "sess-conc-001",
                        "original_text": "Concurrent duplicate idempotency check pipe leak Wazirabad",
                        "normalised_text": "Concurrent duplicate idempotency check pipe leak Wazirabad",
                        "language": "en",
                        "category_id": "C003",
                        "broad_location_taluka": "Nanded",
                        "broad_location_locality": "Wazirabad",
                        "urgency": "high",
                        "confidence": 0.91,
                        "citizen_confirmed": True,
                    },
                )
                return r.status_code, (r.json().get("public_reference") if r.status_code == 201 else None)

            with ThreadPoolExecutor(max_workers=8) as pool:
                sub_results = list(pool.map(_submit_same_idem, range(8)))

        with SessionMaker() as db:
            idem_rows = db.scalar(
                select(func.count()).select_from(Grievance).where(Grievance.idempotency_key == "p7-conc-idem-001")
            )

        #    b) Concurrent status transitions + simultaneous SLA sweep -> zero duplicate escalations
        with SessionMaker() as db:
            target_g = db.scalar(
                select(Grievance).where(Grievance.idempotency_key == "p7-conc-idem-001")
            )
            assert target_g is not None
            target_id = target_g.grievance_id

        barrier_s = threading.Barrier(6)
        sweep_summaries: list[dict[str, Any]] = []
        sweep_lock = threading.Lock()

        def _concurrent_sweep(_i: int) -> None:
            barrier_s.wait(timeout=5)
            with SessionMaker() as db_s:
                summary = run_periodic_sla_sweep(db_s, model_path=live_settings.sla_model_path)
                with sweep_lock:
                    sweep_summaries.append(summary)

        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(_concurrent_sweep, range(6)))

        with SessionMaker() as db:
            esc_for_target = db.scalar(
                select(func.count()).select_from(Escalation).where(Escalation.grievance_id == target_id)
            )
            # Total distinct grievances vs duplicate escalation counts
            dup_esc_groups = db.execute(
                select(Escalation.grievance_id, func.count())
                .group_by(Escalation.grievance_id)
                .having(func.count() > 1)
            ).all()

        #    c) Distributed SchedulerLease election under 4 simultaneous workers
        lease_barrier = threading.Barrier(4)

        def _compete_lease(idx: int):
            lease_barrier.wait(timeout=5)
            with SessionMaker() as db_l:
                return acquire_or_refresh_scheduler_lease(
                    db_l,
                    lease_name="p7_concurrent_lease",
                    owner_id=f"p7-worker-{idx}",
                    lease_ttl_seconds=20.0,
                )

        with ThreadPoolExecutor(max_workers=4) as pool:
            lease_grants = list(pool.map(_compete_lease, range(4)))
        lease_outcomes = [g.acquired for g in lease_grants]
        for g in lease_grants:
            if g.acquired:
                with SessionMaker() as db_l:
                    release_scheduler_lease(
                        db_l,
                        lease_name="p7_concurrent_lease",
                        owner_id=g.owner_id,
                        fencing_token=g.fencing_token,
                    )

        #    d) Distributed rate limit enforcement (auth_login=20) & cache invalidation convergence
        with TestClient(app) as client:
            with SessionMaker() as inv_db:
                invalidate_master_cache(inv_db)
            ok_codes = []
            rl_codes = []
            for i in range(25):
                r_l = client.post(
                    "/api/auth/login",
                    json={"username": "nonexistent", "password": "bad", "role": "OFFICER", "department_id": "D002"},
                )
                if r_l.status_code == 429:
                    rl_codes.append(r_l.status_code)
                else:
                    ok_codes.append(r_l.status_code)

        results["concurrency_and_resilience"] = {
            "concurrent_idempotent_grievance_submits": {
                "threads": 8,
                "http_201_count": sum(1 for sc, _ in sub_results if sc == 201),
                "unique_public_references": len({ref for _, ref in sub_results if ref}),
                "db_rows_created": int(idem_rows or 0),
                "zero_duplicates": int(idem_rows or 0) == 1,
            },
            "simultaneous_sla_sweeps": {
                "threads": 6,
                "completed_sweeps": len(sweep_summaries),
                "target_escalation_count": int(esc_for_target or 0),
                "duplicate_grievance_escalations_found": len(dup_esc_groups),
                "zero_duplicate_escalations": len(dup_esc_groups) == 0,
            },
            "distributed_scheduler_lease": {
                "competing_instances": 4,
                "winners_count": sum(1 for x in lease_outcomes if x),
                "single_leader_guaranteed": sum(1 for x in lease_outcomes if x) == 1,
            },
            "distributed_rate_limit_burst": {
                "total_attempts": 25,
                "allowed_before_limit": len(ok_codes),
                "rejected_with_429": len(rl_codes),
                "enforced": len(rl_codes) >= 1,
            },
        }
        results["database_and_pool"]["final_checkedout_connections"] = int(engine.pool.checkedout())
    finally:
        engine.dispose()
        import shutil
        shutil.rmtree(tmpdir, ignore_errors=True)

    return results
