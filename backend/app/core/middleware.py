"""Reliability, correlation, distributed rate-limiting, timing, and error-handling middleware (Phase 6)."""

from __future__ import annotations

import logging
import re
import threading
import time
from typing import Any, Callable
from uuid import uuid4

from starlette.concurrency import run_in_threadpool

from fastapi import FastAPI, HTTPException, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import event
from sqlalchemy.engine import Engine
from sqlalchemy.exc import InterfaceError, OperationalError, TimeoutError as SQLAlchemyTimeoutError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import Settings, settings
from app.services.rate_limit_service import (
    DistributedRateLimiter,
    RateLimitDecision,
    SlidingWindowRateLimiter,
    extract_client_ip,
)

logger = logging.getLogger("mastermind.security")

_SAFE_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{4,64}$")
_SECRET_LEAK_RE = re.compile(
    r"(postgres(?:ql)?(?:\+psycopg)?://[^\s]+|AIza[0-9A-Za-z\-_]{10,}|lsv2_[0-9A-Za-z\-_]{10,}|Bearer\s+[A-Za-z0-9\-._~+/]+=*)",
    re.IGNORECASE,
)


def resolve_request_id(request: Request) -> str:
    """Return validated X-Request-ID from state/header or generate a fresh UUID."""
    existing = getattr(request.state, "request_id", None)
    if isinstance(existing, str) and existing:
        return existing
    raw_header = (request.headers.get("X-Request-ID") or "").strip()
    if raw_header and _SAFE_REQUEST_ID_RE.match(raw_header):
        request.state.request_id = raw_header
        return raw_header
    generated = str(uuid4())
    request.state.request_id = generated
    return generated


def sanitize_public_error_text(detail: object) -> str:
    """Strip credentials, tokens, or connection URIs before returning error text."""
    text = str(detail or "Request could not be processed.")
    return _SECRET_LEAK_RE.sub("[REDACTED]", text)[:300]


_PERF_LOGGER = logging.getLogger("mastermind.performance")


def _extract_client_ip(
    request: Request,
    *,
    app_settings: Settings = settings,
) -> str:
    return extract_client_ip(request, trusted_proxy_cidrs=app_settings.trusted_proxy_cidrs)


def _install_query_timing_hooks(app: FastAPI, *, db_engine: Engine | None, app_settings: Settings) -> None:
    """Attach thread-safe SQL duration telemetry on runtime engines without exposing SQL params."""
    perf_lock = threading.Lock()
    perf_state: dict[str, Any] = {
        "total_queries": 0,
        "slow_queries": 0,
        "max_query_ms": 0.0,
        "last_request_ms": 0.0,
        "slow_requests": 0,
        "total_requests": 0,
        "status_2xx": 0,
        "status_4xx": 0,
        "status_5xx": 0,
        "auth_failures": 0,
        "rate_limited_429": 0,
        "lock_contention_409": 0,
        "pool_timeouts": 0,
        "db_errors": 0,
    }
    app.state.perf_metrics = perf_state
    app.state.perf_lock = perf_lock

    if db_engine is None or getattr(db_engine, "_mastermind_perf_hooked", False):
        return

    threshold_ms = float(app_settings.slow_query_threshold_ms)

    @event.listens_for(db_engine, "before_cursor_execute")
    def _before_sql(conn, cursor, statement, parameters, context, executemany):
        if context is not None:
            context._mastermind_sql_start = time.perf_counter()

    @event.listens_for(db_engine, "after_cursor_execute")
    def _after_sql(conn, cursor, statement, parameters, context, executemany):
        started = getattr(context, "_mastermind_sql_start", None) if context is not None else None
        if started is None:
            return
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        with perf_lock:
            perf_state["total_queries"] += 1
            if elapsed_ms > perf_state["max_query_ms"]:
                perf_state["max_query_ms"] = round(elapsed_ms, 2)
            if elapsed_ms >= threshold_ms:
                perf_state["slow_queries"] += 1
                verb = str(statement or "").lstrip().split(" ", 1)[0].upper()[:16]
                _PERF_LOGGER.warning("Slow SQL query detected op=%s duration_ms=%.2f", verb, elapsed_ms)

    db_engine._mastermind_perf_hooked = True  # type: ignore[attr-defined]


def _apply_security_headers(response: Response, *, request_id: str, path: str) -> None:
    response.headers["X-Request-ID"] = request_id
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if path.startswith("/api/auth/"):
        response.headers.setdefault("Cache-Control", "no-store")


def install_reliability_middleware(
    app: FastAPI,
    *,
    app_settings: Settings = settings,
    db_engine: Engine | None = None,
) -> None:
    """Attach X-Request-ID correlation, distributed rate limiting, latency telemetry, and sanitized handlers."""
    limiter = getattr(app.state, "rate_limiter", None)
    if not isinstance(limiter, (DistributedRateLimiter, SlidingWindowRateLimiter)):
        limiter = DistributedRateLimiter(app_settings=app_settings, db_engine=db_engine)
        app.state.rate_limiter = limiter
    elif isinstance(limiter, DistributedRateLimiter) and db_engine is not None:
        limiter.attach_engine(db_engine)

    _install_query_timing_hooks(app, db_engine=db_engine, app_settings=app_settings)

    @app.middleware("http")
    async def request_correlation_and_rate_limit_middleware(
        request: Request,
        call_next: Callable[[Request], Response],
    ) -> Response:
        req_started = time.perf_counter()
        request_id = resolve_request_id(request)
        path = request.url.path
        active_limiter = getattr(request.app.state, "rate_limiter", limiter)
        client_ip = _extract_client_ip(request, app_settings=app_settings)

        if hasattr(active_limiter, "check_request"):
            decision: RateLimitDecision = await run_in_threadpool(
                active_limiter.check_request,
                path=path,
                client_ip=client_ip,
                method=request.method,
            )
            allowed = decision.allowed
            limit = decision.limit
            remaining = decision.remaining
            retry_after = decision.retry_after_seconds
            fail_closed = decision.fail_closed
        else:
            allowed, limit, remaining, retry_after = active_limiter.check(
                path=path,
                client_ip=client_ip,
            )
            fail_closed = False

        if not allowed:
            if fail_closed:
                resp = JSONResponse(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    content={
                        "error": "rate_limiter_unavailable",
                        "detail": "Authentication rate protection is temporarily unavailable. Please retry shortly.",
                        "request_id": request_id,
                    },
                    headers={"Retry-After": str(retry_after)},
                )
            else:
                resp = JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    content={
                        "error": "rate_limit_exceeded",
                        "detail": "Rate limit exceeded. Please wait before retrying.",
                        "request_id": request_id,
                    },
                    headers={
                        "Retry-After": str(retry_after),
                        "X-RateLimit-Limit": str(limit),
                        "X-RateLimit-Remaining": "0",
                    },
                )
            perf_lock_early = getattr(request.app.state, "perf_lock", None)
            perf_state_early = getattr(request.app.state, "perf_metrics", None)
            if perf_lock_early is not None and isinstance(perf_state_early, dict):
                with perf_lock_early:
                    perf_state_early["total_requests"] += 1
                    if fail_closed:
                        perf_state_early["status_5xx"] += 1
                    else:
                        perf_state_early["status_4xx"] += 1
                        perf_state_early["rate_limited_429"] += 1
            _apply_security_headers(resp, request_id=request_id, path=path)
            return resp

        try:
            response = await call_next(request)
        except SQLAlchemyTimeoutError as exc:
            perf_lock_err = getattr(request.app.state, "perf_lock", None)
            perf_state_err = getattr(request.app.state, "perf_metrics", None)
            if perf_lock_err is not None and isinstance(perf_state_err, dict):
                with perf_lock_err:
                    perf_state_err["pool_timeouts"] += 1
                    perf_state_err["db_errors"] += 1
            logger.warning(
                "Database connection pool exhausted request_id=%s path=%s exc_type=%s",
                request_id,
                path,
                type(exc).__name__,
            )
            response = JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={
                    "error": "database_pool_exhausted",
                    "detail": "Database connection capacity is temporarily saturated. Please retry shortly.",
                    "request_id": request_id,
                },
                headers={"Retry-After": "5"},
            )
        except (OperationalError, InterfaceError) as exc:
            perf_lock_err = getattr(request.app.state, "perf_lock", None)
            perf_state_err = getattr(request.app.state, "perf_metrics", None)
            if perf_lock_err is not None and isinstance(perf_state_err, dict):
                with perf_lock_err:
                    perf_state_err["db_errors"] += 1
            logger.warning(
                "Database temporary connection error request_id=%s path=%s exc_type=%s",
                request_id,
                path,
                type(exc).__name__,
            )
            response = JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={
                    "error": "database_unavailable",
                    "detail": "Database connectivity is temporarily unavailable. Please retry shortly.",
                    "request_id": request_id,
                },
                headers={"Retry-After": "5"},
            )
        except Exception as exc:
            logger.exception(
                "Unhandled server exception request_id=%s path=%s exc_type=%s",
                request_id,
                path,
                type(exc).__name__,
            )
            response = JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={
                    "error": "internal_server_error",
                    "detail": "An unexpected internal error occurred. Reference X-Request-ID for diagnostics.",
                    "request_id": request_id,
                },
            )

        elapsed_ms = round((time.perf_counter() - req_started) * 1000.0, 2)
        perf_lock = getattr(request.app.state, "perf_lock", None)
        perf_state = getattr(request.app.state, "perf_metrics", None)
        if perf_lock is not None and isinstance(perf_state, dict):
            with perf_lock:
                perf_state["last_request_ms"] = elapsed_ms
                perf_state["total_requests"] += 1
                sc = int(response.status_code)
                if 200 <= sc < 300:
                    perf_state["status_2xx"] += 1
                elif 400 <= sc < 500:
                    perf_state["status_4xx"] += 1
                    if sc in {401, 403}:
                        perf_state["auth_failures"] += 1
                    elif sc == 409:
                        perf_state["lock_contention_409"] += 1
                    elif sc == 429:
                        perf_state["rate_limited_429"] += 1
                elif sc >= 500:
                    perf_state["status_5xx"] += 1
                if elapsed_ms >= float(app_settings.slow_request_threshold_ms):
                    perf_state["slow_requests"] += 1
                    _PERF_LOGGER.warning(
                        "Slow API request method=%s path=%s duration_ms=%.2f request_id=%s",
                        request.method,
                        path,
                        elapsed_ms,
                        request_id,
                    )

        response.headers["X-Response-Time-Ms"] = f"{elapsed_ms:.2f}"
        if limit > 0:
            response.headers.setdefault("X-RateLimit-Limit", str(limit))
            response.headers.setdefault("X-RateLimit-Remaining", str(remaining))
        _apply_security_headers(response, request_id=request_id, path=path)
        return response

    @app.exception_handler(StarletteHTTPException)
    async def sanitized_http_exception_handler(
        request: Request,
        exc: StarletteHTTPException,
    ) -> JSONResponse:
        request_id = resolve_request_id(request)
        detail = (
            exc.detail
            if isinstance(exc.detail, str) and not _SECRET_LEAK_RE.search(exc.detail)
            else sanitize_public_error_text(exc.detail)
        )
        resp = JSONResponse(
            status_code=exc.status_code,
            content={"detail": detail, "request_id": request_id},
            headers=dict(exc.headers or {}),
        )
        _apply_security_headers(resp, request_id=request_id, path=request.url.path)
        return resp

    @app.exception_handler(HTTPException)
    async def sanitized_fastapi_http_exception_handler(
        request: Request,
        exc: HTTPException,
    ) -> JSONResponse:
        request_id = resolve_request_id(request)
        detail = (
            exc.detail
            if isinstance(exc.detail, str) and not _SECRET_LEAK_RE.search(exc.detail)
            else sanitize_public_error_text(exc.detail)
        )
        resp = JSONResponse(
            status_code=exc.status_code,
            content={"detail": detail, "request_id": request_id},
            headers=dict(exc.headers or {}),
        )
        _apply_security_headers(resp, request_id=request_id, path=request.url.path)
        return resp

    @app.exception_handler(RequestValidationError)
    async def sanitized_validation_exception_handler(
        request: Request,
        exc: RequestValidationError,
    ) -> JSONResponse:
        request_id = resolve_request_id(request)
        sanitized_errors = [
            {
                "loc": err.get("loc", ()),
                "msg": sanitize_public_error_text(err.get("msg", "Invalid value")),
                "type": err.get("type", "value_error"),
            }
            for err in exc.errors()
        ]
        resp = JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": "validation_error",
                "detail": sanitized_errors,
                "request_id": request_id,
            },
        )
        _apply_security_headers(resp, request_id=request_id, path=request.url.path)
        return resp

    @app.exception_handler(Exception)
    async def sanitized_unhandled_exception_handler(
        request: Request,
        exc: Exception,
    ) -> JSONResponse:
        request_id = resolve_request_id(request)
        logger.exception(
            "Unhandled application error request_id=%s path=%s exc_type=%s",
            request_id,
            request.url.path,
            type(exc).__name__,
        )
        resp = JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": "internal_server_error",
                "detail": "An unexpected internal error occurred. Reference X-Request-ID for diagnostics.",
                "request_id": request_id,
            },
        )
        _apply_security_headers(resp, request_id=request_id, path=request.url.path)
        return resp
