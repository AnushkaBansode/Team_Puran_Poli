from __future__ import annotations

import base64
import csv
import json
from pathlib import Path
import secrets
import sys

import httpx
import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
for _p in (str(PROJECT_ROOT), str(BACKEND_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from benchmarks.ai_rag_db_bench import run_ai_rag_and_db_microbenchmarks  # noqa: E402
from benchmarks.config import (  # noqa: E402
    DEFAULT_PROFILES,
    BenchmarkConfig,
    LoadProfile,
    PerformanceTargets,
    ScenarioWeights,
    is_safe_benchmark_target,
)
from benchmarks.local_harness import (  # noqa: E402
    _seed_isolated_benchmark_db,
    build_benchmark_asgi_app,
)
from benchmarks.report import (  # noqa: E402
    collect_environment_metadata,
    render_ascii_latency_chart,
    write_benchmark_reports,
)
from benchmarks.runner import run_benchmark_profiles_sync  # noqa: E402


def test_benchmark_safety_guards_block_supabase_and_unapproved_remote():
    ok_none, _ = is_safe_benchmark_target(None)
    assert ok_none is True

    ok_local, _ = is_safe_benchmark_target("http://127.0.0.1:8000")
    assert ok_local is True

    ok_supa, msg_supa = is_safe_benchmark_target(
        "https://aws-1-ap-south-1.pooler.supabase.com:5432",
        allow_remote_load=True,
    )
    assert ok_supa is False and "supabase" in msg_supa.lower()

    ok_remote_blocked, msg_rem = is_safe_benchmark_target("https://staging.example.gov.in")
    assert ok_remote_blocked is False and "allow-remote-load" in msg_rem.lower()

    ok_remote_approved, _ = is_safe_benchmark_target(
        "https://staging.example.gov.in",
        allow_remote_load=True,
    )
    assert ok_remote_approved is True


def test_reusable_load_runner_smoke_profile_and_report_artifacts(tmp_path: Path):
    db_file = tmp_path / "p7_smoke.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    seed_meta = _seed_isolated_benchmark_db(db_url, grievance_count=12)
    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")

    app, engine, _settings = build_benchmark_asgi_app(
        db_url=db_url,
        auth_secret="phase7-test-secret-32chars-min!!",
        checkpoint_key_b64=key_b64,
        rate_limit_enabled=False,
        pool_size=3,
        max_overflow=2,
    )
    try:
        transport = httpx.ASGITransport(app=app)
        cfg = BenchmarkConfig(
            profiles=["baseline"],
            rate_limit_enabled=False,
            weights=ScenarioWeights(),
        )
        results = run_benchmark_profiles_sync(
            base_url="http://testserver",
            seed_meta=seed_meta,
            profile_names=["baseline"],
            config=cfg,
            transport=transport,
            custom_overrides={"baseline": {"virtual_users": 3, "duration_seconds": 1.6, "ramp_up_seconds": 0.2}},
        )
        assert len(results) == 1
        res = results[0]
        assert res.total_requests >= 10
        assert res.server_5xx == 0
        assert res.transport_errors == 0
        assert res.successful_2xx == res.total_requests
        assert res.overall_rps > 0
        assert res.latency_ms["p50"] <= res.latency_ms["p95"] <= res.latency_ms["max"]

        out_dir = tmp_path / "reports"
        env_meta = collect_environment_metadata(
            target_description="pytest-asgi-isolated-sqlite",
            workers=1,
            rate_limit_enabled=False,
        )
        paths = write_benchmark_reports(
            output_dir=out_dir,
            environment=env_meta,
            profiles=results,
            micro={},
            targets=PerformanceTargets(),
        )
        for p in paths.values():
            assert Path(p).is_file()

        report_data = json.loads(Path(paths["json"]).read_text(encoding="utf-8"))
        assert report_data["profiles"][0]["total_requests"] == res.total_requests
        with Path(paths["profiles_csv"]).open("r", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        assert len(rows) == 1
        assert int(rows[0]["server_5xx"]) == 0
        assert "baseline" in render_ascii_latency_chart(results)
    finally:
        engine.dispose()


def test_rate_limit_enforcement_under_load_burst(tmp_path: Path):
    db_file = tmp_path / "p7_rl.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    seed_meta = _seed_isolated_benchmark_db(db_url, grievance_count=6)
    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")

    app, engine, _settings = build_benchmark_asgi_app(
        db_url=db_url,
        auth_secret="phase7-rl-secret-32chars-min!!!!",
        checkpoint_key_b64=key_b64,
        rate_limit_enabled=True,
        pool_size=3,
        max_overflow=2,
    )
    try:
        transport = httpx.ASGITransport(app=app)
        # Focus traffic on citizen-login (auth_login limit=20) so 429 kicks in cleanly while 5xx stays 0
        weights = ScenarioWeights(
            public_health=0,
            public_master_data=0,
            citizen_auth_and_track=100,
            citizen_intake_text=0,
            citizen_intake_voice=0,
            officer_list_and_update=0,
            supervisor_dashboard=0,
            supervisor_sweep_and_ack=0,
            rag_precedents=0,
        )
        cfg = BenchmarkConfig(profiles=["smoke"], rate_limit_enabled=True, weights=weights)
        res = run_benchmark_profiles_sync(
            base_url="http://testserver",
            seed_meta=seed_meta,
            profile_names=["smoke"],
            config=cfg,
            transport=transport,
            custom_overrides={"smoke": {"virtual_users": 4, "duration_seconds": 2.0, "ramp_up_seconds": 0.1, "think_time_ms": 0.0}},
        )[0]
        assert res.total_requests > 20
        assert res.server_5xx == 0
        assert res.rate_limited_429 >= 1
    finally:
        engine.dispose()


def test_ai_rag_db_microbenchmarks_and_concurrency_invariants():
    micro = run_ai_rag_and_db_microbenchmarks(
        rag_iterations=5,
        sla_iterations=8,
        dup_iterations=5,
        concurrent_rag_workers=4,
    )
    assert micro["external_gemini_calls_made"] == 0

    rag = micro["ai_and_rag"]["rag_retrieval"]
    assert rag["cold_hits_returned"] >= 1
    assert rag["warm_sequential"]["p50_ms"] > 0

    sla = micro["ai_and_rag"]["sla_ml_prediction"]
    assert sla["model_source"] == "trained_ml_model"
    assert sla["warm_inference"]["count"] == 8

    dbp = micro["database_and_pool"]
    assert dbp["pool_exhaustion_probe"]["timeout_raised_cleanly"] is True
    assert dbp["pool_exhaustion_probe"]["recovered_after_checkin"] is True
    assert dbp["final_checkedout_connections"] == 0

    conc = micro["concurrency_and_resilience"]
    assert conc["concurrent_idempotent_grievance_submits"]["zero_duplicates"] is True
    assert conc["simultaneous_sla_sweeps"]["zero_duplicate_escalations"] is True
    assert conc["distributed_scheduler_lease"]["single_leader_guaranteed"] is True
    assert conc["distributed_rate_limit_burst"]["enforced"] is True
