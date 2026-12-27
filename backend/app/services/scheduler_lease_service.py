"""Database-backed distributed scheduler lease coordination & fencing (Phase 5)."""

from __future__ import annotations

from contextlib import nullcontext
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import logging
import os
import socket
import threading
import time
from typing import Any, Callable
from uuid import uuid4

from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import SchedulerLease
from app.services.concurrency_service import (
    acquire_entity_process_lock,
    ensure_savepoint_outer_transaction,
    is_postgresql_session,
)

logger = logging.getLogger("mastermind.scheduler.lease")

ENTITY_NS_SCHEDULER_LEASE = "scheduler_lease"


class SchedulerLeaseLostError(RuntimeError):
    """Raised when a worker loses or expires its distributed scheduler lease."""


@dataclass(frozen=True)
class SchedulerLeaseGrant:
    acquired: bool
    lease_name: str
    owner_id: str
    fencing_token: int
    lease_expires_at: datetime | None
    current_owner_id: str | None = None
    execution_status: str = "IDLE"


@dataclass(frozen=True)
class SchedulerLeaseFence:
    lease_name: str
    owner_id: str
    fencing_token: int
    lease_lost_event: threading.Event | None = None


def generate_scheduler_owner_id(prefix: str = "sla-worker") -> str:
    """Build a unique per-instance worker identity without exposing credentials."""
    host = socket.gethostname()[:32] or "host"
    return f"{prefix}:{host}:{os.getpid()}:{uuid4().hex[:8]}"


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _sqlite_lock_ctx(db: Session, lease_name: str):
    """Serialize SQLite in-process test writes; PostgreSQL relies solely on DB row locks."""
    if is_postgresql_session(db):
        return nullcontext()
    return acquire_entity_process_lock(ENTITY_NS_SCHEDULER_LEASE, lease_name)


def _ensure_seed_row(db: Session, lease_name: str, now: datetime) -> None:
    exists = db.scalar(
        select(SchedulerLease.lease_name).where(SchedulerLease.lease_name == lease_name)
    )
    if exists is not None:
        return
    try:
        ensure_savepoint_outer_transaction(db)
        with db.begin_nested():
            db.add(
                SchedulerLease(
                    lease_name=lease_name,
                    owner_id=None,
                    fencing_token=0,
                    execution_status="IDLE",
                    updated_at=now,
                )
            )
            db.flush()
    except IntegrityError:
        pass


def acquire_or_refresh_scheduler_lease(
    db: Session,
    *,
    lease_name: str,
    owner_id: str,
    lease_ttl_seconds: float,
    expected_fencing_token: int | None = None,
    now: datetime | None = None,
) -> SchedulerLeaseGrant:
    """Atomically acquire an unowned/expired lease (incrementing fencing_token) or refresh active own lease."""
    current_time = _as_utc(now) or datetime.now(timezone.utc)
    new_expiry = current_time + timedelta(seconds=float(lease_ttl_seconds))

    with _sqlite_lock_ctx(db, lease_name):
        try:
            _ensure_seed_row(db, lease_name, current_time)
            db.commit()

            # 1. If caller expects it already holds an active unexpired token, atomically refresh it.
            if expected_fencing_token is not None:
                refresh_stmt = (
                    update(SchedulerLease)
                    .where(
                        SchedulerLease.lease_name == lease_name,
                        SchedulerLease.owner_id == owner_id,
                        SchedulerLease.fencing_token == int(expected_fencing_token),
                        SchedulerLease.lease_expires_at.is_not(None),
                        SchedulerLease.lease_expires_at > current_time,
                    )
                    .values(
                        lease_expires_at=new_expiry,
                        last_heartbeat_at=current_time,
                        execution_status="RUNNING",
                        last_started_at=current_time,
                        updated_at=current_time,
                    )
                    .returning(SchedulerLease.fencing_token, SchedulerLease.lease_expires_at)
                )
                refreshed = db.execute(refresh_stmt).first()
                if refreshed is not None:
                    db.commit()
                    return SchedulerLeaseGrant(
                        acquired=True,
                        lease_name=lease_name,
                        owner_id=owner_id,
                        fencing_token=int(refreshed[0]),
                        lease_expires_at=_as_utc(refreshed[1]),
                        current_owner_id=owner_id,
                        execution_status="RUNNING",
                    )

            # 2. Acquire unowned or expired lease atomically, bumping monotonic fencing_token.
            acquire_stmt = (
                update(SchedulerLease)
                .where(
                    SchedulerLease.lease_name == lease_name,
                    or_(
                        SchedulerLease.owner_id.is_(None),
                        SchedulerLease.lease_expires_at.is_(None),
                        SchedulerLease.lease_expires_at <= current_time,
                    ),
                )
                .values(
                    owner_id=owner_id,
                    fencing_token=SchedulerLease.fencing_token + 1,
                    lease_acquired_at=current_time,
                    last_heartbeat_at=current_time,
                    lease_expires_at=new_expiry,
                    execution_status="RUNNING",
                    last_started_at=current_time,
                    updated_at=current_time,
                )
                .returning(SchedulerLease.fencing_token, SchedulerLease.lease_expires_at)
            )
            claimed = db.execute(acquire_stmt).first()
            if claimed is not None:
                db.commit()
                return SchedulerLeaseGrant(
                    acquired=True,
                    lease_name=lease_name,
                    owner_id=owner_id,
                    fencing_token=int(claimed[0]),
                    lease_expires_at=_as_utc(claimed[1]),
                    current_owner_id=owner_id,
                    execution_status="RUNNING",
                )

            current_row = db.execute(
                select(
                    SchedulerLease.owner_id,
                    SchedulerLease.fencing_token,
                    SchedulerLease.lease_expires_at,
                    SchedulerLease.execution_status,
                ).where(SchedulerLease.lease_name == lease_name)
            ).first()
            db.commit()
            return SchedulerLeaseGrant(
                acquired=False,
                lease_name=lease_name,
                owner_id=owner_id,
                fencing_token=int(current_row[1]) if current_row is not None else 0,
                lease_expires_at=_as_utc(current_row[2]) if current_row is not None else None,
                current_owner_id=str(current_row[0]) if current_row is not None and current_row[0] else None,
                execution_status=str(current_row[3]) if current_row is not None else "IDLE",
            )
        except Exception:
            db.rollback()
            raise


def renew_scheduler_lease(
    db: Session,
    *,
    lease_name: str,
    owner_id: str,
    fencing_token: int,
    lease_ttl_seconds: float,
    now: datetime | None = None,
) -> datetime | None:
    """Conditionally extend lease expiry only if owner_id, fencing_token, and expiry are still valid."""
    current_time = _as_utc(now) or datetime.now(timezone.utc)
    new_expiry = current_time + timedelta(seconds=float(lease_ttl_seconds))

    with _sqlite_lock_ctx(db, lease_name):
        try:
            stmt = (
                update(SchedulerLease)
                .where(
                    SchedulerLease.lease_name == lease_name,
                    SchedulerLease.owner_id == owner_id,
                    SchedulerLease.fencing_token == int(fencing_token),
                    SchedulerLease.lease_expires_at.is_not(None),
                    SchedulerLease.lease_expires_at > current_time,
                )
                .values(
                    lease_expires_at=new_expiry,
                    last_heartbeat_at=current_time,
                    updated_at=current_time,
                )
                .returning(SchedulerLease.lease_expires_at)
            )
            row = db.execute(stmt).first()
            db.commit()
            return _as_utc(row[0]) if row is not None else None
        except Exception:
            db.rollback()
            raise


def assert_scheduler_lease_valid(
    db: Session,
    *,
    fence: SchedulerLeaseFence,
    now: datetime | None = None,
) -> None:
    """Verify lease ownership inside the caller's active transaction without committing.

    Uses a fenced conditional UPDATE inside the caller's transaction so PostgreSQL holds the
    lease row lock until transaction commit, closing TOCTOU gaps against concurrent stealers.
    """
    if fence.lease_lost_event is not None and fence.lease_lost_event.is_set():
        raise SchedulerLeaseLostError("Scheduler lease was marked lost by heartbeat monitor.")

    current_time = _as_utc(now) or datetime.now(timezone.utc)
    stmt = (
        update(SchedulerLease)
        .where(
            SchedulerLease.lease_name == fence.lease_name,
            SchedulerLease.owner_id == fence.owner_id,
            SchedulerLease.fencing_token == int(fence.fencing_token),
            SchedulerLease.lease_expires_at.is_not(None),
            SchedulerLease.lease_expires_at > current_time,
        )
        .values(updated_at=current_time)
    )
    res = db.execute(stmt)
    if int(getattr(res, "rowcount", 0) or 0) != 1:
        if fence.lease_lost_event is not None:
            fence.lease_lost_event.set()
        raise SchedulerLeaseLostError(
            f"Scheduler lease lost or expired for owner={fence.owner_id} token={fence.fencing_token}."
        )


def finalize_scheduler_lease_execution(
    db: Session,
    *,
    lease_name: str,
    owner_id: str,
    fencing_token: int,
    success: bool,
    processed_count: int | None = None,
    duration_ms: int | None = None,
    error_summary: str | None = None,
    now: datetime | None = None,
) -> bool:
    """Conditionally record sweep outcome only if caller still matches (owner_id, fencing_token)."""
    current_time = _as_utc(now) or datetime.now(timezone.utc)
    safe_error = (error_summary or "")[:500] if not success else None

    values: dict[str, Any] = {
        "execution_status": "IDLE" if success else "FAILED",
        "last_duration_ms": duration_ms,
        "last_processed_count": processed_count,
        "last_error_summary": safe_error,
        "updated_at": current_time,
    }
    if success:
        values["last_completed_at"] = current_time
    else:
        values["last_failed_at"] = current_time

    with _sqlite_lock_ctx(db, lease_name):
        try:
            stmt = (
                update(SchedulerLease)
                .where(
                    SchedulerLease.lease_name == lease_name,
                    SchedulerLease.owner_id == owner_id,
                    SchedulerLease.fencing_token == int(fencing_token),
                )
                .values(**values)
            )
            res = db.execute(stmt)
            db.commit()
            return int(getattr(res, "rowcount", 0) or 0) == 1
        except Exception:
            db.rollback()
            raise


def release_scheduler_lease(
    db: Session,
    *,
    lease_name: str,
    owner_id: str,
    fencing_token: int,
    now: datetime | None = None,
) -> bool:
    """Gracefully release lease ownership on worker shutdown without modifying newer owners."""
    current_time = _as_utc(now) or datetime.now(timezone.utc)
    with _sqlite_lock_ctx(db, lease_name):
        try:
            stmt = (
                update(SchedulerLease)
                .where(
                    SchedulerLease.lease_name == lease_name,
                    SchedulerLease.owner_id == owner_id,
                    SchedulerLease.fencing_token == int(fencing_token),
                )
                .values(
                    owner_id=None,
                    lease_expires_at=None,
                    execution_status="IDLE",
                    updated_at=current_time,
                )
            )
            res = db.execute(stmt)
            db.commit()
            return int(getattr(res, "rowcount", 0) or 0) == 1
        except Exception:
            db.rollback()
            raise


def read_scheduler_lease_snapshot(
    db: Session,
    *,
    lease_name: str,
    local_owner_id: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any] | None:
    """Safely read non-secret lease observability state; returns None if table is unavailable."""
    current_time = _as_utc(now) or datetime.now(timezone.utc)
    try:
        row = db.scalar(select(SchedulerLease).where(SchedulerLease.lease_name == lease_name))
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        return None
    if row is None:
        return {
            "lease_name": lease_name,
            "is_leader": False,
            "has_valid_lease": False,
            "ownership_status": "unowned",
            "fencing_token": 0,
            "lease_expires_at": None,
            "execution_status": "IDLE",
            "last_successful_sweep_at": None,
            "last_failed_sweep_at": None,
            "last_execution_duration_ms": None,
            "last_processed_count": None,
            "last_error_summary": None,
        }

    exp = _as_utc(row.lease_expires_at)
    has_valid = bool(row.owner_id and exp is not None and exp > current_time)
    is_leader = bool(has_valid and local_owner_id and row.owner_id == local_owner_id)
    if is_leader:
        ownership = "leader"
    elif has_valid:
        ownership = "standby"
    else:
        ownership = "unowned"

    return {
        "lease_name": row.lease_name,
        "is_leader": is_leader,
        "has_valid_lease": has_valid,
        "ownership_status": ownership,
        "fencing_token": int(row.fencing_token),
        "lease_expires_at": exp.isoformat() if exp else None,
        "execution_status": row.execution_status,
        "last_successful_sweep_at": (
            _as_utc(row.last_completed_at).isoformat() if row.last_completed_at else None
        ),
        "last_failed_sweep_at": (
            _as_utc(row.last_failed_at).isoformat() if row.last_failed_at else None
        ),
        "last_execution_duration_ms": row.last_duration_ms,
        "last_processed_count": row.last_processed_count,
        "last_error_summary": row.last_error_summary,
    }


class SchedulerLeaseHeartbeat:
    """Periodic background lease renewer marking lease_lost_event if superseded or expired."""

    def __init__(
        self,
        session_factory: Callable[[], Session],
        *,
        lease_name: str,
        owner_id: str,
        fencing_token: int,
        lease_ttl_seconds: float,
        renew_interval_seconds: float,
        initial_expires_at: datetime | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._lease_name = lease_name
        self._owner_id = owner_id
        self._fencing_token = int(fencing_token)
        self._ttl = float(lease_ttl_seconds)
        self._interval = max(0.01, min(float(renew_interval_seconds), max(0.01, self._ttl / 2.0)))
        self._stop_event = threading.Event()
        self.lease_lost_event = threading.Event()
        self._last_renew_mono = time.monotonic()
        self._initial_remaining = (
            max(0.05, (_as_utc(initial_expires_at) - datetime.now(timezone.utc)).total_seconds())
            if initial_expires_at is not None
            else self._ttl
        )
        self._thread = threading.Thread(
            target=self._run,
            name=f"sla-lease-hb-{self._lease_name}",
            daemon=True,
        )

    def _run(self) -> None:
        effective_budget = self._initial_remaining
        while not self._stop_event.wait(timeout=self._interval):
            db: Session | None = None
            try:
                db = self._session_factory()
                new_exp = renew_scheduler_lease(
                    db,
                    lease_name=self._lease_name,
                    owner_id=self._owner_id,
                    fencing_token=self._fencing_token,
                    lease_ttl_seconds=self._ttl,
                )
                if new_exp is None:
                    self.lease_lost_event.set()
                    return
                self._last_renew_mono = time.monotonic()
                effective_budget = self._ttl
            except Exception as exc:
                elapsed_since_ok = time.monotonic() - self._last_renew_mono
                logger.warning(
                    "Scheduler lease heartbeat transient error (%s; elapsed=%.2fs/%.2fs).",
                    type(exc).__name__,
                    elapsed_since_ok,
                    effective_budget,
                )
                if elapsed_since_ok >= effective_budget:
                    self.lease_lost_event.set()
                    return
            finally:
                if db is not None:
                    try:
                        db.close()
                    except Exception:
                        pass

    def __enter__(self) -> "SchedulerLeaseHeartbeat":
        self._thread.start()
        return self

    def __exit__(self, *_args: object) -> None:
        self._stop_event.set()
        self._thread.join(timeout=2.0)
