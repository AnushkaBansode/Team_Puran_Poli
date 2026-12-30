"""SQLAlchemy 2.0 evidence repository for Extension 04.

Phase 3B update:
- Supports BOTH an active caller-owned `Session` (atomic transaction sharing with
  `grievance_service.update_grievance_status()` and locked evidence mutations) AND a
  standalone `Engine` (used by isolated Phase 3 unit tests).
- Reuses the registered ORM models from `app.db.models` (`GrievanceEvidence`,
  `FieldVerification`, `FieldEvidenceApproval`) when `session` is provided, and keeps
  an isolated `FieldVerificationBase` fallback for standalone tests without full app schema.
"""

from __future__ import annotations

from contextlib import nullcontext
from datetime import datetime, timezone
import json
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    Engine,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    select,
    update,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from app.schemas.field_verification_models import (
    EvidenceRecord,
    EvidenceRole,
    ExifMetadata,
    FieldVerificationResult,
    ImageFingerprints,
    ImageQualityMetrics,
    ReviewApprovalRecord,
    SimilarityMatch,
    VerificationFinding,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


class FieldVerificationBase(DeclarativeBase):
    """Isolated declarative base used ONLY by standalone Phase 2/3 tests without full app tables."""


class GrievanceEvidenceRow(FieldVerificationBase):
    __tablename__ = "grievance_evidence"
    __table_args__ = (
        UniqueConstraint("grievance_id", "idempotency_key", name="uq_fv_evidence_grv_idem"),
        UniqueConstraint("grievance_id", "evidence_role", "evidence_version", name="uq_fv_evidence_role_ver"),
        Index("ix_fv_evidence_grv_role_active", "grievance_id", "evidence_role", "is_active"),
        Index("ix_fv_evidence_sha256", "sha256_hash"),
        Index("ix_fv_evidence_dhash", "dhash_64"),
        Index("ix_fv_evidence_phash", "phash_64"),
        Index("ix_fv_evidence_uploaded_at", "uploaded_at"),
    )

    evidence_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    grievance_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    public_reference: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    evidence_role: Mapped[str] = mapped_column(String(16), nullable=False)
    evidence_version: Mapped[int] = mapped_column(Integer, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    uploaded_by_actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    uploaded_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    uploaded_by_department_id: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    original_filename_sanitized: Mapped[str] = mapped_column(String(120), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(32), nullable=False)
    image_format: Mapped[str] = mapped_column(String(16), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    storage_key: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    sha256_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    dhash_64: Mapped[str | None] = mapped_column(String(16), nullable=True)
    phash_64: Mapped[str | None] = mapped_column(String(16), nullable=True)
    fingerprints_json: Mapped[str] = mapped_column(Text, nullable=False)
    quality_json: Mapped[str] = mapped_column(Text, nullable=False)
    exif_json: Mapped[str] = mapped_column(Text, nullable=False)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    decoder_used: Mapped[str] = mapped_column(String(32), nullable=False, default="pillow")


class FieldVerificationRow(FieldVerificationBase):
    __tablename__ = "field_verifications"
    __table_args__ = (
        UniqueConstraint("grievance_id", "idempotency_key", name="uq_fv_result_grv_idem"),
        Index("ix_fv_verifications_grv_created", "grievance_id", "created_at"),
        Index("ix_fv_verifications_outcome", "outcome"),
    )

    verification_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    grievance_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    public_reference: Mapped[str] = mapped_column(String(32), nullable=False)
    policy_version: Mapped[str] = mapped_column(String(32), nullable=False)
    evidence_mode: Mapped[str] = mapped_column(String(32), nullable=False)
    before_evidence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("grievance_evidence.evidence_id"), nullable=True
    )
    before_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    after_evidence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("grievance_evidence.evidence_id"), nullable=True
    )
    after_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    human_review_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    additional_evidence_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ai_assessment_status: Mapped[str] = mapped_column(String(32), nullable=False, default="NOT_INVOKED")
    linked_review_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    matched_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    appeared_changed_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    suspicious_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    uncertain_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    missing_evidence_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    supporting_reasons_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    similarity_matches_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    distance_km_before_after: Mapped[float | None] = mapped_column(Float, nullable=True)
    distance_km_from_reference: Mapped[float | None] = mapped_column(Float, nullable=True)
    recommended_next_action: Mapped[str] = mapped_column(Text, nullable=False)
    advisory_disclaimer: Mapped[str] = mapped_column(Text, nullable=False)
    created_by_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class FieldEvidenceApprovalRow(FieldVerificationBase):
    __tablename__ = "field_evidence_approvals"
    __table_args__ = (
        Index("ix_fv_approvals_grv_decided", "grievance_id", "decided_at"),
        Index("ix_fv_approvals_verification", "verification_id"),
    )

    approval_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    grievance_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    verification_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("field_verifications.verification_id"), nullable=False
    )
    linked_review_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    before_evidence_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    before_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    after_evidence_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    after_evidence_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reviewer_actor_id: Mapped[str] = mapped_column(String(80), nullable=False)
    decision: Mapped[str] = mapped_column(String(32), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


def _row_to_evidence(row: Any) -> EvidenceRecord:
    return EvidenceRecord(
        evidence_id=row.evidence_id,
        grievance_id=row.grievance_id,
        public_reference=row.public_reference,
        evidence_role=row.evidence_role,
        evidence_version=row.evidence_version,
        is_active=row.is_active,
        uploaded_by_actor_type=row.uploaded_by_actor_type,
        uploaded_by_actor_id=row.uploaded_by_actor_id,
        uploaded_by_department_id=row.uploaded_by_department_id,
        uploaded_at=_ensure_utc(row.uploaded_at) or _utcnow(),
        idempotency_key=row.idempotency_key,
        original_filename_sanitized=row.original_filename_sanitized,
        mime_type=row.mime_type,
        image_format=row.image_format,
        file_size_bytes=row.file_size_bytes,
        storage_key=row.storage_key,
        sha256_hash=row.sha256_hash,
        fingerprints=ImageFingerprints.model_validate_json(row.fingerprints_json),
        quality=ImageQualityMetrics.model_validate_json(row.quality_json),
        exif=ExifMetadata.model_validate_json(row.exif_json),
        sensitive=row.sensitive,
        identity_hiding=row.identity_hiding,
        decoder_used=row.decoder_used,
    )


def _row_to_verification(row: Any) -> FieldVerificationResult:
    return FieldVerificationResult(
        verification_id=row.verification_id,
        grievance_id=row.grievance_id,
        public_reference=row.public_reference,
        policy_version=row.policy_version,
        evidence_mode=row.evidence_mode,
        before_evidence_id=row.before_evidence_id,
        before_evidence_version=row.before_evidence_version,
        after_evidence_id=row.after_evidence_id,
        after_evidence_version=row.after_evidence_version,
        idempotency_key=row.idempotency_key,
        outcome=row.outcome,
        human_review_required=row.human_review_required,
        additional_evidence_required=row.additional_evidence_required,
        ai_assessment_status=row.ai_assessment_status,
        linked_review_id=row.linked_review_id,
        matched=[VerificationFinding.model_validate(x) for x in json.loads(row.matched_json)],
        appeared_changed=[VerificationFinding.model_validate(x) for x in json.loads(row.appeared_changed_json)],
        suspicious=[VerificationFinding.model_validate(x) for x in json.loads(row.suspicious_json)],
        uncertain=[VerificationFinding.model_validate(x) for x in json.loads(row.uncertain_json)],
        missing_evidence=list(json.loads(row.missing_evidence_json)),
        supporting_reasons=list(json.loads(row.supporting_reasons_json)),
        similarity_matches=[SimilarityMatch.model_validate(x) for x in json.loads(row.similarity_matches_json)],
        distance_km_before_after=row.distance_km_before_after,
        distance_km_from_reference=row.distance_km_from_reference,
        recommended_next_action=row.recommended_next_action,
        advisory_disclaimer=row.advisory_disclaimer,
        created_by_actor_id=row.created_by_actor_id,
        created_at=_ensure_utc(row.created_at) or _utcnow(),
    )


def _row_to_approval(row: Any) -> ReviewApprovalRecord:
    return ReviewApprovalRecord(
        approval_id=row.approval_id,
        grievance_id=row.grievance_id,
        verification_id=row.verification_id,
        linked_review_id=row.linked_review_id,
        before_evidence_id=row.before_evidence_id,
        before_evidence_version=row.before_evidence_version,
        after_evidence_id=row.after_evidence_id,
        after_evidence_version=row.after_evidence_version,
        reviewer_actor_id=row.reviewer_actor_id,
        decision=row.decision,
        reason=row.reason,
        decided_at=_ensure_utc(row.decided_at) or _utcnow(),
    )


class SqlAlchemyEvidenceRepository:
    """Portable SQLAlchemy 2.0 repository supporting shared-session OR standalone-engine mode."""

    def __init__(
        self,
        engine: Engine | None = None,
        *,
        session: Session | None = None,
        use_app_models: bool = False,
        create_isolated_tables: bool = False,
    ) -> None:
        if session is None and engine is None:
            raise ValueError("Provide either an active SQLAlchemy Session or Engine.")
        self._external_session = session
        self.engine = engine or (session.get_bind() if session is not None else None)
        self._session_factory = (
            sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
            if (session is None and engine is not None)
            else None
        )
        if use_app_models:
            from app.db.models import FieldEvidenceApproval, FieldVerification, GrievanceEvidence

            self._ev_cls: Any = GrievanceEvidence
            self._ver_cls: Any = FieldVerification
            self._app_cls: Any = FieldEvidenceApproval
        else:
            self._ev_cls = GrievanceEvidenceRow
            self._ver_cls = FieldVerificationRow
            self._app_cls = FieldEvidenceApprovalRow
            if create_isolated_tables and engine is not None:
                FieldVerificationBase.metadata.create_all(engine)

    def _session_ctx(self):
        if self._external_session is not None:
            return nullcontext(self._external_session)
        assert self._session_factory is not None
        return self._session_factory()

    def _flush_or_commit(self, db: Session) -> None:
        if self._external_session is not None:
            db.flush()
        else:
            db.commit()

    def get_evidence_by_id(self, evidence_id: str) -> EvidenceRecord | None:
        with self._session_ctx() as db:
            row = db.get(self._ev_cls, evidence_id)
            return _row_to_evidence(row) if row is not None else None

    def get_evidence_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> EvidenceRecord | None:
        with self._session_ctx() as db:
            row = db.scalar(
                select(self._ev_cls).where(
                    self._ev_cls.grievance_id == grievance_id,
                    self._ev_cls.idempotency_key == idempotency_key,
                )
            )
            return _row_to_evidence(row) if row is not None else None

    def list_evidence_for_grievance(
        self, grievance_id: str, *, role: EvidenceRole | None = None, active_only: bool = False
    ) -> list[EvidenceRecord]:
        stmt = select(self._ev_cls).where(self._ev_cls.grievance_id == grievance_id)
        if role is not None:
            stmt = stmt.where(self._ev_cls.evidence_role == role)
        if active_only:
            stmt = stmt.where(self._ev_cls.is_active.is_(True))
        stmt = stmt.order_by(self._ev_cls.uploaded_at.asc(), self._ev_cls.evidence_version.asc())
        with self._session_ctx() as db:
            return [_row_to_evidence(r) for r in db.scalars(stmt).all()]

    def list_all_evidence_for_matching(self) -> list[EvidenceRecord]:
        with self._session_ctx() as db:
            rows = db.scalars(select(self._ev_cls).order_by(self._ev_cls.uploaded_at.asc())).all()
            return [_row_to_evidence(r) for r in rows]

    def save_evidence(self, record: EvidenceRecord, *, deactivate_previous_role: bool = True) -> EvidenceRecord:
        with self._session_ctx() as db:
            if deactivate_previous_role:
                db.execute(
                    update(self._ev_cls)
                    .where(
                        self._ev_cls.grievance_id == record.grievance_id,
                        self._ev_cls.evidence_role == record.evidence_role,
                        self._ev_cls.is_active.is_(True),
                    )
                    .values(is_active=False)
                )
            db.add(
                self._ev_cls(
                    evidence_id=record.evidence_id,
                    grievance_id=record.grievance_id,
                    public_reference=record.public_reference,
                    evidence_role=record.evidence_role,
                    evidence_version=record.evidence_version,
                    is_active=record.is_active,
                    uploaded_by_actor_type=record.uploaded_by_actor_type,
                    uploaded_by_actor_id=record.uploaded_by_actor_id,
                    uploaded_by_department_id=record.uploaded_by_department_id,
                    uploaded_at=record.uploaded_at,
                    idempotency_key=record.idempotency_key,
                    original_filename_sanitized=record.original_filename_sanitized,
                    mime_type=record.mime_type,
                    image_format=record.image_format,
                    file_size_bytes=record.file_size_bytes,
                    storage_key=record.storage_key,
                    sha256_hash=record.sha256_hash,
                    dhash_64=record.fingerprints.dhash_64,
                    phash_64=record.fingerprints.phash_64,
                    fingerprints_json=record.fingerprints.model_dump_json(),
                    quality_json=record.quality.model_dump_json(),
                    exif_json=record.exif.model_dump_json(),
                    sensitive=record.sensitive,
                    identity_hiding=record.identity_hiding,
                    decoder_used=record.decoder_used,
                )
            )
            self._flush_or_commit(db)
        return record

    def get_verification_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> FieldVerificationResult | None:
        with self._session_ctx() as db:
            row = db.scalar(
                select(self._ver_cls).where(
                    self._ver_cls.grievance_id == grievance_id,
                    self._ver_cls.idempotency_key == idempotency_key,
                )
            )
            return _row_to_verification(row) if row is not None else None

    def save_verification(self, result: FieldVerificationResult) -> FieldVerificationResult:
        with self._session_ctx() as db:
            db.add(
                self._ver_cls(
                    verification_id=result.verification_id,
                    grievance_id=result.grievance_id,
                    public_reference=result.public_reference,
                    policy_version=result.policy_version,
                    evidence_mode=result.evidence_mode,
                    before_evidence_id=result.before_evidence_id,
                    before_evidence_version=result.before_evidence_version,
                    after_evidence_id=result.after_evidence_id,
                    after_evidence_version=result.after_evidence_version,
                    idempotency_key=result.idempotency_key,
                    outcome=result.outcome,
                    human_review_required=result.human_review_required,
                    additional_evidence_required=result.additional_evidence_required,
                    ai_assessment_status=result.ai_assessment_status,
                    matched_json=json.dumps([x.model_dump(mode="json") for x in result.matched]),
                    appeared_changed_json=json.dumps([x.model_dump(mode="json") for x in result.appeared_changed]),
                    suspicious_json=json.dumps([x.model_dump(mode="json") for x in result.suspicious]),
                    uncertain_json=json.dumps([x.model_dump(mode="json") for x in result.uncertain]),
                    missing_evidence_json=json.dumps(result.missing_evidence),
                    supporting_reasons_json=json.dumps(result.supporting_reasons),
                    similarity_matches_json=json.dumps(
                        [x.model_dump(mode="json") for x in result.similarity_matches]
                    ),
                    distance_km_before_after=result.distance_km_before_after,
                    distance_km_from_reference=result.distance_km_from_reference,
                    recommended_next_action=result.recommended_next_action,
                    advisory_disclaimer=result.advisory_disclaimer,
                    created_by_actor_id=result.created_by_actor_id,
                    created_at=result.created_at,
                )
            )
            self._flush_or_commit(db)
        return result

    def list_verifications_for_grievance(self, grievance_id: str) -> list[FieldVerificationResult]:
        with self._session_ctx() as db:
            rows = db.scalars(
                select(self._ver_cls)
                .where(self._ver_cls.grievance_id == grievance_id)
                .order_by(self._ver_cls.created_at.asc())
            ).all()
            return [_row_to_verification(r) for r in rows]

    def get_latest_verification(self, grievance_id: str) -> FieldVerificationResult | None:
        items = self.list_verifications_for_grievance(grievance_id)
        return items[-1] if items else None

    def save_review_approval(self, approval: ReviewApprovalRecord) -> ReviewApprovalRecord:
        with self._session_ctx() as db:
            db.add(
                self._app_cls(
                    approval_id=approval.approval_id,
                    grievance_id=approval.grievance_id,
                    verification_id=approval.verification_id,
                    before_evidence_id=approval.before_evidence_id,
                    before_evidence_version=approval.before_evidence_version,
                    after_evidence_id=approval.after_evidence_id,
                    after_evidence_version=approval.after_evidence_version,
                    reviewer_actor_id=approval.reviewer_actor_id,
                    decision=approval.decision,
                    reason=approval.reason,
                    decided_at=approval.decided_at,
                )
            )
            self._flush_or_commit(db)
        return approval

    def list_review_approvals_for_grievance(self, grievance_id: str) -> list[ReviewApprovalRecord]:
        with self._session_ctx() as db:
            rows = db.scalars(
                select(self._app_cls)
                .where(self._app_cls.grievance_id == grievance_id)
                .order_by(self._app_cls.decided_at.asc())
            ).all()
            return [_row_to_approval(r) for r in rows]


def build_migration_proposal_spec() -> dict[str, Any]:
    """Document proposed Alembic migration metadata for team approval."""
    return {
        "tables": ["grievance_evidence", "field_verifications", "field_evidence_approvals"],
        "develop_parent_revision": "0010_cache_ratelimit_indexes",
        "proposed_revision_for_develop_pr": "0011_field_verification (rename to 0012_field_verification if 0011_staff_accounts from main merges first)",
        "main_conflict_warning": "origin/main already uses revision ID 0011_staff_accounts; NEVER create a duplicate or blind dual-head.",
        "postgresql_compatible": True,
    }
