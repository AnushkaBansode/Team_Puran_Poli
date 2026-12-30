from datetime import datetime, timezone
import re

from sqlalchemy.orm import Session

from app.core.security import ActorRole
from app.db.models import AuditEvent

_AUDIT_SECRET_RE = re.compile(
    r"(AIza[0-9A-Za-z\-_]{10,}|lsv2_[0-9A-Za-z\-_]{10,}|"
    r"Bearer\s+[A-Za-z0-9\-._~+/]+=*|"
    r"postgres(?:ql)?(?:\+psycopg)?://[^\s]+)",
    re.IGNORECASE,
)
_AUDIT_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_AUDIT_PHONE_RE = re.compile(r"(?:\+?91[\s-]?)?[6-9]\d{9}\b")
_AUDIT_AADHAAR_RE = re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b")


def _sanitize_audit_summary(summary: str) -> str:
    cleaned = _AUDIT_SECRET_RE.sub("[REDACTED_SECRET]", (summary or "").strip())
    cleaned = _AUDIT_EMAIL_RE.sub("[REDACTED_EMAIL]", cleaned)
    cleaned = _AUDIT_PHONE_RE.sub("[REDACTED_PHONE]", cleaned)
    cleaned = _AUDIT_AADHAAR_RE.sub("[REDACTED_ID]", cleaned)
    return cleaned


def write_audit_event(
    db: Session,
    *,
    actor_type: ActorRole,
    actor_id: str,
    action: str,
    entity_type: str,
    entity_id: str,
    reasoning_summary: str,
    result: str,
    agent_name: str | None = None,
    model_version: str | None = None,
    confidence: float | None = None,
    policy_rule: str | None = None,
    input_ref: str | None = None,
    output_ref: str | None = None,
) -> AuditEvent:
    """Persist a structured, inspectable audit record without exposing private reasoning or PII."""
    if actor_type == "AI_SYSTEM":
        agent_name = agent_name or "backend_policy_engine"
        model_version = model_version or "deterministic-v1"

    safe_policy_rule = policy_rule[:64] if policy_rule is not None else None
    safe_input_ref = input_ref[:128] if input_ref is not None else None
    safe_output_ref = output_ref[:128] if output_ref is not None else None

    event = AuditEvent(
        actor_type=actor_type,
        actor_id=actor_id,
        agent_name=agent_name,
        model_version=model_version,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        confidence=confidence,
        reasoning_summary=_sanitize_audit_summary(reasoning_summary),
        policy_rule=safe_policy_rule,
        input_ref=safe_input_ref,
        output_ref=safe_output_ref,
        result=result,
        timestamp=datetime.now(timezone.utc),
    )
    db.add(event)
    db.flush()
    return event
