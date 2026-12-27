"""Configurable load profiles, workload weights, safety guards, and provisional performance targets."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any
from urllib.parse import urlparse


@dataclass(frozen=True)
class LoadProfile:
    """Definition of a single load-testing execution profile."""

    name: str
    description: str
    virtual_users: int
    duration_seconds: float
    ramp_up_seconds: float
    think_time_ms: float = 10.0
    burst_mode: bool = False


DEFAULT_PROFILES: dict[str, LoadProfile] = {
    "smoke": LoadProfile(
        name="smoke",
        description="Basic endpoint functionality and health smoke check under light concurrency.",
        virtual_users=3,
        duration_seconds=3.0,
        ramp_up_seconds=0.5,
        think_time_ms=20.0,
    ),
    "baseline": LoadProfile(
        name="baseline",
        description="Normal expected district operational traffic across citizen, officer, and supervisor roles.",
        virtual_users=8,
        duration_seconds=6.0,
        ramp_up_seconds=1.5,
        think_time_ms=15.0,
    ),
    "load": LoadProfile(
        name="load",
        description="Increasing concurrent users evaluating sustained API throughput and query pagination.",
        virtual_users=16,
        duration_seconds=8.0,
        ramp_up_seconds=2.0,
        think_time_ms=5.0,
    ),
    "stress": LoadProfile(
        name="stress",
        description="Elevated concurrency pressure to identify latency knees, lock contention, and pool limits.",
        virtual_users=32,
        duration_seconds=8.0,
        ramp_up_seconds=1.5,
        think_time_ms=0.0,
    ),
    "spike": LoadProfile(
        name="spike",
        description="Sudden burst traffic jump simulating an urgent civic outage reporting surge.",
        virtual_users=48,
        duration_seconds=5.0,
        ramp_up_seconds=0.25,
        think_time_ms=0.0,
        burst_mode=True,
    ),
    "soak": LoadProfile(
        name="soak",
        description="Sustained continuous load verifying memory stability, cache consistency, and pool hygiene.",
        virtual_users=10,
        duration_seconds=15.0,
        ramp_up_seconds=1.0,
        think_time_ms=10.0,
    ),
}


@dataclass(frozen=True)
class PerformanceTargets:
    """Configurable provisional SLA/SLO targets for benchmark evaluation."""

    normal_api_p95_ms: float = 150.0
    dashboard_p95_ms: float = 350.0
    auth_p95_ms: float = 250.0
    ai_rag_p95_ms: float = 400.0
    db_query_p95_ms: float = 50.0
    max_5xx_error_rate: float = 0.01
    min_baseline_rps: float = 20.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ScenarioWeights:
    """Relative execution weights across user roles and operation categories."""

    public_health: int = 12
    public_master_data: int = 20
    citizen_auth_and_track: int = 16
    citizen_intake_text: int = 8
    citizen_intake_voice: int = 4
    officer_list_and_update: int = 16
    supervisor_dashboard: int = 12
    supervisor_sweep_and_ack: int = 4
    rag_precedents: int = 8

    def weighted_items(self) -> list[str]:
        items: list[str] = []
        for name, weight in asdict(self).items():
            items.extend([name] * max(0, int(weight)))
        return items or ["public_master_data"]


@dataclass
class BenchmarkConfig:
    """Top-level configuration for a load-test benchmark run."""

    target_url: str | None = None
    environment_label: str = "local-isolated-sqlite-uvicorn"
    profiles: list[str] = field(default_factory=lambda: ["smoke", "baseline", "load", "stress", "spike", "soak"])
    rate_limit_enabled: bool = False
    workers: int = 1
    allow_remote_load: bool = False
    targets: PerformanceTargets = field(default_factory=PerformanceTargets)
    weights: ScenarioWeights = field(default_factory=ScenarioWeights)


def is_safe_benchmark_target(target_url: str | None, *, allow_remote_load: bool = False) -> tuple[bool, str]:
    """Reject accidental aggressive load targeting remote or Supabase infrastructure."""
    if not target_url:
        return True, "local-isolated-harness"
    parsed = urlparse(target_url.strip())
    host = (parsed.hostname or "").lower()
    if "supabase" in host:
        return False, "Refusing load test against Supabase host."
    if host in {"127.0.0.1", "localhost", "::1", "testserver"}:
        return True, f"loopback-target:{host}"
    if not allow_remote_load:
        return (
            False,
            f"Refusing non-loopback target host '{host}' without explicit --allow-remote-load approval.",
        )
    return True, f"approved-remote-target:{host}"
