"""Reusable async HTTP load generator with percentile latency, RPS, role scenarios, and resource telemetry."""

from __future__ import annotations

import asyncio
from collections import Counter
from dataclasses import asdict, dataclass, field
import random
import time
from typing import Any

import httpx

try:
    import psutil
except Exception:  # pragma: no cover - optional fallback
    psutil = None

from benchmarks.config import (
    DEFAULT_PROFILES,
    BenchmarkConfig,
    LoadProfile,
    ScenarioWeights,
    is_safe_benchmark_target,
)


def percentile(sorted_values: list[float], q: float) -> float:
    """Compute linear-interpolated percentile on pre-sorted numeric samples."""
    if not sorted_values:
        return 0.0
    n = len(sorted_values)
    if n == 1:
        return round(sorted_values[0], 3)
    pos = (n - 1) * q
    lo = int(pos)
    hi = min(n - 1, lo + 1)
    frac = pos - lo
    val = sorted_values[lo] + (sorted_values[hi] - sorted_values[lo]) * frac
    return round(val, 3)


@dataclass
class EndpointStats:
    endpoint: str
    total_requests: int
    successful_2xx: int
    client_4xx_non_429: int
    rate_limited_429: int
    server_5xx: int
    transport_errors: int
    min_ms: float
    p50_ms: float
    p90_ms: float
    p95_ms: float
    p99_ms: float
    max_ms: float
    mean_ms: float
    rps: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ProfileResult:
    profile: LoadProfile
    elapsed_seconds: float
    total_requests: int
    successful_2xx: int
    client_4xx_non_429: int
    rate_limited_429: int
    server_5xx: int
    transport_errors: int
    error_rate_5xx: float
    overall_rps: float
    latency_ms: dict[str, float]
    endpoints: list[EndpointStats]
    telemetry_delta: dict[str, Any]
    resource_usage: dict[str, Any]
    cleanup_notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "profile": asdict(self.profile),
            "elapsed_seconds": round(self.elapsed_seconds, 3),
            "total_requests": self.total_requests,
            "successful_2xx": self.successful_2xx,
            "client_4xx_non_429": self.client_4xx_non_429,
            "rate_limited_429": self.rate_limited_429,
            "server_5xx": self.server_5xx,
            "transport_errors": self.transport_errors,
            "error_rate_5xx": round(self.error_rate_5xx, 5),
            "overall_rps": round(self.overall_rps, 2),
            "latency_ms": self.latency_ms,
            "endpoints": [e.to_dict() for e in self.endpoints],
            "telemetry_delta": self.telemetry_delta,
            "resource_usage": self.resource_usage,
            "cleanup_notes": list(self.cleanup_notes),
        }


def _compute_stats(endpoint: str, latencies: list[float], statuses: list[int], elapsed: float) -> EndpointStats:
    s_sorted = sorted(latencies)
    total = len(statuses)
    c_2xx = sum(1 for s in statuses if 200 <= s < 300)
    c_429 = sum(1 for s in statuses if s == 429)
    c_4xx = sum(1 for s in statuses if 400 <= s < 500 and s != 429)
    c_5xx = sum(1 for s in statuses if s >= 500)
    c_err = sum(1 for s in statuses if s == 0)
    mean_v = round(sum(s_sorted) / len(s_sorted), 3) if s_sorted else 0.0
    return EndpointStats(
        endpoint=endpoint,
        total_requests=total,
        successful_2xx=c_2xx,
        client_4xx_non_429=c_4xx,
        rate_limited_429=c_429,
        server_5xx=c_5xx,
        transport_errors=c_err,
        min_ms=round(s_sorted[0], 3) if s_sorted else 0.0,
        p50_ms=percentile(s_sorted, 0.50),
        p90_ms=percentile(s_sorted, 0.90),
        p95_ms=percentile(s_sorted, 0.95),
        p99_ms=percentile(s_sorted, 0.99),
        max_ms=round(s_sorted[-1], 3) if s_sorted else 0.0,
        mean_ms=mean_v,
        rps=round(total / max(0.001, elapsed), 2),
    )


async def _fetch_json_optional(client: httpx.AsyncClient, path: str) -> dict[str, Any]:
    try:
        r = await client.get(path)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return {}


class AsyncLoadRunner:
    """Async multi-VU HTTP load driver supporting Citizen, Officer, Supervisor & AI scenarios."""

    def __init__(
        self,
        *,
        base_url: str,
        seed_meta: dict[str, Any],
        weights: ScenarioWeights | None = None,
        server_pid: int | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.seed_meta = seed_meta
        self.weights = weights or ScenarioWeights()
        self.server_pid = server_pid
        self.transport = transport

    def _new_client(self, *, max_connections: int) -> httpx.AsyncClient:
        limits = httpx.Limits(max_connections=max_connections, max_keepalive_connections=max_connections)
        kwargs: dict[str, Any] = {
            "base_url": self.base_url,
            "timeout": httpx.Timeout(20.0, connect=5.0),
            "limits": limits,
        }
        if self.transport is not None:
            kwargs["transport"] = self.transport
        return httpx.AsyncClient(**kwargs)

    async def _bootstrap_auth(self, client: httpx.AsyncClient) -> dict[str, Any]:
        cit_resp = await client.post(
            "/api/auth/citizen-login",
            json={
                "email": self.seed_meta["citizen_email"],
                "password": self.seed_meta["citizen_password"],
                "language_hint": "en",
            },
        )
        cit_anon = await client.post("/api/auth/citizen-session", json={"language_hint": "en"})
        off_resp = await client.post(
            "/api/auth/login",
            json={
                "username": self.seed_meta["officer_username"],
                "password": self.seed_meta["officer_password"],
                "role": "OFFICER",
                "department_id": "D002",
            },
        )
        sup_resp = await client.post(
            "/api/auth/login",
            json={
                "username": self.seed_meta["supervisor_username"],
                "password": self.seed_meta["supervisor_password"],
                "role": "SUPERVISOR",
            },
        )
        cit_tok = cit_resp.json()["access_token"] if cit_resp.status_code == 200 else cit_anon.json()["access_token"]
        return {
            "citizen_headers": {"Authorization": f"Bearer {cit_tok}"},
            "officer_headers": {"Authorization": f"Bearer {off_resp.json()['access_token']}"},
            "supervisor_headers": {"Authorization": f"Bearer {sup_resp.json()['access_token']}"},
            "citizen_session_id": (
                cit_resp.json().get("session_id")
                if cit_resp.status_code == 200
                else cit_anon.json().get("session_id")
            )
            or self.seed_meta["citizen_session_id"],
        }

    async def run_profile(self, profile: LoadProfile) -> ProfileResult:
        ok_safe, reason = is_safe_benchmark_target(self.base_url, allow_remote_load=False)
        if not ok_safe:
            raise RuntimeError(reason)

        weighted_ops = self.weights.weighted_items()
        seed_refs: list[str] = list(self.seed_meta.get("seed_grievance_refs") or [])
        esc_ids: list[str] = list(self.seed_meta.get("seed_escalation_ids") or [])

        samples_lock = asyncio.Lock()
        ep_latencies: dict[str, list[float]] = {}
        ep_statuses: dict[str, list[int]] = {}
        created_refs: list[str] = []
        counter = {"seq": 0}

        cpu_samples: list[float] = []
        rss_mb_samples: list[float] = []
        server_proc = None
        if psutil is not None and self.server_pid is not None:
            try:
                server_proc = psutil.Process(self.server_pid)
                server_proc.cpu_percent(interval=None)
            except Exception:
                server_proc = None

        max_conns = max(20, profile.virtual_users * 2)
        async with self._new_client(max_connections=max_conns) as client:
            tokens = await self._bootstrap_auth(client)
            ready_before = await _fetch_json_optional(client, "/api/health/ready")
            bench_before = await _fetch_json_optional(client, "/__bench/metrics")

            stop_monitor = False

            async def _sample_resources():
                while not stop_monitor:
                    if server_proc is not None:
                        try:
                            cpu_samples.append(float(server_proc.cpu_percent(interval=None)))
                            rss_mb_samples.append(round(server_proc.memory_info().rss / (1024 * 1024), 2))
                        except Exception:
                            pass
                    await asyncio.sleep(0.5)

            async def _record(label: str, method: str, path: str, **kwargs: Any) -> httpx.Response | None:
                t0 = time.perf_counter()
                status_code = 0
                resp: httpx.Response | None = None
                try:
                    resp = await client.request(method, path, **kwargs)
                    status_code = resp.status_code
                except Exception:
                    status_code = 0
                dt_ms = (time.perf_counter() - t0) * 1000.0
                async with samples_lock:
                    ep_latencies.setdefault(label, []).append(dt_ms)
                    ep_statuses.setdefault(label, []).append(status_code)
                return resp

            start_wall = time.perf_counter()
            end_wall = start_wall + float(profile.duration_seconds)

            async def _virtual_user(vu_idx: int) -> None:
                rng = random.Random(1000 + vu_idx)
                if profile.ramp_up_seconds > 0 and profile.virtual_users > 1:
                    delay = (vu_idx / profile.virtual_users) * float(profile.ramp_up_seconds)
                    await asyncio.sleep(delay)

                while time.perf_counter() < end_wall:
                    op = rng.choice(weighted_ops)
                    if op == "public_health":
                        await _record("GET /api/health", "GET", "/api/health")
                    elif op == "public_master_data":
                        if rng.random() < 0.6:
                            await _record("GET /api/categories", "GET", "/api/categories")
                        else:
                            await _record("GET /api/departments", "GET", "/api/departments")
                    elif op == "citizen_auth_and_track":
                        sub = rng.random()
                        if sub < 0.30:
                            await _record(
                                "POST /api/auth/citizen-login",
                                "POST",
                                "/api/auth/citizen-login",
                                json={
                                    "email": self.seed_meta["citizen_email"],
                                    "password": self.seed_meta["citizen_password"],
                                    "language_hint": "en",
                                },
                            )
                        elif sub < 0.70 and seed_refs:
                            ref = seed_refs[vu_idx % min(len(seed_refs), 8)]
                            await _record(
                                "GET /api/grievances/{ref}",
                                "GET",
                                f"/api/grievances/{ref}",
                                headers=tokens["citizen_headers"],
                            )
                        else:
                            await _record(
                                "GET /api/notifications",
                                "GET",
                                "/api/notifications?limit=20&offset=0",
                                headers=tokens["citizen_headers"],
                            )
                    elif op == "citizen_intake_text":
                        async with samples_lock:
                            counter["seq"] += 1
                            seq = counter["seq"]
                        r_text = await _record(
                            "POST /api/intake/text",
                            "POST",
                            "/api/intake/text",
                            headers=tokens["citizen_headers"],
                            json={
                                "text": (
                                    f"Water pipe leak near Wazirabad Nanded ward {seq % 8} "
                                    f"requiring urgent repair check {seq}."
                                ),
                                "language_hint": "en",
                            },
                        )
                        if r_text is not None and r_text.status_code == 200:
                            req_id = r_text.json().get("request_id")
                            if req_id:
                                r_conf = await _record(
                                    "POST /api/intake/{id}/confirm",
                                    "POST",
                                    f"/api/intake/{req_id}/confirm",
                                    headers={
                                        **tokens["citizen_headers"],
                                        "Idempotency-Key": f"bench-conf-{profile.name}-{seq}",
                                    },
                                    json={
                                        "confirmed": True,
                                        "draft": {
                                            "category_id": "C003",
                                            "broad_location_taluka": "Nanded",
                                            "broad_location_locality": f"Wazirabad Ward {seq % 8}",
                                            "urgency": "high",
                                        },
                                    },
                                )
                                if r_conf is not None and r_conf.status_code == 200:
                                    pub_ref = r_conf.json().get("public_reference")
                                    if pub_ref:
                                        async with samples_lock:
                                            created_refs.append(pub_ref)
                    elif op == "citizen_intake_voice":
                        async with samples_lock:
                            counter["seq"] += 1
                            seq = counter["seq"]
                        await _record(
                            "POST /api/intake/voice",
                            "POST",
                            "/api/intake/voice",
                            headers=tokens["citizen_headers"],
                            data={
                                "language_hint": "en",
                                "transcript_override": f"Water supply interruption near Nanded station road check {seq}.",
                                "sensitive_hint": "false",
                                "allow_external_transcription": "false",
                            },
                        )
                    elif op == "officer_list_and_update":
                        sub = rng.random()
                        if sub < 0.20:
                            await _record(
                                "POST /api/auth/login (OFFICER)",
                                "POST",
                                "/api/auth/login",
                                json={
                                    "username": self.seed_meta["officer_username"],
                                    "password": self.seed_meta["officer_password"],
                                    "role": "OFFICER",
                                    "department_id": "D002",
                                },
                            )
                        elif sub < 0.70:
                            await _record(
                                "GET /api/grievances",
                                "GET",
                                "/api/grievances?limit=20&offset=0",
                                headers=tokens["officer_headers"],
                            )
                        elif sub < 0.88 and seed_refs:
                            # Use C003 D002 grievance indices (multiples of 3)
                            idx_d2 = ((vu_idx * 3) % len(seed_refs)) // 3 * 3
                            ref = seed_refs[idx_d2]
                            await _record(
                                "PATCH /api/grievances/{ref}/status",
                                "PATCH",
                                f"/api/grievances/{ref}/status",
                                headers=tokens["officer_headers"],
                                json={
                                    "status": "IN_PROGRESS",
                                    "reason": f"Benchmark field inspection check by VU {vu_idx}",
                                },
                            )
                        elif seed_refs:
                            idx_d2 = ((vu_idx * 3) % len(seed_refs)) // 3 * 3
                            ref = seed_refs[idx_d2]
                            await _record(
                                "PATCH /api/grievances/{ref}/assign",
                                "PATCH",
                                f"/api/grievances/{ref}/assign",
                                headers=tokens["officer_headers"],
                                json={
                                    "department_id": "D002",
                                    "assignee_id": "officer_water_bench",
                                    "reason": f"Benchmark water assignment VU {vu_idx}",
                                },
                            )
                    elif op == "supervisor_dashboard":
                        await _record(
                            "GET /api/dashboard/sla-risk",
                            "GET",
                            "/api/dashboard/sla-risk?escalation_limit=20&incident_limit=10",
                            headers=tokens["supervisor_headers"],
                        )
                    elif op == "supervisor_sweep_and_ack":
                        if rng.random() < 0.55 and esc_ids:
                            eid = esc_ids[vu_idx % len(esc_ids)]
                            await _record(
                                "POST /api/dashboard/sla-risk/{id}/acknowledge",
                                "POST",
                                f"/api/dashboard/sla-risk/{eid}/acknowledge",
                                headers=tokens["supervisor_headers"],
                            )
                        else:
                            await _record(
                                "POST /api/dashboard/sla-risk/sweep",
                                "POST",
                                "/api/dashboard/sla-risk/sweep",
                                headers=tokens["supervisor_headers"],
                            )
                    elif op == "rag_precedents":
                        await _record(
                            "GET /api/rag/precedents",
                            "GET",
                            "/api/rag/precedents?query=water+pipeline+leak+nanded&top_k=3",
                            headers=tokens["citizen_headers"],
                        )

                    if profile.think_time_ms > 0:
                        await asyncio.sleep(profile.think_time_ms / 1000.0)

            monitor_task = asyncio.create_task(_sample_resources())
            try:
                await asyncio.gather(*[_virtual_user(i) for i in range(profile.virtual_users)])
            finally:
                stop_monitor = True
                await monitor_task

            total_elapsed = time.perf_counter() - start_wall
            ready_after = await _fetch_json_optional(client, "/api/health/ready")
            bench_after = await _fetch_json_optional(client, "/__bench/metrics")

        all_lats: list[float] = []
        all_stats: list[int] = []
        endpoint_stats: list[EndpointStats] = []
        for label in sorted(ep_latencies):
            lats = ep_latencies[label]
            stats = ep_statuses[label]
            all_lats.extend(lats)
            all_stats.extend(stats)
            endpoint_stats.append(_compute_stats(label, lats, stats, total_elapsed))

        all_lats_sorted = sorted(all_lats)
        total_reqs = len(all_stats)
        succ_2xx = sum(1 for s in all_stats if 200 <= s < 300)
        c_429 = sum(1 for s in all_stats if s == 429)
        c_4xx = sum(1 for s in all_stats if 400 <= s < 500 and s != 429)
        c_5xx = sum(1 for s in all_stats if s >= 500)
        c_err = sum(1 for s in all_stats if s == 0)

        perf_b = ready_before.get("checks", {}).get("performance")
        perf_a = ready_after.get("checks", {}).get("performance")
        if isinstance(perf_b, dict) and isinstance(perf_a, dict):
            cache_b = perf_b.get("cache", {})
            cache_a = perf_a.get("cache", {})
            hits_d: int | None = max(0, int(cache_a.get("hits", 0)) - int(cache_b.get("hits", 0)))
            misses_d: int | None = max(0, int(cache_a.get("misses", 0)) - int(cache_b.get("misses", 0)))
            cache_ratio: float | None = round(hits_d / max(1, hits_d + misses_d), 4)
            rl_b = perf_b.get("rate_limiter", {})
            rl_a = perf_a.get("rate_limiter", {})
            rl_rejected_d: int | None = max(0, int(rl_a.get("rejected", 0)) - int(rl_b.get("rejected", 0)))
            slow_q_d: int | None = max(
                0,
                int(perf_a.get("queries", {}).get("slow_queries", 0))
                - int(perf_b.get("queries", {}).get("slow_queries", 0)),
            )
            slow_r_d: int | None = max(
                0,
                int(perf_a.get("queries", {}).get("slow_requests", 0))
                - int(perf_b.get("queries", {}).get("slow_requests", 0)),
            )
        else:
            hits_d = None
            misses_d = None
            cache_ratio = None
            rl_rejected_d = None
            slow_q_d = None
            slow_r_d = None

        sql_b_cnt = int(bench_before.get("sql", {}).get("count", 0))
        sql_a_cnt = int(bench_after.get("sql", {}).get("count", 0))

        telemetry_delta = {
            "cache_hits_delta": hits_d,
            "cache_misses_delta": misses_d,
            "cache_hit_ratio": cache_ratio,
            "rate_limit_rejected_delta": rl_rejected_d,
            "sql_total_queries_delta": max(0, sql_a_cnt - sql_b_cnt) if (bench_before and bench_after) else None,
            "sql_latency_snapshot": bench_after.get("sql", {}),
            "pool_snapshot": bench_after.get("pool", {}),
            "app_slow_queries_delta": slow_q_d,
            "app_slow_requests_delta": slow_r_d,
        }

        resource_usage = {
            "server_cpu_pct_avg": round(sum(cpu_samples) / len(cpu_samples), 2) if cpu_samples else None,
            "server_cpu_pct_max": round(max(cpu_samples), 2) if cpu_samples else None,
            "server_rss_mb_avg": round(sum(rss_mb_samples) / len(rss_mb_samples), 2) if rss_mb_samples else None,
            "server_rss_mb_max": round(max(rss_mb_samples), 2) if rss_mb_samples else None,
        }

        return ProfileResult(
            profile=profile,
            elapsed_seconds=total_elapsed,
            total_requests=total_reqs,
            successful_2xx=succ_2xx,
            client_4xx_non_429=c_4xx,
            rate_limited_429=c_429,
            server_5xx=c_5xx,
            transport_errors=c_err,
            error_rate_5xx=(c_5xx + c_err) / max(1, total_reqs),
            overall_rps=total_reqs / max(0.001, total_elapsed),
            latency_ms={
                "p50": percentile(all_lats_sorted, 0.50),
                "p90": percentile(all_lats_sorted, 0.90),
                "p95": percentile(all_lats_sorted, 0.95),
                "p99": percentile(all_lats_sorted, 0.99),
                "max": round(all_lats_sorted[-1], 3) if all_lats_sorted else 0.0,
                "mean": round(sum(all_lats_sorted) / len(all_lats_sorted), 3) if all_lats_sorted else 0.0,
            },
            endpoints=endpoint_stats,
            telemetry_delta=telemetry_delta,
            resource_usage=resource_usage,
            cleanup_notes=[
                f"Isolated synthetic benchmark grievances created during {profile.name}: {len(created_refs)}"
            ],
        )


def run_benchmark_profiles_sync(
    *,
    base_url: str,
    seed_meta: dict[str, Any],
    profile_names: list[str],
    config: BenchmarkConfig | None = None,
    server_pid: int | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    custom_overrides: dict[str, dict[str, float | int]] | None = None,
) -> list[ProfileResult]:
    """Execute one or more named load profiles synchronously and return structured results."""
    cfg = config or BenchmarkConfig()
    runner = AsyncLoadRunner(
        base_url=base_url,
        seed_meta=seed_meta,
        weights=cfg.weights,
        server_pid=server_pid,
        transport=transport,
    )

    async def _run_all() -> list[ProfileResult]:
        out: list[ProfileResult] = []
        for pname in profile_names:
            base_prof = DEFAULT_PROFILES[pname]
            ov = (custom_overrides or {}).get(pname) or {}
            prof = LoadProfile(
                name=base_prof.name,
                description=base_prof.description,
                virtual_users=int(ov.get("virtual_users", base_prof.virtual_users)),
                duration_seconds=float(ov.get("duration_seconds", base_prof.duration_seconds)),
                ramp_up_seconds=float(ov.get("ramp_up_seconds", base_prof.ramp_up_seconds)),
                think_time_ms=float(ov.get("think_time_ms", base_prof.think_time_ms)),
                burst_mode=base_prof.burst_mode,
            )
            res = await runner.run_profile(prof)
            print(
                f"[profile:{prof.name}] reqs={res.total_requests} 2xx={res.successful_2xx} "
                f"4xx={res.client_4xx_non_429} 429={res.rate_limited_429} 5xx={res.server_5xx} "
                f"err={res.transport_errors} rps={res.overall_rps:.1f} p95={res.latency_ms['p95']:.1f}ms",
                flush=True,
            )
            out.append(res)
        return out

    return asyncio.run(_run_all())
