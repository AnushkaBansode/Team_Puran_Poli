"""Distributed database-backed rate limiting with proxy validation & outage policy (Phase 6)."""

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import ipaddress
import logging
import threading
import time
from typing import Any

from fastapi import Request
from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, settings
from app.db.models import RateLimitCounter

logger = logging.getLogger("mastermind.ratelimit")

_SENSITIVE_BUCKETS = frozenset({"auth_login", "auth_register", "auth_forgot_password", "auth_reset", "auth"})


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    limit: int
    remaining: int
    retry_after_seconds: int
    bucket: str | None = None
    fail_closed: bool = False


def extract_client_ip(
    request: Request,
    *,
    trusted_proxy_cidrs: list[str] | tuple[str, ...] = (),
) -> str:
    """Return peer IP safely, honoring X-Forwarded-For only from configured trusted proxies."""
    direct_host = request.client.host if request.client and request.client.host else "unknown"
    if not trusted_proxy_cidrs or direct_host == "unknown":
        return direct_host

    try:
        peer_ip = ipaddress.ip_address(direct_host)
    except ValueError:
        return direct_host

    trusted_nets = []
    for raw_cidr in trusted_proxy_cidrs:
        try:
            trusted_nets.append(ipaddress.ip_network(str(raw_cidr).strip(), strict=False))
        except ValueError:
            continue

    if not any(peer_ip in net for net in trusted_nets):
        return direct_host

    forwarded_for = (request.headers.get("X-Forwarded-For") or "").strip()
    if not forwarded_for:
        return direct_host

    hops = [part.strip() for part in forwarded_for.split(",") if part.strip()]
    for hop in reversed(hops):
        try:
            hop_ip = ipaddress.ip_address(hop)
        except ValueError:
            return direct_host
        if not any(hop_ip in net for net in trusted_nets):
            return str(hop_ip)
    return hops[0]


def hash_rate_limit_identity(bucket: str, client_ip: str, *, key_material: str) -> str:
    """Build privacy-conscious non-reversible DB bucket key (never stores raw client IP)."""
    digest = hmac.new(
        (key_material or "mastermind-rate-limit-default").encode("utf-8"),
        f"{bucket}:{client_ip or 'unknown'}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]
    return f"{bucket}:{digest}"


def resolve_bucket_policy(
    *,
    path: str,
    method: str,
    app_settings: Settings,
) -> tuple[str, int, int] | None:
    """Map endpoint path & method to `(bucket_name, max_requests, window_seconds)` or None if exempt."""
    normalized_method = (method or "GET").upper()
    if path in {"/api/health", "/api/health/ready", "/docs", "/openapi.json", "/redoc"}:
        return None

    if path in {"/api/auth/login", "/api/auth/citizen-login"}:
        return (
            "auth_login",
            min(int(app_settings.auth_rate_limit_requests), int(app_settings.auth_login_rate_limit_requests)),
            int(app_settings.auth_rate_limit_window_seconds),
        )
    if path == "/api/auth/register":
        return (
            "auth_register",
            min(int(app_settings.auth_rate_limit_requests), int(app_settings.auth_register_rate_limit_requests)),
            int(app_settings.auth_register_rate_limit_window_seconds),
        )
    if path == "/api/auth/forgot-password":
        return (
            "auth_forgot_password",
            min(int(app_settings.auth_rate_limit_requests), int(app_settings.auth_reset_rate_limit_requests)),
            int(app_settings.auth_reset_rate_limit_window_seconds),
        )
    if path == "/api/auth/reset-password":
        return (
            "auth_reset",
            min(int(app_settings.auth_rate_limit_requests), int(app_settings.auth_reset_rate_limit_requests)),
            int(app_settings.auth_reset_rate_limit_window_seconds),
        )
    if path.startswith("/api/auth/"):
        return (
            "auth",
            int(app_settings.auth_rate_limit_requests),
            int(app_settings.auth_rate_limit_window_seconds),
        )
    if path in {"/api/intake/voice", "/api/intake/voice/transcribe"}:
        return (
            "voice",
            min(int(app_settings.intake_rate_limit_requests), int(app_settings.voice_rate_limit_requests)),
            min(int(app_settings.intake_rate_limit_window_seconds), int(app_settings.voice_rate_limit_window_seconds)),
        )
    if path.startswith("/api/intake/"):
        return (
            "intake",
            int(app_settings.intake_rate_limit_requests),
            int(app_settings.intake_rate_limit_window_seconds),
        )
    if (
        path == "/api/rag/precedents"
        or path == "/api/dashboard/sla-risk/sweep"
        or (normalized_method == "POST" and path in {"/api/grievances", "/api/incidents/link", "/api/civic-alerts/staff/drafts"})
        or (
            normalized_method == "POST"
            and path.startswith("/api/recurrence/hotspots/")
            and path.endswith("/analyze")
        )
        or (
            normalized_method == "POST"
            and path.startswith("/api/department-tasks/grievances/")
            and path.endswith("/suggest-plan")
        )
    ):
        return (
            "ai",
            int(app_settings.ai_endpoint_rate_limit_requests),
            int(app_settings.ai_endpoint_rate_limit_window_seconds),
        )
    if path.startswith("/api/"):
        return (
            "public_api",
            int(app_settings.public_api_rate_limit_requests),
            int(app_settings.public_api_rate_limit_window_seconds),
        )
    return None


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window limiter used as memory mode and resilient fallback."""

    def __init__(self, app_settings: Settings = settings) -> None:
        self._settings = app_settings
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def check_bucket(
        self,
        *,
        bucket: str,
        client_ip: str,
        max_requests: int,
        window_seconds: int,
        now: float | None = None,
    ) -> RateLimitDecision:
        current = now if now is not None else time.monotonic()
        cutoff = current - window_seconds
        key = (bucket, client_ip or "unknown")
        with self._lock:
            queue = self._hits[key]
            while queue and queue[0] <= cutoff:
                queue.popleft()
            if len(queue) >= max_requests:
                oldest = queue[0]
                retry_after = max(1, int(window_seconds - (current - oldest)) + 1)
                return RateLimitDecision(
                    allowed=False,
                    limit=max_requests,
                    remaining=0,
                    retry_after_seconds=retry_after,
                    bucket=bucket,
                )
            queue.append(current)
            remaining = max(0, max_requests - len(queue))
            return RateLimitDecision(
                allowed=True,
                limit=max_requests,
                remaining=remaining,
                retry_after_seconds=0,
                bucket=bucket,
            )

    def check(
        self,
        *,
        path: str,
        client_ip: str,
        method: str = "GET",
        now: float | None = None,
    ) -> tuple[bool, int, int, int]:
        if not self._settings.rate_limit_enabled:
            return True, 0, 0, 0
        policy = resolve_bucket_policy(path=path, method=method, app_settings=self._settings)
        if policy is None:
            return True, 0, 0, 0
        bucket, max_requests, window_seconds = policy
        dec = self.check_bucket(
            bucket=bucket,
            client_ip=client_ip,
            max_requests=max_requests,
            window_seconds=window_seconds,
            now=now,
        )
        return dec.allowed, dec.limit, dec.remaining, dec.retry_after_seconds

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


class DistributedRateLimiter:
    """Database-backed shared fixed-window atomic rate limiter with configured outage policy.

    - PostgreSQL & SQLite use atomic `ON CONFLICT ... DO UPDATE SET request_count = request_count + 1`.
    - Outage policy:
      - Missing `rate_limit_counters` table (pre-migration deployment window): degrades cleanly to memory fallback.
      - Transient DB error on sensitive auth endpoints (`auth*`): fail-closed (HTTP 503) when
        `rate_limit_sensitive_fail_closed=True`.
      - Transient DB error on public/intake endpoints: fail-open via memory fallback to preserve availability.
    """

    def __init__(
        self,
        app_settings: Settings = settings,
        *,
        db_engine: Engine | None = None,
    ) -> None:
        self._settings = app_settings
        self._db_engine = db_engine
        self._session_factory = (
            sessionmaker(bind=db_engine, autoflush=False, autocommit=False, future=True)
            if db_engine is not None
            else None
        )
        self._memory_fallback = SlidingWindowRateLimiter(app_settings=app_settings)
        self._sqlite_guard = threading.Lock()
        self._metrics_lock = threading.Lock()
        self._check_counter = 0
        self._metrics: dict[str, Any] = {
            "total_checks": 0,
            "allowed": 0,
            "rejected": 0,
            "db_errors": 0,
            "consecutive_db_errors": 0,
            "fallback_uses": 0,
            "fail_closed_blocks": 0,
            "rejected_by_bucket": defaultdict(int),
        }

    def attach_engine(self, db_engine: Engine | None) -> None:
        self._db_engine = db_engine
        self._session_factory = (
            sessionmaker(bind=db_engine, autoflush=False, autocommit=False, future=True)
            if db_engine is not None
            else None
        )

    def _record_decision(self, decision: RateLimitDecision) -> RateLimitDecision:
        with self._metrics_lock:
            self._metrics["total_checks"] += 1
            if decision.allowed:
                self._metrics["allowed"] += 1
            else:
                self._metrics["rejected"] += 1
                if decision.bucket:
                    self._metrics["rejected_by_bucket"][decision.bucket] += 1
                if decision.fail_closed:
                    self._metrics["fail_closed_blocks"] += 1
        return decision

    def _atomic_db_increment(
        self,
        db: Session,
        *,
        bucket_key: str,
        window_seconds: int,
        now_utc: datetime,
    ) -> tuple[int, int]:
        epoch_sec = int(now_utc.timestamp())
        window_start = (epoch_sec // window_seconds) * window_seconds
        window_end = window_start + window_seconds
        retry_after = max(1, window_end - epoch_sec)
        expires_at = datetime.fromtimestamp(window_end + 60, tz=timezone.utc)

        bind = db.get_bind()
        dialect = bind.dialect.name if bind is not None else "sqlite"

        if dialect == "postgresql":
            stmt = (
                pg_insert(RateLimitCounter)
                .values(
                    bucket_key=bucket_key,
                    window_start_epoch=window_start,
                    request_count=1,
                    expires_at=expires_at,
                    updated_at=now_utc,
                )
                .on_conflict_do_update(
                    index_elements=[RateLimitCounter.bucket_key, RateLimitCounter.window_start_epoch],
                    set_={
                        "request_count": RateLimitCounter.request_count + 1,
                        "expires_at": expires_at,
                        "updated_at": now_utc,
                    },
                )
                .returning(RateLimitCounter.request_count)
            )
            count = int(db.execute(stmt).scalar_one())
            if self._check_counter % 100 == 0:
                db.execute(
                    delete(RateLimitCounter).where(
                        RateLimitCounter.expires_at < (now_utc - timedelta(seconds=60))
                    )
                )
            db.commit()
            return count, retry_after

        with self._sqlite_guard:
            stmt = (
                sqlite_insert(RateLimitCounter)
                .values(
                    bucket_key=bucket_key,
                    window_start_epoch=window_start,
                    request_count=1,
                    expires_at=expires_at,
                    updated_at=now_utc,
                )
                .on_conflict_do_update(
                    index_elements=[RateLimitCounter.bucket_key, RateLimitCounter.window_start_epoch],
                    set_={
                        "request_count": RateLimitCounter.request_count + 1,
                        "expires_at": expires_at,
                        "updated_at": now_utc,
                    },
                )
                .returning(RateLimitCounter.request_count)
            )
            count = int(db.execute(stmt).scalar_one())
            if self._check_counter % 100 == 0:
                db.execute(
                    delete(RateLimitCounter).where(
                        RateLimitCounter.expires_at < (now_utc - timedelta(seconds=60))
                    )
                )
            db.commit()
            return count, retry_after

    def check_request(
        self,
        *,
        path: str,
        client_ip: str,
        method: str = "GET",
        now_utc: datetime | None = None,
    ) -> RateLimitDecision:
        if not self._settings.rate_limit_enabled:
            return RateLimitDecision(allowed=True, limit=0, remaining=0, retry_after_seconds=0)

        policy = resolve_bucket_policy(path=path, method=method, app_settings=self._settings)
        if policy is None:
            return RateLimitDecision(allowed=True, limit=0, remaining=0, retry_after_seconds=0)

        bucket, max_requests, window_seconds = policy
        if self._settings.rate_limit_backend == "memory" or self._session_factory is None:
            with self._metrics_lock:
                self._metrics["fallback_uses"] += 1
            return self._record_decision(
                self._memory_fallback.check_bucket(
                    bucket=bucket,
                    client_ip=client_ip,
                    max_requests=max_requests,
                    window_seconds=window_seconds,
                )
            )

        self._check_counter += 1
        current_utc = now_utc or datetime.now(timezone.utc)
        bucket_key = hash_rate_limit_identity(
            bucket,
            client_ip,
            key_material=self._settings.auth_secret_key or "mastermind-rate-limit",
        )
        db: Session | None = None
        try:
            db = self._session_factory()
            count, retry_after = self._atomic_db_increment(
                db,
                bucket_key=bucket_key,
                window_seconds=window_seconds,
                now_utc=current_utc,
            )
            with self._metrics_lock:
                self._metrics["consecutive_db_errors"] = 0
            allowed = count <= max_requests
            remaining = max(0, max_requests - count) if allowed else 0
            return self._record_decision(
                RateLimitDecision(
                    allowed=allowed,
                    limit=max_requests,
                    remaining=remaining,
                    retry_after_seconds=0 if allowed else retry_after,
                    bucket=bucket,
                )
            )
        except (ProgrammingError, OperationalError) as exc:
            if db is not None:
                try:
                    db.rollback()
                except Exception:
                    pass
            msg = str(exc).lower()
            is_missing_table = "rate_limit_counters" in msg and (
                "no such table" in msg or "does not exist" in msg or "undefinedtable" in msg
            )
            if is_missing_table:
                with self._metrics_lock:
                    self._metrics["fallback_uses"] += 1
                return self._record_decision(
                    self._memory_fallback.check_bucket(
                        bucket=bucket,
                        client_ip=client_ip,
                        max_requests=max_requests,
                        window_seconds=window_seconds,
                    )
                )
            with self._metrics_lock:
                self._metrics["db_errors"] += 1
                self._metrics["consecutive_db_errors"] += 1
            logger.warning(
                "Distributed rate limiter DB error on bucket=%s (%s).",
                bucket,
                type(exc).__name__,
            )
            if (
                bucket in _SENSITIVE_BUCKETS
                and self._settings.rate_limit_sensitive_fail_closed
                and self._settings.is_production()
            ):
                return self._record_decision(
                    RateLimitDecision(
                        allowed=False,
                        limit=max_requests,
                        remaining=0,
                        retry_after_seconds=5,
                        bucket=bucket,
                        fail_closed=True,
                    )
                )
            with self._metrics_lock:
                self._metrics["fallback_uses"] += 1
            return self._record_decision(
                self._memory_fallback.check_bucket(
                    bucket=bucket,
                    client_ip=client_ip,
                    max_requests=max_requests,
                    window_seconds=window_seconds,
                )
            )
        except Exception as exc:
            if db is not None:
                try:
                    db.rollback()
                except Exception:
                    pass
            with self._metrics_lock:
                self._metrics["db_errors"] += 1
                self._metrics["consecutive_db_errors"] += 1
            logger.warning(
                "Unexpected distributed rate limiter failure on bucket=%s (%s).",
                bucket,
                type(exc).__name__,
            )
            if (
                bucket in _SENSITIVE_BUCKETS
                and self._settings.rate_limit_sensitive_fail_closed
                and self._settings.is_production()
            ):
                return self._record_decision(
                    RateLimitDecision(
                        allowed=False,
                        limit=max_requests,
                        remaining=0,
                        retry_after_seconds=5,
                        bucket=bucket,
                        fail_closed=True,
                    )
                )
            with self._metrics_lock:
                self._metrics["fallback_uses"] += 1
            return self._record_decision(
                self._memory_fallback.check_bucket(
                    bucket=bucket,
                    client_ip=client_ip,
                    max_requests=max_requests,
                    window_seconds=window_seconds,
                )
            )
        finally:
            if db is not None:
                try:
                    db.close()
                except Exception:
                    pass

    def check(self, *, path: str, client_ip: str, method: str = "GET") -> tuple[bool, int, int, int]:
        decision = self.check_request(path=path, client_ip=client_ip, method=method)
        return decision.allowed, decision.limit, decision.remaining, decision.retry_after_seconds

    def reset(self) -> None:
        self._memory_fallback.reset()
        if self._session_factory is None:
            return
        db: Session | None = None
        try:
            db = self._session_factory()
            db.execute(delete(RateLimitCounter))
            db.commit()
        except Exception:
            if db is not None:
                try:
                    db.rollback()
                except Exception:
                    pass
        finally:
            if db is not None:
                try:
                    db.close()
                except Exception:
                    pass

    def get_metrics(self) -> dict[str, Any]:
        with self._metrics_lock:
            return {
                "backend": self._settings.rate_limit_backend if self._session_factory is not None else "memory_fallback",
                "total_checks": int(self._metrics["total_checks"]),
                "allowed": int(self._metrics["allowed"]),
                "rejected": int(self._metrics["rejected"]),
                "db_errors": int(self._metrics["db_errors"]),
                "fallback_uses": int(self._metrics["fallback_uses"]),
                "fail_closed_blocks": int(self._metrics["fail_closed_blocks"]),
                "rejected_by_bucket": dict(self._metrics["rejected_by_bucket"]),
            }
