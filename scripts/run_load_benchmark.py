"""CLI entrypoint for MASTERmind AI Phase 7 load testing and performance benchmarking."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
for _p in (str(PROJECT_ROOT), str(BACKEND_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from benchmarks.ai_rag_db_bench import run_ai_rag_and_db_microbenchmarks
from benchmarks.config import (
    DEFAULT_PROFILES,
    BenchmarkConfig,
    PerformanceTargets,
    is_safe_benchmark_target,
)
from benchmarks.local_harness import LocalBenchmarkServer
from benchmarks.report import (
    collect_environment_metadata,
    render_ascii_latency_chart,
    write_benchmark_reports,
)
from benchmarks.runner import run_benchmark_profiles_sync


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run MASTERmind AI Phase 7 load & AI/DB benchmarks.")
    parser.add_argument(
        "--profiles",
        default="smoke,baseline,load,stress,spike,soak",
        help="Comma-separated profile names from: smoke,baseline,load,stress,spike,soak",
    )
    parser.add_argument(
        "--target-url",
        default="",
        help="Optional target URL (must be loopback unless --allow-remote-load is passed; Supabase always blocked).",
    )
    parser.add_argument("--allow-remote-load", action="store_true", help="Explicitly permit non-loopback target URL.")
    parser.add_argument("--vus", type=int, default=0, help="Override virtual users for selected profiles.")
    parser.add_argument("--duration", type=float, default=0.0, help="Override duration_seconds for selected profiles.")
    parser.add_argument("--ramp-up", type=float, default=-1.0, help="Override ramp_up_seconds for selected profiles.")
    parser.add_argument("--workers", type=int, default=1, help="Local Uvicorn worker count (default 1).")
    parser.add_argument("--rate-limit", action="store_true", help="Enable rate limiter during HTTP load profiles.")
    parser.add_argument("--skip-micro", action="store_true", help="Skip AI/RAG/DB/concurrency microbenchmark phase.")
    parser.add_argument(
        "--output-dir",
        default=str(PROJECT_ROOT / "benchmarks" / "results"),
        help="Directory where JSON, CSV, and summary Markdown reports are written.",
    )
    parser.add_argument("--citizen-email", default="bench.citizen@nanded.example.in")
    parser.add_argument("--citizen-password", default="BenchCitizen#2026")
    parser.add_argument("--officer-username", default="bench_officer_d002")
    parser.add_argument("--officer-password", default="BenchOfficer#2026")
    parser.add_argument("--supervisor-username", default="bench_supervisor")
    parser.add_argument("--supervisor-password", default="BenchSupervisor#2026")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    profile_names = [p.strip() for p in args.profiles.split(",") if p.strip()]
    unknown = [p for p in profile_names if p not in DEFAULT_PROFILES]
    if unknown:
        print(f"Unknown profile(s): {unknown}. Valid: {list(DEFAULT_PROFILES)}", file=sys.stderr)
        return 2

    target_url = args.target_url.strip() or None
    ok_safe, safe_msg = is_safe_benchmark_target(target_url, allow_remote_load=bool(args.allow_remote_load))
    if not ok_safe:
        print(f"SAFETY BLOCK: {safe_msg}", file=sys.stderr)
        return 3

    overrides: dict[str, dict[str, float | int]] = {}
    for pname in profile_names:
        ov: dict[str, float | int] = {}
        if args.vus > 0:
            ov["virtual_users"] = args.vus
        if args.duration > 0:
            ov["duration_seconds"] = args.duration
        if args.ramp_up >= 0:
            ov["ramp_up_seconds"] = args.ramp_up
        if ov:
            overrides[pname] = ov

    cfg = BenchmarkConfig(
        target_url=target_url,
        profiles=profile_names,
        rate_limit_enabled=bool(args.rate_limit),
        workers=max(1, int(args.workers)),
        allow_remote_load=bool(args.allow_remote_load),
    )

    if target_url is None:
        env_label = f"local-isolated-sqlite-wal-uvicorn-w{cfg.workers}"
        with LocalBenchmarkServer(
            rate_limit_enabled=cfg.rate_limit_enabled,
            workers=cfg.workers,
            pool_size=3,
            max_overflow=2,
            grievance_count=36,
        ) as srv:
            profile_results = run_benchmark_profiles_sync(
                base_url=srv.base_url,
                seed_meta=srv.seed_meta,
                profile_names=profile_names,
                config=cfg,
                server_pid=srv.server_pid,
                custom_overrides=overrides,
            )
    else:
        env_label = f"external-target:{safe_msg}"
        seed_meta = {
            "citizen_email": args.citizen_email,
            "citizen_password": args.citizen_password,
            "citizen_session_id": "sess-external-bench",
            "officer_username": args.officer_username,
            "officer_password": args.officer_password,
            "supervisor_username": args.supervisor_username,
            "supervisor_password": args.supervisor_password,
            "seed_grievance_refs": [],
            "seed_escalation_ids": [],
        }
        profile_results = run_benchmark_profiles_sync(
            base_url=target_url,
            seed_meta=seed_meta,
            profile_names=profile_names,
            config=cfg,
            custom_overrides=overrides,
        )

    micro_results = {} if args.skip_micro else run_ai_rag_and_db_microbenchmarks()
    env_meta = collect_environment_metadata(
        target_description=env_label,
        workers=cfg.workers,
        rate_limit_enabled=cfg.rate_limit_enabled,
    )
    paths = write_benchmark_reports(
        output_dir=Path(args.output_dir),
        environment=env_meta,
        profiles=profile_results,
        micro=micro_results,
        targets=PerformanceTargets(),
    )

    print(render_ascii_latency_chart(profile_results))
    print("\nGenerated artifacts:")
    print(json.dumps(paths, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
