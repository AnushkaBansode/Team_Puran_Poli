"""Machine-readable JSON/CSV export, ASCII latency charts, and provisional target evaluation."""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import platform
from typing import Any

try:
    import psutil
except Exception:  # pragma: no cover
    psutil = None

from benchmarks.config import PerformanceTargets
from benchmarks.runner import ProfileResult


def collect_environment_metadata(*, target_description: str, workers: int, rate_limit_enabled: bool) -> dict[str, Any]:
    """Capture non-secret host, runtime, and schema context for benchmark traceability."""
    vm = psutil.virtual_memory() if psutil is not None else None
    return {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "target_environment": target_description,
        "python_version": platform.python_version(),
        "platform": platform.platform(),
        "machine": platform.machine(),
        "cpu_logical_cores": psutil.cpu_count(logical=True) if psutil is not None else None,
        "cpu_physical_cores": psutil.cpu_count(logical=False) if psutil is not None else None,
        "total_ram_gb": round(vm.total / (1024**3), 2) if vm is not None else None,
        "uvicorn_workers": workers,
        "rate_limit_enabled": rate_limit_enabled,
        "database_note": (
            "Local benchmarks run on an isolated temporary SQLite WAL database migrated to Alembic 0010; "
            "results do NOT represent production Supabase PostgreSQL network latency."
        ),
        "ai_note": (
            "Grievance intake flows use deterministic local/mocked Gemini responses; "
            "RAG uses local ChromaDB + TF-IDF/SVD; SLA uses local Scikit-Learn LogisticRegression."
        ),
    }


def evaluate_targets(
    profiles: list[ProfileResult],
    micro: dict[str, Any],
    targets: PerformanceTargets,
) -> dict[str, Any]:
    """Evaluate benchmark measurements strictly against provisional engineering targets."""
    checks: list[dict[str, Any]] = []
    by_name = {p.profile.name: p for p in profiles}
    baseline = by_name.get("baseline") or (profiles[0] if profiles else None)

    if baseline is not None:
        ep_map = {e.endpoint: e for e in baseline.endpoints}

        # Normal API p95 (public categories/departments)
        normal_p95s = [
            ep_map[k].p95_ms
            for k in ("GET /api/categories", "GET /api/departments", "GET /api/health")
            if k in ep_map
        ]
        max_normal_p95 = max(normal_p95s) if normal_p95s else None
        checks.append(
            {
                "metric": "baseline_normal_api_p95_ms",
                "target": f"<= {targets.normal_api_p95_ms}",
                "measured": max_normal_p95,
                "passed": (max_normal_p95 <= targets.normal_api_p95_ms) if max_normal_p95 is not None else False,
            }
        )

        # Dashboard p95
        dash = ep_map.get("GET /api/dashboard/sla-risk")
        checks.append(
            {
                "metric": "baseline_dashboard_p95_ms",
                "target": f"<= {targets.dashboard_p95_ms}",
                "measured": dash.p95_ms if dash else None,
                "passed": (dash.p95_ms <= targets.dashboard_p95_ms) if dash else False,
            }
        )

        # Auth p95
        auth_p95s = [
            ep_map[k].p95_ms
            for k in ("POST /api/auth/citizen-login", "POST /api/auth/login (OFFICER)")
            if k in ep_map
        ]
        max_auth_p95 = max(auth_p95s) if auth_p95s else None
        checks.append(
            {
                "metric": "baseline_auth_p95_ms",
                "target": f"<= {targets.auth_p95_ms}",
                "measured": max_auth_p95,
                "passed": (max_auth_p95 <= targets.auth_p95_ms) if max_auth_p95 is not None else False,
            }
        )

        # Baseline throughput & 5xx error rate
        checks.append(
            {
                "metric": "baseline_overall_rps",
                "target": f">= {targets.min_baseline_rps}",
                "measured": round(baseline.overall_rps, 2),
                "passed": baseline.overall_rps >= targets.min_baseline_rps,
            }
        )
        checks.append(
            {
                "metric": "all_profiles_5xx_error_rate",
                "target": f"<= {targets.max_5xx_error_rate}",
                "measured": round(max(p.error_rate_5xx for p in profiles), 5),
                "passed": all(p.error_rate_5xx <= targets.max_5xx_error_rate for p in profiles),
            }
        )

    sql_p95 = micro.get("database_and_pool", {}).get("query_efficiency", {}).get("sample_sql_latency", {}).get("p95_ms")
    if sql_p95 is not None:
        checks.append(
            {
                "metric": "local_db_query_p95_ms",
                "target": f"<= {targets.db_query_p95_ms}",
                "measured": sql_p95,
                "passed": sql_p95 <= targets.db_query_p95_ms,
            }
        )

    return {
        "targets": targets.to_dict(),
        "checks": checks,
        "all_evaluated_passed": bool(checks) and all(c["passed"] for c in checks),
    }


def render_ascii_latency_chart(profiles: list[ProfileResult]) -> str:
    """Produce a compact text bar chart of p50 / p95 latencies per workload profile."""
    if not profiles:
        return "(no profile data)"
    max_p95 = max(max(p.latency_ms.get("p95", 0.0) for p in profiles), 1.0)
    lines = ["Profile      | RPS    | p50 (ms) | p95 (ms) | p99 (ms) | p95 Latency Bar"]
    lines.append("-" * 78)
    for p in profiles:
        p95 = p.latency_ms.get("p95", 0.0)
        bars = max(1, int(round((p95 / max_p95) * 24)))
        lines.append(
            f"{p.profile.name:<12} | {p.overall_rps:6.1f} | {p.latency_ms.get('p50', 0.0):8.2f} | "
            f"{p95:8.2f} | {p.latency_ms.get('p99', 0.0):8.2f} | {'#' * bars}"
        )
    return "\n".join(lines)


def write_benchmark_reports(
    *,
    output_dir: Path,
    environment: dict[str, Any],
    profiles: list[ProfileResult],
    micro: dict[str, Any],
    targets: PerformanceTargets,
) -> dict[str, str]:
    """Write machine-readable JSON & CSV reports and Markdown summary to output_dir."""
    output_dir.mkdir(parents=True, exist_ok=True)
    target_eval = evaluate_targets(profiles, micro, targets)
    chart = render_ascii_latency_chart(profiles)

    full_payload = {
        "environment": environment,
        "targets_evaluation": target_eval,
        "profiles": [p.to_dict() for p in profiles],
        "ai_rag_db_and_concurrency": micro,
    }

    json_path = output_dir / "phase7_benchmark_report.json"
    json_path.write_text(json.dumps(full_payload, indent=2), encoding="utf-8")

    profiles_csv_path = output_dir / "phase7_profiles_summary.csv"
    with profiles_csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(
            [
                "profile",
                "virtual_users",
                "duration_s",
                "ramp_up_s",
                "total_requests",
                "successful_2xx",
                "client_4xx_non_429",
                "rate_limited_429",
                "server_5xx",
                "transport_errors",
                "error_rate_5xx",
                "rps",
                "p50_ms",
                "p90_ms",
                "p95_ms",
                "p99_ms",
                "max_ms",
                "cache_hit_ratio",
                "sql_p95_ms",
                "server_cpu_pct_avg",
                "server_rss_mb_max",
            ]
        )
        for p in profiles:
            td = p.telemetry_delta
            ru = p.resource_usage
            writer.writerow(
                [
                    p.profile.name,
                    p.profile.virtual_users,
                    round(p.elapsed_seconds, 3),
                    p.profile.ramp_up_seconds,
                    p.total_requests,
                    p.successful_2xx,
                    p.client_4xx_non_429,
                    p.rate_limited_429,
                    p.server_5xx,
                    p.transport_errors,
                    round(p.error_rate_5xx, 5),
                    round(p.overall_rps, 2),
                    p.latency_ms.get("p50"),
                    p.latency_ms.get("p90"),
                    p.latency_ms.get("p95"),
                    p.latency_ms.get("p99"),
                    p.latency_ms.get("max"),
                    td.get("cache_hit_ratio"),
                    td.get("sql_latency_snapshot", {}).get("p95_ms"),
                    ru.get("server_cpu_pct_avg"),
                    ru.get("server_rss_mb_max"),
                ]
            )

    endpoints_csv_path = output_dir / "phase7_endpoints_summary.csv"
    with endpoints_csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(
            [
                "profile",
                "endpoint",
                "total_requests",
                "successful_2xx",
                "client_4xx_non_429",
                "rate_limited_429",
                "server_5xx",
                "transport_errors",
                "rps",
                "min_ms",
                "p50_ms",
                "p90_ms",
                "p95_ms",
                "p99_ms",
                "max_ms",
                "mean_ms",
            ]
        )
        for p in profiles:
            for ep in p.endpoints:
                writer.writerow(
                    [
                        p.profile.name,
                        ep.endpoint,
                        ep.total_requests,
                        ep.successful_2xx,
                        ep.client_4xx_non_429,
                        ep.rate_limited_429,
                        ep.server_5xx,
                        ep.transport_errors,
                        ep.rps,
                        ep.min_ms,
                        ep.p50_ms,
                        ep.p90_ms,
                        ep.p95_ms,
                        ep.p99_ms,
                        ep.max_ms,
                        ep.mean_ms,
                    ]
                )

    summary_md_path = output_dir / "phase7_summary.md"
    summary_md_path.write_text(
        "\n".join(
            [
                "# MASTERmind AI — Phase 7 Local Benchmark Summary",
                "",
                f"- Environment: `{environment['target_environment']}`",
                f"- Python: `{environment['python_version']}` | CPU logical: `{environment['cpu_logical_cores']}` | RAM: `{environment['total_ram_gb']} GB`",
                f"- Database note: {environment['database_note']}",
                "",
                "## Latency & Throughput Chart",
                "```",
                chart,
                "```",
            ]
        ),
        encoding="utf-8",
    )

    return {
        "json": str(json_path),
        "profiles_csv": str(profiles_csv_path),
        "endpoints_csv": str(endpoints_csv_path),
        "summary_md": str(summary_md_path),
    }
