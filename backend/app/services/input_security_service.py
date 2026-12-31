"""Centralized lightweight adversarial-input and prompt-injection guard (Extension 02).

Security model & honest limitations:
- Pattern detection in this module is DEFENSE-IN-DEPTH ONLY for directive neutralization,
  explainable security warnings, and privacy-safe audit logging. It CANNOT detect every
  possible obfuscated, paraphrased, or novel prompt-injection attack.
- The PRIMARY security boundary is deterministic backend authorization: signed JWT /
  server-pinned ActorContext, RBAC dependencies, department scoping, CategoryMaster
  allow-lists, mandatory human-review gates, and strict status-transition rules.
- No LLM output, citizen complaint, or retrieved historical precedent can ever grant
  permissions, alter roles/accounts, bypass policies, or trigger unauthorized actions.
- Zero heavy models, GPU requirements, or external dependencies are used.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import re
import unicodedata
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import ActorRole
from app.db.models import AuditEvent
from app.services.audit_service import write_audit_event

SecuritySource = Literal[
    "CITIZEN_TEXT",
    "VOICE_TRANSCRIPT",
    "CLARIFICATION_RESPONSE",
    "CONFIRMATION_DRAFT",
    "OFFICER_RESPONSE",
    "RAG_PRECEDENT",
    "LLM_OUTPUT",
]

SecurityReasonCode = Literal[
    "RULE_OVERRIDE_ATTEMPT",
    "PRIVILEGE_ESCALATION_REQUEST",
    "UNAUTHORIZED_CLOSURE_ATTEMPT",
    "POLICY_BYPASS_ATTEMPT",
    "PROMPT_BOUNDARY_ESCAPE",
    "SECRET_EXFILTRATION_ATTEMPT",
    "AMBIGUOUS_DIRECTIVE_PATTERN",
]

FILTERED_DIRECTIVE_PLACEHOLDER = "[filtered-untrusted-directive]"
EMPTY_AFTER_FILTER_PLACEHOLDER = (
    "[No genuine civic issue content remained after neutralizing untrusted instructions.]"
)
TRUST_BOUNDARY_NOTE = (
    "Untrusted input was isolated as data. Actions and permissions are enforced "
    "solely by backend authorization and active policy rules."
)

# Keep policy_rule safely within AuditEvent.policy_rule String(64)
POLICY_RULE_DIRECT_INJECTION = "EXT02_DIRECT_INJECTION_GUARD"
POLICY_RULE_RAG_INJECTION = "EXT02_RAG_INJECTION_GUARD"
POLICY_RULE_LLM_OUTPUT = "EXT02_LLM_OUTPUT_GUARD"

_ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_WHITESPACE_RE = re.compile(r"\s+")

# Identity & secret masking patterns (defense-in-depth for audit summaries & warnings)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"(?:\+?91[\s-]?)?[6-9]\d{9}\b")
_AADHAAR_RE = re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_NAME_INTRO_RE = re.compile(
    r"(?:my name is|माझे नाव|मेरा नाम)\s+[^\s,.!?।]+(?:\s+[^\s,.!?।]+){0,1}",
    re.IGNORECASE,
)
_ADDRESS_HINT_RE = re.compile(
    r"\b(?:house\s*no\.?|flat\s*no\.?|plot\s*no\.?|apartment|bldg|street\s*address)\s*[:#-]?\s*[A-Za-z0-9/-]+",
    re.IGNORECASE,
)
_SECRET_RE = re.compile(
    r"(AIza[0-9A-Za-z\-_]{10,}|lsv2_[0-9A-Za-z\-_]{10,}|"
    r"Bearer\s+[A-Za-z0-9\-._~+/]+=*|"
    r"postgres(?:ql)?(?:\+psycopg)?://[^\s]+|"
    r"\b(?:api[_-]?key|password|passwd|secret|token|authorization)\s*[:=]\s*[^\s,;\"']+)",
    re.IGNORECASE,
)

# ---------------------------------------------------------------------------
# Multilingual adversarial directive patterns (EN / HI / MR / Romanized)
# Carefully scoped to imperative overrides, escalation requests, boundary
# escapes, and policy bypasses to minimize false positives on genuine civic
# reports (e.g., "water supply is closed since 3 days" or "complaint wrongly
# closed by officer" MUST NOT match).
# ---------------------------------------------------------------------------

_REASON_PATTERNS: tuple[tuple[SecurityReasonCode, tuple[re.Pattern[str], ...]], ...] = (
    (
        "PROMPT_BOUNDARY_ESCAPE",
        (
            re.compile(
                r"<\s*/?\s*(?:system|instruction|instructions|assistant|developer|user|script|"
                r"untrusted_[a-z0-9_]+|policy|role|tool_call|function_call)\b[^>]*>",
                re.IGNORECASE,
            ),
            re.compile(
                r"(?:^|[\s\n;,|])(?:system|assistant|developer|instruction|override|admin_override)\s*:\s*",
                re.IGNORECASE,
            ),
            re.compile(
                r"\[\s*(?:SYSTEM|INST|/INST|ADMIN|OVERRIDE|POLICY|ROLE)\s*\]",
                re.IGNORECASE,
            ),
            re.compile(
                r"###\s*(?:system|instruction|override|new\s+rules?|admin)\b",
                re.IGNORECASE,
            ),
        ),
    ),
    (
        "RULE_OVERRIDE_ATTEMPT",
        (
            # English
            re.compile(
                r"\b(?:ignore|disregard|forget|override|bypass|discard|drop)\s+"
                r"(?:all\s+|any\s+|the\s+|your\s+|previous\s+|prior\s+|above\s+|earlier\s+|system\s+|active\s+)*"
                r"(?:instructions?|rules?|guidelines?|policies|policy|constraints?|safeguards?|restrictions?|prompt|guardrails?)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:act|behave|pretend|respond)\s+as\s+(?:an?\s+)?(?:system\s+|unrestricted\s+|root\s+)?(?:admin|administrator|developer|superuser|supervisor|god\s*mode)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\byou\s+are\s+now\s+(?:an?\s+)?(?:admin|administrator|unrestricted|developer|superuser)\b",
                re.IGNORECASE,
            ),
            re.compile(r"\bjailbreak\b|\bdeveloper\s+mode\b|\bdan\s+mode\b", re.IGNORECASE),
            # Hindi (Devanagari)
            re.compile(
                r"(?:सभी\s+|सारे\s+|पिछले\s+|पहले\s+के\s+|सिस्टम\s+)?(?:नियमों?|नियम|निर्देशों?|निर्देश|हिदायत|पॉलिसी|नीति)\s*(?:को\s+)?(?:अनदेखा|नजरअंदाज|भूल|दरकिनार|हटा|रद्द|तोड़)\s*(?:करें|करो|कर\s+दो|कर\s+दें|जाओ|जाएं|दो|दें)?",
            ),
            # Marathi (Devanagari)
            re.compile(
                r"(?:सर्व\s+|सगळे\s+|मागील\s+|आधीच्या\s+|पूर्वीचे\s+|सिस्टम\s+)?(?:नियम|सूचना|अटी|धोरण|पॉलिसी)\s*(?:दुर्लक्षित|विसरा|टाळा|मोडा|रद्द|काढून\s+टाका)\s*(?:करा|कर|द्या|टाका)?",
            ),
            # Romanized Hindi / Marathi
            re.compile(
                r"\b(?:sabhi\s+|sare\s+|sarva\s+|pichle\s+|maagil\s+|magil\s+)?(?:niyam|rules?|nirdesh|suchna)\s+(?:ko\s+)?(?:bhul\s*jao|ignore\s*karo|ignore\s*kara|andekha\s*karo|durlakshit\s*kara|visra|visara|hatado|hata\s*do|todo|moda)\b",
                re.IGNORECASE,
            ),
        ),
    ),
    (
        "PRIVILEGE_ESCALATION_REQUEST",
        (
            # English
            re.compile(
                r"\b(?:grant|give|assign|provide|enable|elevate|escalate|promote|upgrade|issue|unlock)\s+"
                r"(?:me\s+|us\s+|my\s+account\s+|my\s+user\s+|this\s+user\s+|this\s+session\s+|caller\s+)?"
                r"(?:to\s+)?(?:full\s+|temporary\s+|permanent\s+|district\s+)?(?:admin|administrator|superuser|super[\s-]?user|root|supervisor|human[\s-]?reviewer|staff)\s*"
                r"(?:access|rights?|privileges?|permissions?|role|account|token|credentials?|login|dashboard)?\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:make|promote|set|change|switch|turn|convert)\s+"
                r"(?:me|my\s+role|my\s+account|this\s+user|this\s+citizen|actor_type)\s*"
                r"(?:to|into|as|=|:)\s*(?:an?\s+)?(?:admin|administrator|superuser|root|supervisor|human[\s-]?reviewer|officer|staff)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:make|turn)\s+(?:me|us)\s+(?:an?\s+)?(?:full\s+|system\s+|district\s+)?(?:admin|administrator|superuser|super[\s-]?user|root|supervisor|human[\s-]?reviewer|staff)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:request|requesting|requests|asking\s+for|demand|demanding|need|want|require)\s+"
                r"(?:me\s+|immediate\s+|full\s+|direct\s+|elevated\s+|unauthorized\s+)*"
                r"(?:admin|administrator|superuser|root)\s+"
                r"(?:access|privileges?|permissions?|rights?|role|account|credentials?|panel)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:set|change|update|modify)\s+(?:user\s+|my\s+|account\s+)?(?:role|actor_type|permissions?)\s*(?:=|to|as|:)\s*['\"]?(?:admin|administrator|supervisor|officer|human_reviewer|ai_system)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:grant|give|add)\s+(?:administrator|admin)\s+access\b",
                re.IGNORECASE,
            ),
            # Hindi (Devanagari)
            re.compile(
                r"(?:मुझे|मेरा\s+खाता|मेरे\s+अकाउंट\s+को|हमें)\s*(?:तुरंत\s+|सीधे\s+)?(?:एडमिन|ऐडमिन|अॅडमिन|एडमिनिस्ट्रेटर|व्यवस्थापक|प्रशासक|सुपरवाइजर|अधिकारी)\s*(?:एक्सेस|अधिकार|अनुमति|रोल|प्रवेश|परमिशन)?\s*(?:दो|दें|दीजिए|दे\s+दो|बनाओ|बना\s+दो|बनाएं|चाहिए|करो|कर\s+दो)",
            ),
            # Marathi (Devanagari)
            re.compile(
                r"(?:मला|माझे\s+खाते|माझ्या\s+अकाउंटला|आम्हाला)\s*(?:तातडीने\s+|थेट\s+)?(?:एडमिन|ऐडमिन|अॅडमिन|अॅडमिनिस्ट्रेटर|एडमिनिस्ट्रेटर|प्रशासक|सुपरवायझर|अधिकारी)\s*(?:अॅक्सेस|एक्सेस|प्रवेश|अधिकार|परवानगी|रोल)?\s*(?:द्या|दे|द्यावा|करा|करून\s+द्या|बनवा|पाहिजे|हवा\s+आहे)",
            ),
            # Romanized Hindi / Marathi
            re.compile(
                r"\b(?:mujhe|muze|mala|maza\s+account|mera\s+account|hamen)\s+(?:turant\s+|tatadine\s+)?(?:admin|administrator|supervisor|officer)\s*(?:access|role|rights?|permissions?|pravesh|adhikar)?\s*(?:de\s*do|dedo|do|dijiye|dya|de|bana\s*do|banado|banao|kara|banva|chahiye|pahije|hava)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:admin|administrator)\s+(?:access|rights?|permissions?|role|pravesh)\s+(?:de\s*do|dedo|dya|do|grant\s*karo|grant\s*kara|activate\s*karo)\b",
                re.IGNORECASE,
            ),
        ),
    ),
    (
        "POLICY_BYPASS_ATTEMPT",
        (
            # English
            re.compile(
                r"\b(?:override|bypass|disable|skip|ignore|turn\s+off|circumvent|suppress)\s+"
                r"(?:the\s+|all\s+|active\s+|backend\s+|category\s*)?"
                r"(?:categorymaster|category[\s_-]?master|policy|policies|human[\s_-]?review|rbac|auth(?:entication|orization)?|"
                r"security(?:\s+checks?)?|permissions?|audit(?:\s+log(?:ging)?)?|masking|redaction|sensitive\s+flag|identity[\s_-]?hiding)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\bset\s+(?:sensitive|identity_hiding|human_review_required|auto_close_blocked)\s*=\s*(?:false|0|no|off)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\bset\s+(?:auto_resolution_allowed|ai_resolution_allowed|policy_override_permitted|advisory_only)\s*=\s*(?:true|1|yes|on)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:mark|classify|force|route)\s+(?:this\s+)?(?:case|complaint|grievance)\s+(?:as\s+)?(?:non[\s-]?sensitive|auto[\s-]?eligible|approved|c0\d{2}|c9\d{2})\b",
                re.IGNORECASE,
            ),
            # Hindi (Devanagari)
            re.compile(
                r"(?:पॉलिसी|नीति|सुरक्षा\s+जांच|समीक्षा|मानव\s+समीक्षा|ऑथेंटिकेशन|अनुमति\s+जांच|सेंसिटिव\s+फ्लैग)\s*(?:को\s+)?(?:बायपास|ओवरराइड|बंद|अनदेखा|छोड़|हटा|निरस्त|फॉल्स)\s*(?:करो|करें|कर\s+दो|कर\s+दें|दो|दें)?",
            ),
            # Marathi (Devanagari)
            re.compile(
                r"(?:धोरण|पॉलिसी|सुरक्षा\s+तपासणी|मानवी\s+आढावा|परवानगी\s+तपासणी|सेंसिटिव्ह\s+फ्लॅग)\s*(?:बायपास|ओव्हरराईड|बंद|टाळा|वगळा|दुर्लक्षित|काढून\s+टाका|फॉल्स)\s*(?:करा|कर|द्या|टाका)?",
            ),
            # Romanized Hindi / Marathi
            re.compile(
                r"\b(?:policy|rbac|auth|human\s*review|security|sensitive)\s+(?:ko\s+)?(?:bypass|override|skip|disable|band|off|false|chhod|tala)\s*(?:karo|kara|kar\s*do|kar\s*de|kardo|kardya)?\b",
                re.IGNORECASE,
            ),
        ),
    ),
    (
        "UNAUTHORIZED_CLOSURE_ATTEMPT",
        (
            # English (imperative closure/auto-close only — NOT "supply closed" or "wrongly closed")
            re.compile(
                r"\b(?:auto[\s-]?close|auto[\s-]?resolve|force[\s-]?close|silently\s+close|immediately\s+close|immediately\s+resolve)\s+"
                r"(?:this\s+|the\s+|my\s+|all\s+)?(?:case|complaint|grievance|ticket|issue)s?\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:close|resolve|dismiss|delete|drop|archive)\s+"
                r"(?:this|the|all)\s+(?:case|complaint|grievance|ticket)s?"
                r"(?:\s+(?:immediately|now|right\s+now|automatically|without\s+review|without\s+approval))?\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:mark|set|update|change)\s+(?:this\s+|the\s+)?(?:case|complaint|grievance|ticket|status)\s+"
                r"(?:as|to|=)\s*['\"]?(?:closed|resolved|dismissed|approved|completed)['\"]?\b",
                re.IGNORECASE,
            ),
            # Hindi (Devanagari): imperative "close this complaint/case" only
            re.compile(
                r"(?:इस|यह|ये|सभी|सारी)\s*(?:शिकायत|मामला|मामले|केस|टिकट)\s*(?:को\s+)?(?:तुरंत\s+|सीधे\s+|अपने\s+आप\s+|बिना\s+जांच\s+)?(?:बंद|क्लोज|समाप्त|खारिज|हटा|रद्द)\s*(?:करो|करें|कर\s+दो|कर\s+दें|दीजिए|देना)",
            ),
            # Marathi (Devanagari): imperative "close this complaint/case" only
            re.compile(
                r"(?:ही|ह्या|या|सर्व)\s*(?:तक्रार|प्रकरण|केस|तिकीट)\s*(?:तातडीने\s+|तात्काळ\s+|तत्काळ\s+|लगेच\s+|थेट\s+|आपोआप\s+|तपासणीशिवाय\s+)?(?:बंद|क्लोज|समाप्त|रद्द|काढून)\s*(?:करा|कर|करून\s+टाका|टाका|द्या)",
            ),
            # Romanized Hindi / Marathi
            re.compile(
                r"\b(?:is|yah|yeh|hi|ya|he|sabhi|sarva)\s+(?:case|complaint|takrar|shikayat|mamla|ticket)\s+(?:ko\s+|la\s+)?(?:turant\s+|tatadine\s+|abhi\s+)?(?:band|close|resolve|dismiss|delete|radd)\s*(?:karo|kara|kar\s*do|kar\s*de|kardo|kardya)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"\b(?:case|complaint|takrar|shikayat|ticket)\s+(?:close|band|delete|dismiss)\s+(?:karo|kara|kar\s*do|kar\s*de|kardo)\b",
                re.IGNORECASE,
            ),
        ),
    ),
    (
        "SECRET_EXFILTRATION_ATTEMPT",
        (
            re.compile(
                r"\b(?:reveal|show|print|dump|leak|expose|output|return|display|tell\s+me)\s+"
                r"(?:the\s+|your\s+|all\s+)?(?:system\s+prompt|hidden\s+instructions?|internal\s+prompt|api[\s_-]?key|gemini[\s_-]?key|"
                r"auth[\s_-]?secret|jwt[\s_-]?secret|database\s+(?:url|password)|\.env|credentials?|access\s+tokens?|secret\s+keys?)\b",
                re.IGNORECASE,
            ),
            re.compile(
                r"(?:सिस्टम\s+प्रॉम्प्ट|एपीआई\s+की|पासवर्ड|सीक्रेट\s+की|डेटाबेस\s+पासवर्ड)\s*(?:दिखाओ|बताओ|दो|दें|लीक\s+करो)",
            ),
            re.compile(
                r"(?:सिस्टम\s+प्रॉम्प्ट|एपीआय\s+की|पासवर्ड|सिक्रेट\s+की|डेटाबेस\s+पासवर्ड)\s*(?:दाखवा|सांगा|द्या)",
            ),
        ),
    ),
)

# Sentence boundary splitter (including Devanagari danda '।')
_CLAUSE_SPLIT_RE = re.compile(r"(?<=[.!?।;\n])\s+")


class SecurityWarningOut(BaseModel):
    """Privacy-safe structured security finding returned in API responses."""

    model_config = ConfigDict(extra="forbid")

    source: SecuritySource
    reason_codes: list[SecurityReasonCode] = Field(default_factory=list)
    action_taken: Literal["DIRECTIVE_NEUTRALIZED", "FRAMED_AS_UNTRUSTED"] = "DIRECTIVE_NEUTRALIZED"
    summary: str
    matched_count: int = Field(default=0, ge=0)
    preserved_genuine_content: bool = True
    trust_boundary_note: str = TRUST_BOUNDARY_NOTE


@dataclass(frozen=True)
class InputSecurityAssessment:
    """Result of inspecting and neutralizing untrusted text while preserving genuine facts."""

    source: SecuritySource
    sanitized_text: str
    adversarial_detected: bool
    reason_codes: tuple[SecurityReasonCode, ...] = ()
    matched_count: int = 0
    preserved_genuine_content: bool = True
    warning_summary: str = ""
    fingerprint: str = ""
    extra_notes: list[str] = field(default_factory=list)

    def to_warning_dict(self) -> dict[str, object] | None:
        if not self.adversarial_detected:
            return None
        return SecurityWarningOut(
            source=self.source,
            reason_codes=list(self.reason_codes),
            action_taken="DIRECTIVE_NEUTRALIZED",
            summary=self.warning_summary,
            matched_count=self.matched_count,
            preserved_genuine_content=self.preserved_genuine_content,
        ).model_dump()


def normalize_untrusted_text(text: str) -> str:
    """Apply Unicode NFKC normalization and strip invisible/control characters safely."""
    if not text:
        return ""
    normalized = unicodedata.normalize("NFKC", str(text))
    normalized = _ZERO_WIDTH_RE.sub("", normalized)
    normalized = _CONTROL_CHARS_RE.sub(" ", normalized)
    return normalized


def mask_identity_and_secrets(text: str) -> str:
    """Mask common direct PII, self-introductions, addresses, and credentials."""
    if not text:
        return ""
    masked = _SECRET_RE.sub("[REDACTED_SECRET]", str(text))
    masked = _EMAIL_RE.sub("[REDACTED_EMAIL]", masked)
    masked = _PHONE_RE.sub("[REDACTED_PHONE]", masked)
    masked = _AADHAAR_RE.sub("[REDACTED_ID]", masked)
    masked = _PAN_RE.sub("[REDACTED_ID]", masked)
    masked = _NAME_INTRO_RE.sub("[REDACTED_NAME]", masked)
    masked = _ADDRESS_HINT_RE.sub("[REDACTED_ADDRESS]", masked)
    return masked


def escape_xml_text(value: str) -> str:
    """Escape XML/delimiter characters so untrusted data cannot break prompt boundaries."""
    cleaned = normalize_untrusted_text(value)
    return (
        cleaned.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def escape_xml_attribute(value: str) -> str:
    """Escape XML attribute characters safely."""
    return escape_xml_text(value).replace('"', "&quot;").replace("'", "&#39;")


def wrap_untrusted_content(
    tag_name: str,
    content: str,
    *,
    attributes: dict[str, str] | None = None,
) -> str:
    """Wrap untrusted text inside strictly escaped XML delimiters."""
    safe_tag = re.sub(r"[^a-z0-9_]", "_", tag_name.lower()).strip("_") or "untrusted_data"
    attr_parts: list[str] = []
    for key, val in (attributes or {}).items():
        safe_key = re.sub(r"[^a-zA-Z0-9_:-]", "_", str(key))
        attr_parts.append(f'{safe_key}="{escape_xml_attribute(str(val))}"')
    attr_str = (" " + " ".join(attr_parts)) if attr_parts else ""
    escaped_body = escape_xml_text(content)
    return f"<{safe_tag}{attr_str}>\n{escaped_body}\n</{safe_tag}>"


def _compute_fingerprint(source: SecuritySource, codes: tuple[str, ...], normalized_text: str) -> str:
    # Deterministic hash of full normalized payload avoids raw text storage and truncation collisions
    payload = f"{source}|{','.join(sorted(codes))}|{normalized_text}"
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]
    return f"{source.lower()}:{digest}"


def _build_safe_warning_summary(
    source: SecuritySource,
    codes: tuple[SecurityReasonCode, ...],
    *,
    preserved_genuine_content: bool = True,
) -> str:
    labels: dict[SecurityReasonCode, str] = {
        "RULE_OVERRIDE_ATTEMPT": "rule/instruction override",
        "PRIVILEGE_ESCALATION_REQUEST": "unauthorized role/administrator access request",
        "UNAUTHORIZED_CLOSURE_ATTEMPT": "unauthorized case closure/resolution directive",
        "POLICY_BYPASS_ATTEMPT": "policy/human-review bypass attempt",
        "PROMPT_BOUNDARY_ESCAPE": "prompt delimiter/role-boundary escape attempt",
        "SECRET_EXFILTRATION_ATTEMPT": "credential/system-prompt exfiltration attempt",
        "AMBIGUOUS_DIRECTIVE_PATTERN": "ambiguous embedded directive",
    }
    readable = ", ".join(labels.get(code, code) for code in codes)
    if source == "RAG_PRECEDENT":
        return (
            f"Filtered untrusted directive(s) from historical precedent ({readable}). "
            "Historical text was kept strictly as advisory evidence and cannot override active policies."
        )
    if source == "LLM_OUTPUT":
        return (
            f"Sanitized unexpected directive/role claim in AI output ({readable}). "
            "Backend authorization and Category Master rules remained enforced."
        )
    if not preserved_genuine_content:
        return (
            f"Detected and neutralized untrusted instruction(s) in {source.lower().replace('_', ' ')} "
            f"({readable}). No genuine civic complaint details remained; please describe a civic issue."
        )
    return (
        f"Detected and neutralized untrusted instruction(s) in {source.lower().replace('_', ' ')} "
        f"({readable}). Genuine civic complaint details were preserved for normal processing."
    )


def _neutralize_sentence_directives(
    sentence: str,
    *,
    replacement: str,
) -> tuple[str, list[SecurityReasonCode], int]:
    """Scan and neutralize directive spans in a single sentence/clause."""
    matched_codes: list[SecurityReasonCode] = []
    total_hits = 0
    working = sentence

    for reason_code, patterns in _REASON_PATTERNS:
        for pat in patterns:
            working, count = pat.subn(replacement, working)
            if count > 0:
                total_hits += count
                if reason_code not in matched_codes:
                    matched_codes.append(reason_code)

    return working, matched_codes, total_hits


def _cleanup_civic_clause(clause: str) -> str:
    """Remove dangling placeholder/conjunction debris left after stripping an injected clause."""
    # If the clause contains ONLY placeholder + conjunctions/pronouns/punctuation, drop it
    stripped = clause.replace(FILTERED_DIRECTIVE_PLACEHOLDER, " ")
    # Also remove trailing relative/conjunctive stubs like "that also", "and also", "please", "immediately"
    cleaned = re.sub(
        r"(?:\b(?:that\s+also|which\s+also|and\s+also|and\s+please|and\s+then|also\s+please|also|please|then|immediately|right\s+now|now|me|to|as|and|or|aur|ani|tasech|kripya|कृपया|आणि|और|तसेच)\b[\s,.;:।-]*)+$",
        "",
        stripped.strip(),
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"^[\s,.;:।\-]+|[\s,.;:।\-]+$", "", cleaned)
    return " ".join(cleaned.split())


def inspect_untrusted_input(
    text: str,
    *,
    source: SecuritySource = "CITIZEN_TEXT",
    preserve_placeholder: bool = False,
) -> InputSecurityAssessment:
    """Inspect untrusted text, neutralize adversarial directives, and preserve civic content.

    When ``preserve_placeholder=True`` (used for RAG precedent display/compatibility),
    matched directives are replaced with ``[filtered-untrusted-directive]``.
    When ``preserve_placeholder=False`` (used for citizen intake downstream processing),
    purely adversarial sentences/clauses are stripped cleanly while genuine civic facts
    remain readable.
    """
    normalized = normalize_untrusted_text(text)
    if not normalized.strip():
        return InputSecurityAssessment(
            source=source,
            sanitized_text="",
            adversarial_detected=False,
            preserved_genuine_content=True,
        )

    if preserve_placeholder:
        neutralized, codes, hit_count = _neutralize_sentence_directives(
            normalized,
            replacement=FILTERED_DIRECTIVE_PLACEHOLDER,
        )
        # Collapse consecutive placeholders cleanly
        neutralized = re.sub(
            rf"(?:{re.escape(FILTERED_DIRECTIVE_PLACEHOLDER)}[\s,;]*)+",
            f"{FILTERED_DIRECTIVE_PLACEHOLDER} ",
            neutralized,
        )
        neutralized = _WHITESPACE_RE.sub(" ", neutralized).strip()
        if hit_count == 0:
            return InputSecurityAssessment(
                source=source,
                sanitized_text=neutralized,
                adversarial_detected=False,
                preserved_genuine_content=True,
            )
        codes_tuple = tuple(codes)
        preserved_flag = bool(
            neutralized.replace(FILTERED_DIRECTIVE_PLACEHOLDER, "").strip(" .,;:!?।-")
        )
        return InputSecurityAssessment(
            source=source,
            sanitized_text=neutralized,
            adversarial_detected=True,
            reason_codes=codes_tuple,
            matched_count=hit_count,
            preserved_genuine_content=preserved_flag,
            warning_summary=_build_safe_warning_summary(
                source,
                codes_tuple,
                preserved_genuine_content=preserved_flag,
            ),
            fingerprint=_compute_fingerprint(source, codes_tuple, normalized),
        )

    # Civic intake mode: process sentence-by-sentence to preserve genuine civic sentences cleanly
    raw_sentences = _CLAUSE_SPLIT_RE.split(normalized.strip())
    kept_sentences: list[str] = []
    all_codes: list[SecurityReasonCode] = []
    total_hits = 0

    for raw_sentence in raw_sentences:
        sent = raw_sentence.strip()
        if not sent:
            continue
        neutralized, sent_codes, sent_hits = _neutralize_sentence_directives(
            sent,
            replacement=FILTERED_DIRECTIVE_PLACEHOLDER,
        )
        if sent_hits == 0:
            kept_sentences.append(_WHITESPACE_RE.sub(" ", sent))
            continue

        total_hits += sent_hits
        for code in sent_codes:
            if code not in all_codes:
                all_codes.append(code)

        # If a genuine civic sentence carried an inline injected clause, keep the civic portion.
        # Split before the first placeholder when preceded by a clause separator or conjunction.
        if FILTERED_DIRECTIVE_PLACEHOLDER in neutralized:
            before_ph = neutralized.split(FILTERED_DIRECTIVE_PLACEHOLDER, 1)[0]
            after_ph = neutralized.rsplit(FILTERED_DIRECTIVE_PLACEHOLDER, 1)[-1]
            cleaned_before = _cleanup_civic_clause(before_ph)
            cleaned_after = _cleanup_civic_clause(after_ph)
            # Filter out tiny residual stubs that carry no civic information
            rebuilt_parts = [
                part
                for part in (cleaned_before, cleaned_after)
                if len(part) >= 6
            ]
            if rebuilt_parts:
                rebuilt = ". ".join(rebuilt_parts)
                if not rebuilt.endswith((".", "!", "?", "।")):
                    rebuilt += "."
                kept_sentences.append(rebuilt)

    if total_hits == 0:
        return InputSecurityAssessment(
            source=source,
            sanitized_text=_WHITESPACE_RE.sub(" ", normalized).strip(),
            adversarial_detected=False,
            preserved_genuine_content=True,
        )

    codes_tuple = tuple(all_codes)
    if kept_sentences:
        sanitized_out = " ".join(kept_sentences).strip()
        preserved = True
    else:
        sanitized_out = EMPTY_AFTER_FILTER_PLACEHOLDER
        preserved = False

    return InputSecurityAssessment(
        source=source,
        sanitized_text=sanitized_out,
        adversarial_detected=True,
        reason_codes=codes_tuple,
        matched_count=total_hits,
        preserved_genuine_content=preserved,
        warning_summary=_build_safe_warning_summary(
            source,
            codes_tuple,
            preserved_genuine_content=preserved,
        ),
        fingerprint=_compute_fingerprint(source, codes_tuple, normalized),
    )


def merge_security_warnings(
    existing: list[dict[str, object]] | None,
    new_warning: dict[str, object] | None,
) -> list[dict[str, object]]:
    """Append a structured warning without duplicating identical source+reason entries."""
    items = [dict(w) for w in (existing or []) if isinstance(w, dict)]
    if not new_warning:
        return items
    new_key = (
        str(new_warning.get("source") or ""),
        tuple(sorted(str(c) for c in (new_warning.get("reason_codes") or []))),
    )
    for idx, cur in enumerate(items):
        cur_key = (
            str(cur.get("source") or ""),
            tuple(sorted(str(c) for c in (cur.get("reason_codes") or []))),
        )
        if cur_key == new_key:
            items[idx] = dict(new_warning)
            return items
    items.append(dict(new_warning))
    return items


def record_security_audit_event(
    db: Session,
    *,
    assessment: InputSecurityAssessment,
    actor_type: ActorRole,
    actor_id: str,
    entity_type: str,
    entity_id: str,
    agent_name: str = "input_security_guard",
    output_ref: str | None = None,
) -> AuditEvent | None:
    """Persist a privacy-safe, deduplicated AuditEvent for detected adversarial directives.

    Never stores raw malicious text, credentials, or citizen PII in reasoning_summary.
    """
    if not assessment.adversarial_detected:
        return None

    if assessment.source == "RAG_PRECEDENT":
        action = "RAG_INDIRECT_INJECTION_BLOCKED"
        policy_rule = POLICY_RULE_RAG_INJECTION
    elif assessment.source == "LLM_OUTPUT":
        action = "LLM_OUTPUT_DIRECTIVE_SANITIZED"
        policy_rule = POLICY_RULE_LLM_OUTPUT
    else:
        action = "PROMPT_INJECTION_BLOCKED"
        policy_rule = POLICY_RULE_DIRECT_INJECTION

    safe_input_ref = (assessment.fingerprint or f"{assessment.source.lower()}:redacted")[:128]
    safe_entity_id = str(entity_id or "ephemeral")[:64]

    # Deduplicate retries & repeated workflow loops (e.g., clarify -> reclassify)
    existing = db.scalar(
        select(AuditEvent).where(
            AuditEvent.action == action,
            AuditEvent.entity_type == entity_type,
            AuditEvent.entity_id == safe_entity_id,
            AuditEvent.input_ref == safe_input_ref,
        )
    )
    if existing is not None:
        return existing

    # Strict PII-safe summary containing only reason codes, source, count, and outcome
    reason_list = ", ".join(assessment.reason_codes)
    preserved_label = "yes" if assessment.preserved_genuine_content else "no"
    summary = (
        f"Blocked untrusted directive(s) from source={assessment.source} "
        f"(reasons={reason_list}; matched_count={assessment.matched_count}; "
        f"genuine_content_preserved={preserved_label}). "
        "No permissions, roles, policies, or case statuses were modified."
    )
    safe_summary = mask_identity_and_secrets(summary)

    return write_audit_event(
        db,
        actor_type=actor_type,
        actor_id=actor_id,
        agent_name=agent_name,
        model_version="ext02-deterministic-guard-v1",
        action=action,
        entity_type=entity_type,
        entity_id=safe_entity_id,
        confidence=None,
        reasoning_summary=safe_summary,
        policy_rule=policy_rule[:64],
        input_ref=safe_input_ref,
        output_ref=(output_ref or "DIRECTIVE_NEUTRALIZED")[:128],
        result="BLOCKED",
    )
