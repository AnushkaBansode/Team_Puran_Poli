"""Dataset-independent Recurring Hotspots detection engine (Extension 6, Phase 2).

Implements a deterministic, authorized 10-stage pipeline over existing PostgreSQL
(or isolated SQLite test) records without altering shared schemas, routes, or
existing duplicate-detection services:

  Stage 1: Retrieve authorized, non-sensitive eligible live & historical records.
  Stage 2: Normalize location info (taluka/locality + optional future coordinates).
  Stage 3: Resolve approved Category Master groups.
  Stage 4: Collapse duplicate reports of one incident (persisted links or conservative fallback).
  Stage 5: Build chronological distinct-incident histories (catching invalid chronology).
  Stage 6: Extract recorded resolution evidence & reopen transitions (StatusHistory).
  Stage 7: Identify separate incidents appearing after earlier recorded resolutions.
  Stage 8: Calculate deterministic recurrence indicators (no fake probabilities).
  Stage 9: Classify recurring hotspots vs single-incident clusters vs uncertain groups.
  Stage 10: Attach possible cross-category associations, citations, and uncertainty details.

Reuses existing models, duplicate_service similarity/geo helpers, PII masking,
and ActorContext authorization without modifying any shared files.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
import hashlib
import math
from statistics import median
import threading
import time
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.agents.intake_state import mask_pii_text
from app.core.config import Settings
from app.core.security import ActorContext
from app.db.models import (
    CaseLink,
    CategoryMaster,
    Grievance,
    HistoricalGrievance,
    StatusHistory,
)
from app.schemas.recurrence_models import (
    CrossCategoryAssociation,
    DataSourceKind,
    DateGranularity,
    EvidenceQuality,
    ExcludedRecordsSummary,
    GeoCoordinates,
    HotspotEvidenceSummary,
    IncidentEpisode,
    IncidentLinkSource,
    RecurrenceAnalysisResult,
    RecurrenceDetectionConfig,
    RecurrenceStatus,
    RecurrenceStrengthIndicator,
    RecurringHotspotResult,
    RelatedCategoryRule,
    StatusHistoryEvidence,
    SupportingCaseReference,
)
from app.services.cache_service import get_cached_category_map
from app.services.duplicate_service import (
    _is_matchable_location,
    _location_tokens,
    _normalize_location,
    compute_geographical_similarity,
    compute_semantic_similarity,
)

_RESOLVED_STATUSES = frozenset({"RESOLVED", "CLOSED"})
_NEGATIVE_FEEDBACK_KEYWORDS = ("not satisfied", "dissatisfied", "unresolved", "poor", "partially satisfied")
_AUTHORIZED_ROLES = frozenset({"SUPERVISOR"})
_EARTH_RADIUS_KM = 6371.0088

_DETECTION_CACHE_TTL_SECONDS = 60.0
_DETECTION_CACHE_MAX_ENTRIES = 64
_DETECTION_CACHE_LOCK = threading.Lock()
_DETECTION_CACHE: dict[str, tuple[float, RecurrenceAnalysisResult]] = {}


def clear_recurrence_detection_cache() -> None:
    """Clear in-memory hotspot detection cache (used by tests or explicit invalidation)."""
    with _DETECTION_CACHE_LOCK:
        _DETECTION_CACHE.clear()


@dataclass
class _NormalizedRecord:
    """Internal uniform representation merging live Grievance and HistoricalGrievance rows."""

    source_kind: DataSourceKind
    record_key: str  # unique internal key e.g. "live:<uuid>" or "hist:<id>"
    grievance_id: str
    public_reference: str
    persisted_incident_id: str | None
    category_id: str
    category_label: str
    department_id: str | None
    taluka_raw: str
    locality_raw: str
    norm_taluka: str
    norm_locality: str
    canonical_locality: str = ""
    coordinates: GeoCoordinates | None = None
    text_for_similarity: str = ""
    summary_excerpt: str = ""
    submitted_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    resolved_at: datetime | None = None
    date_granularity: DateGranularity = "timestamp"
    status: str = ""
    resolution_recorded: bool = False
    resolution_excerpt: str | None = None
    citizen_feedback: str | None = None
    data_origin: str = "LIVE_DB"
    reopened_count: int = 0
    invalid_chronology: bool = False
    status_history: list[StatusHistoryEvidence] = field(default_factory=list)


class _UnionFind:
    """Deterministic union-find structure for grouping linked grievances without mutating DB."""

    def __init__(self, keys: list[str]) -> None:
        self._parent = {k: k for k in keys}

    def find(self, x: str) -> str:
        root = x
        while self._parent[root] != root:
            root = self._parent[root]
        while self._parent[x] != root:
            nxt = self._parent[x]
            self._parent[x] = root
            x = nxt
        return root

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return
        if ra < rb:
            self._parent[rb] = ra
        else:
            self._parent[ra] = rb


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _date_to_utc(d: date) -> datetime:
    return datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=timezone.utc)


def _haversine_km(a: GeoCoordinates, b: GeoCoordinates) -> float:
    lat1, lon1 = math.radians(a.latitude), math.radians(a.longitude)
    lat2, lon2 = math.radians(b.latitude), math.radians(b.longitude)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    sin_lat = math.sin(dlat / 2.0)
    sin_lon = math.sin(dlon / 2.0)
    h = sin_lat * sin_lat + math.cos(lat1) * math.cos(lat2) * sin_lon * sin_lon
    return 2.0 * _EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(h)))


def _extract_optional_coordinates(row: Any) -> GeoCoordinates | None:
    """Read optional coordinates if present on future dataset migrations without requiring them."""
    lat = getattr(row, "latitude", None)
    lon = getattr(row, "longitude", None)
    if lat is None or lon is None:
        return None
    try:
        lat_f = float(lat)
        lon_f = float(lon)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(lat_f) and math.isfinite(lon_f)):
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
        return None
    return GeoCoordinates(latitude=lat_f, longitude=lon_f)


def _stable_hotspot_id(norm_taluka: str, canonical_locality: str, category_id: str) -> str:
    digest = hashlib.sha256(
        f"{norm_taluka}|{canonical_locality}|{category_id}".encode("utf-8")
    ).hexdigest()[:12].upper()
    return f"HS-{digest}"


def _stable_episode_id(hotspot_id: str, persisted_incident_id: str | None, first_key: str) -> str:
    basis = f"{hotspot_id}|{persisted_incident_id or first_key}"
    digest = hashlib.sha256(basis.encode("utf-8")).hexdigest()[:10].upper()
    return f"EP-{digest}"


def _sanitize_excerpt(text: str | None, *, max_len: int = 200) -> str:
    if not text or not text.strip():
        return ""
    masked = mask_pii_text(text.strip(), sensitive=False, identity_hiding=False)
    compact = " ".join(masked.split())
    return compact[:max_len]


def _is_negative_feedback(feedback: str | None) -> bool:
    if not feedback:
        return False
    lower = feedback.strip().lower()
    return any(kw in lower for kw in _NEGATIVE_FEEDBACK_KEYWORDS)


def _resolve_authorized_department_scope(
    actor: ActorContext,
    *,
    requested_department_id: str | None = None,
    active_settings: Settings | None = None,
) -> str | None:
    """Enforce server-authoritative RBAC and department isolation before querying records."""
    del active_settings
    if actor.actor_type not in _AUTHORIZED_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Role '{actor.actor_type}' is not authorised to access recurring hotspot analysis."
            ),
        )

    clean_req = (requested_department_id or "").strip() or None
    if actor.department_id:
        if clean_req and clean_req != actor.department_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Staff may only analyse recurring hotspots "
                    "within their assigned department."
                ),
            )
        return actor.department_id

    return clean_req


def _load_category_lookup(db: Session) -> dict[str, CategoryMaster]:
    try:
        cached = get_cached_category_map(db)
        if cached:
            return dict(cached)  # type: ignore[arg-type]
    except Exception:
        pass
    rows = db.scalars(select(CategoryMaster)).all()
    return {row.category_id: row for row in rows}


def _category_is_restricted(cat: CategoryMaster | None) -> bool:
    if cat is None:
        return False
    return bool(getattr(cat, "sensitive", False) or getattr(cat, "identity_hiding", False))


def _format_category_label(cat: CategoryMaster | None, fallback_id: str, fallback_cat: str = "", fallback_sub: str = "") -> str:
    if cat is not None:
        return f"{cat.category} — {cat.subcategory}"
    if fallback_cat and fallback_sub:
        return f"{fallback_cat} — {fallback_sub}"
    if fallback_cat:
        return fallback_cat
    return fallback_id


def _is_district_only_location(norm_taluka: str, norm_locality: str) -> bool:
    """Prevent treating an entire district or bare taluka name as a single matching locality."""
    if not norm_locality:
        return True
    if norm_locality in {"district", "nanded district", "all", "entire district", "citywide"}:
        return True
    if norm_taluka and norm_locality == norm_taluka:
        return True
    return False


# ---------------------------------------------------------------------------
# Stage 1: Authorized & privacy-safe retrieval
# ---------------------------------------------------------------------------

def _retrieve_authorized_records(
    db: Session,
    *,
    department_scope: str | None,
    category_id_filter: str | None,
    cfg: RecurrenceDetectionConfig,
    as_of: datetime,
) -> tuple[
    list[_NormalizedRecord],
    dict[str, set[str]],  # explicit CaseLink adjacency map between live grievance IDs
    ExcludedRecordsSummary,
    int,
    int,
]:
    excluded = ExcludedRecordsSummary()
    categories = _load_category_lookup(db)
    cutoff_dt = (
        as_of - timedelta(days=cfg.lookback_days)
        if cfg.lookback_days is not None
        else None
    )
    cutoff_date = cutoff_dt.date() if cutoff_dt is not None else None

    records: list[_NormalizedRecord] = []
    live_rows: list[Grievance] = []
    hist_rows: list[HistoricalGrievance] = []

    if cfg.include_live:
        stmt = select(Grievance)
        if department_scope:
            stmt = stmt.where(Grievance.department_id == department_scope)
        if category_id_filter:
            stmt = stmt.where(Grievance.category_id == category_id_filter)
        stmt = stmt.order_by(Grievance.created_at.desc(), Grievance.grievance_id.desc()).limit(
            cfg.max_records_per_source
        )
        live_rows = list(db.scalars(stmt).all())

    live_gids = [r.grievance_id for r in live_rows]
    history_by_gid: dict[str, list[StatusHistory]] = defaultdict(list)
    link_adj: dict[str, set[str]] = defaultdict(set)

    if live_gids:
        for h_row in db.scalars(
            select(StatusHistory)
            .where(StatusHistory.grievance_id.in_(live_gids))
            .order_by(StatusHistory.created_at.asc(), StatusHistory.id.asc())
        ).all():
            history_by_gid[h_row.grievance_id].append(h_row)

        live_gid_set = set(live_gids)
        for link in db.scalars(
            select(CaseLink).where(
                or_(
                    CaseLink.grievance_id.in_(live_gids),
                    CaseLink.related_grievance_id.in_(live_gids),
                )
            )
        ).all():
            if link.grievance_id in live_gid_set and link.related_grievance_id in live_gid_set:
                link_adj[link.grievance_id].add(link.related_grievance_id)
                link_adj[link.related_grievance_id].add(link.grievance_id)

    live_kept = 0
    for row in live_rows:
        cat = categories.get(row.category_id) if row.category_id else None
        if row.status == "DRAFT":
            excluded.excluded_draft_status += 1
            continue
        if row.sensitive or row.identity_hiding or _category_is_restricted(cat):
            excluded.excluded_sensitive_or_masked += 1
            continue
        if not row.category_id:
            excluded.excluded_missing_category += 1
            continue

        submitted_at = _ensure_utc(row.created_at)
        if cutoff_dt is not None and submitted_at < cutoff_dt:
            excluded.excluded_outside_lookback_window += 1
            continue

        if not _is_matchable_location(row.broad_location_taluka) or not _is_matchable_location(
            row.broad_location_locality
        ):
            excluded.excluded_missing_location += 1
            continue

        norm_taluka = _normalize_location(row.broad_location_taluka)
        norm_locality = _normalize_location(row.broad_location_locality)
        if _is_district_only_location(norm_taluka, norm_locality):
            excluded.excluded_missing_location += 1
            continue

        raw_hist = history_by_gid.get(row.grievance_id, [])
        hist_evidence: list[StatusHistoryEvidence] = []
        reopened_count = 0
        latest_resolved_from_hist: datetime | None = None
        resolution_note: str | None = None

        for h in raw_hist:
            h_ts = _ensure_utc(h.created_at)
            h_from = (h.from_status or "").upper() if h.from_status else None
            h_to = (h.to_status or "").upper()
            if h_from in _RESOLVED_STATUSES and h_to not in _RESOLVED_STATUSES:
                reopened_count += 1
            if h_to in _RESOLVED_STATUSES:
                if latest_resolved_from_hist is None or h_ts >= latest_resolved_from_hist:
                    latest_resolved_from_hist = h_ts
                    resolution_note = _sanitize_excerpt(h.note) or resolution_note
            hist_evidence.append(
                StatusHistoryEvidence(
                    from_status=h_from,
                    to_status=h_to,
                    actor_type=h.actor_type,
                    created_at=h_ts,
                    note_excerpt=_sanitize_excerpt(h.note, max_len=140),
                )
            )

        candidate_resolved = _ensure_utc(row.resolved_at) if row.resolved_at is not None else latest_resolved_from_hist
        status_upper = (row.status or "").upper()
        invalid_chrono = False
        effective_resolved: datetime | None = None
        resolution_recorded = False

        if candidate_resolved is not None:
            if candidate_resolved < submitted_at:
                invalid_chrono = True
                excluded.excluded_invalid_chronology_timestamps += 1
            else:
                effective_resolved = candidate_resolved
                resolution_recorded = True
        elif status_upper in _RESOLVED_STATUSES:
            # Status says resolved/closed but no timestamp exists -> record uncertainty, do not invent date
            resolution_recorded = False

        records.append(
            _NormalizedRecord(
                source_kind="live",
                record_key=f"live:{row.grievance_id}",
                grievance_id=row.grievance_id,
                public_reference=row.public_reference,
                persisted_incident_id=row.root_incident_id,
                category_id=row.category_id,
                category_label=_format_category_label(cat, row.category_id),
                department_id=row.department_id,
                taluka_raw=row.broad_location_taluka.strip(),
                locality_raw=row.broad_location_locality.strip(),
                norm_taluka=norm_taluka,
                norm_locality=norm_locality,
                coordinates=_extract_optional_coordinates(row),
                text_for_similarity=(row.normalised_text or row.original_text or "").strip(),
                summary_excerpt=_sanitize_excerpt(row.ai_summary or row.normalised_text or row.original_text),
                submitted_at=submitted_at,
                resolved_at=effective_resolved,
                date_granularity="timestamp",
                status=status_upper,
                resolution_recorded=resolution_recorded,
                resolution_excerpt=resolution_note,
                citizen_feedback=None,
                data_origin="LIVE_DB",
                reopened_count=reopened_count,
                invalid_chronology=invalid_chrono,
                status_history=hist_evidence,
            )
        )
        live_kept += 1

    if cfg.include_historical:
        h_stmt = select(HistoricalGrievance)
        if department_scope:
            h_stmt = h_stmt.where(HistoricalGrievance.department_id == department_scope)
        if category_id_filter:
            h_stmt = h_stmt.where(HistoricalGrievance.category_id == category_id_filter)
        h_stmt = h_stmt.order_by(
            HistoricalGrievance.submission_date.desc(),
            HistoricalGrievance.grievance_id.desc(),
        ).limit(cfg.max_records_per_source)
        hist_rows = list(db.scalars(h_stmt).all())

    hist_kept = 0
    for row in hist_rows:
        cat = categories.get(row.category_id) if row.category_id else None
        if row.sensitive or row.identity_hiding or _category_is_restricted(cat):
            excluded.excluded_sensitive_or_masked += 1
            continue
        if not row.category_id:
            excluded.excluded_missing_category += 1
            continue

        if cutoff_date is not None and row.submission_date < cutoff_date:
            excluded.excluded_outside_lookback_window += 1
            continue

        if not _is_matchable_location(row.broad_location_taluka) or not _is_matchable_location(
            row.broad_location_locality
        ):
            excluded.excluded_missing_location += 1
            continue

        norm_taluka = _normalize_location(row.broad_location_taluka)
        norm_locality = _normalize_location(row.broad_location_locality)
        if _is_district_only_location(norm_taluka, norm_locality):
            excluded.excluded_missing_location += 1
            continue

        submitted_at = _date_to_utc(row.submission_date)
        status_upper = (row.status or "").upper()
        invalid_chrono = False
        effective_resolved: datetime | None = None
        resolution_recorded = False

        if row.resolution_date is not None:
            cand_res = _date_to_utc(row.resolution_date)
            if cand_res < submitted_at:
                invalid_chrono = True
                excluded.excluded_invalid_chronology_timestamps += 1
            else:
                effective_resolved = cand_res
                resolution_recorded = True

        records.append(
            _NormalizedRecord(
                source_kind="historical",
                record_key=f"hist:{row.grievance_id}",
                grievance_id=row.grievance_id,
                public_reference=row.grievance_id,
                persisted_incident_id=getattr(row, "root_incident_id", None),
                category_id=row.category_id,
                category_label=_format_category_label(cat, row.category_id, row.category, row.subcategory),
                department_id=row.department_id,
                taluka_raw=row.broad_location_taluka.strip(),
                locality_raw=row.broad_location_locality.strip(),
                norm_taluka=norm_taluka,
                norm_locality=norm_locality,
                coordinates=_extract_optional_coordinates(row),
                text_for_similarity=(row.complaint_text or "").strip(),
                summary_excerpt=_sanitize_excerpt(row.complaint_text),
                submitted_at=submitted_at,
                resolved_at=effective_resolved,
                date_granularity="date_only",
                status=status_upper,
                resolution_recorded=resolution_recorded,
                resolution_excerpt=_sanitize_excerpt(row.resolution_text) if row.resolution_text else None,
                citizen_feedback=row.citizen_feedback.strip() if row.citizen_feedback else None,
                data_origin=(row.data_origin or "HISTORICAL").strip() or "HISTORICAL",
                reopened_count=0,
                invalid_chronology=invalid_chrono,
                status_history=[],
            )
        )
        hist_kept += 1

    return records, link_adj, excluded, live_kept, hist_kept


# ---------------------------------------------------------------------------
# Stage 2: Conservative location canonicalization
# ---------------------------------------------------------------------------

def _locations_match(a: _NormalizedRecord, b: _NormalizedRecord, cfg: RecurrenceDetectionConfig) -> bool:
    """Match locations conservatively using taluka/locality or optional coordinates."""
    if a.norm_taluka != b.norm_taluka:
        return False

    if a.coordinates is not None and b.coordinates is not None:
        return _haversine_km(a.coordinates, b.coordinates) <= cfg.geo_distance_threshold_km

    if a.norm_locality == b.norm_locality:
        return True

    # Ensure token overlap does not collapse distinct short locality names (e.g. "Sector 1" vs "Sector 2")
    toks_a = _location_tokens(a.locality_raw)
    toks_b = _location_tokens(b.locality_raw)
    if not toks_a or not toks_b:
        return False
    nums_a = {t for t in toks_a if any(ch.isdigit() for ch in t)}
    nums_b = {t for t in toks_b if any(ch.isdigit() for ch in t)}
    if nums_a != nums_b:
        return False

    geo_score, loc_match = compute_geographical_similarity(
        a.taluka_raw, a.locality_raw, b.taluka_raw, b.locality_raw
    )
    return loc_match and geo_score >= cfg.geo_similarity_threshold


def _assign_canonical_localities(
    records: list[_NormalizedRecord],
    cfg: RecurrenceDetectionConfig,
) -> None:
    """Assign each record a deterministic canonical locality key within its taluka."""
    by_taluka: dict[str, list[_NormalizedRecord]] = defaultdict(list)
    for rec in records:
        by_taluka[rec.norm_taluka].append(rec)

    for _taluka, taluka_recs in by_taluka.items():
        # Prefer the most frequent normalized spelling (deterministic tie-break: lexicographical)
        freq: dict[str, int] = defaultdict(int)
        for rec in taluka_recs:
            freq[rec.norm_locality] += 1

        representatives: list[_NormalizedRecord] = []
        ordered = sorted(taluka_recs, key=lambda r: (-freq[r.norm_locality], r.norm_locality, r.record_key))
        for rec in ordered:
            matched_rep: _NormalizedRecord | None = None
            for rep in representatives:
                if _locations_match(rec, rep, cfg):
                    matched_rep = rep
                    break
            if matched_rep is not None:
                rec.canonical_locality = matched_rep.canonical_locality
            else:
                rec.canonical_locality = rec.norm_locality
                representatives.append(rec)


# ---------------------------------------------------------------------------
# Stages 4-7: Incident collapse, chronology, resolution check, recurrence
# ---------------------------------------------------------------------------

def _to_supporting_ref(rec: _NormalizedRecord) -> SupportingCaseReference:
    return SupportingCaseReference(
        source_kind=rec.source_kind,
        grievance_id=rec.grievance_id,
        public_reference=rec.public_reference,
        incident_id=rec.persisted_incident_id,
        category_id=rec.category_id,
        category_label=rec.category_label,
        department_id=rec.department_id,
        taluka=rec.taluka_raw,
        locality=rec.locality_raw,
        coordinates=rec.coordinates,
        submitted_at=rec.submitted_at,
        resolved_at=rec.resolved_at,
        date_granularity=rec.date_granularity,
        status=rec.status,
        resolution_recorded=rec.resolution_recorded,
        resolution_excerpt=rec.resolution_excerpt,
        citizen_feedback=rec.citizen_feedback,
        summary_excerpt=rec.summary_excerpt,
        data_origin=rec.data_origin,
        reopened_count=rec.reopened_count,
        invalid_chronology=rec.invalid_chronology,
        status_history=rec.status_history,
    )


def _cluster_into_episodes(
    group_records: list[_NormalizedRecord],
    link_adj: dict[str, set[str]],
    cfg: RecurrenceDetectionConfig,
) -> list[tuple[list[_NormalizedRecord], IncidentLinkSource, str | None]]:
    """Collapse duplicate reports belonging to one incident without merging post-repair returns."""
    ordered = sorted(group_records, key=lambda r: (r.submitted_at, r.record_key))
    keys = [r.record_key for r in ordered]
    by_key = {r.record_key: r for r in ordered}
    live_gid_to_key = {r.grievance_id: r.record_key for r in ordered if r.source_kind == "live"}

    uf = _UnionFind(keys)
    link_reason: dict[str, IncidentLinkSource] = {}

    # 1. Explicit persisted root_incident_id grouping
    by_incident_id: dict[str, list[str]] = defaultdict(list)
    for rec in ordered:
        if rec.persisted_incident_id:
            by_incident_id[rec.persisted_incident_id].append(rec.record_key)
    for _inc_id, members in by_incident_id.items():
        if len(members) >= 2:
            anchor = members[0]
            for other in members[1:]:
                uf.union(anchor, other)
                link_reason[anchor] = "persisted_incident"
                link_reason[other] = "persisted_incident"

    # 2. Explicit persisted CaseLink grouping (live grievances)
    for rec in ordered:
        if rec.source_kind != "live":
            continue
        for other_gid in link_adj.get(rec.grievance_id, ()):
            other_key = live_gid_to_key.get(other_gid)
            if other_key is not None and uf.find(rec.record_key) != uf.find(other_key):
                uf.union(rec.record_key, other_key)
                link_reason.setdefault(rec.record_key, "persisted_case_link")
                link_reason.setdefault(other_key, "persisted_case_link")

    # Gather explicit clusters first
    explicit_clusters: dict[str, list[_NormalizedRecord]] = defaultdict(list)
    for rec in ordered:
        explicit_clusters[uf.find(rec.record_key)].append(rec)

    # 3. Conservative heuristic collapse ONLY for unlinked records inside duplicate_window_days
    #    and ONLY when no earlier record in the candidate cluster was already resolved before arrival.
    if cfg.conservative_fallback_grouping and cfg.duplicate_window_days > 0:
        clusters_list = sorted(
            explicit_clusters.values(),
            key=lambda members: (members[0].submitted_at, members[0].record_key),
        )
        merged: list[tuple[list[_NormalizedRecord], bool]] = []
        for cluster in clusters_list:
            is_single_unlinked = (
                len(cluster) == 1
                and cluster[0].persisted_incident_id is None
                and not link_adj.get(cluster[0].grievance_id)
            )
            if not is_single_unlinked:
                merged.append((list(cluster), False))
                continue

            rec = cluster[0]
            matched_idx: int | None = None
            for idx in range(len(merged) - 1, -1, -1):
                cand_members, _ = merged[idx]
                # Never merge into an incident that was already resolved before this new report arrived
                prior_resolved = [
                    m.resolved_at
                    for m in cand_members
                    if m.resolution_recorded and m.resolved_at is not None
                ]
                if prior_resolved and max(prior_resolved) < rec.submitted_at:
                    continue
                # Require same-day/unresolved overlap within duplicate_window_days + semantic match
                latest_sub = max(m.submitted_at for m in cand_members)
                delta_days = abs((rec.submitted_at - latest_sub).total_seconds()) / 86400.0
                if delta_days > cfg.duplicate_window_days:
                    continue
                # Avoid collapsing a clearly resolved date-only historical case with a later-date new report
                if prior_resolved and any(
                    m.date_granularity == "date_only" and rec.submitted_at.date() > pr.date()
                    for m in cand_members
                    for pr in prior_resolved
                ):
                    continue
                best_sim = max(
                    compute_semantic_similarity(rec.text_for_similarity, m.text_for_similarity)
                    for m in cand_members
                )
                if best_sim >= cfg.complaint_similarity_threshold:
                    matched_idx = idx
                    break

            if matched_idx is not None:
                merged[matched_idx][0].append(rec)
                merged[matched_idx] = (merged[matched_idx][0], True)
            else:
                merged.append(([rec], False))

        result: list[tuple[list[_NormalizedRecord], IncidentLinkSource, str | None]] = []
        for members, used_heuristic in merged:
            members.sort(key=lambda r: (r.submitted_at, r.record_key))
            persisted_ids = sorted({m.persisted_incident_id for m in members if m.persisted_incident_id})
            p_inc_id = persisted_ids[0] if len(persisted_ids) == 1 else (persisted_ids[0] if persisted_ids else None)
            if used_heuristic:
                source: IncidentLinkSource = "conservative_heuristic_grouped"
            elif any(link_reason.get(m.record_key) == "persisted_incident" for m in members):
                source = "persisted_incident"
            elif any(link_reason.get(m.record_key) == "persisted_case_link" for m in members):
                source = "persisted_case_link"
            elif len(members) >= 2:
                source = "conservative_heuristic_grouped"
            else:
                source = "single_record"
            result.append((members, source, p_inc_id))
        return result

    result = []
    for members in sorted(
        explicit_clusters.values(),
        key=lambda ms: (ms[0].submitted_at, ms[0].record_key),
    ):
        members.sort(key=lambda r: (r.submitted_at, r.record_key))
        persisted_ids = sorted({m.persisted_incident_id for m in members if m.persisted_incident_id})
        p_inc_id = persisted_ids[0] if persisted_ids else None
        if any(link_reason.get(m.record_key) == "persisted_incident" for m in members):
            source = "persisted_incident"
        elif any(link_reason.get(m.record_key) == "persisted_case_link" for m in members):
            source = "persisted_case_link"
        else:
            source = "single_record"
        result.append((members, source, p_inc_id))
    return result


def _evaluate_group(
    hotspot_id: str,
    group_records: list[_NormalizedRecord],
    link_adj: dict[str, set[str]],
    cfg: RecurrenceDetectionConfig,
) -> RecurringHotspotResult:
    raw_clusters = _cluster_into_episodes(group_records, link_adj, cfg)
    episodes: list[IncidentEpisode] = []
    global_uncertainty_flags: set[str] = set()
    return_gaps: list[float] = []

    prior_resolved_episodes: list[tuple[str, datetime, bool]] = []  # (episode_ref, resolved_at, has_date_only)
    post_res_recurrence_count = 0
    uncertain_boundary_count = 0
    reopened_grievance_count = 0
    same_incident_duplicate_count = 0
    previous_resolution_count = 0
    negative_feedback_total = 0

    for idx, (members, link_source, p_inc_id) in enumerate(raw_clusters, start=1):
        ep_id = _stable_episode_id(hotspot_id, p_inc_id, members[0].record_key)
        ep_flags: list[str] = []
        has_date_only = any(m.date_granularity == "date_only" for m in members)
        first_sub = members[0].submitted_at
        latest_sub = max(m.submitted_at for m in members)
        resolved_times = [m.resolved_at for m in members if m.resolution_recorded and m.resolved_at is not None]
        latest_res = max(resolved_times) if resolved_times else None
        ep_resolved = latest_res is not None
        ep_reopened_count = sum(m.reopened_count for m in members)
        ep_has_reopened = ep_reopened_count > 0
        reopened_grievance_count += sum(1 for m in members if m.reopened_count > 0)
        ep_neg_fb = sum(1 for m in members if _is_negative_feedback(m.citizen_feedback))
        negative_feedback_total += ep_neg_fb
        dup_count = max(0, len(members) - 1)
        same_incident_duplicate_count += dup_count

        if link_source == "conservative_heuristic_grouped":
            ep_flags.append("MISSING_INCIDENT_LINKAGE")
            global_uncertainty_flags.add("MISSING_INCIDENT_LINKAGE")
        if any(m.invalid_chronology for m in members):
            ep_flags.append("INVALID_CHRONOLOGY_DETECTED")
            global_uncertainty_flags.add("INVALID_CHRONOLOGY_DETECTED")
        if any(m.status in _RESOLVED_STATUSES and not m.resolution_recorded for m in members):
            ep_flags.append("MISSING_RESOLUTION_TIMESTAMP")
            global_uncertainty_flags.add("MISSING_RESOLUTION_TIMESTAMP")
        if has_date_only:
            global_uncertainty_flags.add("DATE_ONLY_RESOLUTION_TIMESTAMPS")
        if ep_has_reopened:
            ep_flags.append("REOPENED_NOT_NEW_INCIDENT")

        # Check whether this distinct episode began after an earlier recorded resolution
        is_post_res = False
        is_boundary = False
        prior_ref: str | None = None
        days_since_prior: float | None = None

        if prior_resolved_episodes:
            # Anchor on the most recent prior resolved episode preceding (or coinciding with) this episode
            latest_prior_ref, latest_prior_res, prior_date_only = prior_resolved_episodes[-1]
            delta_seconds = (first_sub - latest_prior_res).total_seconds()
            delta_days = round(delta_seconds / 86400.0, 2)
            same_day_date_only = (has_date_only or prior_date_only) and (
                first_sub.date() == latest_prior_res.date()
            )
            if same_day_date_only:
                is_boundary = True
                uncertain_boundary_count += 1
                prior_ref = latest_prior_ref
                days_since_prior = 0.0
                ep_flags.append("DATE_ONLY_SAME_DAY_BOUNDARY")
                global_uncertainty_flags.add("DATE_ONLY_SAME_DAY_BOUNDARY")
            elif delta_seconds > 0:
                is_post_res = True
                post_res_recurrence_count += 1
                prior_ref = latest_prior_ref
                days_since_prior = delta_days
                return_gaps.append(delta_days)

        if ep_resolved and latest_res is not None:
            previous_resolution_count += 1
            prior_resolved_episodes.append((p_inc_id or ep_id, latest_res, has_date_only))

        episodes.append(
            IncidentEpisode(
                episode_number=idx,
                episode_id=ep_id,
                persisted_incident_id=p_inc_id,
                link_source=link_source,
                first_submitted_at=first_sub,
                latest_submitted_at=latest_sub,
                latest_resolved_at=latest_res,
                resolution_recorded=ep_resolved,
                physical_repair_verified=False,
                has_reopened_grievance=ep_has_reopened,
                reopened_count=ep_reopened_count,
                grievance_count=len(members),
                duplicate_report_count=dup_count,
                has_date_only_records=has_date_only,
                is_post_resolution_recurrence=is_post_res,
                is_uncertain_boundary=is_boundary,
                prior_resolved_incident_ref=prior_ref,
                days_since_prior_resolution=days_since_prior,
                negative_feedback_count=ep_neg_fb,
                uncertainty_flags=sorted(set(ep_flags)),
                grievances=[_to_supporting_ref(m) for m in members],
            )
        )

    total_grievances = len(group_records)
    distinct_incidents = len(episodes)
    # Count only *earlier* resolutions that preceded at least one later incident
    prior_resolutions_before_return = sum(
        1
        for ep_idx, ep in enumerate(episodes)
        if ep.resolution_recorded and ep_idx < len(episodes) - 1
    )
    effective_previous_resolutions = prior_resolutions_before_return

    # Stage 9: Classify hotspot status accurately
    is_recurring = False
    if post_res_recurrence_count >= 1 and distinct_incidents >= cfg.min_distinct_incidents:
        rec_status: RecurrenceStatus = "RECURRING_AFTER_REPAIR"
        is_recurring = True
    elif uncertain_boundary_count >= 1 and distinct_incidents >= cfg.min_distinct_incidents:
        rec_status = "UNCERTAIN_BOUNDARY"
    elif distinct_incidents >= cfg.min_distinct_incidents and previous_resolution_count == 0:
        rec_status = "DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION"
        global_uncertainty_flags.add("MISSING_RESOLUTION_HISTORY")
    elif distinct_incidents == 1 and reopened_grievance_count >= 1:
        rec_status = "REOPENED_SINGLE_INCIDENT"
    elif distinct_incidents == 1 and total_grievances >= 2:
        rec_status = "SINGLE_INCIDENT_CLUSTER"
    else:
        rec_status = "INSUFFICIENT_EVIDENCE"

    # Stage 8: Transparent heuristic recurrence indicator (NOT a statistical probability)
    if not is_recurring:
        strength: RecurrenceStrengthIndicator = "NONE"
        indicator_basis = (
            "No confirmed separate incident occurred after an earlier recorded resolution."
        )
    elif post_res_recurrence_count >= 2 or (post_res_recurrence_count >= 1 and negative_feedback_total >= 1):
        strength = "HIGH" if post_res_recurrence_count >= 2 else "MODERATE"
        indicator_basis = (
            f"Heuristic indicator based on {distinct_incidents} distinct incident(s), "
            f"{post_res_recurrence_count} post-resolution return(s), and "
            f"{negative_feedback_total} negative/partial feedback record(s). "
            "Not a statistically validated probability."
        )
    else:
        strength = "LOW" if distinct_incidents == 2 else "MODERATE"
        indicator_basis = (
            f"Heuristic indicator based on {distinct_incidents} distinct incident(s) and "
            f"{post_res_recurrence_count} post-resolution return(s). "
            "Not a statistically validated probability."
        )

    all_origins = sorted({r.data_origin for r in group_records})
    contains_synthetic = any("SYNTHETIC" in o.upper() or "DEMO" in o.upper() or "MOCK" in o.upper() for o in all_origins)
    if contains_synthetic:
        global_uncertainty_flags.add("SYNTHETIC_DEMO_ORIGIN")
    if distinct_incidents < 3 and is_recurring:
        global_uncertainty_flags.add("SMALL_SAMPLE_SIZE_LT_3")

    missing_evidence: list[str] = []
    if all(r.coordinates is None for r in group_records):
        missing_evidence.append("No geographic coordinates recorded; matching relies on normalized locality text.")
    if any(r.resolution_recorded and not r.resolution_excerpt for r in group_records):
        missing_evidence.append("One or more resolved cases lack repair/resolution action details.")
    if not any(r.resolution_recorded for r in group_records):
        missing_evidence.append("No recorded resolution timestamp available to confirm repair prior to later reports.")
    missing_evidence.append("Independent physical repair verification records are not stored in the current schema.")

    uncertainty_explanations_map = {
        "MISSING_INCIDENT_LINKAGE": (
            "Persisted incident/CaseLink IDs were absent for some records; conservative similarity "
            "and time-window rules were used to collapse unresolved duplicates."
        ),
        "INVALID_CHRONOLOGY_DETECTED": (
            "At least one record had a resolution timestamp earlier than its submission timestamp; "
            "that resolution timestamp was excluded from recurrence proof."
        ),
        "MISSING_RESOLUTION_TIMESTAMP": (
            "At least one record has a RESOLVED/CLOSED status without a recorded resolution date; "
            "no resolution date was invented."
        ),
        "MISSING_RESOLUTION_HISTORY": (
            "Multiple distinct candidate incidents exist, but no earlier recorded resolution proves "
            "that the issue returned after repair."
        ),
        "DATE_ONLY_RESOLUTION_TIMESTAMPS": (
            "Historical records store calendar dates only (no exact hour/minute), limiting precision "
            "for same-day resolution/re-submission boundaries."
        ),
        "DATE_ONLY_SAME_DAY_BOUNDARY": (
            "A subsequent report fell on the same calendar date as a date-only historical resolution; "
            "ordering cannot be verified without timestamps."
        ),
        "SYNTHETIC_DEMO_ORIGIN": (
            "Supporting evidence includes synthetic/demo historical records and must not be treated "
            "as verified municipal repair logs."
        ),
        "SMALL_SAMPLE_SIZE_LT_3": (
            "Fewer than 3 distinct incidents support this recurring finding; pattern stability is limited."
        ),
    }

    sorted_flags = sorted(global_uncertainty_flags)
    uncertainty_explanations = [uncertainty_explanations_map[f] for f in sorted_flags if f in uncertainty_explanations_map]

    # Observed vs inferred separation
    observed_facts = [
        f"Observed {total_grievances} eligible non-sensitive grievance record(s) in {group_records[0].locality_raw}, {group_records[0].taluka_raw}.",
        f"Observed {previous_resolution_count} incident(s) with a recorded resolution status/timestamp.",
    ]
    if reopened_grievance_count:
        observed_facts.append(
            f"Observed {reopened_grievance_count} reopened live grievance(s) via StatusHistory (kept inside their original incident)."
        )
    if negative_feedback_total:
        observed_facts.append(
            f"Observed {negative_feedback_total} record(s) with dissatisfied or partially satisfied citizen feedback."
        )

    inferred_relationships = [
        f"Separated records into {distinct_incidents} distinct incident episode(s) and {same_incident_duplicate_count} duplicate report(s)."
    ]
    if post_res_recurrence_count:
        inferred_relationships.append(
            f"Detected {post_res_recurrence_count} later episode(s) submitted after an earlier recorded resolution."
        )
    if "MISSING_INCIDENT_LINKAGE" in sorted_flags:
        inferred_relationships.append(
            "Some episode groupings used conservative heuristic matching because persisted incident links were absent."
        )

    if is_recurring and "INVALID_CHRONOLOGY_DETECTED" not in sorted_flags and "MISSING_INCIDENT_LINKAGE" not in sorted_flags and distinct_incidents >= 3:
        evidence_quality: EvidenceQuality = "MEDIUM" if contains_synthetic or any(ep.has_date_only_records for ep in episodes) else "HIGH"
    elif is_recurring:
        evidence_quality = "MEDIUM" if distinct_incidents >= 3 else "LOW"
    elif rec_status in {"SINGLE_INCIDENT_CLUSTER", "REOPENED_SINGLE_INCIDENT"}:
        evidence_quality = "MEDIUM" if not contains_synthetic else "LOW"
    else:
        evidence_quality = "INSUFFICIENT" if rec_status == "INSUFFICIENT_EVIDENCE" else "LOW"

    first_rec = min(group_records, key=lambda r: (r.submitted_at, r.record_key))
    coords = next((r.coordinates for r in group_records if r.coordinates is not None), None)
    depts = sorted({r.department_id for r in group_records if r.department_id})
    all_refs = [r.public_reference for r in sorted(group_records, key=lambda x: (x.submitted_at, x.record_key))]
    inc_refs = sorted({ep.persisted_incident_id for ep in episodes if ep.persisted_incident_id})

    explanation_map = {
        "RECURRING_AFTER_REPAIR": (
            f"Detected {distinct_incidents} distinct incident(s) ({total_grievances} total reports, "
            f"{same_incident_duplicate_count} same-incident duplicate(s)) with "
            f"{post_res_recurrence_count} separate return(s) after earlier recorded resolution(s) in "
            f"{first_rec.locality_raw}, {first_rec.taluka_raw}. Requires authorized officer review."
        ),
        "SINGLE_INCIDENT_CLUSTER": (
            f"All {total_grievances} reports belong to a single underlying incident in "
            f"{first_rec.locality_raw}, {first_rec.taluka_raw}. Not classified as recurrence after repair."
        ),
        "REOPENED_SINGLE_INCIDENT": (
            f"Grievance record(s) were reopened after prior resolution status within 1 incident in "
            f"{first_rec.locality_raw}, {first_rec.taluka_raw}. Reopened tickets are not counted as new incidents."
        ),
        "DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION": (
            f"Found {distinct_incidents} separate candidate incidents in {first_rec.locality_raw}, "
            f"{first_rec.taluka_raw}, but no earlier recorded resolution proves recurrence after repair."
        ),
        "UNCERTAIN_BOUNDARY": (
            f"Subsequent report(s) fell on the same calendar date as a date-only historical resolution "
            f"in {first_rec.locality_raw}, {first_rec.taluka_raw}; chronology requires manual verification."
        ),
        "INSUFFICIENT_EVIDENCE": (
            f"Insufficient records or timeline evidence in {first_rec.locality_raw}, {first_rec.taluka_raw} "
            "to establish recurrence."
        ),
    }

    return RecurringHotspotResult(
        hotspot_id=hotspot_id,
        normalized_taluka=first_rec.norm_taluka,
        normalized_locality=first_rec.canonical_locality,
        display_taluka=first_rec.taluka_raw,
        display_locality=first_rec.locality_raw,
        coordinates=coords,
        primary_category_id=first_rec.category_id,
        primary_category_label=first_rec.category_label,
        related_categories=[],
        departments_involved=depts,
        total_grievance_count=total_grievances,
        distinct_incident_count=distinct_incidents,
        same_incident_duplicate_count=same_incident_duplicate_count,
        previous_resolution_count=effective_previous_resolutions,
        post_resolution_recurrence_count=post_res_recurrence_count,
        reopened_grievance_count=reopened_grievance_count,
        negative_feedback_count=negative_feedback_total,
        median_return_days=round(float(median(return_gaps)), 2) if return_gaps else None,
        first_incident_date=min(ep.first_submitted_at for ep in episodes),
        most_recent_incident_date=max(ep.latest_submitted_at for ep in episodes),
        recurrence_status=rec_status,
        is_recurring_hotspot=is_recurring,
        recurrence_strength_indicator=strength,
        indicator_basis=indicator_basis,
        explanation=explanation_map[rec_status],
        data_origins=all_origins,
        supporting_grievance_refs=all_refs,
        supporting_incident_refs=inc_refs,
        chronological_incidents=episodes,
        cross_category_associations=[],
        evidence=HotspotEvidenceSummary(
            evidence_quality=evidence_quality,
            observed_facts=observed_facts,
            inferred_relationships=inferred_relationships,
            uncertainty_flags=sorted_flags,
            uncertainty_explanations=uncertainty_explanations,
            missing_evidence=missing_evidence,
            physical_repair_independently_verified=False,
            contains_synthetic_data=contains_synthetic,
            requires_authorized_human_review=True,
        ),
    )


# ---------------------------------------------------------------------------
# Stage 10: Validated cross-category associations (never claims causality)
# ---------------------------------------------------------------------------

def _index_related_rules(
    rules: tuple[RelatedCategoryRule, ...],
) -> dict[tuple[str, str], RelatedCategoryRule]:
    index: dict[tuple[str, str], RelatedCategoryRule] = {}
    for rule in rules:
        index[(rule.category_a, rule.category_b)] = rule
        index[(rule.category_b, rule.category_a)] = rule
    return index


def _attach_cross_category_associations(
    all_groups: list[RecurringHotspotResult],
    records_by_loc: dict[tuple[str, str], list[_NormalizedRecord]],
    cfg: RecurrenceDetectionConfig,
) -> None:
    rule_index = _index_related_rules(cfg.related_category_rules)
    corroborating_set = set(cfg.corroborating_category_ids) if cfg.include_corroborating_repeat_category else set()

    for group in all_groups:
        loc_key = (group.normalized_taluka, group.normalized_locality)
        same_loc_records = records_by_loc.get(loc_key, [])
        if not same_loc_records:
            continue

        primary_dates = [ep.first_submitted_at for ep in group.chronological_incidents]
        primary_texts = [g.summary_excerpt for ep in group.chronological_incidents for g in ep.grievances]
        by_other_cat: dict[str, list[_NormalizedRecord]] = defaultdict(list)
        for rec in same_loc_records:
            if rec.category_id != group.primary_category_id:
                by_other_cat[rec.category_id].append(rec)

        associations: list[CrossCategoryAssociation] = []
        related_cat_ids: set[str] = set()

        for other_cat, other_recs in sorted(by_other_cat.items()):
            rule = rule_index.get((group.primary_category_id, other_cat))
            is_corroborating = other_cat in corroborating_set
            if rule is None and not is_corroborating:
                continue

            matched_recs: list[_NormalizedRecord] = []
            min_gap: float | None = None
            for rec in other_recs:
                gap = min(abs((rec.submitted_at - p_dt).total_seconds()) / 86400.0 for p_dt in primary_dates)
                if gap > cfg.cross_category_window_days:
                    continue
                if rule is None and is_corroborating:
                    # For corroborating repeat-issue category (e.g. C029), require text overlap
                    sim = max(
                        (compute_semantic_similarity(rec.text_for_similarity, pt) for pt in primary_texts),
                        default=0.0,
                    )
                    if sim < cfg.complaint_similarity_threshold:
                        continue
                matched_recs.append(rec)
                min_gap = gap if min_gap is None else min(min_gap, gap)

            if not matched_recs or min_gap is None:
                continue

            related_cat_ids.add(other_cat)
            sample = matched_recs[0]
            rel_label = (
                rule.relationship_label
                if rule is not None
                else "Corroborating repeat-issue report"
            )
            rationale = (
                rule.rationale
                if rule is not None
                else (
                    "Separate repeat-issue coordination complaint mentions overlapping terms "
                    "in the same locality; requires officer verification."
                )
            )
            associations.append(
                CrossCategoryAssociation(
                    related_category_id=other_cat,
                    related_category_label=sample.category_label,
                    related_department_id=sample.department_id,
                    relationship_label=rel_label,
                    rationale=rationale,
                    relationship_status="POSSIBLE_ASSOCIATION_UNCONFIRMED",
                    causality_confirmed=False,
                    requires_officer_review=True,
                    supporting_grievance_refs=sorted({r.public_reference for r in matched_recs}),
                    matching_episode_count=len(matched_recs),
                    min_temporal_gap_days=round(min_gap, 2),
                    uncertainty_note=(
                        "Geographical and temporal proximity between related categories does not "
                        "prove a shared root cause. Authorized field inspection is required."
                    ),
                )
            )

        group.cross_category_associations = associations
        group.related_categories = sorted(related_cat_ids)


# ---------------------------------------------------------------------------
# Public Entry Point
# ---------------------------------------------------------------------------

def _compute_detection_watermark(
    db: Session,
    *,
    include_live: bool,
    include_historical: bool,
) -> tuple[object, ...]:
    """Cheap aggregate watermark so cached scans stay exact and auto-invalidate on any DB write."""
    bind = getattr(db, "bind", None)
    bind_key = f"{id(bind)}:{getattr(bind, 'url', '')}"
    live_stats: tuple[object, ...] = ()
    if include_live:
        g_row = db.execute(
            select(
                func.count(Grievance.grievance_id),
                func.max(Grievance.created_at),
                func.max(Grievance.resolved_at),
                func.max(Grievance.version),
            )
        ).one()
        sh_cnt = int(db.scalar(select(func.count(StatusHistory.id))) or 0)
        cl_cnt = int(db.scalar(select(func.count(CaseLink.id))) or 0)
        live_stats = (int(g_row[0] or 0), str(g_row[1]), str(g_row[2]), str(g_row[3]), sh_cnt, cl_cnt)
    hist_stats: tuple[object, ...] = ()
    if include_historical:
        h_row = db.execute(
            select(
                func.count(HistoricalGrievance.grievance_id),
                func.max(HistoricalGrievance.submission_date),
                func.max(HistoricalGrievance.resolution_date),
            )
        ).one()
        hist_stats = (int(h_row[0] or 0), str(h_row[1]), str(h_row[2]))
    return (bind_key, live_stats, hist_stats)


def detect_recurring_hotspots(
    db: Session,
    *,
    actor: ActorContext,
    config: RecurrenceDetectionConfig | None = None,
    requested_department_id: str | None = None,
    taluka_filter: str | None = None,
    category_id_filter: str | None = None,
    as_of: datetime | None = None,
    active_settings: Settings | None = None,
) -> RecurrenceAnalysisResult:
    """Execute the authorized 10-stage recurring hotspot detection pipeline over PostgreSQL/DB.

    Raises HTTPException(403) if the actor role or requested department violates RBAC isolation.
    Never modifies database rows or invents missing incident/resolution evidence.
    """
    cfg = config or RecurrenceDetectionConfig()
    eval_as_of = _ensure_utc(as_of) if as_of is not None else datetime.now(timezone.utc)
    department_scope = _resolve_authorized_department_scope(
        actor,
        requested_department_id=requested_department_id,
        active_settings=active_settings,
    )

    norm_taluka_filter = _normalize_location(taluka_filter) if taluka_filter and taluka_filter.strip() else None
    watermark = _compute_detection_watermark(
        db,
        include_live=cfg.include_live,
        include_historical=cfg.include_historical,
    )
    cache_key = hashlib.sha256(
        repr(
            (
                watermark,
                department_scope,
                norm_taluka_filter,
                category_id_filter,
                as_of.isoformat() if as_of is not None else "live_now",
                cfg.model_dump(mode="json"),
            )
        ).encode("utf-8")
    ).hexdigest()

    now_mono = time.monotonic()
    with _DETECTION_CACHE_LOCK:
        cached_entry = _DETECTION_CACHE.get(cache_key)
        if cached_entry is not None:
            exp_mono, cached_result = cached_entry
            if exp_mono > now_mono:
                return cached_result.model_copy(update={"as_of": eval_as_of})
            _DETECTION_CACHE.pop(cache_key, None)

    records, link_adj, excluded, live_count, hist_count = _retrieve_authorized_records(
        db,
        department_scope=department_scope,
        category_id_filter=category_id_filter,
        cfg=cfg,
        as_of=eval_as_of,
    )

    # Optional taluka filter applied after privacy exclusions using normalized comparison
    if taluka_filter and taluka_filter.strip():
        target_taluka = _normalize_location(taluka_filter)
        records = [r for r in records if r.norm_taluka == target_taluka]

    if not records:
        empty_res = RecurrenceAnalysisResult(
            as_of=eval_as_of,
            lookback_days=cfg.lookback_days,
            department_scope=department_scope,
            total_records_evaluated=0,
            live_records_evaluated=live_count,
            historical_records_evaluated=hist_count,
            excluded_summary=excluded,
            hotspots=[],
            single_incident_clusters=[],
            other_groups=[],
            parameters_used={
                "lookback_days": cfg.lookback_days,
                "min_distinct_incidents": cfg.min_distinct_incidents,
                "duplicate_window_days": cfg.duplicate_window_days,
                "geo_similarity_threshold": cfg.geo_similarity_threshold,
                "geo_distance_threshold_km": cfg.geo_distance_threshold_km,
                "complaint_similarity_threshold": cfg.complaint_similarity_threshold,
                "cross_category_window_days": cfg.cross_category_window_days,
                "include_historical": cfg.include_historical,
                "include_live": cfg.include_live,
                "conservative_fallback_grouping": cfg.conservative_fallback_grouping,
            },
        )
        with _DETECTION_CACHE_LOCK:
            if len(_DETECTION_CACHE) >= _DETECTION_CACHE_MAX_ENTRIES:
                _DETECTION_CACHE.pop(next(iter(_DETECTION_CACHE)), None)
            _DETECTION_CACHE[cache_key] = (time.monotonic() + _DETECTION_CACHE_TTL_SECONDS, empty_res)
        return empty_res

    # Stage 2: Canonicalize locations within each taluka
    _assign_canonical_localities(records, cfg)

    # Stage 3: Group by canonical (taluka, locality, category_id)
    groups: dict[tuple[str, str, str], list[_NormalizedRecord]] = defaultdict(list)
    records_by_loc: dict[tuple[str, str], list[_NormalizedRecord]] = defaultdict(list)
    for rec in records:
        groups[(rec.norm_taluka, rec.canonical_locality, rec.category_id)].append(rec)
        records_by_loc[(rec.norm_taluka, rec.canonical_locality)].append(rec)

    evaluated_groups: list[RecurringHotspotResult] = []
    for (norm_tal, canon_loc, cat_id), grp_recs in sorted(groups.items()):
        hotspot_id = _stable_hotspot_id(norm_tal, canon_loc, cat_id)
        evaluated_groups.append(_evaluate_group(hotspot_id, grp_recs, link_adj, cfg))

    # Stage 10: Attach cross-category possible associations (within authorized scope only)
    _attach_cross_category_associations(evaluated_groups, records_by_loc, cfg)

    hotspots = [g for g in evaluated_groups if g.is_recurring_hotspot]
    single_clusters = [
        g
        for g in evaluated_groups
        if not g.is_recurring_hotspot and g.recurrence_status in {"SINGLE_INCIDENT_CLUSTER", "REOPENED_SINGLE_INCIDENT"}
    ]
    other_groups = [
        g
        for g in evaluated_groups
        if not g.is_recurring_hotspot
        and g.recurrence_status not in {"SINGLE_INCIDENT_CLUSTER", "REOPENED_SINGLE_INCIDENT"}
    ]

    # Deterministic priority sorting
    hotspots.sort(
        key=lambda h: (
            -h.post_resolution_recurrence_count,
            -h.distinct_incident_count,
            -h.total_grievance_count,
            h.hotspot_id,
        )
    )
    single_clusters.sort(key=lambda h: (-h.total_grievance_count, h.hotspot_id))
    other_groups.sort(key=lambda h: (-h.total_grievance_count, h.hotspot_id))

    result = RecurrenceAnalysisResult(
        as_of=eval_as_of,
        lookback_days=cfg.lookback_days,
        department_scope=department_scope,
        total_records_evaluated=len(records),
        live_records_evaluated=live_count,
        historical_records_evaluated=hist_count,
        excluded_summary=excluded,
        hotspots=hotspots,
        single_incident_clusters=single_clusters,
        other_groups=other_groups,
        parameters_used={
            "lookback_days": cfg.lookback_days,
            "min_distinct_incidents": cfg.min_distinct_incidents,
            "duplicate_window_days": cfg.duplicate_window_days,
            "geo_similarity_threshold": cfg.geo_similarity_threshold,
            "geo_distance_threshold_km": cfg.geo_distance_threshold_km,
            "complaint_similarity_threshold": cfg.complaint_similarity_threshold,
            "cross_category_window_days": cfg.cross_category_window_days,
            "include_historical": cfg.include_historical,
            "include_live": cfg.include_live,
            "conservative_fallback_grouping": cfg.conservative_fallback_grouping,
        },
    )
    with _DETECTION_CACHE_LOCK:
        if len(_DETECTION_CACHE) >= _DETECTION_CACHE_MAX_ENTRIES:
            expired_keys = [k for k, (exp, _) in _DETECTION_CACHE.items() if exp <= time.monotonic()]
            for k in expired_keys:
                _DETECTION_CACHE.pop(k, None)
            if len(_DETECTION_CACHE) >= _DETECTION_CACHE_MAX_ENTRIES:
                _DETECTION_CACHE.pop(next(iter(_DETECTION_CACHE)), None)
        _DETECTION_CACHE[cache_key] = (time.monotonic() + _DETECTION_CACHE_TTL_SECONDS, result)
    return result
