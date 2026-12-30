"""Dynamic evidence-policy interface for Extension 04 (E01 V1/V2/V3/V4 compatible).

Never hardcodes category IDs or implements a separate policy update engine.
Handles missing/unknown policy information conservatively so unknown states cannot
silently bypass evidence verification.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any, Protocol

from app.schemas.field_verification_models import (
    EvidenceMode,
    GrievancePolicySnapshot,
)

_VALID_EVIDENCE_MODES: frozenset[str] = frozenset({"before_after", "officer_note", "legacy_optional"})


def normalize_evidence_mode(raw_mode: str | None, *, policy_version: str = "V1") -> tuple[EvidenceMode, bool]:
    """Normalize an incoming policy `evidence_mode`.

    Returns `(effective_mode, is_conservative_fallback)`.
    - Known V3/V4 values: `'before_after'` or `'officer_note'`.
    - Absent in V1/V2: `'legacy_optional'` (unless explicitly overridden by active policy).
    - Unknown / malformed non-empty value: fails conservatively to `'before_after'` AND marks
      `is_conservative_fallback=True` so callers know policy data needs attention.
    """
    cleaned = str(raw_mode or "").strip().lower()
    if not cleaned:
        ver = str(policy_version or "V1").strip().upper()
        if ver in {"V3", "V4"}:
            # Missing evidence_mode on V3+ snapshot is treated conservatively, never silently bypassed.
            return "before_after", True
        return "legacy_optional", False
    if cleaned in _VALID_EVIDENCE_MODES:
        return cleaned, False  # type: ignore[return-value]
    return "before_after", True


def build_policy_snapshot_from_mapping(
    raw_policy: Mapping[str, Any] | None,
    *,
    fallback_taluka: str = "",
    fallback_locality: str = "",
    fallback_submitted_at: datetime | None = None,
) -> tuple[GrievancePolicySnapshot, list[str]]:
    """Convert an Extension 01 active-policy dict into a validated GrievancePolicySnapshot.

    Returns `(snapshot, warnings)`. Unknown or missing policy input yields a conservative
    snapshot (`require_review=True`, `evidence_mode='before_after'`).
    """
    warnings: list[str] = []
    if not raw_policy:
        warnings.append(
            "POLICY_UNAVAILABLE: Active policy snapshot missing; applying conservative evidence & human-review defaults."
        )
        return (
            GrievancePolicySnapshot(
                policy_version="UNKNOWN",
                evidence_mode="before_after",
                require_review=True,
                auto_resolution_allowed=False,
                broad_location_taluka=fallback_taluka,
                broad_location_locality=fallback_locality,
                submitted_at=fallback_submitted_at,
            ),
            warnings,
        )

    policy_version = str(raw_policy.get("policy_version") or "V1").strip() or "V1"
    mode, mode_fallback = normalize_evidence_mode(
        raw_policy.get("evidence_mode"), policy_version=policy_version
    )
    if mode_fallback:
        warnings.append(
            f"POLICY_EVIDENCE_MODE_UNKNOWN: Unrecognized or missing evidence_mode in {policy_version}; "
            "defaulting conservatively to 'before_after'."
        )

    def _to_bool(val: Any, default: bool = False) -> bool:
        if isinstance(val, bool):
            return val
        if isinstance(val, str):
            low = val.strip().lower()
            if low in {"true", "1", "yes"}:
                return True
            if low in {"false", "0", "no"}:
                return False
        return default

    sensitive = _to_bool(raw_policy.get("sensitive"), False)
    identity_hiding = _to_bool(raw_policy.get("identity_hiding"), False)
    # Never allow local rule false to weaken master auto_resolution_allowed=False
    auto_res_raw = raw_policy.get("auto_resolution_allowed", True)
    auto_resolution_allowed = _to_bool(auto_res_raw, True) and not (sensitive or identity_hiding)
    require_review = (
        _to_bool(raw_policy.get("require_review"), False)
        or sensitive
        or identity_hiding
        or not auto_resolution_allowed
        or mode_fallback
    )

    return (
        GrievancePolicySnapshot(
            policy_version=policy_version,
            category_id=str(raw_policy.get("category_id")).strip() if raw_policy.get("category_id") else None,
            department_id=str(raw_policy.get("department_id")).strip() if raw_policy.get("department_id") else None,
            evidence_mode=mode,
            sensitive=sensitive,
            identity_hiding=identity_hiding,
            auto_resolution_allowed=auto_resolution_allowed,
            require_review=require_review,
            broad_location_taluka=str(raw_policy.get("broad_location_taluka") or fallback_taluka),
            broad_location_locality=str(raw_policy.get("broad_location_locality") or fallback_locality),
            submitted_at=raw_policy.get("submitted_at") or fallback_submitted_at,
            reference_lat=raw_policy.get("reference_lat"),
            reference_lon=raw_policy.get("reference_lon"),
        ),
        warnings,
    )


class EvidencePolicyProvider(Protocol):
    """Protocol implemented by Extension 01 dynamic policy loader once integrated."""

    def resolve_evidence_policy(
        self,
        *,
        grievance_id: str,
        category_id: str | None,
        taluka: str,
    ) -> tuple[GrievancePolicySnapshot, list[str]]: ...


class ConservativeUnavailablePolicyProvider:
    """Safe fallback when no active dynamic policy provider has been wired yet."""

    def resolve_evidence_policy(
        self,
        *,
        grievance_id: str,  # noqa: ARG002
        category_id: str | None,  # noqa: ARG002
        taluka: str,
    ) -> tuple[GrievancePolicySnapshot, list[str]]:
        return build_policy_snapshot_from_mapping(None, fallback_taluka=taluka)
