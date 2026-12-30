"""Extension 01: Live Policy & Dynamic Schema Management Engine.

Supports:
- Sequential version-controlled policy snapshots (V1 -> V2 -> V3 -> V4 and live UI edits).
- Full pre-activation CSV and structural validation (duplicate keys, broken dept/field/category
  references, nonpositive SLAs, type/constraint checks, and protected auto-close blocking).
- Atomic PostgreSQL/SQLite transactional activation with idempotency protection and cache epoch
  invalidation so zero duplicate versions, work orders, or notifications occur on replay.
- Live re-evaluation of open grievances (preserving grievance_id, public_reference, created_at,
  original_due_at, and StatusHistory; updating department, due_at = created_at + effective_sla,
  missing required dynamic fields, evidence_mode, and escalation_hours).
- Dynamic field answer validation (text, integer a..b, boolean, enum) and supplemental submission.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_RAW_DIR, PROJECT_ROOT, Settings, settings
from app.core.security import ActorContext
from app.db.models import (
    CategoryMaster,
    Department,
    Grievance,
    HumanReview,
    PolicyFieldDefinition,
    PolicyLocalRule,
    PolicyVersion,
    StatusHistory,
)
from app.schemas.policy_models import (
    ActivePolicySchemaOut,
    AvailableDatasetsOut,
    ManualPolicyUpdateRequest,
    PolicyActivationResultOut,
    PolicyCaseSampleOut,
    PolicyCategorySchemaOut,
    PolicyDepartmentOut,
    PolicyFieldDefinitionOut,
    PolicyLocalRuleOut,
    PolicyVersionOut,
    SuppliedDatasetOptionOut,
)
from app.services.audit_service import write_audit_event
from app.services.cache_service import invalidate_master_cache
from app.services.input_security_service import (
    InputSecurityAssessment,
    SecuritySource,
    inspect_untrusted_input,
    record_security_audit_event,
)
from app.services.notification_service import emit_department_assignment_notification, send_mock_notification

_COMPLETED_GRIEVANCE_STATUSES = frozenset({"RESOLVED", "CLOSED"})

DEFAULT_POLICY_UPDATES_DIR = PROJECT_ROOT / "data" / "raw" / "HackFusion_Policy_Updates"
DEFAULT_ESCALATION_HOURS = "24|12"

_VALID_FIELD_TYPES = frozenset({"text", "integer", "boolean", "enum"})
_VALID_EVIDENCE_MODES = frozenset({"before_after", "officer_note", "standard"})
_RANGE_RE = re.compile(r"^\s*(-?\d+)\.\.(-?\d+)\s*$")
_VERSION_NUM_RE = re.compile(r"^V(\d+)$", re.IGNORECASE)


class PolicyValidationException(HTTPException):
    """Structured policy validation error detailing file, row number, key, and cause."""

    def __init__(
        self,
        *,
        status_code: int = status.HTTP_422_UNPROCESSABLE_ENTITY,
        error_code: str,
        message: str,
        errors: list[dict[str, Any]] | None = None,
    ) -> None:
        self.error_code = error_code
        self.validation_errors = errors or []
        super().__init__(
            status_code=status_code,
            detail=f"{error_code}: {message}",
        )


@dataclass(frozen=True)
class EffectivePolicyResolution:
    """Resolved runtime policy for a (category_id, taluka) pair under active version."""

    policy_version_number: int
    policy_version_label: str
    decision: str
    reason_codes: list[str]
    sensitive: bool
    identity_hiding: bool
    auto_close_blocked: bool
    human_review_required: bool
    responsible_department_id: str | None
    responsible_department_name: str | None
    default_assignee: str | None
    sla_days: int | None
    required_fields: list[str]
    evidence_mode: str | None
    escalation_hours: str | None
    local_rule_matched: bool
    explanation: str


def _parse_bool_strict(raw: str | bool, *, file_name: str, row_num: int, field: str) -> bool:
    if isinstance(raw, bool):
        return raw
    cleaned = str(raw or "").strip().lower()
    if cleaned in {"true", "1", "yes"}:
        return True
    if cleaned in {"false", "0", "no"}:
        return False
    raise PolicyValidationException(
        error_code="INVALID_BOOLEAN_VALUE",
        message=f"{file_name} row {row_num}: invalid boolean for '{field}': '{raw}'.",
        errors=[{"file_name": file_name, "row_number": row_num, "field": field, "message": f"Invalid boolean '{raw}'"}],
    )


def _parse_int_strict(raw: str | int, *, file_name: str, row_num: int, field: str) -> int:
    if isinstance(raw, int) and not isinstance(raw, bool):
        return raw
    try:
        return int(str(raw).strip())
    except Exception:
        raise PolicyValidationException(
            error_code="INVALID_INTEGER_VALUE",
            message=f"{file_name} row {row_num}: invalid integer for '{field}': '{raw}'.",
            errors=[{"file_name": file_name, "row_number": row_num, "field": field, "message": f"Invalid integer '{raw}'"}],
        )


def _read_csv_string(content: str, *, file_name: str, required_columns: set[str]) -> list[tuple[int, dict[str, str]]]:
    cleaned = content.lstrip("\ufeff")
    reader = csv.DictReader(io.StringIO(cleaned))
    if not reader.fieldnames:
        raise PolicyValidationException(
            error_code="EMPTY_CSV",
            message=f"{file_name} has no CSV header row.",
            errors=[{"file_name": file_name, "row_number": 1, "field": "header", "message": "Missing CSV header row"}],
        )
    header_set = {h.strip() for h in reader.fieldnames if h}
    missing = sorted(required_columns - header_set)
    if missing:
        raise PolicyValidationException(
            error_code="MISSING_CSV_COLUMNS",
            message=f"{file_name} missing required columns: {missing}.",
            errors=[{"file_name": file_name, "row_number": 1, "field": ",".join(missing), "message": f"Missing columns {missing}"}],
        )
    rows: list[tuple[int, dict[str, str]]] = []
    for idx, row in enumerate(reader, start=2):
        normalized = {(k.strip() if k else ""): (v.strip() if isinstance(v, str) else "") for k, v in row.items()}
        if any(normalized.values()):
            rows.append((idx, normalized))
    return rows


def _canonical_snapshot_hash(bundle: dict[str, Any]) -> str:
    payload = json.dumps(bundle, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def parse_and_validate_csv_bundle(
    *,
    department_csv: str,
    category_csv: str,
    fields_csv: str,
    local_rules_csv: str,
) -> dict[str, Any]:
    """Parse all 4 policy configuration CSVs and enforce structural, referential, and safety invariants."""
    dept_rows = _read_csv_string(
        department_csv,
        file_name="department_directory.csv",
        required_columns={"department_id", "department_name", "service_scope", "jurisdiction_type", "jurisdiction_mapping"},
    )
    field_rows = _read_csv_string(
        fields_csv,
        file_name="fields.csv",
        required_columns={"field_id", "prompt", "type", "constraint"},
    )
    cat_rows = _read_csv_string(
        category_csv,
        file_name="grievance_category_master.csv",
        required_columns={
            "category_id",
            "category",
            "subcategory",
            "responsible_department_id",
            "responsible_department",
            "default_assignee",
            "sla_days",
            "sensitive",
            "identity_hiding",
            "default_priority",
            "auto_resolution_allowed",
            "policy_note",
        },
    )
    rule_rows = _read_csv_string(
        local_rules_csv,
        file_name="local_rules.csv",
        required_columns={"category_id", "taluka", "department_id", "sla_days", "require_review"},
    )

    departments: list[dict[str, Any]] = []
    dept_map: dict[str, dict[str, Any]] = {}
    for row_num, r in dept_rows:
        did = r.get("department_id", "").strip()
        if not did:
            raise PolicyValidationException(
                error_code="EMPTY_DEPARTMENT_ID",
                message=f"department_directory.csv row {row_num}: empty department_id.",
                errors=[{"file_name": "department_directory.csv", "row_number": row_num, "field": "department_id", "message": "Empty department_id"}],
            )
        if did in dept_map:
            raise PolicyValidationException(
                error_code="DUPLICATE_DEPARTMENT_ID",
                message=f"department_directory.csv row {row_num}: duplicate department_id '{did}'.",
                errors=[{"file_name": "department_directory.csv", "row_number": row_num, "identifier": did, "field": "department_id", "message": f"Duplicate department_id '{did}'"}],
            )
        item = {
            "department_id": did,
            "department_name": r.get("department_name", ""),
            "service_scope": r.get("service_scope", ""),
            "jurisdiction_type": r.get("jurisdiction_type", "District-wide"),
            "jurisdiction_mapping": r.get("jurisdiction_mapping", ""),
            "contact_email_demo": r.get("contact_email_demo") or f"{did.lower()}@example.invalid",
            "contact_channel": r.get("contact_channel") or "Mock email + mock webhook",
            "mock_webhook_id": r.get("mock_webhook_id") or f"MOCK-WEBHOOK-{did}",
            "is_real_contact": _parse_bool_strict(
                r.get("is_real_contact", "False") or "False",
                file_name="department_directory.csv",
                row_num=row_num,
                field="is_real_contact",
            ),
            "notes": r.get("notes") or "Synthetic policy directory entry",
        }
        dept_map[did] = item
        departments.append(item)

    fields: list[dict[str, Any]] = []
    field_map: dict[str, dict[str, Any]] = {}
    for idx_order, (row_num, r) in enumerate(field_rows):
        fid = r.get("field_id", "").strip()
        if not fid:
            raise PolicyValidationException(
                error_code="EMPTY_FIELD_ID",
                message=f"fields.csv row {row_num}: empty field_id.",
                errors=[{"file_name": "fields.csv", "row_number": row_num, "field": "field_id", "message": "Empty field_id"}],
            )
        if fid in field_map:
            raise PolicyValidationException(
                error_code="DUPLICATE_FIELD_ID",
                message=f"fields.csv row {row_num}: duplicate field_id '{fid}'.",
                errors=[{"file_name": "fields.csv", "row_number": row_num, "identifier": fid, "field": "field_id", "message": f"Duplicate field_id '{fid}'"}],
            )
        ftype = r.get("type", "").strip().lower()
        if ftype not in _VALID_FIELD_TYPES:
            raise PolicyValidationException(
                error_code="INVALID_FIELD_TYPE",
                message=f"fields.csv row {row_num}: field '{fid}' has invalid type '{ftype}'.",
                errors=[{"file_name": "fields.csv", "row_number": row_num, "identifier": fid, "field": "type", "message": f"Invalid field type '{ftype}'"}],
            )
        constraint = r.get("constraint", "").strip() or None
        if ftype == "integer" and constraint is not None:
            m = _RANGE_RE.match(constraint)
            if not m or int(m.group(1)) > int(m.group(2)):
                raise PolicyValidationException(
                    error_code="INVALID_FIELD_CONSTRAINT",
                    message=f"fields.csv row {row_num}: field '{fid}' has invalid integer range '{constraint}'.",
                    errors=[{"file_name": "fields.csv", "row_number": row_num, "identifier": fid, "field": "constraint", "message": f"Invalid integer range '{constraint}'"}],
                )
        if ftype == "enum":
            choices = [c.strip() for c in (constraint or "").split("|") if c.strip()]
            if not choices:
                raise PolicyValidationException(
                    error_code="INVALID_ENUM_CHOICES",
                    message=f"fields.csv row {row_num}: enum field '{fid}' has no valid choices.",
                    errors=[{"file_name": "fields.csv", "row_number": row_num, "identifier": fid, "field": "constraint", "message": "Enum field must list choices separated by '|'"}],
                )
        prompt = r.get("prompt", "").strip()
        if not prompt:
            raise PolicyValidationException(
                error_code="EMPTY_FIELD_PROMPT",
                message=f"fields.csv row {row_num}: field '{fid}' requires a non-empty prompt.",
                errors=[{"file_name": "fields.csv", "row_number": row_num, "identifier": fid, "field": "prompt", "message": "Empty prompt"}],
            )
        fitem = {
            "field_id": fid,
            "prompt": prompt,
            "field_type": ftype,
            "constraint_spec": constraint,
            "display_order": idx_order,
        }
        field_map[fid] = fitem
        fields.append(fitem)

    categories: list[dict[str, Any]] = []
    cat_map: dict[str, dict[str, Any]] = {}
    for row_num, r in cat_rows:
        cid = r.get("category_id", "").strip()
        if not cid:
            raise PolicyValidationException(
                error_code="EMPTY_CATEGORY_ID",
                message=f"grievance_category_master.csv row {row_num}: empty category_id.",
                errors=[{"file_name": "grievance_category_master.csv", "row_number": row_num, "field": "category_id", "message": "Empty category_id"}],
            )
        if cid in cat_map:
            raise PolicyValidationException(
                error_code="DUPLICATE_CATEGORY_ID",
                message=f"grievance_category_master.csv row {row_num}: duplicate category_id '{cid}'.",
                errors=[{"file_name": "grievance_category_master.csv", "row_number": row_num, "identifier": cid, "field": "category_id", "message": f"Duplicate category_id '{cid}'"}],
            )
        dept_id = r.get("responsible_department_id", "").strip()
        if dept_id not in dept_map:
            raise PolicyValidationException(
                error_code="UNKNOWN_DEPARTMENT",
                message=f"grievance_category_master.csv row {row_num}: category '{cid}' references unknown department '{dept_id}'.",
                errors=[{"file_name": "grievance_category_master.csv", "row_number": row_num, "identifier": cid, "field": "responsible_department_id", "message": f"Unknown department '{dept_id}'"}],
            )
        sla_days = _parse_int_strict(
            r.get("sla_days", ""),
            file_name="grievance_category_master.csv",
            row_num=row_num,
            field="sla_days",
        )
        if sla_days <= 0:
            raise PolicyValidationException(
                error_code="NONPOSITIVE_SLA_DAYS",
                message=f"grievance_category_master.csv row {row_num}: category '{cid}' has non-positive sla_days ({sla_days}).",
                errors=[{"file_name": "grievance_category_master.csv", "row_number": row_num, "identifier": cid, "field": "sla_days", "message": f"sla_days must be > 0, got {sla_days}"}],
            )
        sensitive = _parse_bool_strict(r.get("sensitive", "False"), file_name="grievance_category_master.csv", row_num=row_num, field="sensitive")
        identity_hiding = _parse_bool_strict(r.get("identity_hiding", "False"), file_name="grievance_category_master.csv", row_num=row_num, field="identity_hiding")
        auto_res = _parse_bool_strict(r.get("auto_resolution_allowed", "True"), file_name="grievance_category_master.csv", row_num=row_num, field="auto_resolution_allowed")

        if (sensitive or identity_hiding) and auto_res:
            raise PolicyValidationException(
                error_code="UNSAFE_PROTECTED_AUTO_CLOSURE",
                message=(
                    f"grievance_category_master.csv row {row_num}: protected category '{cid}' "
                    f"(sensitive={sensitive}, identity_hiding={identity_hiding}) cannot allow auto_resolution_allowed=True."
                ),
                errors=[
                    {
                        "file_name": "grievance_category_master.csv",
                        "row_number": row_num,
                        "identifier": cid,
                        "field": "auto_resolution_allowed",
                        "message": "Protected category cannot permit auto_resolution_allowed=True",
                    }
                ],
            )

        raw_req = r.get("required_fields", "").strip()
        req_list = [f.strip() for f in raw_req.split("|") if f.strip()] if raw_req else []
        for req_fid in req_list:
            if req_fid not in field_map:
                raise PolicyValidationException(
                    error_code="UNKNOWN_REQUIRED_FIELD",
                    message=f"grievance_category_master.csv row {row_num}: category '{cid}' references unknown required field '{req_fid}'.",
                    errors=[{"file_name": "grievance_category_master.csv", "row_number": row_num, "identifier": cid, "field": "required_fields", "message": f"Unknown field '{req_fid}'"}],
                )

        evidence_mode = (r.get("evidence_mode") or "").strip() or None
        if evidence_mode is not None and evidence_mode not in _VALID_EVIDENCE_MODES:
            raise PolicyValidationException(
                error_code="INVALID_EVIDENCE_MODE",
                message=f"grievance_category_master.csv row {row_num}: category '{cid}' has invalid evidence_mode '{evidence_mode}'.",
                errors=[{"file_name": "grievance_category_master.csv", "row_number": row_num, "identifier": cid, "field": "evidence_mode", "message": f"Invalid evidence_mode '{evidence_mode}'"}],
            )

        esc_hours = (r.get("escalation_hours") or "").strip() or None
        if esc_hours is not None:
            _validate_escalation_hours(esc_hours, file_name="grievance_category_master.csv", row_num=row_num, identifier=cid)

        citem = {
            "category_id": cid,
            "category": r.get("category", ""),
            "subcategory": r.get("subcategory", ""),
            "responsible_department_id": dept_id,
            "responsible_department": r.get("responsible_department") or dept_map[dept_id]["department_name"],
            "default_assignee": r.get("default_assignee") or f"{dept_map[dept_id]['department_name']} - Duty Officer (Demo)",
            "sla_days": sla_days,
            "sensitive": sensitive,
            "identity_hiding": identity_hiding,
            "default_priority": r.get("default_priority", "MEDIUM").upper(),
            "auto_resolution_allowed": auto_res,
            "policy_note": r.get("policy_note", ""),
            "required_fields": "|".join(req_list) if req_list else None,
            "evidence_mode": evidence_mode,
            "escalation_hours": esc_hours,
        }
        cat_map[cid] = citem
        categories.append(citem)

    local_rules: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()
    for row_num, r in rule_rows:
        cid = r.get("category_id", "").strip()
        taluka = r.get("taluka", "").strip()
        did = r.get("department_id", "").strip()
        if cid not in cat_map:
            raise PolicyValidationException(
                error_code="UNKNOWN_LOCAL_RULE_CATEGORY",
                message=f"local_rules.csv row {row_num}: unknown category_id '{cid}'.",
                errors=[{"file_name": "local_rules.csv", "row_number": row_num, "identifier": cid, "field": "category_id", "message": f"Unknown category '{cid}'"}],
            )
        if did not in dept_map:
            raise PolicyValidationException(
                error_code="UNKNOWN_LOCAL_RULE_DEPARTMENT",
                message=f"local_rules.csv row {row_num}: unknown department_id '{did}'.",
                errors=[{"file_name": "local_rules.csv", "row_number": row_num, "identifier": f"{cid}:{taluka}", "field": "department_id", "message": f"Unknown department '{did}'"}],
            )
        pair_key = (cid, taluka.lower())
        if pair_key in seen_pairs:
            raise PolicyValidationException(
                error_code="DUPLICATE_LOCAL_RULE",
                message=f"local_rules.csv row {row_num}: duplicate rule for ({cid}, {taluka}).",
                errors=[{"file_name": "local_rules.csv", "row_number": row_num, "identifier": f"{cid}:{taluka}", "field": "category_id,taluka", "message": "Duplicate local rule"}],
            )
        seen_pairs.add(pair_key)
        sla = _parse_int_strict(r.get("sla_days", ""), file_name="local_rules.csv", row_num=row_num, field="sla_days")
        if sla <= 0:
            raise PolicyValidationException(
                error_code="NONPOSITIVE_LOCAL_RULE_SLA",
                message=f"local_rules.csv row {row_num}: non-positive sla_days ({sla}) for ({cid}, {taluka}).",
                errors=[{"file_name": "local_rules.csv", "row_number": row_num, "identifier": f"{cid}:{taluka}", "field": "sla_days", "message": f"sla_days must be > 0, got {sla}"}],
            )
        req_rev = _parse_bool_strict(r.get("require_review", "False"), file_name="local_rules.csv", row_num=row_num, field="require_review")
        local_rules.append(
            {
                "category_id": cid,
                "taluka": taluka,
                "department_id": did,
                "sla_days": sla,
                "require_review": req_rev,
            }
        )

    bundle = {
        "departments": sorted(departments, key=lambda x: x["department_id"]),
        "categories": sorted(categories, key=lambda x: x["category_id"]),
        "fields": fields,
        "local_rules": sorted(local_rules, key=lambda x: (x["category_id"], x["taluka"].lower())),
    }
    bundle["snapshot_hash"] = _canonical_snapshot_hash(
        {k: bundle[k] for k in ("departments", "categories", "fields", "local_rules")}
    )
    return bundle


def _validate_escalation_hours(
    raw: str,
    *,
    file_name: str,
    row_num: int,
    identifier: str,
) -> tuple[float, float]:
    parts = [p.strip() for p in raw.split("|")]
    if len(parts) != 2:
        raise PolicyValidationException(
            error_code="INVALID_ESCALATION_HOURS",
            message=f"{file_name} row {row_num}: '{identifier}' escalation_hours must be 'sup|senior', got '{raw}'.",
            errors=[{"file_name": file_name, "row_number": row_num, "identifier": identifier, "field": "escalation_hours", "message": f"Invalid escalation_hours '{raw}'"}],
        )
    try:
        sup_h, sen_h = float(parts[0]), float(parts[1])
    except Exception:
        raise PolicyValidationException(
            error_code="INVALID_ESCALATION_HOURS",
            message=f"{file_name} row {row_num}: '{identifier}' escalation_hours has non-numeric value '{raw}'.",
            errors=[{"file_name": file_name, "row_number": row_num, "identifier": identifier, "field": "escalation_hours", "message": f"Non-numeric escalation_hours '{raw}'"}],
        )
    if sup_h <= 0 or sen_h <= 0:
        raise PolicyValidationException(
            error_code="INVALID_ESCALATION_HOURS",
            message=f"{file_name} row {row_num}: '{identifier}' escalation_hours must be positive, got '{raw}'.",
            errors=[{"file_name": file_name, "row_number": row_num, "identifier": identifier, "field": "escalation_hours", "message": f"Non-positive escalation_hours '{raw}'"}],
        )
    return sup_h, sen_h


def parse_escalation_hours_pair(raw: str | None) -> tuple[float, float] | None:
    if not raw:
        return None
    parts = [p.strip() for p in raw.split("|")]
    if len(parts) != 2:
        return None
    try:
        sup_h, sen_h = float(parts[0]), float(parts[1])
        return (sup_h, sen_h) if sup_h > 0 and sen_h > 0 else None
    except Exception:
        return None


def sanitize_untrusted_answers(
    answers: dict[str, Any] | None,
    *,
    source: SecuritySource = "CONFIRMATION_DRAFT",
) -> tuple[dict[str, Any] | None, list[InputSecurityAssessment]]:
    """Screen string values in dynamic policy answers through Extension 02 guard."""
    if answers is None:
        return None, []
    sanitized: dict[str, Any] = {}
    assessments: list[InputSecurityAssessment] = []
    for k, v in answers.items():
        if isinstance(v, str):
            sec = inspect_untrusted_input(v, source=source)
            if sec.adversarial_detected:
                assessments.append(sec)
                sanitized[k] = sec.sanitized_text.strip() if sec.preserved_genuine_content else ""
            else:
                sanitized[k] = v
        else:
            sanitized[k] = v
    return sanitized, assessments


def validate_dynamic_answers(
    *,
    required_field_ids: list[str],
    field_defs: dict[str, PolicyFieldDefinition],
    answers: dict[str, Any] | None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Validate provided answers strictly against active field_defs for required_field_ids.

    Returns `(clean_answers_dict, missing_or_invalid_items)`.
    """
    raw_answers = dict(answers) if isinstance(answers, dict) else {}
    issues: list[dict[str, Any]] = []

    for fid in required_field_ids:
        fdef = field_defs.get(fid)
        if fdef is None:
            issues.append(
                {
                    "field_id": fid,
                    "prompt": fid.replace("_", " ").title(),
                    "field_type": "text",
                    "constraint_spec": None,
                    "reason": "missing",
                }
            )
            continue

        if fid not in raw_answers or raw_answers[fid] is None:
            issues.append(
                {
                    "field_id": fid,
                    "prompt": fdef.prompt,
                    "field_type": fdef.field_type,
                    "constraint_spec": fdef.constraint_spec,
                    "reason": "missing",
                }
            )
            continue

        val = raw_answers[fid]
        valid = False
        reason = "invalid"

        if fdef.field_type == "text":
            if isinstance(val, str) and val.strip():
                raw_answers[fid] = val.strip()
                valid = True
            else:
                reason = "missing" if (isinstance(val, str) and not val.strip()) else "invalid_text"
        elif fdef.field_type == "integer":
            if isinstance(val, int) and not isinstance(val, bool):
                if fdef.constraint_spec:
                    m = _RANGE_RE.match(fdef.constraint_spec)
                    if m:
                        low, high = int(m.group(1)), int(m.group(2))
                        valid = low <= val <= high
                        if not valid:
                            reason = f"out_of_range:{low}..{high}"
                    else:
                        valid = True
                else:
                    valid = True
            else:
                reason = "invalid_integer"
        elif fdef.field_type == "boolean":
            valid = isinstance(val, bool)
            if not valid:
                reason = "invalid_boolean"
        elif fdef.field_type == "enum":
            choices = [c.strip() for c in (fdef.constraint_spec or "").split("|") if c.strip()]
            valid = isinstance(val, str) and val in choices
            if not valid:
                reason = "invalid_choice"

        if not valid:
            issues.append(
                {
                    "field_id": fid,
                    "prompt": fdef.prompt,
                    "field_type": fdef.field_type,
                    "constraint_spec": fdef.constraint_spec,
                    "reason": reason,
                }
            )

    return raw_answers, issues


def _serialize_version(row: PolicyVersion) -> PolicyVersionOut:
    try:
        snap = json.loads(row.snapshot_json or "{}")
    except Exception:
        snap = {}
    return PolicyVersionOut(
        version_id=row.version_id,
        version_number=int(row.version_number),
        version_label=row.version_label,
        description=row.description,
        source_type=row.source_type,
        status=row.status,
        is_active=bool(row.is_active),
        snapshot_hash=row.snapshot_hash,
        re_evaluated_count=int(row.re_evaluated_count or 0),
        activated_by=row.activated_by,
        activated_at=row.activated_at,
        created_at=row.created_at,
        categories_count=len(snap.get("categories") or []),
        departments_count=len(snap.get("departments") or []),
        fields_count=len(snap.get("fields") or []),
        local_rules_count=len(snap.get("local_rules") or []),
    )


def ensure_baseline_policy_version(db: Session) -> PolicyVersion:
    """Seed V1 baseline PolicyVersion idempotently from current DB master tables when none exists."""
    active = db.scalar(
        select(PolicyVersion)
        .where(PolicyVersion.is_active.is_(True))
        .order_by(PolicyVersion.version_number.desc())
    )
    if active is not None:
        return active

    any_existing = db.scalar(select(PolicyVersion).order_by(PolicyVersion.version_number.desc()))
    if any_existing is not None:
        any_existing.is_active = True
        any_existing.status = "ACTIVE"
        db.flush()
        return any_existing

    depts = [
        {
            "department_id": d.department_id,
            "department_name": d.department_name,
            "service_scope": d.service_scope,
            "jurisdiction_type": d.jurisdiction_type,
            "jurisdiction_mapping": d.jurisdiction_mapping,
            "contact_email_demo": d.contact_email_demo,
            "contact_channel": d.contact_channel,
            "mock_webhook_id": d.mock_webhook_id,
            "is_real_contact": bool(d.is_real_contact),
            "notes": d.notes,
        }
        for d in db.scalars(select(Department).order_by(Department.department_id.asc())).all()
    ]
    cats = [
        {
            "category_id": c.category_id,
            "category": c.category,
            "subcategory": c.subcategory,
            "responsible_department_id": c.responsible_department_id,
            "responsible_department": c.responsible_department,
            "default_assignee": c.default_assignee,
            "sla_days": int(c.sla_days),
            "sensitive": bool(c.sensitive),
            "identity_hiding": bool(c.identity_hiding),
            "default_priority": c.default_priority,
            "auto_resolution_allowed": bool(c.auto_resolution_allowed),
            "policy_note": c.policy_note,
            "required_fields": c.required_fields,
            "evidence_mode": c.evidence_mode,
            "escalation_hours": c.escalation_hours,
        }
        for c in db.scalars(select(CategoryMaster).order_by(CategoryMaster.category_id.asc())).all()
    ]
    fields = [
        {
            "field_id": f.field_id,
            "prompt": f.prompt,
            "field_type": f.field_type,
            "constraint_spec": f.constraint_spec,
            "display_order": int(f.display_order),
        }
        for f in db.scalars(select(PolicyFieldDefinition).order_by(PolicyFieldDefinition.display_order.asc())).all()
    ]
    rules = [
        {
            "category_id": r.category_id,
            "taluka": r.taluka,
            "department_id": r.department_id,
            "sla_days": int(r.sla_days),
            "require_review": bool(r.require_review),
        }
        for r in db.scalars(select(PolicyLocalRule)).all()
    ]
    snap = {
        "departments": depts,
        "categories": cats,
        "fields": fields,
        "local_rules": rules,
    }
    now = datetime.now(timezone.utc)
    baseline = PolicyVersion(
        version_id=str(uuid4()),
        version_number=1,
        version_label="V1",
        description="Baseline official policy master and department configuration.",
        source_type="BASELINE",
        status="ACTIVE",
        is_active=True,
        snapshot_hash=_canonical_snapshot_hash(snap),
        snapshot_json=json.dumps(snap),
        re_evaluated_count=0,
        activated_by="system_baseline",
        activated_at=now,
        created_at=now,
    )
    db.add(baseline)
    db.commit()
    db.refresh(baseline)
    return baseline


def get_active_policy_schema(db: Session) -> ActivePolicySchemaOut:
    """Return active policy version, departments, categories, dynamic fields, and local rules."""
    active_ver = ensure_baseline_policy_version(db)
    depts = list(db.scalars(select(Department).order_by(Department.department_id.asc())).all())
    cats = list(db.scalars(select(CategoryMaster).order_by(CategoryMaster.category_id.asc())).all())
    fields = list(
        db.scalars(
            select(PolicyFieldDefinition).order_by(
                PolicyFieldDefinition.display_order.asc(), PolicyFieldDefinition.field_id.asc()
            )
        ).all()
    )
    rules = list(
        db.scalars(
            select(PolicyLocalRule).order_by(PolicyLocalRule.category_id.asc(), PolicyLocalRule.taluka.asc())
        ).all()
    )
    return ActivePolicySchemaOut(
        version_number=int(active_ver.version_number),
        version_label=active_ver.version_label,
        description=active_ver.description,
        activated_at=active_ver.activated_at,
        departments=[
            PolicyDepartmentOut(
                department_id=d.department_id,
                department_name=d.department_name,
                service_scope=d.service_scope,
                jurisdiction_type=d.jurisdiction_type,
                jurisdiction_mapping=d.jurisdiction_mapping,
                contact_channel=d.contact_channel,
                mock_webhook_id=d.mock_webhook_id,
            )
            for d in depts
        ],
        categories=[
            PolicyCategorySchemaOut(
                category_id=c.category_id,
                category=c.category,
                subcategory=c.subcategory,
                responsible_department_id=c.responsible_department_id,
                responsible_department=c.responsible_department,
                default_assignee=c.default_assignee,
                sla_days=int(c.sla_days),
                sensitive=bool(c.sensitive),
                identity_hiding=bool(c.identity_hiding),
                default_priority=c.default_priority,
                auto_resolution_allowed=bool(c.auto_resolution_allowed),
                policy_note=c.policy_note,
                required_fields=[f.strip() for f in (c.required_fields or "").split("|") if f.strip()],
                evidence_mode=c.evidence_mode,
                escalation_hours=c.escalation_hours,
            )
            for c in cats
        ],
        fields=[PolicyFieldDefinitionOut.model_validate(f) for f in fields],
        local_rules=[PolicyLocalRuleOut.model_validate(r) for r in rules],
    )


def evaluate_effective_category_policy(
    db: Session,
    *,
    category_id: str | None,
    taluka: str | None = None,
    confidence: float = 1.0,
    answers: dict[str, Any] | None = None,
    app_settings: Settings = settings,
) -> tuple[EffectivePolicyResolution, list[dict[str, Any]]]:
    """Evaluate active category master + exact (category_id, taluka) local rule + dynamic fields."""
    active_ver = ensure_baseline_policy_version(db)
    category = db.get(CategoryMaster, category_id) if category_id else None
    if category is None:
        return (
            EffectivePolicyResolution(
                policy_version_number=int(active_ver.version_number),
                policy_version_label=active_ver.version_label,
                decision="HUMAN_REVIEW",
                reason_codes=["CATEGORY_UNRESOLVED"],
                sensitive=False,
                identity_hiding=False,
                auto_close_blocked=True,
                human_review_required=True,
                responsible_department_id=None,
                responsible_department_name=None,
                default_assignee=None,
                sla_days=None,
                required_fields=[],
                evidence_mode=None,
                escalation_hours=DEFAULT_ESCALATION_HOURS,
                local_rule_matched=False,
                explanation="Category could not be resolved from Category Master; mandatory human review required.",
            ),
            [],
        )

    eff_dept_id = category.responsible_department_id
    eff_dept_name = category.responsible_department
    eff_assignee = category.default_assignee
    eff_sla_days = int(category.sla_days)
    local_review = False
    local_matched = False

    cleaned_taluka = (taluka or "").strip()
    if cleaned_taluka:
        rules = list(
            db.scalars(select(PolicyLocalRule).where(PolicyLocalRule.category_id == category.category_id)).all()
        )
        matched_rule = next(
            (r for r in rules if r.taluka.strip().lower() == cleaned_taluka.lower()),
            None,
        )
        if matched_rule is not None:
            local_matched = True
            eff_dept_id = matched_rule.department_id
            eff_sla_days = int(matched_rule.sla_days)
            local_review = bool(matched_rule.require_review)
            dept_obj = db.get(Department, eff_dept_id)
            if dept_obj is not None:
                eff_dept_name = dept_obj.department_name
                eff_assignee = f"{dept_obj.department_name} - Duty Officer (Demo)"

    req_fields = [f.strip() for f in (category.required_fields or "").split("|") if f.strip()]
    field_defs = {
        f.field_id: f
        for f in db.scalars(select(PolicyFieldDefinition)).all()
    }
    _clean_ans, missing_items = validate_dynamic_answers(
        required_field_ids=req_fields,
        field_defs=field_defs,
        answers=answers,
    )

    reason_codes: list[str] = []
    human_review = False
    auto_close_blocked = False
    if category.sensitive or not category.auto_resolution_allowed:
        reason_codes.append("SENSITIVE_CASE")
        human_review = True
        auto_close_blocked = True
    if category.identity_hiding:
        reason_codes.append("IDENTITY_HIDING_ENABLED")
        human_review = True
    if local_review:
        reason_codes.append("LOCAL_RULE_REVIEW_REQUIRED")
        human_review = True
    if confidence < app_settings.confidence_threshold:
        reason_codes.append("LOW_CONFIDENCE")
        human_review = True

    decision = "HUMAN_REVIEW" if human_review else "AUTO_ELIGIBLE"
    if not reason_codes:
        reason_codes = ["POLICY_CHECKS_PASSED"]

    return (
        EffectivePolicyResolution(
            policy_version_number=int(active_ver.version_number),
            policy_version_label=active_ver.version_label,
            decision=decision,
            reason_codes=reason_codes,
            sensitive=bool(category.sensitive),
            identity_hiding=bool(category.identity_hiding),
            auto_close_blocked=auto_close_blocked,
            human_review_required=human_review,
            responsible_department_id=eff_dept_id,
            responsible_department_name=eff_dept_name,
            default_assignee=eff_assignee,
            sla_days=eff_sla_days,
            required_fields=req_fields,
            evidence_mode=category.evidence_mode,
            escalation_hours=category.escalation_hours or DEFAULT_ESCALATION_HOURS,
            local_rule_matched=local_matched,
            explanation=(
                f"Policy {active_ver.version_label} resolved {category.category_id}"
                + (f" ({cleaned_taluka} local override)" if local_matched else "")
                + f" -> dept={eff_dept_id}, sla_days={eff_sla_days}, rules={','.join(reason_codes)}."
            ),
        ),
        missing_items,
    )


def _record_rejected_audit(
    db: Session,
    *,
    actor: ActorContext,
    target_label: str,
    error_code: str,
    message: str,
) -> None:
    try:
        db.rollback()
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="POLICY_UPDATE_REJECTED",
            entity_type="policy_version",
            entity_id=target_label,
            reasoning_summary=message[:400],
            policy_rule=error_code,
            input_ref=target_label,
            output_ref="REJECTED",
            result="BLOCKED",
        )
        db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass


def _activate_validated_bundle(
    db: Session,
    *,
    bundle: dict[str, Any],
    version_label: str | None,
    description: str,
    source_type: str,
    actor: ActorContext,
    idempotency_key: str | None = None,
    expected_base_version: int | None = None,
    app_settings: Settings = settings,
) -> PolicyActivationResultOut:
    """Atomically activate a pre-validated policy bundle and re-evaluate open grievances."""
    if actor.actor_type != "SUPERVISOR" or actor.department_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DISTRICT_ADMIN_REQUIRED: Only District Administrators may update live policies.",
        )

    active_ver = ensure_baseline_policy_version(db)
    snapshot_hash = bundle["snapshot_hash"]

    if idempotency_key:
        prior_by_key = db.scalar(
            select(PolicyVersion).where(PolicyVersion.idempotency_key == idempotency_key)
        )
        if prior_by_key is not None:
            if prior_by_key.snapshot_hash != snapshot_hash:
                raise PolicyValidationException(
                    status_code=status.HTTP_409_CONFLICT,
                    error_code="IDEMPOTENCY_KEY_CONFLICT",
                    message="Idempotency-Key was already used for a different policy payload.",
                )
            return PolicyActivationResultOut(
                activated=True,
                idempotent_replay=True,
                version=_serialize_version(prior_by_key),
                re_evaluated_count=0,
                updated_grievance_refs=[],
                message=f"Duplicate update ignored safely; policy {prior_by_key.version_label} remains active.",
            )

    if snapshot_hash == active_ver.snapshot_hash and (
        not version_label or version_label.upper() == active_ver.version_label.upper()
    ):
        return PolicyActivationResultOut(
            activated=True,
            idempotent_replay=True,
            version=_serialize_version(active_ver),
            re_evaluated_count=0,
            updated_grievance_refs=[],
            message=f"Identical policy {active_ver.version_label} already active; no duplicate processing executed.",
        )

    if expected_base_version is not None and int(active_ver.version_number) != expected_base_version:
        raise PolicyValidationException(
            status_code=status.HTTP_409_CONFLICT,
            error_code="POLICY_BASE_VERSION_MISMATCH",
            message=f"Expected active policy version V{expected_base_version}, current is V{active_ver.version_number}.",
        )

    next_num = int(active_ver.version_number) + 1
    resolved_label = (version_label or f"V{next_num}").strip()
    m_ver = _VERSION_NUM_RE.match(resolved_label)
    if m_ver is not None:
        requested_num = int(m_ver.group(1))
        existing_same_label = db.scalar(
            select(PolicyVersion).where(PolicyVersion.version_number == requested_num)
        )
        if existing_same_label is not None:
            if existing_same_label.snapshot_hash == snapshot_hash:
                return PolicyActivationResultOut(
                    activated=True,
                    idempotent_replay=True,
                    version=_serialize_version(existing_same_label),
                    re_evaluated_count=0,
                    updated_grievance_refs=[],
                    message=f"Policy {existing_same_label.version_label} was already applied; duplicate update skipped safely.",
                )
            raise PolicyValidationException(
                status_code=status.HTTP_409_CONFLICT,
                error_code="POLICY_VERSION_CONFLICT",
                message=f"Policy {resolved_label} already exists with a different snapshot; current active is {active_ver.version_label}.",
            )
        if requested_num != next_num:
            raise PolicyValidationException(
                status_code=status.HTTP_409_CONFLICT,
                error_code="POLICY_SEQUENCE_ERROR",
                message=(
                    f"Sequential activation required: expected V{next_num} after {active_ver.version_label}, "
                    f"got {resolved_label}."
                ),
            )
        resolved_label = f"V{next_num}"

    if db.scalar(select(PolicyVersion).where(PolicyVersion.version_label == resolved_label)) is not None:
        raise PolicyValidationException(
            status_code=status.HTTP_409_CONFLICT,
            error_code="DUPLICATE_VERSION_LABEL",
            message=f"Policy version label '{resolved_label}' already exists.",
        )

    now = datetime.now(timezone.utc)
    try:
        # 1. Upsert Departments (retain any historical departments untouched)
        for d in bundle["departments"]:
            db.merge(Department(**d))
        db.flush()

        # 2. Upsert CategoryMaster entries with dynamic required_fields, evidence_mode, escalation_hours
        for c in bundle["categories"]:
            db.merge(CategoryMaster(**c))
        db.flush()

        # 3. Replace active dynamic fields
        db.execute(delete(PolicyFieldDefinition))
        for f in bundle["fields"]:
            db.add(
                PolicyFieldDefinition(
                    field_id=f["field_id"],
                    prompt=f["prompt"],
                    field_type=f["field_type"],
                    constraint_spec=f.get("constraint_spec"),
                    display_order=int(f.get("display_order", 0)),
                    active_version_number=next_num,
                )
            )
        db.flush()

        # 4. Replace active local (category_id, taluka) overrides
        db.execute(delete(PolicyLocalRule))
        for r in bundle["local_rules"]:
            db.add(
                PolicyLocalRule(
                    id=str(uuid4()),
                    category_id=r["category_id"],
                    taluka=r["taluka"],
                    department_id=r["department_id"],
                    sla_days=int(r["sla_days"]),
                    require_review=bool(r["require_review"]),
                )
            )
        db.flush()

        # 5. Record version history entry
        active_ver.is_active = False
        active_ver.status = "SUPERSEDED"
        serializable_snap = {
            "departments": bundle["departments"],
            "categories": bundle["categories"],
            "fields": bundle["fields"],
            "local_rules": bundle["local_rules"],
        }
        new_ver = PolicyVersion(
            version_id=str(uuid4()),
            version_number=next_num,
            version_label=resolved_label,
            description=description.strip(),
            source_type=source_type,
            status="ACTIVE",
            is_active=True,
            snapshot_hash=snapshot_hash,
            idempotency_key=idempotency_key,
            snapshot_json=json.dumps(serializable_snap),
            re_evaluated_count=0,
            activated_by=actor.actor_id,
            activated_at=now,
            created_at=now,
        )
        db.add(new_ver)
        db.flush()

        # 6. Re-evaluate open grievances strictly preserving ID, reference, history, and submission date
        open_grievances = list(
            db.scalars(
                select(Grievance)
                .where(Grievance.status.notin_(list(_COMPLETED_GRIEVANCE_STATUSES)))
                .order_by(Grievance.created_at.asc())
            ).all()
        )
        updated_refs: list[str] = []
        for grv in open_grievances:
            try:
                existing_answers = json.loads(grv.answers_json or "{}")
                if not isinstance(existing_answers, dict):
                    existing_answers = {}
            except Exception:
                existing_answers = {}

            eff, missing_items = evaluate_effective_category_policy(
                db,
                category_id=grv.category_id,
                taluka=grv.broad_location_taluka,
                confidence=float(grv.confidence),
                answers=existing_answers,
                app_settings=app_settings,
            )

            # Append prior policy snapshot to per-grievance policy_history_json
            try:
                history_list = json.loads(grv.policy_history_json or "[]")
                if not isinstance(history_list, list):
                    history_list = []
            except Exception:
                history_list = []

            history_list.append(
                {
                    "policy_version_number": int(grv.policy_version_number or 1),
                    "department_id": grv.department_id,
                    "assignee_id": grv.assignee_id,
                    "due_at": grv.due_at.isoformat() if grv.due_at else None,
                    "policy_decision": grv.policy_decision,
                    "evidence_mode": grv.evidence_mode,
                    "escalation_hours": grv.escalation_hours,
                    "replaced_at": now.isoformat(),
                    "replaced_by_version": resolved_label,
                }
            )

            old_dept = grv.department_id
            old_status = grv.status
            created_utc = (
                grv.created_at.replace(tzinfo=timezone.utc)
                if grv.created_at.tzinfo is None
                else grv.created_at.astimezone(timezone.utc)
            )
            new_due = created_utc + timedelta(days=eff.sla_days) if eff.sla_days else grv.due_at

            if grv.original_due_at is None and grv.due_at is not None:
                grv.original_due_at = grv.due_at

            grv.department_id = eff.responsible_department_id or grv.department_id
            if eff.default_assignee:
                grv.assignee_id = eff.default_assignee
            grv.due_at = new_due
            grv.policy_version_number = next_num
            grv.policy_history_json = json.dumps(history_list)
            grv.missing_required_fields_json = json.dumps(missing_items)
            grv.evidence_mode = eff.evidence_mode
            grv.escalation_hours = eff.escalation_hours

            # Never weaken existing protections; add HUMAN_REVIEW if newly required
            if eff.sensitive:
                grv.sensitive = True
            if eff.identity_hiding:
                grv.identity_hiding = True
            if (eff.human_review_required or grv.sensitive or grv.identity_hiding) and grv.status != "HUMAN_REVIEW":
                existing_rev = db.scalar(
                    select(HumanReview).where(
                        HumanReview.grievance_id == grv.grievance_id,
                        HumanReview.decision.in_(["PENDING", "APPROVED", "REASSIGNED"]),
                    )
                )
                if existing_rev is None or (eff.local_rule_matched and "LOCAL_RULE_REVIEW_REQUIRED" in eff.reason_codes):
                    grv.status = "HUMAN_REVIEW"
                    grv.policy_decision = "HUMAN_REVIEW"
                    pending_hr = db.scalar(
                        select(HumanReview).where(
                            HumanReview.grievance_id == grv.grievance_id,
                            HumanReview.decision == "PENDING",
                        )
                    )
                    if pending_hr is None:
                        db.add(
                            HumanReview(
                                grievance_id=grv.grievance_id,
                                reason_codes_json=json.dumps(eff.reason_codes),
                                decision="PENDING",
                                created_at=now,
                            )
                        )

            grv.version = int(grv.version) + 1
            missing_prompts = [m["prompt"] for m in missing_items]
            note_parts = [
                f"Live policy {resolved_label} activated",
                f"department={grv.department_id} (was {old_dept or 'none'})",
                f"deadline recalculated from original submission date to {new_due.date().isoformat() if new_due else 'unset'}",
            ]
            if missing_prompts:
                note_parts.append(f"newly required info requested: {', '.join(missing_prompts)}")

            db.add(
                StatusHistory(
                    grievance_id=grv.grievance_id,
                    from_status=old_status,
                    to_status=grv.status,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    note="; ".join(note_parts) + ".",
                    created_at=now,
                )
            )

            if old_dept != grv.department_id and grv.department_id:
                dept_row = db.get(Department, grv.department_id)
                emit_department_assignment_notification(db, grievance=grv, department=dept_row)

            if missing_items:
                prompts_text = "; ".join(m["prompt"] for m in missing_items)
                send_mock_notification(
                    db,
                    grievance=grv,
                    event_type="CLARIFICATION_REQUESTED",
                    recipient_role="CITIZEN",
                    channel="SIMULATED_PORTAL_SINK",
                    message=(
                        f"Policy {resolved_label} update on {grv.public_reference}: please provide only newly required info: {prompts_text}."
                    ),
                )

            updated_refs.append(grv.public_reference)

        new_ver.re_evaluated_count = len(updated_refs)
        write_audit_event(
            db,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action="POLICY_VERSION_ACTIVATED",
            entity_type="policy_version",
            entity_id=new_ver.version_label,
            reasoning_summary=(
                f"Activated policy {resolved_label} ({len(bundle['categories'])} categories, "
                f"{len(bundle['fields'])} fields, {len(bundle['local_rules'])} local rules); "
                f"re-evaluated {len(updated_refs)} open grievance(s)."
            ),
            policy_rule=f"EXTENSION_01_POLICY_{resolved_label}",
            input_ref=active_ver.version_label,
            output_ref=resolved_label,
            result="SUCCESS",
        )
        db.commit()
        db.refresh(new_ver)
    except Exception:
        db.rollback()
        raise

    invalidate_master_cache(db)
    return PolicyActivationResultOut(
        activated=True,
        idempotent_replay=False,
        version=_serialize_version(new_ver),
        re_evaluated_count=len(updated_refs),
        updated_grievance_refs=updated_refs,
        message=f"Policy {resolved_label} activated cleanly; {len(updated_refs)} open grievance(s) updated.",
    )


def activate_supplied_dataset_version(
    db: Session,
    *,
    version_name: str,
    actor: ActorContext,
    invalid_scenario: str | None = None,
    description: str | None = None,
    idempotency_key: str | None = None,
    dataset_root: Path = DEFAULT_POLICY_UPDATES_DIR,
    app_settings: Settings = settings,
) -> PolicyActivationResultOut:
    """Load supplied CSV files dynamically from HackFusion_Policy_Updates/{version_name} and activate."""
    if actor.actor_type != "SUPERVISOR" or actor.department_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DISTRICT_ADMIN_REQUIRED: Only District Administrators may activate policy datasets.",
        )

    vdir = dataset_root / version_name
    if not vdir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Policy dataset folder '{version_name}' not found.")

    dept_csv = (vdir / "department_directory.csv").read_text(encoding="utf-8-sig")
    fields_csv = (vdir / "fields.csv").read_text(encoding="utf-8-sig")
    rules_csv = (vdir / "local_rules.csv").read_text(encoding="utf-8-sig")

    if invalid_scenario:
        bad_path = (dataset_root / "invalid_V3" / invalid_scenario).resolve()
        invalid_dir = (dataset_root / "invalid_V3").resolve()
        if not bad_path.is_file() or bad_path.parent != invalid_dir:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Invalid scenario '{invalid_scenario}' not found.")
        cat_csv = bad_path.read_text(encoding="utf-8-sig")
    else:
        cat_csv = (vdir / "grievance_category_master.csv").read_text(encoding="utf-8-sig")

    try:
        bundle = parse_and_validate_csv_bundle(
            department_csv=dept_csv,
            category_csv=cat_csv,
            fields_csv=fields_csv,
            local_rules_csv=rules_csv,
        )
    except PolicyValidationException as exc:
        _record_rejected_audit(
            db,
            actor=actor,
            target_label=f"{version_name}:{invalid_scenario or 'valid'}",
            error_code=exc.error_code,
            message=str(exc.detail.get("message") if isinstance(exc.detail, dict) else exc.detail),
        )
        raise

    return _activate_validated_bundle(
        db,
        bundle=bundle,
        version_label=version_name,
        description=description or f"Official HackFusion {version_name} policy & schema snapshot.",
        source_type="DATASET",
        actor=actor,
        idempotency_key=idempotency_key,
        app_settings=app_settings,
    )


def activate_csv_strings_bundle(
    db: Session,
    *,
    version_label: str,
    description: str,
    department_csv: str,
    category_csv: str,
    fields_csv: str,
    local_rules_csv: str,
    actor: ActorContext,
    idempotency_key: str | None = None,
    app_settings: Settings = settings,
) -> PolicyActivationResultOut:
    try:
        bundle = parse_and_validate_csv_bundle(
            department_csv=department_csv,
            category_csv=category_csv,
            fields_csv=fields_csv,
            local_rules_csv=local_rules_csv,
        )
    except PolicyValidationException as exc:
        _record_rejected_audit(
            db,
            actor=actor,
            target_label=version_label,
            error_code=exc.error_code,
            message=str(exc.detail.get("message") if isinstance(exc.detail, dict) else exc.detail),
        )
        raise

    return _activate_validated_bundle(
        db,
        bundle=bundle,
        version_label=version_label,
        description=description,
        source_type="CSV_UPLOAD",
        actor=actor,
        idempotency_key=idempotency_key,
        app_settings=app_settings,
    )


def apply_manual_policy_update(
    db: Session,
    *,
    payload: ManualPolicyUpdateRequest,
    actor: ActorContext,
    idempotency_key: str | None = None,
    app_settings: Settings = settings,
) -> PolicyActivationResultOut:
    """Validate and apply an administrator UI policy/schema edit transactionally."""
    if actor.actor_type != "SUPERVISOR" or actor.department_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DISTRICT_ADMIN_REQUIRED: Only District Administrators may modify live policies.",
        )

    ensure_baseline_policy_version(db)
    depts = [
        {
            "department_id": d.department_id,
            "department_name": d.department_name,
            "service_scope": d.service_scope,
            "jurisdiction_type": d.jurisdiction_type,
            "jurisdiction_mapping": d.jurisdiction_mapping,
            "contact_email_demo": d.contact_email_demo,
            "contact_channel": d.contact_channel,
            "mock_webhook_id": d.mock_webhook_id,
            "is_real_contact": bool(d.is_real_contact),
            "notes": d.notes,
        }
        for d in db.scalars(select(Department).order_by(Department.department_id.asc())).all()
    ]
    dept_map = {d["department_id"]: d for d in depts}

    # Merge field updates with existing definitions (preserving existing unless updated)
    field_map: dict[str, dict[str, Any]] = {
        f.field_id: {
            "field_id": f.field_id,
            "prompt": f.prompt,
            "field_type": f.field_type,
            "constraint_spec": f.constraint_spec,
            "display_order": int(f.display_order),
        }
        for f in db.scalars(select(PolicyFieldDefinition).order_by(PolicyFieldDefinition.display_order.asc())).all()
    }
    for idx_u, fu in enumerate(payload.field_updates):
        fid = fu.field_id.strip()
        if fu.field_type == "integer" and fu.constraint_spec:
            m = _RANGE_RE.match(fu.constraint_spec)
            if not m or int(m.group(1)) > int(m.group(2)):
                raise PolicyValidationException(
                    error_code="INVALID_FIELD_CONSTRAINT",
                    message=f"Field '{fid}' has invalid integer constraint '{fu.constraint_spec}'.",
                    errors=[{"file_name": "manual_fields", "row_number": idx_u + 1, "identifier": fid, "field": "constraint_spec", "message": "Invalid integer range"}],
                )
        if fu.field_type == "enum":
            choices = [c.strip() for c in (fu.constraint_spec or "").split("|") if c.strip()]
            if not choices:
                raise PolicyValidationException(
                    error_code="INVALID_ENUM_CHOICES",
                    message=f"Enum field '{fid}' requires choices separated by '|'.",
                    errors=[{"file_name": "manual_fields", "row_number": idx_u + 1, "identifier": fid, "field": "constraint_spec", "message": "Missing enum choices"}],
                )
        field_map[fid] = {
            "field_id": fid,
            "prompt": fu.prompt.strip(),
            "field_type": fu.field_type,
            "constraint_spec": fu.constraint_spec.strip() if fu.constraint_spec else None,
            "display_order": field_map[fid]["display_order"] if fid in field_map else len(field_map),
        }

    cat_map: dict[str, dict[str, Any]] = {
        c.category_id: {
            "category_id": c.category_id,
            "category": c.category,
            "subcategory": c.subcategory,
            "responsible_department_id": c.responsible_department_id,
            "responsible_department": c.responsible_department,
            "default_assignee": c.default_assignee,
            "sla_days": int(c.sla_days),
            "sensitive": bool(c.sensitive),
            "identity_hiding": bool(c.identity_hiding),
            "default_priority": c.default_priority,
            "auto_resolution_allowed": bool(c.auto_resolution_allowed),
            "policy_note": c.policy_note,
            "required_fields": c.required_fields,
            "evidence_mode": c.evidence_mode,
            "escalation_hours": c.escalation_hours,
        }
        for c in db.scalars(select(CategoryMaster).order_by(CategoryMaster.category_id.asc())).all()
    }

    for idx_c, cu in enumerate(payload.category_updates, start=1):
        cid = cu.category_id.strip()
        if cu.responsible_department_id not in dept_map:
            raise PolicyValidationException(
                error_code="UNKNOWN_DEPARTMENT",
                message=f"Category '{cid}' references unknown department '{cu.responsible_department_id}'.",
                errors=[{"file_name": "manual_categories", "row_number": idx_c, "identifier": cid, "field": "responsible_department_id", "message": f"Unknown department '{cu.responsible_department_id}'"}],
            )
        for req_fid in cu.required_fields:
            if req_fid not in field_map:
                raise PolicyValidationException(
                    error_code="UNKNOWN_REQUIRED_FIELD",
                    message=f"Category '{cid}' references unknown required field '{req_fid}'.",
                    errors=[{"file_name": "manual_categories", "row_number": idx_c, "identifier": cid, "field": "required_fields", "message": f"Unknown field '{req_fid}'"}],
                )
        if cu.escalation_hours:
            _validate_escalation_hours(cu.escalation_hours, file_name="manual_categories", row_num=idx_c, identifier=cid)

        base = cat_map.get(cid, {})
        eff_sens = cu.sensitive if cu.sensitive is not None else bool(base.get("sensitive", False))
        eff_id_hide = cu.identity_hiding if cu.identity_hiding is not None else bool(base.get("identity_hiding", False))
        eff_auto = cu.auto_resolution_allowed if cu.auto_resolution_allowed is not None else bool(base.get("auto_resolution_allowed", True))
        if (eff_sens or eff_id_hide) and eff_auto:
            raise PolicyValidationException(
                error_code="UNSAFE_PROTECTED_AUTO_CLOSURE",
                message=f"Protected category '{cid}' cannot enable auto_resolution_allowed=True.",
                errors=[{"file_name": "manual_categories", "row_number": idx_c, "identifier": cid, "field": "auto_resolution_allowed", "message": "Unsafe auto-closure on protected category"}],
            )

        dept_info = dept_map[cu.responsible_department_id]
        cat_map[cid] = {
            "category_id": cid,
            "category": cu.category or base.get("category") or cid,
            "subcategory": cu.subcategory or base.get("subcategory") or cid,
            "responsible_department_id": dept_info["department_id"],
            "responsible_department": dept_info["department_name"],
            "default_assignee": f"{dept_info['department_name']} - Duty Officer (Demo)",
            "sla_days": int(cu.sla_days),
            "sensitive": eff_sens,
            "identity_hiding": eff_id_hide,
            "default_priority": (cu.default_priority or base.get("default_priority") or "MEDIUM").upper(),
            "auto_resolution_allowed": eff_auto,
            "policy_note": cu.policy_note if cu.policy_note is not None else (base.get("policy_note") or "Updated via live admin console."),
            "required_fields": "|".join(f.strip() for f in cu.required_fields if f.strip()) or None,
            "evidence_mode": cu.evidence_mode if cu.evidence_mode is not None else base.get("evidence_mode"),
            "escalation_hours": cu.escalation_hours if cu.escalation_hours is not None else base.get("escalation_hours"),
        }

    if payload.local_rule_updates is not None:
        rules_list = []
        seen_pairs: set[tuple[str, str]] = set()
        for idx_r, ru in enumerate(payload.local_rule_updates, start=1):
            if ru.category_id not in cat_map:
                raise PolicyValidationException(
                    error_code="UNKNOWN_LOCAL_RULE_CATEGORY",
                    message=f"Local rule row {idx_r}: unknown category '{ru.category_id}'.",
                    errors=[{"file_name": "manual_local_rules", "row_number": idx_r, "identifier": ru.category_id, "field": "category_id", "message": "Unknown category"}],
                )
            if ru.department_id not in dept_map:
                raise PolicyValidationException(
                    error_code="UNKNOWN_LOCAL_RULE_DEPARTMENT",
                    message=f"Local rule row {idx_r}: unknown department '{ru.department_id}'.",
                    errors=[{"file_name": "manual_local_rules", "row_number": idx_r, "identifier": ru.department_id, "field": "department_id", "message": "Unknown department"}],
                )
            pk = (ru.category_id, ru.taluka.strip().lower())
            if pk in seen_pairs:
                raise PolicyValidationException(
                    error_code="DUPLICATE_LOCAL_RULE",
                    message=f"Duplicate local rule for ({ru.category_id}, {ru.taluka}).",
                    errors=[{"file_name": "manual_local_rules", "row_number": idx_r, "identifier": f"{ru.category_id}:{ru.taluka}", "field": "category_id,taluka", "message": "Duplicate rule"}],
                )
            seen_pairs.add(pk)
            rules_list.append(
                {
                    "category_id": ru.category_id,
                    "taluka": ru.taluka.strip(),
                    "department_id": ru.department_id,
                    "sla_days": int(ru.sla_days),
                    "require_review": bool(ru.require_review),
                }
            )
    else:
        rules_list = [
            {
                "category_id": r.category_id,
                "taluka": r.taluka,
                "department_id": r.department_id,
                "sla_days": int(r.sla_days),
                "require_review": bool(r.require_review),
            }
            for r in db.scalars(select(PolicyLocalRule)).all()
        ]

    bundle = {
        "departments": sorted(depts, key=lambda x: x["department_id"]),
        "categories": sorted(cat_map.values(), key=lambda x: x["category_id"]),
        "fields": sorted(field_map.values(), key=lambda x: (x["display_order"], x["field_id"])),
        "local_rules": sorted(rules_list, key=lambda x: (x["category_id"], x["taluka"].lower())),
    }
    bundle["snapshot_hash"] = _canonical_snapshot_hash(
        {k: bundle[k] for k in ("departments", "categories", "fields", "local_rules")}
    )

    return _activate_validated_bundle(
        db,
        bundle=bundle,
        version_label=payload.version_label,
        description=payload.description,
        source_type="MANUAL",
        actor=actor,
        idempotency_key=idempotency_key,
        expected_base_version=payload.expected_base_version,
        app_settings=app_settings,
    )


def list_policy_versions(db: Session) -> list[PolicyVersionOut]:
    ensure_baseline_policy_version(db)
    rows = list(db.scalars(select(PolicyVersion).order_by(PolicyVersion.version_number.desc())).all())
    return [_serialize_version(r) for r in rows]


def list_available_policy_datasets(dataset_root: Path = DEFAULT_POLICY_UPDATES_DIR) -> AvailableDatasetsOut:
    if not dataset_root.is_dir():
        return AvailableDatasetsOut(dataset_root_available=False)

    valid_versions: list[SuppliedDatasetOptionOut] = []
    for ver_name in ("V2", "V3", "V4"):
        vdir = dataset_root / ver_name
        if not vdir.is_dir():
            continue
        dept_count = max(0, len((vdir / "department_directory.csv").read_text(encoding="utf-8-sig").splitlines()) - 1) if (vdir / "department_directory.csv").is_file() else 0
        cat_count = max(0, len((vdir / "grievance_category_master.csv").read_text(encoding="utf-8-sig").splitlines()) - 1) if (vdir / "grievance_category_master.csv").is_file() else 0
        fld_count = max(0, len((vdir / "fields.csv").read_text(encoding="utf-8-sig").splitlines()) - 1) if (vdir / "fields.csv").is_file() else 0
        rule_count = max(0, len((vdir / "local_rules.csv").read_text(encoding="utf-8-sig").splitlines()) - 1) if (vdir / "local_rules.csv").is_file() else 0
        valid_versions.append(
            SuppliedDatasetOptionOut(
                version_name=ver_name,
                departments_count=dept_count,
                categories_count=cat_count,
                fields_count=fld_count,
                local_rules_count=rule_count,
                has_policy_cases=(vdir / "policy_cases.csv").is_file(),
            )
        )

    invalid_dir = dataset_root / "invalid_V3"
    invalid_files = (
        sorted(p.name for p in invalid_dir.glob("*.csv")) if invalid_dir.is_dir() else []
    )
    return AvailableDatasetsOut(
        dataset_root_available=True,
        valid_versions=valid_versions,
        invalid_v3_scenarios=invalid_files,
    )


def supplement_grievance_missing_fields(
    db: Session,
    *,
    id_or_ref: str,
    answers: dict[str, Any],
    actor: ActorContext,
    app_settings: Settings = settings,
) -> Grievance:
    """Allow an owning citizen to supply newly required missing policy fields on an open grievance."""
    if actor.actor_type != "CITIZEN" or not actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owning citizen may supplement missing details for their grievance.",
        )

    grievance = db.scalar(
        select(Grievance).where(
            (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
        )
    )
    if grievance is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    if grievance.citizen_session_id != actor.session_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Citizens may only update their own grievances.",
        )
    if grievance.status in _COMPLETED_GRIEVANCE_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot supplement missing details on terminal grievance (status={grievance.status}).",
        )

    try:
        merged_answers = json.loads(grievance.answers_json or "{}")
        if not isinstance(merged_answers, dict):
            merged_answers = {}
    except Exception:
        merged_answers = {}

    sanitized_incoming, sec_assessments = sanitize_untrusted_answers(answers, source="CONFIRMATION_DRAFT")
    for k, v in (sanitized_incoming or {}).items():
        if v is not None:
            merged_answers[str(k).strip()] = v

    eff, remaining_missing = evaluate_effective_category_policy(
        db,
        category_id=grievance.category_id,
        taluka=grievance.broad_location_taluka,
        confidence=float(grievance.confidence),
        answers=merged_answers,
        app_settings=app_settings,
    )

    if not answers:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide at least one answer for the requested missing information.",
        )

    # Check if supplied keys themselves failed type/constraint validation
    supplied_keys = {str(k).strip() for k in answers.keys()}
    invalid_supplied = [m for m in remaining_missing if m["field_id"] in supplied_keys]
    if invalid_supplied:
        first = invalid_supplied[0]
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid value for '{first['prompt']}': {first.get('reason', 'invalid')}.",
        )

    now = datetime.now(timezone.utc)
    grievance.answers_json = json.dumps(merged_answers)
    grievance.missing_required_fields_json = json.dumps(remaining_missing)
    grievance.version = int(grievance.version) + 1

    supplied_list = ", ".join(sorted(supplied_keys))
    db.add(
        StatusHistory(
            grievance_id=grievance.grievance_id,
            from_status=grievance.status,
            to_status=grievance.status,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            note=f"Citizen submitted newly required policy details ({supplied_list}) without creating a duplicate grievance.",
            created_at=now,
        )
    )
    write_audit_event(
        db,
        actor_type=actor.actor_type,
        actor_id=actor.actor_id,
        action="CITIZEN_SUPPLEMENT_POLICY_FIELDS",
        entity_type="grievance",
        entity_id=grievance.grievance_id,
        reasoning_summary=f"Citizen supplemented missing fields ({supplied_list}) under policy {eff.policy_version_label}.",
        policy_rule=f"EXTENSION_01_SUPPLEMENT_{eff.policy_version_label}",
        input_ref=grievance.public_reference,
        output_ref=f"remaining_missing={len(remaining_missing)}",
        result="SUCCESS",
    )
    for sec_ev in sec_assessments:
        record_security_audit_event(
            db,
            assessment=sec_ev,
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            entity_type="grievance",
            entity_id=grievance.grievance_id,
            agent_name="supplement_policy_security_guard",
            output_ref=grievance.public_reference,
        )
    db.commit()
    db.refresh(grievance)
    return grievance


def evaluate_policy_cases_sample(
    db: Session,
    *,
    version_name: str,
    limit: int = 25,
    reference_date: str = "2026-12-29",
    dataset_root: Path = DEFAULT_POLICY_UPDATES_DIR,
) -> list[PolicyCaseSampleOut]:
    """Evaluate sample rows from policy_cases.csv against the active DB policy cleanly."""
    cases_path = dataset_root / version_name / "policy_cases.csv"
    if not cases_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{version_name}/policy_cases.csv not found.")

    samples: list[PolicyCaseSampleOut] = []
    with cases_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for idx, row in enumerate(reader):
            if idx >= limit:
                break
            cid = (row.get("category_id") or "").strip()
            taluka = (row.get("taluka") or "").strip()
            sub_raw = (row.get("submitted_on") or reference_date).strip()
            try:
                answers = json.loads(row.get("answers_json") or "{}")
                if not isinstance(answers, dict):
                    answers = {}
            except Exception:
                answers = {}

            eff, missing_items = evaluate_effective_category_policy(
                db,
                category_id=cid,
                taluka=taluka,
                confidence=1.0,
                answers=answers,
            )
            due_str: str | None = None
            if eff.sla_days is not None:
                try:
                    sub_dt = datetime.fromisoformat(sub_raw)
                    due_str = (sub_dt + timedelta(days=eff.sla_days)).date().isoformat()
                except Exception:
                    due_str = None

            samples.append(
                PolicyCaseSampleOut(
                    test_id=(row.get("test_id") or "").strip(),
                    state=(row.get("state") or "NEW").strip(),
                    category_id=cid,
                    taluka=taluka,
                    effective_department_id=eff.responsible_department_id,
                    effective_sla_days=eff.sla_days,
                    due_date=due_str,
                    human_review_required=eff.human_review_required,
                    identity_hiding=eff.identity_hiding,
                    missing_or_invalid_fields=[m["field_id"] for m in missing_items],
                    evidence_mode=eff.evidence_mode,
                    escalation_hours=eff.escalation_hours,
                )
            )
    return samples
