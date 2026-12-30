from dataclasses import dataclass
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import CategoryMaster, PolicyLocalRule
from app.services.cache_service import get_cached_category_map


@dataclass(frozen=True)
class PolicyEvaluation:
    """Deterministic outcome from evaluating a grievance against Category Master."""

    decision: Literal["AUTO_ELIGIBLE", "HUMAN_REVIEW", "BLOCKED"]
    reason_codes: list[str]
    sensitive: bool
    identity_hiding: bool
    auto_close_blocked: bool
    human_review_required: bool
    responsible_department_id: str | None
    default_assignee: str | None
    sla_days: int | None
    explanation: str


def evaluate_category_policy(
    db: Session,
    category_id: str | None,
    confidence: float,
    *,
    taluka: str | None = None,
) -> PolicyEvaluation:
    """Evaluate policy gates deterministically using Category Master + active local taluka rules."""
    category = None
    if category_id:
        category = get_cached_category_map(db).get(category_id)
        if category is None:
            category = db.get(CategoryMaster, category_id)

    if category is None:
        return PolicyEvaluation(
            decision="HUMAN_REVIEW",
            reason_codes=["CATEGORY_UNRESOLVED"],
            sensitive=False,
            identity_hiding=False,
            auto_close_blocked=True,
            human_review_required=True,
            responsible_department_id=None,
            default_assignee=None,
            sla_days=None,
            explanation="Category could not be resolved from Category Master; mandatory human review required.",
        )

    reason_codes: list[str] = []
    human_review = False
    auto_close_blocked = False
    effective_dept = category.responsible_department_id
    effective_sla = category.sla_days

    clean_taluka = (taluka or "").strip()
    if clean_taluka and clean_taluka.lower() not in {"unspecified", "protected (identity masked)"}:
        try:
            local_rule = db.scalar(
                select(PolicyLocalRule).where(
                    PolicyLocalRule.category_id == category.category_id,
                    PolicyLocalRule.taluka == clean_taluka,
                )
            )
        except Exception:
            local_rule = None
        if local_rule is not None:
            effective_dept = local_rule.department_id
            effective_sla = int(local_rule.sla_days)
            reason_codes.append("LOCAL_TALUKA_RULE_APPLIED")
            if local_rule.require_review:
                reason_codes.append("LOCAL_RULE_REVIEW_REQUIRED")
                human_review = True

    if category.sensitive or not category.auto_resolution_allowed:
        reason_codes.append("SENSITIVE_CASE")
        human_review = True
        auto_close_blocked = True

    if category.identity_hiding:
        reason_codes.append("IDENTITY_HIDING_ENABLED")
        human_review = True

    if confidence < settings.confidence_threshold:
        reason_codes.append("LOW_CONFIDENCE")
        human_review = True

    if human_review:
        return PolicyEvaluation(
            decision="HUMAN_REVIEW",
            reason_codes=reason_codes,
            sensitive=category.sensitive,
            identity_hiding=category.identity_hiding,
            auto_close_blocked=auto_close_blocked,
            human_review_required=True,
            responsible_department_id=effective_dept,
            default_assignee=category.default_assignee,
            sla_days=effective_sla,
            explanation=(
                f"Deterministic policy gate routed {category.category_id} to human review "
                f"({', '.join(reason_codes)}). {category.policy_note}"
            ),
        )

    return PolicyEvaluation(
        decision="AUTO_ELIGIBLE",
        reason_codes=reason_codes or ["POLICY_CHECKS_PASSED"],
        sensitive=False,
        identity_hiding=False,
        auto_close_blocked=False,
        human_review_required=False,
        responsible_department_id=effective_dept,
        default_assignee=category.default_assignee,
        sla_days=effective_sla,
        explanation=(
            f"Category {category.category_id} resolved from Category Master "
            f"(department={effective_dept}, sla_days={effective_sla})."
        ),
    )


def redact_sensitive_text(identity_hiding: bool, value: str, fallback: str = "Protected (Identity Masked)") -> str:
    """Suppress identifying location/session details when identity_hiding policy applies."""
    if identity_hiding:
        return fallback
    return value
