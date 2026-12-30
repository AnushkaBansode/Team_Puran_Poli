"""Production-safe wiring adapters connecting Extension 04 to MASTERmind AI app services.

Phase 3B hardening:
- Uses canonical `Grievance` row locks (`sqlite_entity_lock_scope` + `lock_grievance_for_update`)
  on ALL mutating Extension 04 operations (upload, run verification, review decision) AND shares
  the same SQLAlchemy `Session` so evidence mutation and grievance resolution serialize atomically!
- `ExistingHumanReviewBridge` respects `ALLOWED_STATUS_TRANSITIONS`, appends `StatusHistory`,
  writes `AuditEvent`, and links `FieldVerification.linked_review_id`.
- `resolve_policy_from_db()` distinguishes verified V1 `CategoryMaster` rows from missing/unavailable
  policy records (never silently drops required evidence checks).
- Uses real existing actor roles (`CITIZEN`, `OFFICER`, `SUPERVISOR`, `HUMAN_REVIEWER`, `AI_SYSTEM`);
  a district admin is `SUPERVISOR` with `department_id=None`, NOT a separate `DISTRICT_ADMIN` role.
- ZERO mock auth, ZERO test headers, ZERO silent in-memory fallback.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.field_verification_routes import (
    GrievanceCaseContext,
    get_fv_actor,
    get_fv_service,
    resolve_fv_case,
    resolve_fv_case_by_evidence_id,
)
from app.core.config import PROJECT_ROOT, Settings, settings
from app.core.security import ActorContext, get_current_actor
from app.db.models import (
    CategoryMaster,
    CitizenAccount,
    FieldVerification,
    Grievance,
    GrievanceEvidence,
    HumanReview,
    StatusHistory,
)
from app.db.session import get_db
from app.schemas.field_verification_models import (
    ActorRef,
    EvidenceRole,
    FieldVerificationResult,
    GrievancePolicySnapshot,
    ReviewApprovalRecord,
)
from app.services.audit_service import write_audit_event
from app.services.concurrency_service import (
    ENTITY_NS_GRIEVANCE,
    ENTITY_NS_HUMAN_REVIEW,
    lock_grievance_for_update,
    lock_human_review_for_update,
    sqlite_entity_lock_scope,
)
from app.services.evidence_policy import EvidencePolicyProvider, build_policy_snapshot_from_mapping
from app.services.evidence_storage import (
    EvidenceStorageBackend,
    LocalSafeEvidenceStorage,
    build_configured_evidence_storage,
)
from app.services.field_verification_gemini import GeminiVisionAdapter
from app.services.field_verification_orm import SqlAlchemyEvidenceRepository
from app.services.field_verification_service import (
    AuditRecordDraft,
    FieldVerificationService,
)
from app.services.llm_client import GeminiStructuredClient

logger = logging.getLogger("mastermind.field_verification")
DEFAULT_EVIDENCE_STORAGE_DIR = PROJECT_ROOT / "data" / "evidence_store"
_STORAGE_WARNING_EMITTED = False


def actor_context_to_ref(actor: ActorContext) -> ActorRef:
    """Convert verified JWT ActorContext to Extension 04 ActorRef without weakening roles."""
    return ActorRef(
        actor_type=actor.actor_type,
        actor_id=actor.actor_id,
        department_id=actor.department_id,
    )


class SqlAlchemyAuditSink:
    """Forwards privacy-safe Extension 04 audit drafts to existing `write_audit_event()` (no commit)."""

    def __init__(self, db: Session) -> None:
        self._db = db

    def record(self, event: AuditRecordDraft) -> None:
        write_audit_event(
            self._db,
            actor_type=event.actor_type,  # type: ignore[arg-type]
            actor_id=event.actor_id,
            agent_name="field_verification_engine",
            model_version="e04-forensics-v1",
            action=event.action,
            entity_type=event.entity_type,
            entity_id=event.entity_id,
            reasoning_summary=event.reasoning_summary,
            policy_rule=event.policy_rule,
            input_ref=event.input_ref,
            output_ref=event.output_ref,
            result=event.result,
        )


class ExistingHumanReviewBridge:
    """Routes doubtful Extension 04 evidence into the EXISTING `human_reviews` queue atomically.

    Caller must hold the canonical `Grievance` lock. Respects `ALLOWED_STATUS_TRANSITIONS`,
    appends `StatusHistory`, links `FieldVerification.linked_review_id`, and never commits
    independently (atomic with enclosing transaction).
    """

    def __init__(self, db: Session) -> None:
        self._db = db

    def enqueue_evidence_review(
        self,
        *,
        grievance_id: str,
        public_reference: str,
        verification: FieldVerificationResult,
        reason_codes: list[str],
    ) -> str | None:
        from app.services.grievance_service import ALLOWED_STATUS_TRANSITIONS

        existing = self._db.scalar(
            select(HumanReview).where(
                HumanReview.grievance_id == grievance_id,
                HumanReview.decision == "PENDING",
            )
        )
        merged_codes = list(dict.fromkeys(reason_codes))
        now = datetime.now(timezone.utc)
        if existing is not None:
            try:
                prior = json.loads(existing.reason_codes_json or "[]")
                if isinstance(prior, list):
                    merged_codes = list(dict.fromkeys([*prior, *merged_codes]))
            except Exception:
                pass
            existing.reason_codes_json = json.dumps(merged_codes)
            e04_reason = (
                f"Extension 04 verification {verification.verification_id} flagged evidence for human review."
            )
            prior_parts = [
                part.strip()
                for part in (existing.reason or "").split("|")
                if part.strip() and not part.strip().startswith("Extension 04 verification ")
            ]
            existing.reason = " | ".join([*prior_parts, e04_reason]) if prior_parts else e04_reason
            existing.version = int(existing.version) + 1
            review_id = existing.review_id
        else:
            review = HumanReview(
                review_id=str(uuid4()),
                grievance_id=grievance_id,
                reason_codes_json=json.dumps(merged_codes),
                decision="PENDING",
                reason=f"Extension 04 verification {verification.verification_id} flagged evidence for human review.",
                created_at=now,
            )
            self._db.add(review)
            self._db.flush()
            review_id = review.review_id

        ver_row = self._db.get(FieldVerification, verification.verification_id)
        if ver_row is not None:
            ver_row.linked_review_id = review_id

        grievance = self._db.get(Grievance, grievance_id)
        if grievance is not None and grievance.status != "HUMAN_REVIEW":
            allowed_next = ALLOWED_STATUS_TRANSITIONS.get(grievance.status, set())
            if "HUMAN_REVIEW" in allowed_next:
                old_status = grievance.status
                grievance.status = "HUMAN_REVIEW"
                grievance.policy_decision = "HUMAN_REVIEW"
                grievance.version = int(grievance.version) + 1
                self._db.add(
                    StatusHistory(
                        grievance_id=grievance_id,
                        from_status=old_status,
                        to_status="HUMAN_REVIEW",
                        actor_type="AI_SYSTEM",
                        actor_id="field_verification_engine",
                        note=f"Doubtful field evidence ({public_reference}) routed for authorized human review.",
                        created_at=now,
                    )
                )
        write_audit_event(
            self._db,
            actor_type="AI_SYSTEM",
            actor_id="field_verification_engine",
            agent_name="field_verification_engine",
            model_version="e04-forensics-v1",
            action="FIELD_EVIDENCE_ROUTED_TO_HUMAN_REVIEW",
            entity_type="human_review",
            entity_id=review_id,
            reasoning_summary=f"Linked verification {verification.verification_id} to HumanReview queue ({', '.join(merged_codes[:6])}).",
            policy_rule="E04_DOUBTFUL_EVIDENCE_REVIEW_GATE",
            input_ref=public_reference,
            output_ref=review_id,
            result="PENDING_REVIEW",
        )
        return review_id


def _map_extension01_evidence_mode(raw_mode: str | None, *, policy_version: str) -> str | None:
    """Translate Extension 01's `'standard'` evidence_mode cleanly for Extension 04."""
    cleaned = str(raw_mode or "").strip().lower()
    if not cleaned:
        return None
    if cleaned == "standard":
        ver = str(policy_version or "V1").strip().upper()
        return "legacy_optional" if ver in {"V1", "V2"} else "officer_note"
    return cleaned


def _resolve_active_policy_from_session(
    db: Session,
    *,
    grievance: Grievance | None,
    category_id: str | None,
    taluka: str,
) -> tuple[GrievancePolicySnapshot, list[str]]:
    """Read authoritative Extension 01 active policy + taluka rule without mutating DB."""
    from sqlalchemy import inspect as sa_inspect
    from app.db.models import PolicyLocalRule, PolicyVersion

    fallback_taluka = (grievance.broad_location_taluka if grievance is not None else taluka) or taluka
    fallback_locality = grievance.broad_location_locality if grievance is not None else ""
    fallback_submitted_at = grievance.created_at if grievance is not None else None

    if not category_id:
        return build_policy_snapshot_from_mapping(
            None,
            fallback_taluka=fallback_taluka,
            fallback_locality=fallback_locality,
            fallback_submitted_at=fallback_submitted_at,
        )

    cat = db.get(CategoryMaster, category_id)
    if cat is None:
        return build_policy_snapshot_from_mapping(
            None,
            fallback_taluka=fallback_taluka,
            fallback_locality=fallback_locality,
            fallback_submitted_at=fallback_submitted_at,
        )

    bind = db.get_bind()
    inspector = sa_inspect(bind) if bind is not None else None
    policy_version_label = "V1"
    if inspector is not None and inspector.has_table("policy_versions"):
        active_ver = db.scalar(
            select(PolicyVersion)
            .where(PolicyVersion.is_active.is_(True))
            .order_by(PolicyVersion.version_number.desc())
            .limit(1)
        )
        if active_ver is not None and active_ver.version_label:
            policy_version_label = str(active_ver.version_label).strip() or "V1"

    eff_department_id = (grievance.department_id if grievance is not None else None) or cat.responsible_department_id
    local_review = False
    cleaned_taluka = (fallback_taluka or "").strip()
    if cleaned_taluka and inspector is not None and inspector.has_table("policy_local_rules"):
        local_rules = list(
            db.scalars(
                select(PolicyLocalRule).where(PolicyLocalRule.category_id == cat.category_id)
            ).all()
        )
        matched_rule = next(
            (r for r in local_rules if r.taluka.strip().lower() == cleaned_taluka.lower()),
            None,
        )
        if matched_rule is not None:
            eff_department_id = matched_rule.department_id
            local_review = bool(matched_rule.require_review)

    raw_evidence_mode = getattr(cat, "evidence_mode", None) or (
        getattr(grievance, "evidence_mode", None) if grievance is not None else None
    )
    mapped_mode = _map_extension01_evidence_mode(raw_evidence_mode, policy_version=policy_version_label)

    raw_map: dict[str, Any] = {
        "policy_version": policy_version_label,
        "category_id": category_id,
        "department_id": eff_department_id,
        "evidence_mode": mapped_mode,
        "sensitive": bool((grievance.sensitive if grievance is not None else False) or cat.sensitive),
        "identity_hiding": bool(
            (grievance.identity_hiding if grievance is not None else False) or cat.identity_hiding
        ),
        "auto_resolution_allowed": bool(cat.auto_resolution_allowed),
        "require_review": bool(
            (grievance.policy_decision == "HUMAN_REVIEW" if grievance is not None else False)
            or local_review
        ),
        "broad_location_taluka": fallback_taluka,
        "broad_location_locality": fallback_locality,
        "submitted_at": fallback_submitted_at,
    }
    return build_policy_snapshot_from_mapping(
        raw_map,
        fallback_taluka=fallback_taluka,
        fallback_locality=fallback_locality,
        fallback_submitted_at=fallback_submitted_at,
    )


class Extension01EvidencePolicyProvider:
    """Authoritative Extension 01 dynamic policy provider for Extension 04."""

    def resolve_with_session(
        self,
        db: Session,
        *,
        grievance: Grievance | None = None,
        grievance_id: str,
        category_id: str | None,
        taluka: str,
    ) -> tuple[GrievancePolicySnapshot, list[str]]:
        target_grievance = grievance or db.get(Grievance, grievance_id)
        effective_category_id = category_id or (target_grievance.category_id if target_grievance is not None else None)
        return _resolve_active_policy_from_session(
            db,
            grievance=target_grievance,
            category_id=effective_category_id,
            taluka=taluka,
        )

    def resolve_evidence_policy(
        self,
        *,
        grievance_id: str,
        category_id: str | None,
        taluka: str,
    ) -> tuple[GrievancePolicySnapshot, list[str]]:
        from app.db.session import SessionLocal

        with SessionLocal() as db:
            return self.resolve_with_session(
                db,
                grievance_id=grievance_id,
                category_id=category_id,
                taluka=taluka,
            )


def resolve_policy_from_db(
    db: Session,
    grievance: Grievance,
    *,
    dynamic_policy_provider: EvidencePolicyProvider | None = None,
) -> GrievancePolicySnapshot:
    """Resolve authoritative policy snapshot (Extension 01 live policy + conservative fallback)."""
    if dynamic_policy_provider is not None:
        if isinstance(dynamic_policy_provider, Extension01EvidencePolicyProvider):
            snap, _warnings = dynamic_policy_provider.resolve_with_session(
                db,
                grievance=grievance,
                grievance_id=grievance.grievance_id,
                category_id=grievance.category_id,
                taluka=grievance.broad_location_taluka,
            )
            return snap
        snap, _warnings = dynamic_policy_provider.resolve_evidence_policy(
            grievance_id=grievance.grievance_id,
            category_id=grievance.category_id,
            taluka=grievance.broad_location_taluka,
        )
        return snap

    snap, _warnings = _resolve_active_policy_from_session(
        db,
        grievance=grievance,
        category_id=grievance.category_id,
        taluka=grievance.broad_location_taluka,
    )
    return snap


def resolve_citizen_owner_actor_id(db: Session, grievance: Grievance) -> str | None:
    """Map a grievance's `citizen_session_id` to its registered `actor_id` if present."""
    acct = db.scalar(
        select(CitizenAccount.actor_id).where(
            CitizenAccount.citizen_session_id == grievance.citizen_session_id
        )
    )
    return str(acct) if acct else None


class TransactionalFieldVerificationService(FieldVerificationService):
    """Wraps mutating Extension 04 methods with canonical Grievance row locking & atomic commit."""

    def __init__(self, *, db: Session, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._db = db

    def upload_evidence(self, *, grievance_id: str, **kwargs: Any):  # type: ignore[override]
        with sqlite_entity_lock_scope(self._db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
            try:
                grievance = lock_grievance_for_update(self._db, grievance_id)
                result = super().upload_evidence(grievance_id=grievance_id, **kwargs)
                _rec, replay = result
                if not replay:
                    grievance.version = int(grievance.version) + 1
                self._db.commit()
                return result
            except Exception:
                self._db.rollback()
                raise

    def run_field_verification(self, *, grievance_id: str, **kwargs: Any):  # type: ignore[override]
        with sqlite_entity_lock_scope(self._db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
            try:
                lock_grievance_for_update(self._db, grievance_id)
                result = super().run_field_verification(grievance_id=grievance_id, **kwargs)
                self._db.commit()
                return result
            except Exception:
                self._db.rollback()
                raise

    def request_additional_evidence(self, *, grievance_id: str, **kwargs: Any):  # type: ignore[override]
        with sqlite_entity_lock_scope(self._db, [(ENTITY_NS_GRIEVANCE, grievance_id)]):
            try:
                lock_grievance_for_update(self._db, grievance_id)
                result = super().request_additional_evidence(grievance_id=grievance_id, **kwargs)
                self._db.commit()
                return result
            except Exception:
                self._db.rollback()
                raise

    def record_review_approval(
        self,
        *,
        grievance_id: str,
        verification_id: str,
        decision: str,
        reason: str,
        actor: ActorRef,
        policy: GrievancePolicySnapshot,
        evidence_target: str | None = None,
        now: datetime | None = None,
    ) -> ReviewApprovalRecord:
        # Resolve linked HumanReview ID before lock acquisition so we follow the exact
        # canonical lock order `(Grievance -> HumanReview)` used by grievance_service.py.
        ver_lookup = self._db.get(FieldVerification, verification_id)
        candidate_review_id: str | None = (
            ver_lookup.linked_review_id
            if (ver_lookup is not None and ver_lookup.grievance_id == grievance_id)
            else None
        )
        if candidate_review_id is None:
            pending_rows = list(
                self._db.scalars(
                    select(HumanReview).where(
                        HumanReview.grievance_id == grievance_id,
                        HumanReview.decision == "PENDING",
                    )
                )
            )
            for row in pending_rows:
                try:
                    codes = json.loads(row.reason_codes_json or "[]")
                except Exception:
                    codes = []
                if isinstance(codes, list) and "FIELD_EVIDENCE_REVIEW_REQUIRED" in codes:
                    candidate_review_id = row.review_id
                    break

        lock_entities: list[tuple[str, str]] = [(ENTITY_NS_GRIEVANCE, grievance_id)]
        if candidate_review_id is not None:
            lock_entities.append((ENTITY_NS_HUMAN_REVIEW, candidate_review_id))

        with sqlite_entity_lock_scope(self._db, lock_entities):
            try:
                grievance = lock_grievance_for_update(self._db, grievance_id)
                saved = super().record_review_approval(
                    grievance_id=grievance_id,
                    verification_id=verification_id,
                    decision=decision,
                    reason=reason,
                    actor=actor,
                    policy=policy,
                    evidence_target=evidence_target,
                    now=now,
                )
                self._sync_linked_human_review(
                    grievance=grievance,
                    candidate_review_id=candidate_review_id,
                    verification_id=verification_id,
                    saved=saved,
                    actor=actor,
                    policy=policy,
                    evidence_target=evidence_target,
                )
                self._db.commit()
                return saved
            except Exception:
                self._db.rollback()
                raise

    def _sync_linked_human_review(
        self,
        *,
        grievance: Grievance,
        candidate_review_id: str | None,
        verification_id: str,
        saved: ReviewApprovalRecord,
        actor: ActorRef,
        policy: GrievancePolicySnapshot,
        evidence_target: str | None = None,
    ) -> None:
        """Transactionally synchronize linked HumanReview ONLY when no non-E04/sensitive holds remain."""
        if candidate_review_id is None:
            return
        from app.db.models import FieldEvidenceApproval
        from app.services.grievance_service import ALLOWED_STATUS_TRANSITIONS

        review = lock_human_review_for_update(self._db, candidate_review_id)
        approval_row = self._db.get(FieldEvidenceApproval, saved.approval_id)
        if approval_row is not None and approval_row.linked_review_id is None:
            approval_row.linked_review_id = candidate_review_id
        if review.grievance_id != grievance.grievance_id or review.decision != "PENDING":
            return

        latest = self.repository.get_latest_verification(grievance.grievance_id)
        e04_codes: set[str] = {"FIELD_EVIDENCE_REVIEW_REQUIRED"}
        if latest is not None and latest.verification_id == verification_id:
            e04_codes.update(f.code for f in latest.suspicious)

        try:
            prior_raw = json.loads(review.reason_codes_json or "[]")
            prior_codes = [str(c) for c in prior_raw] if isinstance(prior_raw, list) else []
        except Exception:
            prior_codes = []

        remaining_non_e04 = [c for c in prior_codes if c not in e04_codes]
        policy_holds_review = bool(
            policy.sensitive
            or policy.identity_hiding
            or not policy.auto_resolution_allowed
            or grievance.sensitive
            or grievance.identity_hiding
        )
        if remaining_non_e04 or policy_holds_review:
            write_audit_event(
                self._db,
                actor_type=actor.actor_type,  # type: ignore[arg-type]
                actor_id=actor.actor_id,
                agent_name="field_verification_engine",
                model_version="e04-forensics-v1",
                action="FIELD_EVIDENCE_LINKED_REVIEW_RETAINED",
                entity_type="human_review",
                entity_id=review.review_id,
                reasoning_summary=(
                    f"Recorded evidence decision={saved.decision} for {verification_id}, "
                    "but kept linked HumanReview PENDING because unrelated or sensitive policy holds remain."
                ),
                policy_rule="E04_PRESERVE_UNRELATED_REVIEW_HOLDS",
                input_ref=verification_id,
                output_ref="PENDING",
                result="RETAINED",
            )
            return

        # All pending reason codes on this HumanReview belong solely to Extension 04.
        # Synchronize decision and transition safely (NEVER auto-close to RESOLVED/CLOSED!).
        review.decision = saved.decision
        review.reviewer_id = actor.actor_id
        review.reason = saved.reason
        review.reviewed_at = saved.decided_at
        review.version = int(review.version) + 1

        # Determine compatible target status for INFO_REQUESTED:
        # - OFFICER_AFTER (default when BEFORE exists or omitted): return to IN_PROGRESS so the
        #   field officer supplies replacement repair evidence (NOT WAITING_FOR_CITIZEN!).
        # - CITIZEN_BEFORE / BOTH: move to WAITING_FOR_CITIZEN with explicit ownership in history.
        effective_target = (
            evidence_target
            if evidence_target in {"OFFICER_AFTER", "CITIZEN_BEFORE", "BOTH"}
            else "OFFICER_AFTER"
        )
        info_req_status = (
            "WAITING_FOR_CITIZEN"
            if effective_target in {"CITIZEN_BEFORE", "BOTH"}
            else "IN_PROGRESS"
        )
        target_status_map = {
            "APPROVED": "IN_PROGRESS",
            "INFO_REQUESTED": info_req_status,
            "REASSIGNED": "ASSIGNED",
            "REJECTED": "IN_PROGRESS",
        }
        next_status = target_status_map.get(saved.decision, "IN_PROGRESS")
        old_status = grievance.status
        if old_status == "HUMAN_REVIEW" and next_status in ALLOWED_STATUS_TRANSITIONS.get(old_status, set()):
            grievance.status = next_status
            from app.services.silent_citizen_service import sync_waiting_for_citizen_metadata

            sync_waiting_for_citizen_metadata(
                grievance,
                old_status=old_status,
                new_status=next_status,
                now=saved.decided_at,
            )
            # Clear ONLY the E04-triggered HUMAN_REVIEW policy_decision on non-sensitive cases so
            # subsequent direct resolution attempts hit the authoritative Extension 04 guard
            # (FIELD_VERIFICATION_REJECTED / ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER) instead of
            # the generic BR-03 pending-human-review error.
            if saved.decision in {"APPROVED", "REJECTED", "INFO_REQUESTED"}:
                grievance.policy_decision = "AUTO_ELIGIBLE"
            grievance.version = int(grievance.version) + 1
            recipient_note = (
                f" Requested from={effective_target}."
                if saved.decision == "INFO_REQUESTED"
                else ""
            )
            self._db.add(
                StatusHistory(
                    grievance_id=grievance.grievance_id,
                    from_status=old_status,
                    to_status=next_status,
                    actor_type=actor.actor_type,
                    actor_id=actor.actor_id,
                    note=(
                        f"Linked field-evidence review {saved.decision} "
                        f"(verification={verification_id});{recipient_note} grievance NOT auto-closed."
                    ),
                    created_at=saved.decided_at,
                )
            )

        write_audit_event(
            self._db,
            actor_type=actor.actor_type,  # type: ignore[arg-type]
            actor_id=actor.actor_id,
            agent_name="field_verification_engine",
            model_version="e04-forensics-v1",
            action="FIELD_EVIDENCE_LINKED_REVIEW_SYNCED",
            entity_type="human_review",
            entity_id=review.review_id,
            reasoning_summary=(
                f"Synchronized E04-only HumanReview {review.review_id} to decision={saved.decision}; "
                f"grievance status {old_status} -> {grievance.status} (no auto-close)."
            ),
            policy_rule="E04_LINKED_REVIEW_SYNC",
            input_ref=verification_id,
            output_ref=saved.decision,
            result="SUCCESS",
        )


def _resolve_active_settings(request: Request | None, fallback: Settings) -> Settings:
    if request is not None:
        state_settings = getattr(request.app.state, "settings", None)
        if isinstance(state_settings, Settings):
            return state_settings
    return fallback


def build_production_fv_service(
    db: Session,
    *,
    app_settings: Settings = settings,
    storage_dir: Path | str | None = None,
    enable_gemini: bool = True,
) -> TransactionalFieldVerificationService:
    """Build real SQLAlchemy-backed transactional FieldVerificationService (zero in-memory fallback)."""
    import os

    global _STORAGE_WARNING_EMITTED
    repo = SqlAlchemyEvidenceRepository(session=db, use_app_models=True)
    configured_dir = storage_dir or getattr(app_settings, "evidence_storage_dir", None)
    storage: EvidenceStorageBackend
    if configured_dir is not None:
        storage = LocalSafeEvidenceStorage(Path(configured_dir))
    else:
        backend_choice = (
            os.getenv("EVIDENCE_STORAGE_BACKEND")
            or getattr(app_settings, "evidence_storage_backend", "local")
            or "local"
        ).strip().lower()
        require_durable_env = os.getenv("EVIDENCE_REQUIRE_DURABLE_STORAGE")
        require_durable = (
            require_durable_env.strip().lower() in {"1", "true", "yes"}
            if require_durable_env is not None
            else bool(getattr(app_settings, "evidence_require_durable_storage", False))
        )
        if backend_choice == "supabase":
            storage = build_configured_evidence_storage(
                is_production=app_settings.is_production(),
                backend_choice="supabase",
                require_durable=require_durable,
                supabase_url=os.getenv("SUPABASE_URL") or getattr(app_settings, "supabase_url", ""),
                supabase_bucket=(
                    os.getenv("SUPABASE_EVIDENCE_BUCKET")
                    or getattr(app_settings, "supabase_evidence_bucket", "")
                ),
                supabase_service_role_key=(
                    os.getenv("SUPABASE_SERVICE_ROLE_KEY")
                    or getattr(app_settings, "supabase_service_role_key", "")
                ),
            )
        elif app_settings.is_production() and require_durable:
            storage = build_configured_evidence_storage(
                is_production=True,
                backend_choice=backend_choice,
                require_durable=True,
            )
        else:
            storage = LocalSafeEvidenceStorage(DEFAULT_EVIDENCE_STORAGE_DIR)

    if app_settings.is_production() and isinstance(storage, LocalSafeEvidenceStorage) and not _STORAGE_WARNING_EMITTED:
        logger.warning(
            "Extension 04 is using LocalSafeEvidenceStorage (ephemeral disk). "
            "Configure a durable private object store (e.g., private Supabase Storage bucket) before multi-replica production."
        )
        _STORAGE_WARNING_EMITTED = True
    vision_client = (
        GeminiVisionAdapter(GeminiStructuredClient(app_settings=app_settings))
        if enable_gemini and app_settings.gemini_api_key.strip()
        else None
    )
    return TransactionalFieldVerificationService(
        db=db,
        repository=repo,
        storage=storage,
        vision_client=vision_client,
        audit_sink=SqlAlchemyAuditSink(db),
        review_bridge=ExistingHumanReviewBridge(db),
        require_officer_department_scope=app_settings.is_production(),
    )


def build_dependency_overrides(
    *,
    app_settings: Settings = settings,
    storage_dir: Path | str | None = None,
    enable_gemini: bool = True,
) -> dict[Any, Any]:
    """Return FastAPI `dependency_overrides` map mounted by `backend/app/main.py`."""

    def _actor(actor: ActorContext = Depends(get_current_actor)) -> ActorRef:
        return actor_context_to_ref(actor)

    def _service(request: Request, db: Session = Depends(get_db)) -> FieldVerificationService:
        active = _resolve_active_settings(request, app_settings)
        return build_production_fv_service(
            db,
            app_settings=active,
            storage_dir=storage_dir,
            enable_gemini=enable_gemini,
        )

    def _case(id_or_ref: str, request: Request, db: Session = Depends(get_db)) -> GrievanceCaseContext:
        grievance = db.scalar(
            select(Grievance).where(
                (Grievance.grievance_id == id_or_ref) | (Grievance.public_reference == id_or_ref)
            )
        )
        if grievance is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
        provider = getattr(request.app.state, "evidence_policy_provider", None)
        return GrievanceCaseContext(
            grievance_id=grievance.grievance_id,
            public_reference=grievance.public_reference,
            complaint_text=grievance.normalised_text or grievance.original_text,
            category_label=grievance.category_id or "UNRESOLVED",
            citizen_owner_id=resolve_citizen_owner_actor_id(db, grievance),
            policy=resolve_policy_from_db(db, grievance, dynamic_policy_provider=provider),
        )

    def _case_by_evidence(evidence_id: str, request: Request, db: Session = Depends(get_db)) -> GrievanceCaseContext:
        ev = db.get(GrievanceEvidence, evidence_id)
        if ev is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evidence not found.")
        grievance = db.get(Grievance, ev.grievance_id)
        if grievance is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
        provider = getattr(request.app.state, "evidence_policy_provider", None)
        return GrievanceCaseContext(
            grievance_id=grievance.grievance_id,
            public_reference=grievance.public_reference,
            complaint_text=grievance.normalised_text or grievance.original_text,
            category_label=grievance.category_id or "UNRESOLVED",
            citizen_owner_id=resolve_citizen_owner_actor_id(db, grievance),
            policy=resolve_policy_from_db(db, grievance, dynamic_policy_provider=provider),
        )

    return {
        get_fv_actor: _actor,
        get_fv_service: _service,
        resolve_fv_case: _case,
        resolve_fv_case_by_evidence_id: _case_by_evidence,
    }
