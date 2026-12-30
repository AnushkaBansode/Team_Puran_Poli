"""Independent repository interfaces for Extension 04 evidence & verification records.

Uses isolated local SQLite or in-memory backends during Phase 2 so we do NOT alter shared
`backend/app/db/models.py`, create conflicting Alembic migrations, or touch Supabase.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Protocol

from app.schemas.field_verification_models import (
    EvidenceRecord,
    EvidenceRole,
    FieldVerificationResult,
    ReviewApprovalRecord,
)


class EvidenceRepository(Protocol):
    """Repository protocol swappable with SQLAlchemy ORM in Phase 3 after migration approval."""

    def get_evidence_by_id(self, evidence_id: str) -> EvidenceRecord | None: ...

    def get_evidence_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> EvidenceRecord | None: ...

    def list_evidence_for_grievance(
        self, grievance_id: str, *, role: EvidenceRole | None = None, active_only: bool = False
    ) -> list[EvidenceRecord]: ...

    def list_all_evidence_for_matching(self) -> list[EvidenceRecord]: ...

    def save_evidence(self, record: EvidenceRecord, *, deactivate_previous_role: bool = True) -> EvidenceRecord: ...

    def get_verification_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> FieldVerificationResult | None: ...

    def save_verification(self, result: FieldVerificationResult) -> FieldVerificationResult: ...

    def list_verifications_for_grievance(self, grievance_id: str) -> list[FieldVerificationResult]: ...

    def get_latest_verification(self, grievance_id: str) -> FieldVerificationResult | None: ...

    def save_review_approval(self, approval: ReviewApprovalRecord) -> ReviewApprovalRecord: ...

    def list_review_approvals_for_grievance(self, grievance_id: str) -> list[ReviewApprovalRecord]: ...


class InMemoryEvidenceRepository:
    """Fast zero-I/O repository for unit testing."""

    def __init__(self) -> None:
        self._evidence: list[EvidenceRecord] = []
        self._verifications: list[FieldVerificationResult] = []
        self._approvals: list[ReviewApprovalRecord] = []

    def get_evidence_by_id(self, evidence_id: str) -> EvidenceRecord | None:
        return next((e for e in self._evidence if e.evidence_id == evidence_id), None)

    def get_evidence_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> EvidenceRecord | None:
        return next(
            (e for e in self._evidence if e.grievance_id == grievance_id and e.idempotency_key == idempotency_key),
            None,
        )

    def list_evidence_for_grievance(
        self, grievance_id: str, *, role: EvidenceRole | None = None, active_only: bool = False
    ) -> list[EvidenceRecord]:
        items = [e for e in self._evidence if e.grievance_id == grievance_id]
        if role is not None:
            items = [e for e in items if e.evidence_role == role]
        if active_only:
            items = [e for e in items if e.is_active]
        return sorted(items, key=lambda x: (x.uploaded_at, x.evidence_version))

    def list_all_evidence_for_matching(self) -> list[EvidenceRecord]:
        return list(self._evidence)

    def save_evidence(self, record: EvidenceRecord, *, deactivate_previous_role: bool = True) -> EvidenceRecord:
        if deactivate_previous_role:
            self._evidence = [
                e.model_copy(update={"is_active": False})
                if (e.grievance_id == record.grievance_id and e.evidence_role == record.evidence_role and e.is_active)
                else e
                for e in self._evidence
            ]
        self._evidence.append(record)
        return record

    def get_verification_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> FieldVerificationResult | None:
        return next(
            (
                v
                for v in self._verifications
                if v.grievance_id == grievance_id and v.idempotency_key == idempotency_key
            ),
            None,
        )

    def save_verification(self, result: FieldVerificationResult) -> FieldVerificationResult:
        self._verifications.append(result)
        return result

    def list_verifications_for_grievance(self, grievance_id: str) -> list[FieldVerificationResult]:
        items = [v for v in self._verifications if v.grievance_id == grievance_id]
        return sorted(items, key=lambda x: x.created_at)

    def get_latest_verification(self, grievance_id: str) -> FieldVerificationResult | None:
        items = self.list_verifications_for_grievance(grievance_id)
        return items[-1] if items else None

    def save_review_approval(self, approval: ReviewApprovalRecord) -> ReviewApprovalRecord:
        self._approvals.append(approval)
        return approval

    def list_review_approvals_for_grievance(self, grievance_id: str) -> list[ReviewApprovalRecord]:
        items = [a for a in self._approvals if a.grievance_id == grievance_id]
        return sorted(items, key=lambda x: x.decided_at)


class SqliteEvidenceRepository:
    """Isolated standalone SQLite repository (never touches shared Supabase or app tables)."""

    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path).resolve()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS e04_evidence (
                    evidence_id TEXT PRIMARY KEY,
                    grievance_id TEXT NOT NULL,
                    public_reference TEXT NOT NULL,
                    evidence_role TEXT NOT NULL,
                    evidence_version INTEGER NOT NULL,
                    is_active INTEGER NOT NULL,
                    idempotency_key TEXT,
                    sha256_hash TEXT NOT NULL,
                    uploaded_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    UNIQUE (grievance_id, idempotency_key)
                );
                CREATE INDEX IF NOT EXISTS ix_e04_evidence_grievance ON e04_evidence (grievance_id, evidence_role);
                CREATE INDEX IF NOT EXISTS ix_e04_evidence_sha256 ON e04_evidence (sha256_hash);

                CREATE TABLE IF NOT EXISTS e04_verifications (
                    verification_id TEXT PRIMARY KEY,
                    grievance_id TEXT NOT NULL,
                    idempotency_key TEXT,
                    outcome TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    UNIQUE (grievance_id, idempotency_key)
                );
                CREATE INDEX IF NOT EXISTS ix_e04_verifications_grievance ON e04_verifications (grievance_id, created_at);

                CREATE TABLE IF NOT EXISTS e04_review_approvals (
                    approval_id TEXT PRIMARY KEY,
                    grievance_id TEXT NOT NULL,
                    verification_id TEXT NOT NULL,
                    decided_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS ix_e04_approvals_grievance ON e04_review_approvals (grievance_id, decided_at);
                """
            )

    def get_evidence_by_id(self, evidence_id: str) -> EvidenceRecord | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM e04_evidence WHERE evidence_id = ?", (evidence_id,)
            ).fetchone()
        return EvidenceRecord.model_validate_json(row["payload_json"]) if row else None

    def get_evidence_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> EvidenceRecord | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM e04_evidence WHERE grievance_id = ? AND idempotency_key = ?",
                (grievance_id, idempotency_key),
            ).fetchone()
        return EvidenceRecord.model_validate_json(row["payload_json"]) if row else None

    def list_evidence_for_grievance(
        self, grievance_id: str, *, role: EvidenceRole | None = None, active_only: bool = False
    ) -> list[EvidenceRecord]:
        sql = "SELECT payload_json FROM e04_evidence WHERE grievance_id = ?"
        params: list[object] = [grievance_id]
        if role is not None:
            sql += " AND evidence_role = ?"
            params.append(role)
        if active_only:
            sql += " AND is_active = 1"
        sql += " ORDER BY uploaded_at ASC, evidence_version ASC"
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [EvidenceRecord.model_validate_json(r["payload_json"]) for r in rows]

    def list_all_evidence_for_matching(self) -> list[EvidenceRecord]:
        with self._connect() as conn:
            rows = conn.execute("SELECT payload_json FROM e04_evidence ORDER BY uploaded_at ASC").fetchall()
        return [EvidenceRecord.model_validate_json(r["payload_json"]) for r in rows]

    def save_evidence(self, record: EvidenceRecord, *, deactivate_previous_role: bool = True) -> EvidenceRecord:
        with self._connect() as conn:
            if deactivate_previous_role:
                prev_rows = conn.execute(
                    "SELECT evidence_id, payload_json FROM e04_evidence "
                    "WHERE grievance_id = ? AND evidence_role = ? AND is_active = 1",
                    (record.grievance_id, record.evidence_role),
                ).fetchall()
                for pr in prev_rows:
                    data = json.loads(pr["payload_json"])
                    data["is_active"] = False
                    conn.execute(
                        "UPDATE e04_evidence SET is_active = 0, payload_json = ? WHERE evidence_id = ?",
                        (json.dumps(data), pr["evidence_id"]),
                    )
            conn.execute(
                """
                INSERT INTO e04_evidence (
                    evidence_id, grievance_id, public_reference, evidence_role,
                    evidence_version, is_active, idempotency_key, sha256_hash,
                    uploaded_at, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.evidence_id,
                    record.grievance_id,
                    record.public_reference,
                    record.evidence_role,
                    record.evidence_version,
                    1 if record.is_active else 0,
                    record.idempotency_key,
                    record.sha256_hash,
                    record.uploaded_at.isoformat(),
                    record.model_dump_json(),
                ),
            )
            conn.commit()
        return record

    def get_verification_by_idempotency(
        self, grievance_id: str, idempotency_key: str
    ) -> FieldVerificationResult | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT payload_json FROM e04_verifications WHERE grievance_id = ? AND idempotency_key = ?",
                (grievance_id, idempotency_key),
            ).fetchone()
        return FieldVerificationResult.model_validate_json(row["payload_json"]) if row else None

    def save_verification(self, result: FieldVerificationResult) -> FieldVerificationResult:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO e04_verifications (
                    verification_id, grievance_id, idempotency_key, outcome, created_at, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    result.verification_id,
                    result.grievance_id,
                    result.idempotency_key,
                    result.outcome,
                    result.created_at.isoformat(),
                    result.model_dump_json(),
                ),
            )
            conn.commit()
        return result

    def list_verifications_for_grievance(self, grievance_id: str) -> list[FieldVerificationResult]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT payload_json FROM e04_verifications WHERE grievance_id = ? ORDER BY created_at ASC",
                (grievance_id,),
            ).fetchall()
        return [FieldVerificationResult.model_validate_json(r["payload_json"]) for r in rows]

    def get_latest_verification(self, grievance_id: str) -> FieldVerificationResult | None:
        items = self.list_verifications_for_grievance(grievance_id)
        return items[-1] if items else None

    def save_review_approval(self, approval: ReviewApprovalRecord) -> ReviewApprovalRecord:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO e04_review_approvals (
                    approval_id, grievance_id, verification_id, decided_at, payload_json
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    approval.approval_id,
                    approval.grievance_id,
                    approval.verification_id,
                    approval.decided_at.isoformat(),
                    approval.model_dump_json(),
                ),
            )
            conn.commit()
        return approval

    def list_review_approvals_for_grievance(self, grievance_id: str) -> list[ReviewApprovalRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT payload_json FROM e04_review_approvals WHERE grievance_id = ? ORDER BY decided_at ASC",
                (grievance_id,),
            ).fetchall()
        return [ReviewApprovalRecord.model_validate_json(r["payload_json"]) for r in rows]
