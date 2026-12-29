"""Isolated persistence repository for Zero-Complaint Civic Alerts.

All database reads/writes for civic alerts, curated public updates, affected-citizen
registrations, and locality subscriptions live here.

Strict guarantees:
- NEVER creates, updates, or deletes Grievance, Incident, StatusHistory, CaseLink,
  SlaPrediction, or Notification rows.
- Enforces database-level uniqueness via IntegrityError rollback + re-fetch for
  concurrent affected-citizen registrations and locality subscriptions.
- Uses bounded queries so production memory usage stays predictable.
"""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.civic_alert_models import (
    CitizenLocalitySubscription,
    CivicAlert,
    CivicAlertAffectedCitizen,
    CivicAlertPublicUpdate,
)
from app.db.models import CategoryMaster, Department, Grievance, Incident


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def list_incidents_bounded(
    db: Session,
    *,
    max_incidents: int = 200,
) -> list[Incident]:
    stmt = (
        select(Incident)
        .order_by(Incident.last_seen_at.desc(), Incident.incident_id.desc())
        .limit(max(1, min(max_incidents, 500)))
    )
    return list(db.scalars(stmt).all())


def get_incident(db: Session, incident_id: str) -> Incident | None:
    return db.get(Incident, incident_id)


def list_grievances_for_incident(db: Session, incident_id: str) -> list[Grievance]:
    stmt = (
        select(Grievance)
        .where(Grievance.root_incident_id == incident_id)
        .order_by(Grievance.created_at.asc(), Grievance.grievance_id.asc())
    )
    return list(db.scalars(stmt).all())


def list_grievances_for_incidents_bulk(
    db: Session,
    incident_ids: list[str],
) -> dict[str, list[Grievance]]:
    if not incident_ids:
        return {}
    rows = list(
        db.scalars(
            select(Grievance)
            .where(Grievance.root_incident_id.in_(incident_ids))
            .order_by(Grievance.created_at.asc(), Grievance.grievance_id.asc())
        ).all()
    )
    grouped: dict[str, list[Grievance]] = {}
    for row in rows:
        if row.root_incident_id:
            grouped.setdefault(row.root_incident_id, []).append(row)
    return grouped


def load_category_map(db: Session) -> dict[str, CategoryMaster]:
    rows = list(db.scalars(select(CategoryMaster)).all())
    return {row.category_id: row for row in rows}


def load_department_map(db: Session) -> dict[str, Department]:
    rows = list(db.scalars(select(Department)).all())
    return {row.department_id: row for row in rows}


def get_alert_by_id(db: Session, alert_id: str) -> CivicAlert | None:
    return db.get(CivicAlert, alert_id)


def get_alert_by_incident_id(db: Session, incident_id: str) -> CivicAlert | None:
    return db.scalar(select(CivicAlert).where(CivicAlert.incident_id == incident_id))


def get_alerts_by_incident_ids(db: Session, incident_ids: list[str]) -> dict[str, CivicAlert]:
    if not incident_ids:
        return {}
    rows = list(
        db.scalars(select(CivicAlert).where(CivicAlert.incident_id.in_(incident_ids))).all()
    )
    return {row.incident_id: row for row in rows if row.incident_id}


def create_alert(
    db: Session,
    *,
    incident_id: str | None,
    category_id: str,
    department_id: str,
    broad_location_taluka: str,
    broad_location_locality: str,
    normalized_taluka: str,
    normalized_locality: str,
    public_title: str,
    public_summary: str,
    generation_source: str,
    lifecycle_status: str,
    public_progress_status: str,
    proposed_by_actor_id: str,
    expires_at: datetime | None = None,
) -> tuple[CivicAlert, bool]:
    """Insert a new CivicAlert row.

    Returns ``(alert, created)``. When a concurrent insert hits
    ``uq_civic_alerts_incident_id``, rolls back cleanly and returns the existing
    alert with ``created=False`` so duplicate advisories cannot be created.
    """
    now = _utcnow()
    row = CivicAlert(
        alert_id=str(uuid4()),
        incident_id=incident_id,
        category_id=category_id,
        department_id=department_id,
        broad_location_taluka=broad_location_taluka,
        broad_location_locality=broad_location_locality,
        normalized_taluka=normalized_taluka,
        normalized_locality=normalized_locality,
        public_title=public_title,
        public_summary=public_summary,
        generation_source=generation_source,
        lifecycle_status=lifecycle_status,
        public_progress_status=public_progress_status,
        physical_repair_verified=False,
        proposed_by_actor_id=proposed_by_actor_id,
        expires_at=expires_at,
        created_at=now,
        updated_at=now,
        version=1,
    )
    db.add(row)
    try:
        db.commit()
        db.refresh(row)
        return row, True
    except IntegrityError:
        db.rollback()
        if incident_id:
            existing = get_alert_by_incident_id(db, incident_id)
            if existing is not None:
                return existing, False
        raise


def append_public_update(
    db: Session,
    *,
    alert_id: str,
    public_progress_status: str,
    public_message: str,
    physical_repair_verified: bool,
    recorded_by_actor_id: str,
) -> CivicAlertPublicUpdate:
    row = CivicAlertPublicUpdate(
        update_id=str(uuid4()),
        alert_id=alert_id,
        public_progress_status=public_progress_status,
        public_message=public_message,
        physical_repair_verified=physical_repair_verified,
        recorded_by_actor_id=recorded_by_actor_id,
        created_at=_utcnow(),
    )
    db.add(row)
    db.flush()
    return row


def list_public_updates(db: Session, alert_id: str) -> list[CivicAlertPublicUpdate]:
    stmt = (
        select(CivicAlertPublicUpdate)
        .where(CivicAlertPublicUpdate.alert_id == alert_id)
        .order_by(
            CivicAlertPublicUpdate.created_at.asc(),
            CivicAlertPublicUpdate.update_id.asc(),
        )
    )
    return list(db.scalars(stmt).all())


def list_published_or_recent_resolved_alerts(
    db: Session,
    *,
    normalized_taluka: str | None = None,
    limit: int = 100,
) -> list[CivicAlert]:
    stmt = select(CivicAlert).where(
        CivicAlert.lifecycle_status.in_(("PUBLISHED", "RESOLVED"))
    )
    if normalized_taluka:
        stmt = stmt.where(CivicAlert.normalized_taluka == normalized_taluka)
    stmt = stmt.order_by(CivicAlert.updated_at.desc(), CivicAlert.alert_id.desc()).limit(
        max(1, min(limit, 200))
    )
    return list(db.scalars(stmt).all())


def list_staff_alerts(
    db: Session,
    *,
    department_id: str | None = None,
    lifecycle_status: str | None = None,
    limit: int = 100,
) -> list[CivicAlert]:
    stmt = select(CivicAlert)
    if department_id:
        stmt = stmt.where(CivicAlert.department_id == department_id)
    if lifecycle_status:
        stmt = stmt.where(CivicAlert.lifecycle_status == lifecycle_status)
    stmt = stmt.order_by(CivicAlert.updated_at.desc(), CivicAlert.alert_id.desc()).limit(
        max(1, min(limit, 200))
    )
    return list(db.scalars(stmt).all())


def count_affected_citizens(db: Session, alert_id: str) -> int:
    cnt = db.scalar(
        select(func.count(CivicAlertAffectedCitizen.id)).where(
            CivicAlertAffectedCitizen.alert_id == alert_id,
            CivicAlertAffectedCitizen.is_active.is_(True),
        )
    )
    return int(cnt or 0)


def count_affected_citizens_bulk(db: Session, alert_ids: list[str]) -> dict[str, int]:
    if not alert_ids:
        return {}
    rows = db.execute(
        select(
            CivicAlertAffectedCitizen.alert_id,
            func.count(CivicAlertAffectedCitizen.id),
        )
        .where(
            CivicAlertAffectedCitizen.alert_id.in_(alert_ids),
            CivicAlertAffectedCitizen.is_active.is_(True),
        )
        .group_by(CivicAlertAffectedCitizen.alert_id)
    ).all()
    return {str(aid): int(count) for aid, count in rows}


def is_citizen_registered_affected(
    db: Session,
    *,
    alert_id: str,
    citizen_identity_key: str,
) -> bool:
    existing = db.scalar(
        select(CivicAlertAffectedCitizen.id).where(
            CivicAlertAffectedCitizen.alert_id == alert_id,
            CivicAlertAffectedCitizen.citizen_identity_key == citizen_identity_key,
            CivicAlertAffectedCitizen.is_active.is_(True),
        )
    )
    return existing is not None


def list_citizen_affected_alert_ids(
    db: Session,
    *,
    alert_ids: list[str],
    citizen_identity_key: str,
) -> set[str]:
    if not alert_ids:
        return set()
    rows = db.scalars(
        select(CivicAlertAffectedCitizen.alert_id).where(
            CivicAlertAffectedCitizen.alert_id.in_(alert_ids),
            CivicAlertAffectedCitizen.citizen_identity_key == citizen_identity_key,
            CivicAlertAffectedCitizen.is_active.is_(True),
        )
    ).all()
    return {str(r) for r in rows}


def register_affected_citizen_atomic(
    db: Session,
    *,
    alert_id: str,
    citizen_identity_key: str,
) -> tuple[bool, int]:
    """Insert an active affected-citizen registration protected by DB UNIQUE constraint.

    Returns ``(created_now, total_active_count)``. Concurrent duplicate attempts
    trigger ``IntegrityError``, roll back safely, and report ``created_now=False``.
    """
    existing = is_citizen_registered_affected(
        db,
        alert_id=alert_id,
        citizen_identity_key=citizen_identity_key,
    )
    if existing:
        return False, count_affected_citizens(db, alert_id)

    row = CivicAlertAffectedCitizen(
        id=str(uuid4()),
        alert_id=alert_id,
        citizen_identity_key=citizen_identity_key,
        is_active=True,
        created_at=_utcnow(),
    )
    db.add(row)
    try:
        db.commit()
        return True, count_affected_citizens(db, alert_id)
    except IntegrityError:
        db.rollback()
        return False, count_affected_citizens(db, alert_id)


def upsert_locality_subscription(
    db: Session,
    *,
    citizen_identity_key: str,
    broad_location_taluka: str,
    broad_location_locality: str,
    normalized_taluka: str,
    normalized_locality: str,
) -> CitizenLocalitySubscription:
    existing = db.scalar(
        select(CitizenLocalitySubscription).where(
            CitizenLocalitySubscription.citizen_identity_key == citizen_identity_key,
            CitizenLocalitySubscription.normalized_taluka == normalized_taluka,
            CitizenLocalitySubscription.normalized_locality == normalized_locality,
        )
    )
    now = _utcnow()
    if existing is not None:
        existing.broad_location_taluka = broad_location_taluka
        existing.broad_location_locality = broad_location_locality
        existing.is_active = True
        existing.updated_at = now
        db.commit()
        db.refresh(existing)
        return existing

    row = CitizenLocalitySubscription(
        subscription_id=str(uuid4()),
        citizen_identity_key=citizen_identity_key,
        broad_location_taluka=broad_location_taluka,
        broad_location_locality=broad_location_locality,
        normalized_taluka=normalized_taluka,
        normalized_locality=normalized_locality,
        is_active=True,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    try:
        db.commit()
        db.refresh(row)
        return row
    except IntegrityError:
        db.rollback()
        found = db.scalar(
            select(CitizenLocalitySubscription).where(
                CitizenLocalitySubscription.citizen_identity_key == citizen_identity_key,
                CitizenLocalitySubscription.normalized_taluka == normalized_taluka,
                CitizenLocalitySubscription.normalized_locality == normalized_locality,
            )
        )
        if found is None:
            raise
        return found


def list_active_subscriptions(
    db: Session,
    *,
    citizen_identity_key: str,
) -> list[CitizenLocalitySubscription]:
    stmt = (
        select(CitizenLocalitySubscription)
        .where(
            CitizenLocalitySubscription.citizen_identity_key == citizen_identity_key,
            CitizenLocalitySubscription.is_active.is_(True),
        )
        .order_by(CitizenLocalitySubscription.created_at.asc())
    )
    return list(db.scalars(stmt).all())


def deactivate_subscription(
    db: Session,
    *,
    subscription_id: str,
    citizen_identity_key: str,
) -> bool:
    row = db.scalar(
        select(CitizenLocalitySubscription).where(
            CitizenLocalitySubscription.subscription_id == subscription_id,
            CitizenLocalitySubscription.citizen_identity_key == citizen_identity_key,
        )
    )
    if row is None:
        return False
    row.is_active = False
    row.updated_at = _utcnow()
    db.commit()
    return True
