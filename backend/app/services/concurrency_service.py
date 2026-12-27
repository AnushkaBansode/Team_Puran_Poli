"""Reusable row-locking and in-process fallback concurrency primitives (Phase 2 Step 4.1).

Canonical Lock Ordering (to prevent AB-BA deadlocks across multi-row transactions):
1. ``grievance`` rows are ALWAYS locked before ``human_review`` rows.
2. Multiple ``grievance`` rows are deduplicated and locked in ascending lexicographical
   ``grievance_id`` order.
3. Multiple ``human_review`` rows (if ever locked together) are deduplicated and locked
   in ascending lexicographical ``review_id`` order.

Dialect Notes:
- PostgreSQL: Uses SQLAlchemy ``SELECT ... FOR UPDATE`` within the caller's existing
  transaction (never creates new engines/pools and never commits or rolls back).
- SQLite: Uses refcounted per-(namespace, entity_id) ``RLock`` entries for in-process
  test/dev serialization only. Process-local locks do NOT provide cross-process locking.
"""

from __future__ import annotations

from contextlib import ExitStack, contextmanager, nullcontext
import threading
from typing import Iterable, Iterator, Sequence

from fastapi import HTTPException, status
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.db.models import Escalation, Grievance, HumanReview, Incident

ENTITY_NS_GRIEVANCE = "grievance"
ENTITY_NS_HUMAN_REVIEW = "human_review"
ENTITY_NS_INCIDENT = "incident"
ENTITY_NS_ESCALATION = "escalation"

_CANONICAL_NAMESPACE_ORDER: dict[str, int] = {
    ENTITY_NS_GRIEVANCE: 0,
    ENTITY_NS_HUMAN_REVIEW: 1,
    ENTITY_NS_INCIDENT: 2,
    ENTITY_NS_ESCALATION: 3,
}

_PROCESS_LOCK_REGISTRY_GUARD = threading.Lock()
_PROCESS_LOCK_REGISTRY: dict[tuple[str, str], tuple[int, threading.RLock]] = {}


def is_postgresql_session(db: Session) -> bool:
    """Return True when the caller's SQLAlchemy Session is bound to PostgreSQL."""
    return bool(getattr(db, "bind", None) is not None and db.bind.dialect.name == "postgresql")


def ensure_savepoint_outer_transaction(db: Session) -> None:
    """Ensure SQLite pysqlite connections have an explicit outer BEGIN before SAVEPOINT.

    Without an active outer transaction, pysqlite's implicit transaction handling does not
    treat SAVEPOINT as starting a transaction, so RELEASE SAVEPOINT auto-commits writes.
    On PostgreSQL (psycopg), SQLAlchemy starts an explicit outer transaction automatically.
    """
    if is_postgresql_session(db):
        return
    if getattr(db, "bind", None) is None or db.bind.dialect.name != "sqlite":
        return
    conn = db.connection()
    dbapi_proxy = getattr(conn, "connection", None)
    driver_conn = getattr(dbapi_proxy, "driver_connection", None) if dbapi_proxy is not None else None
    if driver_conn is not None and getattr(driver_conn, "in_transaction", True) is False:
        conn.exec_driver_sql("BEGIN")


def get_process_lock_refcount(namespace: str, entity_id: str) -> int:
    """Return current reference count for a process-local entity lock (0 if released/absent)."""
    with _PROCESS_LOCK_REGISTRY_GUARD:
        entry = _PROCESS_LOCK_REGISTRY.get((namespace, entity_id))
        return int(entry[0]) if entry is not None else 0


def active_process_lock_count() -> int:
    """Return total active lock keys currently tracked in the process lock registry."""
    with _PROCESS_LOCK_REGISTRY_GUARD:
        return len(_PROCESS_LOCK_REGISTRY)


def canonical_entity_lock_keys(entities: Iterable[tuple[str, str]]) -> list[tuple[str, str]]:
    """Deduplicate and sort ``(namespace, entity_id)`` keys in canonical deadlock-free order."""
    unique_keys = {
        (ns.strip(), str(eid).strip())
        for ns, eid in entities
        if ns and str(eid).strip()
    }
    return sorted(
        unique_keys,
        key=lambda item: (_CANONICAL_NAMESPACE_ORDER.get(item[0], 99), item[0], item[1]),
    )


@contextmanager
def acquire_entity_process_lock(namespace: str, entity_id: str) -> Iterator[None]:
    """Acquire an in-process refcounted RLock scoped cleanly to ``(namespace, entity_id)``.

    Intended solely as an in-process SQLite/test concurrency fallback; does NOT provide
    cross-process exclusion.
    """
    key = (namespace.strip(), str(entity_id).strip())
    if not key[0] or not key[1]:
        raise ValueError("Lock namespace and entity_id must be non-empty strings.")

    with _PROCESS_LOCK_REGISTRY_GUARD:
        entry = _PROCESS_LOCK_REGISTRY.get(key)
        if entry is None:
            lock = threading.RLock()
            _PROCESS_LOCK_REGISTRY[key] = (1, lock)
        else:
            count, lock = entry
            _PROCESS_LOCK_REGISTRY[key] = (count + 1, lock)

    try:
        with lock:
            yield
    finally:
        with _PROCESS_LOCK_REGISTRY_GUARD:
            cur = _PROCESS_LOCK_REGISTRY.get(key)
            if cur is not None:
                count, active_lock = cur
                if count <= 1:
                    _PROCESS_LOCK_REGISTRY.pop(key, None)
                else:
                    _PROCESS_LOCK_REGISTRY[key] = (count - 1, active_lock)


@contextmanager
def acquire_entities_process_locks(entities: Iterable[tuple[str, str]]) -> Iterator[None]:
    """Acquire multiple process-local locks in canonical deduplicated order cleanly."""
    ordered_keys = canonical_entity_lock_keys(entities)
    with ExitStack() as stack:
        for ns, eid in ordered_keys:
            stack.enter_context(acquire_entity_process_lock(ns, eid))
        yield


@contextmanager
def sqlite_entity_lock_scope(db: Session, entities: Iterable[tuple[str, str]]) -> Iterator[None]:
    """Provide SQLite in-process mutual exclusion while remaining a no-op on PostgreSQL."""
    if is_postgresql_session(db):
        with nullcontext():
            yield
        return
    with acquire_entities_process_locks(entities):
        yield


def build_lock_grievance_stmt(
    id_or_ref: str,
    *,
    for_update: bool = True,
) -> Select[tuple[Grievance]]:
    """Build the SQLAlchemy SELECT statement to load and optionally FOR UPDATE lock a Grievance."""
    stmt = (
        select(Grievance)
        .where((Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref))
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update()
    return stmt


def build_lock_grievances_stmt(
    grievance_ids: Sequence[str],
    *,
    for_update: bool = True,
) -> Select[tuple[Grievance]]:
    """Build a deterministic sorted SELECT ... FOR UPDATE statement for multiple Grievance IDs."""
    sorted_ids = sorted({str(gid).strip() for gid in grievance_ids if str(gid).strip()})
    stmt = (
        select(Grievance)
        .where(Grievance.grievance_id.in_(sorted_ids))
        .order_by(Grievance.grievance_id.asc())
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update()
    return stmt


def build_lock_human_review_stmt(
    review_id: str,
    *,
    for_update: bool = True,
) -> Select[tuple[HumanReview]]:
    """Build the SQLAlchemy SELECT statement to load and optionally FOR UPDATE lock a HumanReview."""
    stmt = (
        select(HumanReview)
        .where(HumanReview.review_id == review_id)
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update()
    return stmt


def build_lock_incident_stmt(
    incident_id: str,
    *,
    for_update: bool = True,
) -> Select[tuple[Incident]]:
    """Build the SQLAlchemy SELECT statement to load and optionally FOR UPDATE lock an Incident."""
    stmt = (
        select(Incident)
        .where(Incident.incident_id == incident_id)
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update()
    return stmt


def build_lock_escalation_stmt(
    escalation_id: str,
    *,
    for_update: bool = True,
) -> Select[tuple[Escalation]]:
    """Build the SQLAlchemy SELECT statement to load and optionally FOR UPDATE lock an Escalation."""
    stmt = (
        select(Escalation)
        .where(Escalation.escalation_id == escalation_id)
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update()
    return stmt


def lock_grievance_for_update(db: Session, id_or_ref: str) -> Grievance:
    """Load a Grievance using PostgreSQL FOR UPDATE (when bound to Postgres) within caller's tx.

    Does not commit or rollback. Raises HTTP 404 when the grievance does not exist.
    """
    stmt = build_lock_grievance_stmt(id_or_ref, for_update=is_postgresql_session(db))
    grievance = db.scalar(stmt)
    if grievance is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    return grievance


def lock_grievances_for_update(db: Session, id_or_refs: Sequence[str]) -> list[Grievance]:
    """Deterministically deduplicate, sort, and lock multiple Grievances without committing.

    Resolves public references to canonical ``grievance_id`` keys before locking all rows
    in ascending ``grievance_id`` order to guarantee deadlock-free acquisition.
    """
    cleaned = [str(ref).strip() for ref in id_or_refs if str(ref).strip()]
    unique_refs = sorted(set(cleaned))
    if not unique_refs:
        return []

    resolved_rows = list(
        db.execute(
            select(Grievance.grievance_id, Grievance.public_reference).where(
                Grievance.grievance_id.in_(unique_refs)
                | Grievance.public_reference.in_(unique_refs)
            )
        ).all()
    )
    matched_tokens: set[str] = set()
    canonical_ids: set[str] = set()
    for gid, pub_ref in resolved_rows:
        canonical_ids.add(gid)
        if gid in unique_refs:
            matched_tokens.add(gid)
        if pub_ref in unique_refs:
            matched_tokens.add(pub_ref)

    if len(matched_tokens) != len(unique_refs):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")

    sorted_ids = sorted(canonical_ids)
    stmt = build_lock_grievances_stmt(sorted_ids, for_update=is_postgresql_session(db))
    locked = list(db.scalars(stmt).all())
    if len(locked) != len(sorted_ids):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    return locked


def lock_human_review_for_update(db: Session, review_id: str) -> HumanReview:
    """Load a HumanReview using PostgreSQL FOR UPDATE (when bound to Postgres) within caller's tx.

    Does not commit or rollback. Raises HTTP 404 when the review task does not exist.
    """
    stmt = build_lock_human_review_stmt(review_id, for_update=is_postgresql_session(db))
    review = db.scalar(stmt)
    if review is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Human review task not found.")
    return review


def lock_incident_for_update(db: Session, incident_id: str) -> Incident | None:
    """Load an Incident using PostgreSQL FOR UPDATE (when bound to Postgres) within caller's tx."""
    stmt = build_lock_incident_stmt(incident_id, for_update=is_postgresql_session(db))
    return db.scalar(stmt)


def lock_escalation_for_update(db: Session, escalation_id: str) -> Escalation:
    """Load an Escalation using PostgreSQL FOR UPDATE (when bound to Postgres) within caller's tx.

    Does not commit or rollback. Raises HTTP 404 when the escalation does not exist.
    """
    stmt = build_lock_escalation_stmt(escalation_id, for_update=is_postgresql_session(db))
    esc = db.scalar(stmt)
    if esc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Escalation not found.")
    return esc
