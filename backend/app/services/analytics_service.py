"""Read-only Government Grievance Intelligence & Analytics aggregation service.

Design invariants:
- Strictly read-only: never inserts, updates, deletes, or commits database records.
- Selects only aggregate-safe columns (never fetches citizen text, AI summaries,
  resolution narratives, or citizen session IDs into memory).
- Uses Asia/Kolkata (IST) for all date-range boundaries and monthly buckets.
- Monthly trends use event-date semantics (submissions by created_at/submission_date;
  resolutions by resolved_at/resolution_date). Other dashboard metrics use the
  submission cohort within [date_from, date_to].
- Keeps live operational grievances and synthetic historical archive strictly separate.
- Distinguishes confirmed SLA overdue breaches from predicted ML SLA risk.
- Enforces server-controlled small-group suppression (min_group_size >= 5) with
  complementary suppression, narrow-query protection, and rare-location filtering.
- Preserves SQLite and PostgreSQL compatibility with pushed SQL predicates, bounded
  IN clauses, and deterministic window-function prediction retrieval.
"""

from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import CategoryMaster, Department, Grievance, HistoricalGrievance, SlaPrediction
from app.schemas.analytics_models import (
    ANALYTICS_TIMEZONE,
    DEFAULT_MIN_GROUP_SIZE,
    EXCLUDED_PII_FIELDS,
    HISTORICAL_ALL_STATUSES,
    HISTORICAL_PENDING_STATUSES,
    HISTORICAL_RESOLVED_STATUSES,
    LIVE_ALL_STATUSES,
    LIVE_PENDING_STATUSES,
    LIVE_RESOLVED_STATUSES,
    MIN_PRIVACY_GROUP_SIZE,
    PROTECTED_LOCATION_LABEL,
    UNASSIGNED_DEPARTMENT_ID,
    UNASSIGNED_DEPARTMENT_NAME,
    UNRESOLVED_CATEGORY_ID,
    UNRESOLVED_CATEGORY_NAME,
    AnalyticsAppliedFiltersOut,
    AnalyticsExportBundleOut,
    AnalyticsExportSection,
    AnalyticsExportTableOut,
    AnalyticsFilterOptionsOut,
    AnalyticsFilterParams,
    AnalyticsSummaryOut,
    CategoryOptionOut,
    CategoryStatOut,
    DepartmentOptionOut,
    DepartmentStatOut,
    LocationDistributionItemOut,
    MonthlyTrendPointOut,
    PrivacyMetadataOut,
    SlaPerformanceSummaryOut,
    StatusCountOut,
    StatusSummaryOut,
)

IST_TZ = ZoneInfo(ANALYTICS_TIMEZONE)
_SLA_FALLBACK_MODEL_VERSION = "deterministic-sla-fallback-v1"  # Mirrors app.services.sla_service.SLA_FALLBACK_MODEL_VERSION
_HIGH_RISK_BANDS = frozenset({"HIGH", "CRITICAL"})
_ALL_RISK_BANDS = ("LOW", "MEDIUM", "HIGH", "CRITICAL")
_IN_CLAUSE_BATCH_SIZE = 500
_DATE_FILTER_SEMANTICS = (
    "Monthly trends use event-date semantics in Asia/Kolkata (submissions by created_at/submission_date; "
    "resolutions by resolved_at/resolution_date for resolved/closed grievances, including cases submitted "
    "before date_from and excluding events outside [date_from, date_to]). "
    "All other summary cards, department, location, category, and SLA metrics reflect the submission cohort "
    "whose submission timestamp/date falls within [date_from, date_to] (IST)."
)


class AnalyticsAccessScopeError(ValueError):
    """Raised when a caller requests analytics outside their authorized department scope."""


@dataclass(frozen=True)
class _CommonRow:
    department_id: str | None
    category_id: str | None
    category_name: str
    subcategory_name: str
    taluka: str
    locality: str
    status: str
    sensitive: bool
    identity_hiding: bool
    is_resolved: bool
    confirmed_overdue_resolved: bool = False
    grievance_id: str | None = None
    due_at_utc: datetime | None = None
    resolved_at_utc: datetime | None = None


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _to_ist(dt: datetime) -> datetime:
    return _ensure_utc(dt).astimezone(IST_TZ)


def _pct(part: int, whole: int) -> float:
    if whole <= 0:
        return 0.0
    return round((part / whole) * 100.0, 2)


def _is_sqlite(db: Session) -> bool:
    bind = db.get_bind()
    return bind is not None and bind.dialect.name == "sqlite"


def _ist_date_bounds_to_utc(
    date_from: date | None,
    date_to: date | None,
) -> tuple[datetime | None, datetime | None]:
    """Convert inclusive Asia/Kolkata calendar dates to [start_utc, end_exclusive_utc)."""
    start_utc: datetime | None = None
    end_exclusive_utc: datetime | None = None
    if date_from is not None:
        start_utc = datetime(date_from.year, date_from.month, date_from.day, tzinfo=IST_TZ).astimezone(
            timezone.utc
        )
    if date_to is not None and date_to < date.max:
        next_day = date_to + timedelta(days=1)
        end_exclusive_utc = datetime(next_day.year, next_day.month, next_day.day, tzinfo=IST_TZ).astimezone(
            timezone.utc
        )
    return start_utc, end_exclusive_utc


def _sql_datetime_bounds(
    db: Session,
    start_utc: datetime | None,
    end_exclusive_utc: datetime | None,
) -> tuple[datetime | None, datetime | None]:
    """Return SQL-pushable datetime bounds, adding a 1-day cushion on SQLite for naive timestamps."""
    if not _is_sqlite(db):
        return start_utc, end_exclusive_utc
    sql_start = (
        (start_utc - timedelta(days=1)).replace(tzinfo=None)
        if start_utc is not None and (start_utc.year > 1 or start_utc.month > 1 or start_utc.day > 1)
        else None
    )
    sql_end = (
        (end_exclusive_utc + timedelta(days=1)).replace(tzinfo=None)
        if end_exclusive_utc is not None and end_exclusive_utc.year < 9999
        else None
    )
    return sql_start, sql_end


def _validate_and_resolve_scope(
    filters: AnalyticsFilterParams,
    enforced_department_id: str | None,
    min_group_size: int,
) -> tuple[str | None, str | None]:
    """Validate server-controlled privacy threshold and enforce server-side department scoping."""
    if min_group_size < MIN_PRIVACY_GROUP_SIZE:
        raise ValueError(
            f"min_group_size must be at least {MIN_PRIVACY_GROUP_SIZE} (got {min_group_size})."
        )

    if enforced_department_id is None:
        return filters.department_id, None

    clean_enforced = enforced_department_id.strip()
    if not clean_enforced or clean_enforced.upper() == UNASSIGNED_DEPARTMENT_ID:
        raise AnalyticsAccessScopeError(
            f"INVALID_DEPARTMENT_SCOPE: '{enforced_department_id}' is not a valid department scope."
        )
    if filters.department_id and filters.department_id != clean_enforced:
        raise AnalyticsAccessScopeError(
            f"DEPARTMENT_SCOPE_VIOLATION: Requested department '{filters.department_id}' "
            f"is outside authorized scope '{clean_enforced}'."
        )
    return clean_enforced, clean_enforced


def _effective_location(
    *,
    taluka: str,
    locality: str,
    identity_hiding: bool,
) -> tuple[str, str, bool]:
    """Mask identity-hidden locations; normalize blank strings to 'Unspecified' without inventing aliases."""
    if identity_hiding:
        return PROTECTED_LOCATION_LABEL, PROTECTED_LOCATION_LABEL, True
    clean_taluka = taluka.strip() or "Unspecified"
    clean_locality = locality.strip() or "Unspecified"
    return clean_taluka, clean_locality, False


def _matches_location_filters(
    eff_taluka: str,
    eff_locality: str,
    filters: AnalyticsFilterParams,
) -> bool:
    if filters.taluka is not None and eff_taluka.lower() != filters.taluka.lower():
        return False
    if filters.locality is not None and eff_locality.lower() != filters.locality.lower():
        return False
    return True


def _month_range(start_ym: str, end_ym: str) -> list[str]:
    s_year, s_month = map(int, start_ym.split("-"))
    e_year, e_month = map(int, end_ym.split("-"))
    months: list[str] = []
    year, month = s_year, s_month
    while (year, month) <= (e_year, e_month):
        months.append(f"{year:04d}-{month:02d}")
        if month == 12:
            year += 1
            month = 1
        else:
            month += 1
    return months


def _build_monthly_trends(
    submission_months: Counter[str],
    resolution_months: Counter[str],
    *,
    date_from: date | None,
    date_to: date | None,
    suppress_counts: bool,
) -> list[MonthlyTrendPointOut]:
    all_keys = set(submission_months.keys()) | set(resolution_months.keys())
    if date_from is not None and date_to is not None:
        ordered_months = _month_range(
            f"{date_from.year:04d}-{date_from.month:02d}",
            f"{date_to.year:04d}-{date_to.month:02d}",
        )
    else:
        if date_from is not None:
            all_keys.add(f"{date_from.year:04d}-{date_from.month:02d}")
        if date_to is not None:
            all_keys.add(f"{date_to.year:04d}-{date_to.month:02d}")
        if not all_keys:
            return []
        ordered_months = _month_range(min(all_keys), max(all_keys))

    points: list[MonthlyTrendPointOut] = []
    for month_key in ordered_months:
        if suppress_counts:
            points.append(
                MonthlyTrendPointOut(
                    month=month_key,
                    submissions=None,
                    resolutions=None,
                    net_change=None,
                    suppressed=True,
                )
            )
        else:
            subs = submission_months.get(month_key, 0)
            ress = resolution_months.get(month_key, 0)
            points.append(
                MonthlyTrendPointOut(
                    month=month_key,
                    submissions=subs,
                    resolutions=ress,
                    net_change=subs - ress,
                    suppressed=False,
                )
            )
    return points


def _build_location_items(
    buckets: dict[tuple[str, str | None], dict[str, object]],
    *,
    total_count: int,
    min_group_size: int,
    force_suppress_all: bool,
) -> tuple[list[LocationDistributionItemOut], int, bool]:
    """Build case-insensitive location groups with primary + complementary suppression."""
    if not buckets:
        return [], 0, False

    entries: list[dict[str, object]] = []
    for stats in buckets.values():
        raw_total = int(stats["total"])  # type: ignore[arg-type]
        primary_supp = force_suppress_all or (0 < raw_total < min_group_size)
        entries.append(
            {
                "taluka": str(stats["taluka"]),
                "locality": stats["locality"],
                "total": raw_total,
                "pending": int(stats["pending"]),  # type: ignore[arg-type]
                "resolved": int(stats["resolved"]),  # type: ignore[arg-type]
                "other": int(stats["other"]),  # type: ignore[arg-type]
                "is_protected": bool(stats["is_protected"]),
                "suppressed": primary_supp,
                "complementary": False,
            }
        )

    complementary_applied = False
    if not force_suppress_all:
        primary_indices = [i for i, e in enumerate(entries) if e["suppressed"]]
        unsuppressed_indices = [i for i, e in enumerate(entries) if not e["suppressed"]]
        if len(primary_indices) == 1 and unsuppressed_indices:
            comp_idx = min(
                unsuppressed_indices,
                key=lambda i: (
                    int(entries[i]["total"]),  # type: ignore[arg-type]
                    str(entries[i]["taluka"]).lower(),
                    str(entries[i]["locality"] or "").lower(),
                ),
            )
            entries[comp_idx]["suppressed"] = True
            entries[comp_idx]["complementary"] = True
            complementary_applied = True

    items: list[LocationDistributionItemOut] = []
    suppressed_count = 0
    for e in entries:
        is_supp = bool(e["suppressed"])
        is_comp = bool(e["complementary"])
        raw_total = int(e["total"])  # type: ignore[arg-type]
        if is_supp:
            suppressed_count += 1
            reason = (
                "Complementary suppression: prevents indirect inference of a single suppressed small group."
                if is_comp
                else f"Suppressed: narrow query cohort below minimum privacy threshold ({min_group_size})."
                if force_suppress_all
                else f"Suppressed: group size below minimum privacy threshold ({min_group_size})."
            )
            items.append(
                LocationDistributionItemOut(
                    taluka=str(e["taluka"]),
                    locality=str(e["locality"]) if e["locality"] is not None else None,
                    count=None,
                    display_count=f"<{min_group_size}" if not is_comp else "Suppressed",
                    pending_count=None,
                    resolved_count=None,
                    other_count=None,
                    share_pct=None,
                    suppressed=True,
                    is_complementary_suppression=is_comp,
                    is_protected_location=bool(e["is_protected"]),
                    suppression_reason=reason,
                )
            )
        else:
            items.append(
                LocationDistributionItemOut(
                    taluka=str(e["taluka"]),
                    locality=str(e["locality"]) if e["locality"] is not None else None,
                    count=raw_total,
                    display_count=str(raw_total),
                    pending_count=int(e["pending"]),  # type: ignore[arg-type]
                    resolved_count=int(e["resolved"]),  # type: ignore[arg-type]
                    other_count=int(e["other"]),  # type: ignore[arg-type]
                    share_pct=_pct(raw_total, total_count),
                    suppressed=False,
                    is_complementary_suppression=False,
                    is_protected_location=bool(e["is_protected"]),
                )
            )

    items.sort(
        key=lambda item: (
            1 if item.suppressed else 0,
            -(item.count if item.count is not None else 0),
            item.taluka.lower(),
            (item.locality or "").lower(),
        )
    )
    return items, suppressed_count, complementary_applied


def _load_master_lookups(
    db: Session,
    *,
    enforced_department_id: str | None,
) -> tuple[dict[str, Department], dict[str, CategoryMaster]]:
    dept_stmt = select(Department).order_by(Department.department_id.asc())
    cat_stmt = select(CategoryMaster).order_by(CategoryMaster.category_id.asc())
    if enforced_department_id:
        dept_stmt = dept_stmt.where(Department.department_id == enforced_department_id)
        cat_stmt = cat_stmt.where(CategoryMaster.responsible_department_id == enforced_department_id)
    return (
        {d.department_id: d for d in db.scalars(dept_stmt).all()},
        {c.category_id: c for c in db.scalars(cat_stmt).all()},
    )


def _load_eligible_location_options(
    db: Session,
    *,
    model: type[Grievance] | type[HistoricalGrievance],
    enforced_department_id: str | None,
    min_group_size: int,
) -> tuple[list[str], list[str]]:
    """Query non-masked locations with count >= min_group_size using SQL GROUP BY / HAVING."""

    def _query_col(column) -> list[str]:
        norm_col = func.lower(func.trim(column))
        stmt = (
            select(func.min(func.trim(column)))
            .where(model.identity_hiding.is_(False))
            .where(column.is_not(None))
            .where(func.trim(column) != "")
        )
        if enforced_department_id:
            stmt = stmt.where(model.department_id == enforced_department_id)
        stmt = stmt.group_by(norm_col).having(func.count() >= min_group_size)
        return sorted((str(val) for val in db.scalars(stmt).all() if val), key=str.lower)

    return _query_col(model.broad_location_taluka), _query_col(model.broad_location_locality)


def _load_latest_sla_predictions(
    db: Session,
    grievance_ids: list[str],
) -> dict[str, tuple[str, str]]:
    """Fetch latest (risk_band, model_version) per grievance via bounded window-function batches."""
    if not grievance_ids:
        return {}

    result: dict[str, tuple[str, str]] = {}
    for start in range(0, len(grievance_ids), _IN_CLAUSE_BATCH_SIZE):
        batch = grievance_ids[start : start + _IN_CLAUSE_BATCH_SIZE]
        ranked = (
            select(
                SlaPrediction.grievance_id.label("gid"),
                SlaPrediction.risk_band.label("risk_band"),
                SlaPrediction.model_version.label("model_version"),
                func.row_number()
                .over(
                    partition_by=SlaPrediction.grievance_id,
                    order_by=(SlaPrediction.created_at.desc(), SlaPrediction.id.desc()),
                )
                .label("rn"),
            )
            .where(SlaPrediction.grievance_id.in_(batch))
            .subquery()
        )
        stmt = select(ranked.c.gid, ranked.c.risk_band, ranked.c.model_version).where(ranked.c.rn == 1)
        for gid, risk_band, model_version in db.execute(stmt).all():
            result[str(gid)] = (str(risk_band).upper(), str(model_version))
    return result


def _status_group(
    status_value: str,
    pending_set: set[str],
    resolved_set: set[str],
) -> str:
    if status_value in resolved_set:
        return "resolved"
    if status_value in pending_set:
        return "pending"
    return "other"


def _build_status_summary(
    status_counter: Counter[str],
    *,
    all_statuses: tuple[str, ...],
    pending_statuses: tuple[str, ...],
    resolved_statuses: tuple[str, ...],
    dataset_label: str,
    suppress_counts: bool,
    min_group_size: int,
) -> tuple[StatusSummaryOut, list[str]]:
    pending_set = set(pending_statuses)
    resolved_set = set(resolved_statuses)
    total = sum(status_counter.values())
    pending_total = sum(status_counter.get(s, 0) for s in pending_statuses)
    resolved_total = sum(status_counter.get(s, 0) for s in resolved_statuses)
    other_keys = sorted(s for s in status_counter.keys() if s not in pending_set and s not in resolved_set)
    other_total = sum(status_counter.get(s, 0) for s in other_keys)

    ordered_keys = [*all_statuses, *other_keys]
    exact_items: list[StatusCountOut] = []
    for st in ordered_keys:
        cnt = status_counter.get(st, 0)
        group = _status_group(st, pending_set, resolved_set)
        if suppress_counts and cnt > 0:
            exact_items.append(
                StatusCountOut(
                    status=st,
                    status_group=group,  # type: ignore[arg-type]
                    count=None,
                    display_count=f"<{min_group_size}",
                    share_pct=None,
                    suppressed=True,
                )
            )
        else:
            exact_items.append(
                StatusCountOut(
                    status=st,
                    status_group=group,  # type: ignore[arg-type]
                    count=0 if suppress_counts else cnt,
                    display_count="0" if suppress_counts else str(cnt),
                    share_pct=None if suppress_counts else _pct(cnt, total),
                    suppressed=False,
                )
            )

    grouping_note = (
        f"{dataset_label} grouping: pending = {', '.join(pending_statuses)}; "
        f"resolved = {', '.join(resolved_statuses)}; other = any non-canonical status. "
        "Exact status counts preserved; pending + resolved + other = total."
    )
    if suppress_counts:
        summary = StatusSummaryOut(
            total_count=None,
            display_total_count=f"<{min_group_size}",
            pending_count=None,
            pending_pct=None,
            resolved_count=None,
            resolved_pct=None,
            other_count=None,
            other_pct=None,
            exact_statuses=exact_items,
            grouping_note=grouping_note,
            suppressed=True,
        )
    else:
        summary = StatusSummaryOut(
            total_count=total,
            display_total_count=str(total),
            pending_count=pending_total,
            pending_pct=_pct(pending_total, total),
            resolved_count=resolved_total,
            resolved_pct=_pct(resolved_total, total),
            other_count=other_total,
            other_pct=_pct(other_total, total),
            exact_statuses=exact_items,
            grouping_note=grouping_note,
            suppressed=False,
        )
    return summary, other_keys


def _aggregate_common_dimensions(
    rows: list[_CommonRow],
    *,
    dept_map: dict[str, Department],
    effective_dept_id: str | None,
    all_statuses: tuple[str, ...],
    pending_statuses: tuple[str, ...],
    resolved_statuses: tuple[str, ...],
    min_group_size: int,
    include_live_sla_fields: bool,
    dept_sla_counters: dict[str, dict[str, int]] | None = None,
) -> tuple[
    Counter[str],
    list[DepartmentStatOut],
    list[LocationDistributionItemOut],
    list[LocationDistributionItemOut],
    list[CategoryStatOut],
    bool,
    bool,
    bool,
    int,
    int,
    int,
    bool,
    bool,
]:
    """Shared aggregation pipeline across live and synthetic historical datasets."""
    pending_set = set(pending_statuses)
    resolved_set = set(resolved_statuses)
    total_count = len(rows)

    status_counter: Counter[str] = Counter()
    masked_identity_count = 0
    has_sensitive = False
    for item in rows:
        status_counter[item.status] += 1
        if item.identity_hiding:
            masked_identity_count += 1
        if item.sensitive:
            has_sensitive = True

    narrow_query = 0 < total_count < min_group_size
    suppress_sensitive_narrow = narrow_query and (has_sensitive or masked_identity_count > 0)

    dept_buckets: dict[str, dict[str, object]] = {}
    for dept_id, dept in dept_map.items():
        if effective_dept_id and dept_id != effective_dept_id:
            continue
        dept_buckets[dept_id] = {
            "name": dept.department_name,
            "total": 0,
            "pending": 0,
            "resolved": 0,
            "other": 0,
            "statuses": Counter(),
            "overdue_resolved": 0,
            "human_review": 0,
        }

    taluka_buckets: dict[tuple[str, str | None], dict[str, object]] = {}
    locality_buckets: dict[tuple[str, str | None], dict[str, object]] = {}
    cat_buckets: dict[str, dict[str, object]] = {}
    observed_statuses: set[str] = set(all_statuses)

    for item in rows:
        observed_statuses.add(item.status)
        grp = _status_group(item.status, pending_set, resolved_set)
        eff_taluka, eff_locality, is_protected = _effective_location(
            taluka=item.taluka,
            locality=item.locality,
            identity_hiding=item.identity_hiding,
        )

        # Department bucket
        dept_key = item.department_id or UNASSIGNED_DEPARTMENT_ID
        if dept_key not in dept_buckets:
            dept_obj = dept_map.get(dept_key)
            dept_buckets[dept_key] = {
                "name": (
                    dept_obj.department_name
                    if dept_obj is not None
                    else UNASSIGNED_DEPARTMENT_NAME
                    if dept_key == UNASSIGNED_DEPARTMENT_ID
                    else dept_key
                ),
                "total": 0,
                "pending": 0,
                "resolved": 0,
                "other": 0,
                "statuses": Counter(),
                "overdue_resolved": 0,
                "human_review": 0,
            }
        dbkt = dept_buckets[dept_key]
        dbkt["total"] = int(dbkt["total"]) + 1  # type: ignore[arg-type]
        dbkt[grp] = int(dbkt[grp]) + 1  # type: ignore[arg-type]
        dbkt["statuses"][item.status] += 1  # type: ignore[index]
        if item.confirmed_overdue_resolved:
            dbkt["overdue_resolved"] = int(dbkt["overdue_resolved"]) + 1  # type: ignore[arg-type]
        if include_live_sla_fields and item.status == "HUMAN_REVIEW":
            dbkt["human_review"] = int(dbkt["human_review"]) + 1  # type: ignore[arg-type]

        # Case-insensitive location keys preserving first-seen display spelling (no alias invention)
        t_key = (eff_taluka.lower(), None)
        if t_key not in taluka_buckets:
            taluka_buckets[t_key] = {
                "taluka": eff_taluka,
                "locality": None,
                "total": 0,
                "pending": 0,
                "resolved": 0,
                "other": 0,
                "is_protected": is_protected,
            }
        tbkt = taluka_buckets[t_key]
        tbkt["total"] = int(tbkt["total"]) + 1  # type: ignore[arg-type]
        tbkt[grp] = int(tbkt[grp]) + 1  # type: ignore[arg-type]

        l_key = (eff_taluka.lower(), eff_locality.lower())
        if l_key not in locality_buckets:
            locality_buckets[l_key] = {
                "taluka": eff_taluka,
                "locality": eff_locality,
                "total": 0,
                "pending": 0,
                "resolved": 0,
                "other": 0,
                "is_protected": is_protected,
            }
        lbkt = locality_buckets[l_key]
        lbkt["total"] = int(lbkt["total"]) + 1  # type: ignore[arg-type]
        lbkt[grp] = int(lbkt[grp]) + 1  # type: ignore[arg-type]

        # Category bucket
        cat_key = item.category_id or UNRESOLVED_CATEGORY_ID
        if cat_key not in cat_buckets:
            cat_buckets[cat_key] = {
                "category": item.category_name,
                "subcategory": item.subcategory_name,
                "department_id": item.department_id if cat_key != UNRESOLVED_CATEGORY_ID else None,
                "total": 0,
                "pending": 0,
                "resolved": 0,
                "other": 0,
            }
        cbkt = cat_buckets[cat_key]
        cbkt["total"] = int(cbkt["total"]) + 1  # type: ignore[arg-type]
        cbkt[grp] = int(cbkt[grp]) + 1  # type: ignore[arg-type]

    extra_statuses = sorted(s for s in observed_statuses if s not in set(all_statuses))
    status_order = [*all_statuses, *extra_statuses]

    department_stats: list[DepartmentStatOut] = []
    for dept_id, stats in dept_buckets.items():
        raw_total = int(stats["total"])  # type: ignore[arg-type]
        sla_c = dept_sla_counters.get(dept_id, {}) if dept_sla_counters is not None else {}
        if suppress_sensitive_narrow and raw_total > 0:
            department_stats.append(
                DepartmentStatOut(
                    department_id=dept_id,
                    department_name=str(stats["name"]),
                    total_count=None,
                    display_total_count=f"<{min_group_size}",
                    pending_count=None,
                    resolved_count=None,
                    other_count=None,
                    share_pct=None,
                    status_breakdown={st: None for st in status_order},
                    confirmed_overdue_open_count=None,
                    confirmed_overdue_resolved_count=None,
                    predicted_at_risk_open_count=None,
                    human_review_count=None,
                    suppressed=True,
                )
            )
        else:
            st_map: dict[str, int | None] = {
                st: int(stats["statuses"].get(st, 0))  # type: ignore[union-attr]
                for st in status_order
            }
            department_stats.append(
                DepartmentStatOut(
                    department_id=dept_id,
                    department_name=str(stats["name"]),
                    total_count=0 if suppress_sensitive_narrow else raw_total,
                    display_total_count="0" if suppress_sensitive_narrow else str(raw_total),
                    pending_count=0 if suppress_sensitive_narrow else int(stats["pending"]),  # type: ignore[arg-type]
                    resolved_count=0 if suppress_sensitive_narrow else int(stats["resolved"]),  # type: ignore[arg-type]
                    other_count=0 if suppress_sensitive_narrow else int(stats["other"]),  # type: ignore[arg-type]
                    share_pct=None if suppress_sensitive_narrow else _pct(raw_total, total_count),
                    status_breakdown=st_map,
                    confirmed_overdue_open_count=(
                        None
                        if (not include_live_sla_fields or suppress_sensitive_narrow)
                        else int(sla_c.get("overdue_open", 0))
                    ),
                    confirmed_overdue_resolved_count=(
                        None if suppress_sensitive_narrow else int(stats["overdue_resolved"])  # type: ignore[arg-type]
                    ),
                    predicted_at_risk_open_count=(
                        None
                        if (not include_live_sla_fields or suppress_sensitive_narrow)
                        else int(sla_c.get("predicted_at_risk_open", 0))
                    ),
                    human_review_count=(
                        None
                        if (not include_live_sla_fields or suppress_sensitive_narrow)
                        else int(stats["human_review"])  # type: ignore[arg-type]
                    ),
                    suppressed=False,
                )
            )
    department_stats.sort(key=lambda d: (1 if d.suppressed else 0, -(d.total_count or 0), d.department_id))

    taluka_items, supp_taluka_groups, comp_taluka = _build_location_items(
        taluka_buckets,
        total_count=total_count,
        min_group_size=min_group_size,
        force_suppress_all=narrow_query,
    )
    locality_items, supp_locality_groups, comp_locality = _build_location_items(
        locality_buckets,
        total_count=total_count,
        min_group_size=min_group_size,
        force_suppress_all=narrow_query,
    )

    sorted_cats = sorted(
        cat_buckets.items(),
        key=lambda pair: (-int(pair[1]["total"]), pair[0]),  # type: ignore[arg-type]
    )
    category_distribution: list[CategoryStatOut] = []
    for idx, (cat_id, stats) in enumerate(sorted_cats):
        raw_total = int(stats["total"])  # type: ignore[arg-type]
        if suppress_sensitive_narrow:
            category_distribution.append(
                CategoryStatOut(
                    rank=1,  # Avoid leaking ordering among suppressed sensitive entries
                    category_id=cat_id,
                    category=str(stats["category"]),
                    subcategory=str(stats["subcategory"]),
                    department_id=stats["department_id"],  # type: ignore[arg-type]
                    count=None,
                    display_count=f"<{min_group_size}",
                    pending_count=None,
                    resolved_count=None,
                    other_count=None,
                    share_pct=None,
                    suppressed=True,
                )
            )
        else:
            category_distribution.append(
                CategoryStatOut(
                    rank=idx + 1,
                    category_id=cat_id,
                    category=str(stats["category"]),
                    subcategory=str(stats["subcategory"]),
                    department_id=stats["department_id"],  # type: ignore[arg-type]
                    count=raw_total,
                    display_count=str(raw_total),
                    pending_count=int(stats["pending"]),  # type: ignore[arg-type]
                    resolved_count=int(stats["resolved"]),  # type: ignore[arg-type]
                    other_count=int(stats["other"]),  # type: ignore[arg-type]
                    share_pct=_pct(raw_total, total_count),
                    suppressed=False,
                )
            )

    return (
        status_counter,
        department_stats,
        taluka_items,
        locality_items,
        category_distribution,
        narrow_query,
        suppress_sensitive_narrow,
        comp_taluka or comp_locality,
        supp_taluka_groups,
        supp_locality_groups,
        masked_identity_count,
        has_sensitive,
        masked_identity_count > 0,
    )


def _build_privacy_metadata(
    *,
    min_group_size: int,
    supp_taluka_groups: int,
    supp_locality_groups: int,
    complementary_applied: bool,
    narrow_query: bool,
    suppress_sensitive_narrow: bool,
    masked_identity_count: int,
    enforced_department_id: str | None,
) -> PrivacyMetadataOut:
    has_masked = masked_identity_count > 0
    masked_suppressed = 0 < masked_identity_count < min_group_size
    masked_display = (
        "0"
        if masked_identity_count == 0
        else f"<{min_group_size}"
        if masked_suppressed
        else str(masked_identity_count)
    )
    suppression_applied = (supp_taluka_groups + supp_locality_groups) > 0 or narrow_query or suppress_sensitive_narrow
    small_group_detected = suppression_applied or masked_suppressed

    notices = [
        "All citizen identifiers, session IDs, grievance references, and free-text descriptions are excluded.",
        f"Server-enforced privacy threshold: min_group_size={min_group_size}.",
        "Rare (count < min_group_size) and identity-masked locations are omitted from filter options.",
    ]
    if has_masked:
        notices.append(
            f"Identity-masked records ({masked_display}) are aggregated under '{PROTECTED_LOCATION_LABEL}'."
        )
    if enforced_department_id:
        notices.append(f"Server-side department scoping applied: restricted to '{enforced_department_id}'.")
    if suppress_sensitive_narrow:
        notices.append(
            "Narrow filtered query containing sensitive or identity-masked records fell below the privacy threshold; "
            "aggregate counts across summary, department, category, trend, and SLA views are suppressed."
        )
    elif narrow_query:
        notices.append(
            "Narrow filtered query fell below the privacy threshold; geographic breakdowns are suppressed."
        )
    if complementary_applied:
        notices.append(
            "Complementary suppression was applied to prevent single-cell subtraction within location tables."
        )
    if suppression_applied:
        notices.append(
            "Residual risk note: cell suppression reduces single-table disclosure but cannot guarantee complete anonymity "
            "against cross-query differencing (e.g., overlapping date ranges or repeated multi-filter queries)."
        )

    return PrivacyMetadataOut(
        min_group_size=min_group_size,
        suppression_applied=suppression_applied,
        complementary_suppression_applied=complementary_applied,
        narrow_query_suppressed=narrow_query,
        has_masked_identity_records=has_masked,
        masked_identity_display_count=masked_display,
        suppressed_taluka_groups_count=supp_taluka_groups,
        suppressed_locality_groups_count=supp_locality_groups,
        small_group_risk_detected=small_group_detected,
        excluded_fields=list(EXCLUDED_PII_FIELDS),
        notices=notices,
    )


def _compute_live_analytics(
    db: Session,
    filters: AnalyticsFilterParams,
    *,
    effective_dept_id: str | None,
    enforced_department_id: str | None,
    min_group_size: int,
    as_of_utc: datetime,
) -> AnalyticsSummaryOut:
    dept_map, cat_map = _load_master_lookups(db, enforced_department_id=enforced_department_id)
    start_utc, end_exclusive_utc = _ist_date_bounds_to_utc(filters.date_from, filters.date_to)
    sql_start, sql_end = _sql_datetime_bounds(db, start_utc, end_exclusive_utc)

    # 1. Submission-cohort query (only aggregate-safe columns, pushed SQL predicates)
    sub_stmt = select(
        Grievance.grievance_id,
        Grievance.department_id,
        Grievance.category_id,
        Grievance.broad_location_taluka,
        Grievance.broad_location_locality,
        Grievance.status,
        Grievance.sensitive,
        Grievance.identity_hiding,
        Grievance.created_at,
        Grievance.due_at,
        Grievance.resolved_at,
    )
    if effective_dept_id:
        sub_stmt = sub_stmt.where(
            Grievance.department_id.is_(None)
            if effective_dept_id == UNASSIGNED_DEPARTMENT_ID
            else Grievance.department_id == effective_dept_id
        )
    if filters.category_id:
        sub_stmt = sub_stmt.where(
            Grievance.category_id.is_(None)
            if filters.category_id == UNRESOLVED_CATEGORY_ID
            else Grievance.category_id == filters.category_id
        )
    if filters.status:
        sub_stmt = sub_stmt.where(Grievance.status == filters.status)
    if sql_start is not None:
        sub_stmt = sub_stmt.where(Grievance.created_at >= sql_start)
    if sql_end is not None:
        sub_stmt = sub_stmt.where(Grievance.created_at < sql_end)

    resolved_set = set(LIVE_RESOLVED_STATUSES)
    cohort_rows: list[_CommonRow] = []
    submission_months: Counter[str] = Counter()
    reopened_stale_resolved_count = 0

    for row in db.execute(sub_stmt).all():
        created_utc = _ensure_utc(row.created_at)
        if start_utc is not None and created_utc < start_utc:
            continue
        if end_exclusive_utc is not None and created_utc >= end_exclusive_utc:
            continue

        eff_taluka, eff_locality, _ = _effective_location(
            taluka=str(row.broad_location_taluka or ""),
            locality=str(row.broad_location_locality or ""),
            identity_hiding=bool(row.identity_hiding),
        )
        if not _matches_location_filters(eff_taluka, eff_locality, filters):
            continue

        status_val = str(row.status)
        is_resolved = status_val in resolved_set
        due_utc = _ensure_utc(row.due_at) if row.due_at is not None else None
        resolved_utc = _ensure_utc(row.resolved_at) if row.resolved_at is not None else None
        if not is_resolved and resolved_utc is not None:
            reopened_stale_resolved_count += 1

        cat_id = row.category_id
        cat_obj = cat_map.get(cat_id) if cat_id else None
        cat_name = (
            cat_obj.category
            if cat_obj is not None
            else UNRESOLVED_CATEGORY_NAME
            if not cat_id
            else str(cat_id)
        )
        subcat_name = cat_obj.subcategory if cat_obj is not None else ""

        submission_months[_to_ist(created_utc).strftime("%Y-%m")] += 1
        cohort_rows.append(
            _CommonRow(
                grievance_id=str(row.grievance_id),
                department_id=row.department_id,
                category_id=cat_id,
                category_name=cat_name,
                subcategory_name=subcat_name,
                taluka=str(row.broad_location_taluka or ""),
                locality=str(row.broad_location_locality or ""),
                status=status_val,
                sensitive=bool(row.sensitive),
                identity_hiding=bool(row.identity_hiding),
                is_resolved=is_resolved,
                confirmed_overdue_resolved=(
                    is_resolved and due_utc is not None and resolved_utc is not None and resolved_utc > due_utc
                ),
                due_at_utc=due_utc,
                resolved_at_utc=resolved_utc,
            )
        )

    # 2. Event-date resolution query for monthly trends (includes pre-range submissions resolved in range)
    res_stmt = select(
        Grievance.resolved_at,
        Grievance.broad_location_taluka,
        Grievance.broad_location_locality,
        Grievance.sensitive,
        Grievance.identity_hiding,
    ).where(Grievance.status.in_(LIVE_RESOLVED_STATUSES), Grievance.resolved_at.is_not(None))
    if effective_dept_id:
        res_stmt = res_stmt.where(
            Grievance.department_id.is_(None)
            if effective_dept_id == UNASSIGNED_DEPARTMENT_ID
            else Grievance.department_id == effective_dept_id
        )
    if filters.category_id:
        res_stmt = res_stmt.where(
            Grievance.category_id.is_(None)
            if filters.category_id == UNRESOLVED_CATEGORY_ID
            else Grievance.category_id == filters.category_id
        )
    if filters.status:
        res_stmt = res_stmt.where(Grievance.status == filters.status)
    if sql_start is not None:
        res_stmt = res_stmt.where(Grievance.resolved_at >= sql_start)
    if sql_end is not None:
        res_stmt = res_stmt.where(Grievance.resolved_at < sql_end)

    resolution_months: Counter[str] = Counter()
    res_has_protected_or_sensitive = False
    for row in db.execute(res_stmt).all():
        resolved_utc = _ensure_utc(row.resolved_at)
        if start_utc is not None and resolved_utc < start_utc:
            continue
        if end_exclusive_utc is not None and resolved_utc >= end_exclusive_utc:
            continue
        eff_taluka, eff_locality, _ = _effective_location(
            taluka=str(row.broad_location_taluka or ""),
            locality=str(row.broad_location_locality or ""),
            identity_hiding=bool(row.identity_hiding),
        )
        if not _matches_location_filters(eff_taluka, eff_locality, filters):
            continue
        if bool(row.sensitive) or bool(row.identity_hiding):
            res_has_protected_or_sensitive = True
        resolution_months[_to_ist(resolved_utc).strftime("%Y-%m")] += 1
    res_total_events = sum(resolution_months.values())

    # 3. SLA calculation (confirmed overdue STRICTLY separated from predicted risk)
    open_gids = [r.grievance_id for r in cohort_rows if not r.is_resolved and r.grievance_id]
    latest_preds = _load_latest_sla_predictions(db, open_gids)

    confirmed_overdue_open = 0
    confirmed_overdue_resolved = 0
    resolved_within_sla = 0
    resolved_missing_sla = 0
    open_within_deadline = 0
    open_missing_due_at = 0
    predicted_at_risk_non_overdue = 0
    predicted_high_risk_incl_overdue = 0
    open_without_prediction = 0
    risk_band_non_overdue: Counter[str] = Counter({b: 0 for b in _ALL_RISK_BANDS})
    model_versions: set[str] = set()
    has_fallback = False
    dept_sla_counters: dict[str, dict[str, int]] = {}

    for item in cohort_rows:
        dept_key = item.department_id or UNASSIGNED_DEPARTMENT_ID
        dc = dept_sla_counters.setdefault(dept_key, {"overdue_open": 0, "predicted_at_risk_open": 0})
        if item.is_resolved:
            if item.due_at_utc is None or item.resolved_at_utc is None:
                resolved_missing_sla += 1
            elif item.resolved_at_utc > item.due_at_utc:
                confirmed_overdue_resolved += 1
            else:
                resolved_within_sla += 1
            continue

        is_overdue_open = False
        if item.due_at_utc is None:
            open_missing_due_at += 1
        elif item.due_at_utc < as_of_utc:
            is_overdue_open = True
            confirmed_overdue_open += 1
            dc["overdue_open"] += 1
        else:
            open_within_deadline += 1

        pred = latest_preds.get(item.grievance_id or "")
        if pred is None:
            open_without_prediction += 1
        else:
            risk_band, model_version = pred
            model_versions.add(model_version)
            if model_version == _SLA_FALLBACK_MODEL_VERSION:
                has_fallback = True
            is_high_risk = risk_band in _HIGH_RISK_BANDS
            if is_high_risk:
                predicted_high_risk_incl_overdue += 1
            if not is_overdue_open:
                risk_band_non_overdue[risk_band] += 1
                if is_high_risk:
                    predicted_at_risk_non_overdue += 1
                    dc["predicted_at_risk_open"] += 1

    (
        status_counter,
        department_stats,
        taluka_items,
        locality_items,
        category_distribution,
        narrow_query,
        suppress_sensitive_narrow,
        complementary_applied,
        supp_taluka_groups,
        supp_locality_groups,
        masked_identity_count,
        _has_sensitive,
        _has_masked,
    ) = _aggregate_common_dimensions(
        cohort_rows,
        dept_map=dept_map,
        effective_dept_id=effective_dept_id,
        all_statuses=LIVE_ALL_STATUSES,
        pending_statuses=LIVE_PENDING_STATUSES,
        resolved_statuses=LIVE_RESOLVED_STATUSES,
        min_group_size=min_group_size,
        include_live_sla_fields=True,
        dept_sla_counters=dept_sla_counters,
    )

    status_summary, other_statuses = _build_status_summary(
        status_counter,
        all_statuses=LIVE_ALL_STATUSES,
        pending_statuses=LIVE_PENDING_STATUSES,
        resolved_statuses=LIVE_RESOLVED_STATUSES,
        dataset_label="Live operational",
        suppress_counts=suppress_sensitive_narrow,
        min_group_size=min_group_size,
    )

    suppress_trend_counts = (
        suppress_sensitive_narrow
        if len(cohort_rows) > 0
        else (0 < res_total_events < min_group_size and res_has_protected_or_sensitive)
    )

    taluka_options, locality_options = _load_eligible_location_options(
        db,
        model=Grievance,
        enforced_department_id=enforced_department_id,
        min_group_size=min_group_size,
    )

    warnings: list[str] = []
    if len(cohort_rows) == 0 and sum(resolution_months.values()) == 0:
        warnings.append("No live grievance records match the active filters.")
    if other_statuses:
        warnings.append(
            f"Non-canonical status value(s) detected and grouped under 'other': {', '.join(other_statuses)}."
        )
    if reopened_stale_resolved_count > 0:
        warnings.append(
            f"{reopened_stale_resolved_count} active (non-resolved) grievance(s) retain an earlier resolved_at timestamp "
            "and were excluded from monthly resolution counts."
        )
    if has_fallback:
        warnings.append(
            "Some SLA risk predictions originate from deterministic fallback rules rather than the trained ML model."
        )

    is_synthetic_model: bool | None = (
        None
        if not model_versions
        else any("sklearn-sla-predictor" in v for v in model_versions)
    )
    sla_summary = SlaPerformanceSummaryOut(
        sla_evaluation_basis="live_due_at_and_predictions",
        confirmed_overdue_open_count=None if suppress_sensitive_narrow else confirmed_overdue_open,
        confirmed_overdue_resolved_count=None if suppress_sensitive_narrow else confirmed_overdue_resolved,
        resolved_within_sla_count=None if suppress_sensitive_narrow else resolved_within_sla,
        resolved_missing_sla_baseline_count=None if suppress_sensitive_narrow else resolved_missing_sla,
        open_within_deadline_count=None if suppress_sensitive_narrow else open_within_deadline,
        open_missing_due_at_count=None if suppress_sensitive_narrow else open_missing_due_at,
        predicted_at_risk_available=True,
        predicted_at_risk_open_non_overdue_count=(
            None if suppress_sensitive_narrow else predicted_at_risk_non_overdue
        ),
        predicted_high_risk_open_including_overdue_count=(
            None if suppress_sensitive_narrow else predicted_high_risk_incl_overdue
        ),
        open_without_prediction_count=None if suppress_sensitive_narrow else open_without_prediction,
        risk_band_counts_open_non_overdue=(
            None
            if suppress_sensitive_narrow
            else {b: int(risk_band_non_overdue.get(b, 0)) for b in _ALL_RISK_BANDS}
        ),
        model_versions=sorted(model_versions),
        has_fallback_predictions=has_fallback,
        is_synthetic_model=is_synthetic_model,
        suppressed=suppress_sensitive_narrow,
        disclaimer=(
            "Confirmed overdue counts reflect actual SLA deadlines missed (due_at < as_of or resolved_at > due_at). "
            "Predicted at-risk counts come from persisted SLA predictions (ML model trained on synthetic HackFusion history "
            "or deterministic fallback) and do not represent confirmed breaches."
        ),
    )

    privacy = _build_privacy_metadata(
        min_group_size=min_group_size,
        supp_taluka_groups=supp_taluka_groups,
        supp_locality_groups=supp_locality_groups,
        complementary_applied=complementary_applied,
        narrow_query=narrow_query,
        suppress_sensitive_narrow=suppress_sensitive_narrow,
        masked_identity_count=masked_identity_count,
        enforced_department_id=enforced_department_id,
    )

    return AnalyticsSummaryOut(
        data_source="LIVE",
        is_synthetic_data=False,
        timezone=ANALYTICS_TIMEZONE,
        date_filter_semantics=_DATE_FILTER_SEMANTICS,
        as_of=as_of_utc,
        as_of_local=_to_ist(as_of_utc).isoformat(),
        applied_filters=AnalyticsAppliedFiltersOut(
            dataset=filters.dataset,
            date_from=filters.date_from,
            date_to=filters.date_to,
            department_id=filters.department_id,
            enforced_department_id=enforced_department_id,
            category_id=filters.category_id,
            taluka=filters.taluka,
            locality=filters.locality,
            status=filters.status,
            timezone=ANALYTICS_TIMEZONE,
        ),
        status_summary=status_summary,
        department_stats=department_stats,
        taluka_distribution=taluka_items,
        locality_distribution=locality_items,
        category_distribution=category_distribution,
        monthly_trends=_build_monthly_trends(
            submission_months,
            resolution_months,
            date_from=filters.date_from,
            date_to=filters.date_to,
            suppress_counts=suppress_trend_counts,
        ),
        sla_performance=sla_summary,
        privacy=privacy,
        filter_options=AnalyticsFilterOptionsOut(
            departments=[
                DepartmentOptionOut(department_id=d.department_id, department_name=d.department_name)
                for d in dept_map.values()
            ],
            categories=[
                CategoryOptionOut(
                    category_id=c.category_id,
                    category=c.category,
                    subcategory=c.subcategory,
                    department_id=c.responsible_department_id,
                )
                for c in cat_map.values()
            ],
            talukas=taluka_options,
            localities=locality_options,
            statuses=list(LIVE_ALL_STATUSES),
        ),
        warnings=warnings,
    )


def _compute_historical_analytics(
    db: Session,
    filters: AnalyticsFilterParams,
    *,
    effective_dept_id: str | None,
    enforced_department_id: str | None,
    min_group_size: int,
    as_of_utc: datetime,
) -> AnalyticsSummaryOut:
    dept_map, cat_map = _load_master_lookups(db, enforced_department_id=enforced_department_id)

    # 1. Submission-cohort query
    sub_stmt = select(
        HistoricalGrievance.department_id,
        HistoricalGrievance.category_id,
        HistoricalGrievance.category,
        HistoricalGrievance.subcategory,
        HistoricalGrievance.broad_location_taluka,
        HistoricalGrievance.broad_location_locality,
        HistoricalGrievance.status,
        HistoricalGrievance.sensitive,
        HistoricalGrievance.identity_hiding,
        HistoricalGrievance.submission_date,
        HistoricalGrievance.resolution_date,
        HistoricalGrievance.sla_days,
    )
    if effective_dept_id:
        sub_stmt = sub_stmt.where(HistoricalGrievance.department_id == effective_dept_id)
    if filters.category_id:
        sub_stmt = sub_stmt.where(HistoricalGrievance.category_id == filters.category_id)
    if filters.status:
        sub_stmt = sub_stmt.where(HistoricalGrievance.status == filters.status)
    if filters.date_from is not None:
        sub_stmt = sub_stmt.where(HistoricalGrievance.submission_date >= filters.date_from)
    if filters.date_to is not None:
        sub_stmt = sub_stmt.where(HistoricalGrievance.submission_date <= filters.date_to)

    resolved_set = set(HISTORICAL_RESOLVED_STATUSES)
    cohort_rows: list[_CommonRow] = []
    submission_months: Counter[str] = Counter()
    confirmed_overdue_resolved = 0
    resolved_within_sla = 0
    resolved_missing_sla = 0

    for row in db.execute(sub_stmt).all():
        eff_taluka, eff_locality, _ = _effective_location(
            taluka=str(row.broad_location_taluka or ""),
            locality=str(row.broad_location_locality or ""),
            identity_hiding=bool(row.identity_hiding),
        )
        if not _matches_location_filters(eff_taluka, eff_locality, filters):
            continue

        status_val = str(row.status)
        is_resolved = status_val in resolved_set
        is_overdue_resolved = False
        if is_resolved:
            if row.resolution_date is None:
                resolved_missing_sla += 1
            elif (row.resolution_date - row.submission_date).days > int(row.sla_days):
                confirmed_overdue_resolved += 1
                is_overdue_resolved = True
            else:
                resolved_within_sla += 1

        submission_months[f"{row.submission_date.year:04d}-{row.submission_date.month:02d}"] += 1
        cohort_rows.append(
            _CommonRow(
                department_id=str(row.department_id),
                category_id=str(row.category_id),
                category_name=str(row.category),
                subcategory_name=str(row.subcategory),
                taluka=str(row.broad_location_taluka or ""),
                locality=str(row.broad_location_locality or ""),
                status=status_val,
                sensitive=bool(row.sensitive),
                identity_hiding=bool(row.identity_hiding),
                is_resolved=is_resolved,
                confirmed_overdue_resolved=is_overdue_resolved,
            )
        )

    # 2. Event-date resolution query for monthly trends
    res_stmt = select(
        HistoricalGrievance.resolution_date,
        HistoricalGrievance.broad_location_taluka,
        HistoricalGrievance.broad_location_locality,
        HistoricalGrievance.sensitive,
        HistoricalGrievance.identity_hiding,
    ).where(
        HistoricalGrievance.status.in_(HISTORICAL_RESOLVED_STATUSES),
        HistoricalGrievance.resolution_date.is_not(None),
    )
    if effective_dept_id:
        res_stmt = res_stmt.where(HistoricalGrievance.department_id == effective_dept_id)
    if filters.category_id:
        res_stmt = res_stmt.where(HistoricalGrievance.category_id == filters.category_id)
    if filters.status:
        res_stmt = res_stmt.where(HistoricalGrievance.status == filters.status)
    if filters.date_from is not None:
        res_stmt = res_stmt.where(HistoricalGrievance.resolution_date >= filters.date_from)
    if filters.date_to is not None:
        res_stmt = res_stmt.where(HistoricalGrievance.resolution_date <= filters.date_to)

    resolution_months: Counter[str] = Counter()
    hist_res_has_protected = False
    for row in db.execute(res_stmt).all():
        eff_taluka, eff_locality, _ = _effective_location(
            taluka=str(row.broad_location_taluka or ""),
            locality=str(row.broad_location_locality or ""),
            identity_hiding=bool(row.identity_hiding),
        )
        if not _matches_location_filters(eff_taluka, eff_locality, filters):
            continue
        if bool(row.sensitive) or bool(row.identity_hiding):
            hist_res_has_protected = True
        resolution_months[f"{row.resolution_date.year:04d}-{row.resolution_date.month:02d}"] += 1
    hist_res_total = sum(resolution_months.values())

    (
        status_counter,
        department_stats,
        taluka_items,
        locality_items,
        category_distribution,
        narrow_query,
        suppress_sensitive_narrow,
        complementary_applied,
        supp_taluka_groups,
        supp_locality_groups,
        masked_identity_count,
        _has_sensitive,
        _has_masked,
    ) = _aggregate_common_dimensions(
        cohort_rows,
        dept_map=dept_map,
        effective_dept_id=effective_dept_id,
        all_statuses=HISTORICAL_ALL_STATUSES,
        pending_statuses=HISTORICAL_PENDING_STATUSES,
        resolved_statuses=HISTORICAL_RESOLVED_STATUSES,
        min_group_size=min_group_size,
        include_live_sla_fields=False,
    )

    status_summary, other_statuses = _build_status_summary(
        status_counter,
        all_statuses=HISTORICAL_ALL_STATUSES,
        pending_statuses=HISTORICAL_PENDING_STATUSES,
        resolved_statuses=HISTORICAL_RESOLVED_STATUSES,
        dataset_label="Synthetic historical archive",
        suppress_counts=suppress_sensitive_narrow,
        min_group_size=min_group_size,
    )

    suppress_trend_counts = (
        suppress_sensitive_narrow
        if len(cohort_rows) > 0
        else (0 < hist_res_total < min_group_size and hist_res_has_protected)
    )

    taluka_options, locality_options = _load_eligible_location_options(
        db,
        model=HistoricalGrievance,
        enforced_department_id=enforced_department_id,
        min_group_size=min_group_size,
    )

    warnings = [
        "SYNTHETIC_DEMO dataset: these historical records are synthetic hackathon fixtures and must not be presented as real citizen outcomes."
    ]
    if len(cohort_rows) == 0 and sum(resolution_months.values()) == 0:
        warnings.append("No synthetic historical records match the active filters.")
    if other_statuses:
        warnings.append(
            f"Non-canonical status value(s) detected and grouped under 'other': {', '.join(other_statuses)}."
        )

    sla_summary = SlaPerformanceSummaryOut(
        sla_evaluation_basis="historical_resolution_duration_vs_sla_days",
        confirmed_overdue_open_count=None,
        confirmed_overdue_resolved_count=None if suppress_sensitive_narrow else confirmed_overdue_resolved,
        resolved_within_sla_count=None if suppress_sensitive_narrow else resolved_within_sla,
        resolved_missing_sla_baseline_count=None if suppress_sensitive_narrow else resolved_missing_sla,
        open_within_deadline_count=None,
        open_missing_due_at_count=None,
        predicted_at_risk_available=False,
        predicted_at_risk_open_non_overdue_count=None,
        predicted_high_risk_open_including_overdue_count=None,
        open_without_prediction_count=None,
        risk_band_counts_open_non_overdue=None,
        model_versions=[],
        has_fallback_predictions=False,
        is_synthetic_model=None,
        suppressed=suppress_sensitive_narrow,
        disclaimer=(
            "Historical archive SLA breach counts compare (resolution_date - submission_date) against sla_days "
            "for completed synthetic records only. Live open overdue counts and ML risk predictions are unavailable "
            "for historical records."
        ),
    )

    privacy = _build_privacy_metadata(
        min_group_size=min_group_size,
        supp_taluka_groups=supp_taluka_groups,
        supp_locality_groups=supp_locality_groups,
        complementary_applied=complementary_applied,
        narrow_query=narrow_query,
        suppress_sensitive_narrow=suppress_sensitive_narrow,
        masked_identity_count=masked_identity_count,
        enforced_department_id=enforced_department_id,
    )

    return AnalyticsSummaryOut(
        data_source="SYNTHETIC_DEMO",
        is_synthetic_data=True,
        timezone=ANALYTICS_TIMEZONE,
        date_filter_semantics=_DATE_FILTER_SEMANTICS,
        as_of=as_of_utc,
        as_of_local=_to_ist(as_of_utc).isoformat(),
        applied_filters=AnalyticsAppliedFiltersOut(
            dataset=filters.dataset,
            date_from=filters.date_from,
            date_to=filters.date_to,
            department_id=filters.department_id,
            enforced_department_id=enforced_department_id,
            category_id=filters.category_id,
            taluka=filters.taluka,
            locality=filters.locality,
            status=filters.status,
            timezone=ANALYTICS_TIMEZONE,
        ),
        status_summary=status_summary,
        department_stats=department_stats,
        taluka_distribution=taluka_items,
        locality_distribution=locality_items,
        category_distribution=category_distribution,
        monthly_trends=_build_monthly_trends(
            submission_months,
            resolution_months,
            date_from=filters.date_from,
            date_to=filters.date_to,
            suppress_counts=suppress_trend_counts,
        ),
        sla_performance=sla_summary,
        privacy=privacy,
        filter_options=AnalyticsFilterOptionsOut(
            departments=[
                DepartmentOptionOut(department_id=d.department_id, department_name=d.department_name)
                for d in dept_map.values()
            ],
            categories=[
                CategoryOptionOut(
                    category_id=c.category_id,
                    category=c.category,
                    subcategory=c.subcategory,
                    department_id=c.responsible_department_id,
                )
                for c in cat_map.values()
            ],
            talukas=taluka_options,
            localities=locality_options,
            statuses=list(HISTORICAL_ALL_STATUSES),
        ),
        warnings=warnings,
    )


def compute_analytics_summary(
    db: Session,
    filters: AnalyticsFilterParams | None = None,
    *,
    enforced_department_id: str | None = None,
    min_group_size: int = DEFAULT_MIN_GROUP_SIZE,
    as_of: datetime | None = None,
) -> AnalyticsSummaryOut:
    """Compute strictly read-only, aggregate-only grievance analytics for the requested dataset.

    `min_group_size` is server-controlled and must be >= MIN_PRIVACY_GROUP_SIZE (5).
    """
    active_filters = filters or AnalyticsFilterParams()
    effective_dept_id, clean_enforced = _validate_and_resolve_scope(
        active_filters,
        enforced_department_id,
        min_group_size,
    )
    as_of_utc = _ensure_utc(as_of) if as_of is not None else datetime.now(timezone.utc)

    if active_filters.dataset == "synthetic_history":
        return _compute_historical_analytics(
            db,
            active_filters,
            effective_dept_id=effective_dept_id,
            enforced_department_id=clean_enforced,
            min_group_size=min_group_size,
            as_of_utc=as_of_utc,
        )

    return _compute_live_analytics(
        db,
        active_filters,
        effective_dept_id=effective_dept_id,
        enforced_department_id=clean_enforced,
        min_group_size=min_group_size,
        as_of_utc=as_of_utc,
    )


def build_analytics_export_bundle(summary: AnalyticsSummaryOut) -> AnalyticsExportBundleOut:
    """Transform filtered analytics summary into sanitized aggregate tables ready for CSV export.

    Preserves all suppression flags, excludes all PII/free-text fields, and carries
    reporting metadata (source, timezone, date-filter semantics, privacy notices).
    """
    common_notes = [
        f"Data source: {summary.data_source}",
        f"Reporting timezone: {summary.timezone}",
        f"Date filter semantics: {summary.date_filter_semantics}",
        f"Server-enforced small-group threshold: {summary.privacy.min_group_size}",
        "Rounding note: independently rounded share_pct values may sum to 99.99%-100.01%.",
        *summary.warnings,
    ]
    ts = summary.as_of

    summary_table = AnalyticsExportTableOut(
        section="summary",
        title="Overall Summary",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["metric", "value", "suppressed", "notes"],
        rows=[
            {"metric": "total_grievances", "value": summary.status_summary.display_total_count, "suppressed": summary.status_summary.suppressed, "notes": summary.data_source},
            {"metric": "pending_grievances", "value": summary.status_summary.pending_count, "suppressed": summary.status_summary.suppressed, "notes": summary.status_summary.grouping_note},
            {"metric": "pending_pct", "value": summary.status_summary.pending_pct, "suppressed": summary.status_summary.suppressed, "notes": "Percentage of filtered submission cohort"},
            {"metric": "resolved_grievances", "value": summary.status_summary.resolved_count, "suppressed": summary.status_summary.suppressed, "notes": summary.status_summary.grouping_note},
            {"metric": "resolved_pct", "value": summary.status_summary.resolved_pct, "suppressed": summary.status_summary.suppressed, "notes": "Percentage of filtered submission cohort"},
            {"metric": "other_grievances", "value": summary.status_summary.other_count, "suppressed": summary.status_summary.suppressed, "notes": "Non-canonical statuses"},
            {"metric": "confirmed_overdue_open", "value": summary.sla_performance.confirmed_overdue_open_count, "suppressed": summary.sla_performance.suppressed, "notes": "Actual open SLA breaches (null for synthetic history)"},
            {"metric": "confirmed_overdue_resolved", "value": summary.sla_performance.confirmed_overdue_resolved_count, "suppressed": summary.sla_performance.suppressed, "notes": "Completed grievances exceeding SLA deadline"},
            {"metric": "predicted_at_risk_open_non_overdue", "value": summary.sla_performance.predicted_at_risk_open_non_overdue_count, "suppressed": summary.sla_performance.suppressed, "notes": "Advisory prediction only — separate from confirmed overdue"},
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    dept_status_cols = [s.status for s in summary.status_summary.exact_statuses]
    departments_table = AnalyticsExportTableOut(
        section="departments",
        title="Department-wise Statistics",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=[
            "department_id",
            "department_name",
            "display_total_count",
            "total_count",
            "pending_count",
            "resolved_count",
            "other_count",
            "share_pct",
            "confirmed_overdue_open_count",
            "confirmed_overdue_resolved_count",
            "predicted_at_risk_open_count",
            "human_review_count",
            "suppressed",
            *[f"status_{s}" for s in dept_status_cols],
        ],
        rows=[
            {
                "department_id": d.department_id,
                "department_name": d.department_name,
                "display_total_count": d.display_total_count,
                "total_count": d.total_count,
                "pending_count": d.pending_count,
                "resolved_count": d.resolved_count,
                "other_count": d.other_count,
                "share_pct": d.share_pct,
                "confirmed_overdue_open_count": d.confirmed_overdue_open_count,
                "confirmed_overdue_resolved_count": d.confirmed_overdue_resolved_count,
                "predicted_at_risk_open_count": d.predicted_at_risk_open_count,
                "human_review_count": d.human_review_count,
                "suppressed": d.suppressed,
                **{f"status_{s}": d.status_breakdown.get(s, 0 if not d.suppressed else None) for s in dept_status_cols},
            }
            for d in summary.department_stats
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    statuses_table = AnalyticsExportTableOut(
        section="statuses",
        title="Status Breakdown",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["status", "status_group", "display_count", "count", "share_pct", "suppressed"],
        rows=[
            {
                "status": s.status,
                "status_group": s.status_group,
                "display_count": s.display_count,
                "count": s.count,
                "share_pct": s.share_pct,
                "suppressed": s.suppressed,
            }
            for s in summary.status_summary.exact_statuses
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    talukas_table = AnalyticsExportTableOut(
        section="talukas",
        title="Taluka-wise Distribution",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["taluka", "display_count", "count", "pending_count", "resolved_count", "other_count", "share_pct", "suppressed", "is_complementary_suppression", "is_protected_location"],
        rows=[
            {
                "taluka": loc.taluka,
                "display_count": loc.display_count,
                "count": loc.count,
                "pending_count": loc.pending_count,
                "resolved_count": loc.resolved_count,
                "other_count": loc.other_count,
                "share_pct": loc.share_pct,
                "suppressed": loc.suppressed,
                "is_complementary_suppression": loc.is_complementary_suppression,
                "is_protected_location": loc.is_protected_location,
            }
            for loc in summary.taluka_distribution
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    localities_table = AnalyticsExportTableOut(
        section="localities",
        title="Locality-wise Distribution",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["taluka", "locality", "display_count", "count", "pending_count", "resolved_count", "other_count", "share_pct", "suppressed", "is_complementary_suppression", "is_protected_location"],
        rows=[
            {
                "taluka": loc.taluka,
                "locality": loc.locality,
                "display_count": loc.display_count,
                "count": loc.count,
                "pending_count": loc.pending_count,
                "resolved_count": loc.resolved_count,
                "other_count": loc.other_count,
                "share_pct": loc.share_pct,
                "suppressed": loc.suppressed,
                "is_complementary_suppression": loc.is_complementary_suppression,
                "is_protected_location": loc.is_protected_location,
            }
            for loc in summary.locality_distribution
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    categories_table = AnalyticsExportTableOut(
        section="categories",
        title="Category Distribution",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["rank", "category_id", "category", "subcategory", "department_id", "display_count", "count", "pending_count", "resolved_count", "other_count", "share_pct", "suppressed"],
        rows=[
            {
                "rank": c.rank,
                "category_id": c.category_id,
                "category": c.category,
                "subcategory": c.subcategory,
                "department_id": c.department_id,
                "display_count": c.display_count,
                "count": c.count,
                "pending_count": c.pending_count,
                "resolved_count": c.resolved_count,
                "other_count": c.other_count,
                "share_pct": c.share_pct,
                "suppressed": c.suppressed,
            }
            for c in summary.category_distribution
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    monthly_table = AnalyticsExportTableOut(
        section="monthly_trends",
        title="Monthly Submission & Resolution Trends (Event-Date IST)",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["month", "submissions", "resolutions", "net_change", "suppressed"],
        rows=[
            {
                "month": m.month,
                "submissions": m.submissions,
                "resolutions": m.resolutions,
                "net_change": m.net_change,
                "suppressed": m.suppressed,
            }
            for m in summary.monthly_trends
        ],
        metadata_notes=common_notes + summary.privacy.notices,
    )

    sla_table = AnalyticsExportTableOut(
        section="sla_performance",
        title="SLA Performance (Confirmed Overdue vs Predicted Risk)",
        data_source=summary.data_source,
        timezone=summary.timezone,
        generated_at=ts,
        columns=["metric", "category", "value", "suppressed"],
        rows=[
            {"metric": "confirmed_overdue_open_count", "category": "confirmed_breach", "value": summary.sla_performance.confirmed_overdue_open_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "confirmed_overdue_resolved_count", "category": "confirmed_breach", "value": summary.sla_performance.confirmed_overdue_resolved_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "resolved_within_sla_count", "category": "confirmed_within_sla", "value": summary.sla_performance.resolved_within_sla_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "resolved_missing_sla_baseline_count", "category": "data_gap", "value": summary.sla_performance.resolved_missing_sla_baseline_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "open_within_deadline_count", "category": "confirmed_on_track", "value": summary.sla_performance.open_within_deadline_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "open_missing_due_at_count", "category": "data_gap", "value": summary.sla_performance.open_missing_due_at_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "predicted_at_risk_open_non_overdue_count", "category": "predicted_risk", "value": summary.sla_performance.predicted_at_risk_open_non_overdue_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "predicted_high_risk_open_including_overdue_count", "category": "predicted_risk_informational", "value": summary.sla_performance.predicted_high_risk_open_including_overdue_count, "suppressed": summary.sla_performance.suppressed},
            {"metric": "open_without_prediction_count", "category": "data_gap", "value": summary.sla_performance.open_without_prediction_count, "suppressed": summary.sla_performance.suppressed},
        ],
        metadata_notes=common_notes + summary.privacy.notices + [summary.sla_performance.disclaimer],
    )

    tables: dict[AnalyticsExportSection, AnalyticsExportTableOut] = {
        "summary": summary_table,
        "departments": departments_table,
        "statuses": statuses_table,
        "talukas": talukas_table,
        "localities": localities_table,
        "categories": categories_table,
        "monthly_trends": monthly_table,
        "sla_performance": sla_table,
    }

    return AnalyticsExportBundleOut(
        data_source=summary.data_source,
        is_synthetic_data=summary.is_synthetic_data,
        timezone=summary.timezone,
        date_filter_semantics=summary.date_filter_semantics,
        applied_filters=summary.applied_filters,
        privacy=summary.privacy,
        tables=tables,
    )
