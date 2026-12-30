"""TTL-based, stampede-safe master & reference data cache with DB epoch invalidation (Phase 6)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import logging
import threading
import time
from typing import Any, Callable, TypeVar

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.db.models import CacheVersion, CategoryMaster, Department
from app.schemas.api_models import CategoryOut, DepartmentOut

logger = logging.getLogger("mastermind.cache")

T = TypeVar("T")

MASTER_CACHE_NAMESPACE = "master"


@dataclass(frozen=True)
class CachedCategoryInfo:
    """Immutable detached category projection safe to reuse across requests & sessions."""

    category_id: str
    category: str
    subcategory: str
    responsible_department_id: str
    responsible_department: str
    default_assignee: str
    sla_days: int
    sensitive: bool
    identity_hiding: bool
    default_priority: str
    auto_resolution_allowed: bool
    policy_note: str
    required_fields: str | None = None
    evidence_mode: str | None = None
    escalation_hours: str | None = None


@dataclass(frozen=True)
class CachedDepartmentInfo:
    """Immutable detached department projection safe to reuse across requests & sessions."""

    department_id: str
    department_name: str
    service_scope: str
    jurisdiction_type: str
    jurisdiction_mapping: str
    contact_email_demo: str
    contact_channel: str
    mock_webhook_id: str
    is_real_contact: bool
    notes: str


@dataclass
class _CacheEntry:
    value: Any
    expires_mono: float
    last_version_check_mono: float
    db_version: int


_CACHE_GUARD = threading.Lock()
_CACHE_ENTRIES: dict[tuple[str, str], _CacheEntry] = {}
_KEY_LOCKS: dict[tuple[str, str], threading.Lock] = {}
_METRICS: dict[str, int] = {
    "hits": 0,
    "misses": 0,
    "invalidations": 0,
    "stampede_waits": 0,
    "errors": 0,
}


def _bind_fingerprint(db: Session) -> str:
    bind = db.get_bind()
    if bind is None:
        return "unbound"
    url_str = str(getattr(bind, "url", "unknown"))
    return f"{id(bind)}:{url_str}"


def _read_db_cache_version(db: Session, namespace: str = MASTER_CACHE_NAMESPACE) -> int:
    """Read lightweight cache epoch; falls back cleanly to 1 if unmigrated or unavailable."""
    try:
        val = db.scalar(select(CacheVersion.version).where(CacheVersion.namespace == namespace))
        return int(val) if val is not None else 1
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        return 1


def _get_or_load(
    db: Session,
    *,
    kind: str,
    loader: Callable[[Session], T],
    app_settings: Settings = settings,
) -> T:
    if not app_settings.master_cache_enabled:
        return loader(db)

    fp = _bind_fingerprint(db)
    cache_key = (fp, kind)
    now_mono = time.monotonic()
    ttl = float(app_settings.master_cache_ttl_seconds)
    sync_interval = float(app_settings.master_cache_sync_interval_seconds)

    with _CACHE_GUARD:
        entry = _CACHE_ENTRIES.get(cache_key)
        key_lock = _KEY_LOCKS.setdefault(cache_key, threading.Lock())

    if entry is not None and entry.expires_mono > now_mono:
        if (now_mono - entry.last_version_check_mono) <= sync_interval:
            with _CACHE_GUARD:
                _METRICS["hits"] += 1
            return entry.value
        remote_ver = _read_db_cache_version(db)
        if remote_ver == entry.db_version:
            entry.last_version_check_mono = now_mono
            with _CACHE_GUARD:
                _METRICS["hits"] += 1
            return entry.value

    waited = key_lock.locked()
    with key_lock:
        if waited:
            with _CACHE_GUARD:
                _METRICS["stampede_waits"] += 1
        now_inside = time.monotonic()
        with _CACHE_GUARD:
            existing = _CACHE_ENTRIES.get(cache_key)
        if (
            existing is not None
            and existing.expires_mono > now_inside
            and (now_inside - existing.last_version_check_mono) <= sync_interval
        ):
            with _CACHE_GUARD:
                _METRICS["hits"] += 1
            return existing.value

        remote_ver = _read_db_cache_version(db)
        if (
            existing is not None
            and existing.expires_mono > now_inside
            and existing.db_version == remote_ver
        ):
            existing.last_version_check_mono = now_inside
            with _CACHE_GUARD:
                _METRICS["hits"] += 1
            return existing.value

        try:
            loaded_val = loader(db)
        except Exception:
            with _CACHE_GUARD:
                _METRICS["errors"] += 1
            try:
                db.rollback()
            except Exception:
                pass
            if existing is not None:
                return existing.value
            raise

        with _CACHE_GUARD:
            _METRICS["misses"] += 1
            _CACHE_ENTRIES[cache_key] = _CacheEntry(
                value=loaded_val,
                expires_mono=time.monotonic() + ttl,
                last_version_check_mono=time.monotonic(),
                db_version=remote_ver,
            )
        return loaded_val


def _load_categories(db: Session) -> tuple[CachedCategoryInfo, ...]:
    rows = db.scalars(select(CategoryMaster).order_by(CategoryMaster.category_id.asc())).all()
    return tuple(
        CachedCategoryInfo(
            category_id=r.category_id,
            category=r.category,
            subcategory=r.subcategory,
            responsible_department_id=r.responsible_department_id,
            responsible_department=r.responsible_department,
            default_assignee=r.default_assignee,
            sla_days=int(r.sla_days),
            sensitive=bool(r.sensitive),
            identity_hiding=bool(r.identity_hiding),
            default_priority=r.default_priority,
            auto_resolution_allowed=bool(r.auto_resolution_allowed),
            policy_note=r.policy_note,
            required_fields=r.required_fields,
            evidence_mode=r.evidence_mode,
            escalation_hours=r.escalation_hours,
        )
        for r in rows
    )


def _load_departments(db: Session) -> tuple[CachedDepartmentInfo, ...]:
    rows = db.scalars(select(Department).order_by(Department.department_id.asc())).all()
    return tuple(
        CachedDepartmentInfo(
            department_id=r.department_id,
            department_name=r.department_name,
            service_scope=r.service_scope,
            jurisdiction_type=r.jurisdiction_type,
            jurisdiction_mapping=r.jurisdiction_mapping,
            contact_email_demo=r.contact_email_demo,
            contact_channel=r.contact_channel,
            mock_webhook_id=r.mock_webhook_id,
            is_real_contact=bool(r.is_real_contact),
            notes=r.notes,
        )
        for r in rows
    )


def get_cached_category_records(
    db: Session,
    *,
    app_settings: Settings = settings,
) -> tuple[CachedCategoryInfo, ...]:
    return _get_or_load(db, kind="categories", loader=_load_categories, app_settings=app_settings)


def get_cached_department_records(
    db: Session,
    *,
    app_settings: Settings = settings,
) -> tuple[CachedDepartmentInfo, ...]:
    return _get_or_load(db, kind="departments", loader=_load_departments, app_settings=app_settings)


def get_cached_categories(
    db: Session,
    *,
    app_settings: Settings = settings,
) -> list[CategoryOut]:
    records = get_cached_category_records(db, app_settings=app_settings)
    return [CategoryOut.model_validate(r, from_attributes=True) for r in records]


def get_cached_departments(
    db: Session,
    *,
    app_settings: Settings = settings,
) -> list[DepartmentOut]:
    records = get_cached_department_records(db, app_settings=app_settings)
    return [DepartmentOut.model_validate(r, from_attributes=True) for r in records]


def get_cached_category_map(
    db: Session,
    *,
    app_settings: Settings = settings,
) -> dict[str, CachedCategoryInfo]:
    records = get_cached_category_records(db, app_settings=app_settings)
    return {r.category_id: r for r in records}


def get_cached_department_map(
    db: Session,
    *,
    app_settings: Settings = settings,
) -> dict[str, CachedDepartmentInfo]:
    records = get_cached_department_records(db, app_settings=app_settings)
    return {r.department_id: r for r in records}


def invalidate_master_cache(
    db: Session | None = None,
    *,
    namespace: str = MASTER_CACHE_NAMESPACE,
) -> None:
    """Evict process cache and bump shared DB cache epoch so peer workers refresh cleanly."""
    with _CACHE_GUARD:
        _CACHE_ENTRIES.clear()
        _METRICS["invalidations"] += 1

    if db is None:
        return

    now = datetime.now(timezone.utc)
    bind = db.get_bind()
    dialect = bind.dialect.name if bind is not None else "sqlite"
    try:
        if dialect == "postgresql":
            stmt = (
                pg_insert(CacheVersion)
                .values(namespace=namespace, version=2, updated_at=now)
                .on_conflict_do_update(
                    index_elements=[CacheVersion.namespace],
                    set_={"version": CacheVersion.version + 1, "updated_at": now},
                )
            )
            db.execute(stmt)
        else:
            stmt = (
                sqlite_insert(CacheVersion)
                .values(namespace=namespace, version=2, updated_at=now)
                .on_conflict_do_update(
                    index_elements=[CacheVersion.namespace],
                    set_={"version": CacheVersion.version + 1, "updated_at": now},
                )
            )
            db.execute(stmt)
        db.commit()
    except Exception:
        with _CACHE_GUARD:
            _METRICS["errors"] += 1
        try:
            db.rollback()
        except Exception:
            pass


def clear_master_cache(*, reset_metrics: bool = False) -> None:
    """Clear local master-data cache entries (primarily for tests)."""
    with _CACHE_GUARD:
        _CACHE_ENTRIES.clear()
        if reset_metrics:
            for key in _METRICS:
                _METRICS[key] = 0


def get_cache_metrics() -> dict[str, int]:
    """Return non-sensitive cache telemetry counters."""
    with _CACHE_GUARD:
        return dict(_METRICS)
