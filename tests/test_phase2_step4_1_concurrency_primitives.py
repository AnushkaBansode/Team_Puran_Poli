from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import importlib.util
from pathlib import Path
import sys
import threading
import time

from alembic import command
from alembic.config import Config
from fastapi import HTTPException
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for path_str in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if path_str not in sys.path:
        sys.path.insert(0, path_str)

from app.core.config import DEFAULT_RAW_DIR, settings as live_settings  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import Grievance, HumanReview  # noqa: E402
from app.schemas.api_models import (  # noqa: E402
    AssignGrievanceRequest,
    HumanReviewDecisionRequest,
    UpdateStatusRequest,
)
from app.services.concurrency_service import (  # noqa: E402
    ENTITY_NS_GRIEVANCE,
    ENTITY_NS_HUMAN_REVIEW,
    acquire_entities_process_locks,
    acquire_entity_process_lock,
    active_process_lock_count,
    build_lock_grievance_stmt,
    build_lock_grievances_stmt,
    build_lock_human_review_stmt,
    canonical_entity_lock_keys,
    get_process_lock_refcount,
    lock_grievance_for_update,
    lock_grievances_for_update,
    lock_human_review_for_update,
)
from import_data import import_data  # noqa: E402


def _make_sqlite_session(tmp_path: Path, name: str = "step41.db"):
    db_file = tmp_path / name
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    engine = create_engine(db_url, connect_args={"check_same_thread": False}, future=True)
    Base.metadata.create_all(bind=engine)
    return db_url, engine, sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


def _insert_sample_grievance(db, *, gid: str, pub_ref: str) -> Grievance:
    g = Grievance(
        grievance_id=gid,
        public_reference=pub_ref,
        citizen_session_id="sess-step41",
        original_text="Water leakage near main road.",
        normalised_text="Water leakage near main road.",
        language="en",
        category_id="C001",
        department_id="D001",
        broad_location_taluka="Nanded",
        broad_location_locality="Vazirabad",
        urgency="medium",
        status="ASSIGNED",
        confidence=0.9,
        policy_decision="AUTO_ELIGIBLE",
    )
    db.add(g)
    return g


def test_grievance_and_human_review_version_defaults_and_non_null(tmp_path: Path):
    """Model tests: Grievance and HumanReview default version=1 and reject NULL."""
    _url, engine, SessionMaker = _make_sqlite_session(tmp_path, "models.db")
    try:
        with SessionMaker() as db:
            g = _insert_sample_grievance(db, gid="grv-m-1", pub_ref="GRV-2026-41M1")
            r = HumanReview(
                review_id="rev-m-1",
                grievance_id="grv-m-1",
                reason_codes_json='["SENSITIVE_CASE"]',
                decision="PENDING",
                created_at=datetime.now(timezone.utc),
            )
            db.add(r)
            db.commit()
            db.refresh(g)
            db.refresh(r)
            assert g.version == 1
            assert r.version == 1

            # Explicit DB NULL triggers NOT NULL IntegrityError on both tables
            with pytest.raises(IntegrityError):
                db.execute(
                    text("UPDATE grievances SET version = NULL WHERE grievance_id = 'grv-m-1'")
                )
            db.rollback()
            with pytest.raises(IntegrityError):
                db.execute(
                    text("UPDATE human_reviews SET version = NULL WHERE review_id = 'rev-m-1'")
                )
            db.rollback()
    finally:
        engine.dispose()


def test_alembic_migration_0008_upgrade_and_downgrade_preserves_data(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    """Migration tests: verify revision chain, backfill default version=1 on existing rows, and clean downgrade."""
    mig_path = BACKEND_DIR / "alembic" / "versions" / "0008_grievance_review_concurrency.py"
    spec = importlib.util.spec_from_file_location("mig_0008", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "0008_grievance_review_concurrency"
    assert mod.down_revision == "0007_intake_session_leases"

    db_file = tmp_path / "alembic_41.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr(live_settings, "database_url", db_url)
    monkeypatch.setattr(live_settings, "migration_database_url", "")
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    # Upgrade to parent revision 0007 first
    command.upgrade(cfg, "0007_intake_session_leases")
    engine = create_engine(db_url, future=True)
    try:
        insp_before = inspect(engine)
        assert "version" not in {c["name"] for c in insp_before.get_columns("grievances")}
        assert "version" not in {c["name"] for c in insp_before.get_columns("human_reviews")}

        with engine.begin() as conn:
            now_iso = datetime.now(timezone.utc).isoformat()
            conn.execute(
                text(
                    "INSERT INTO grievances (grievance_id, public_reference, citizen_session_id, "
                    "original_text, normalised_text, language, broad_location_taluka, "
                    "broad_location_locality, urgency, status, confidence, sensitive, "
                    "identity_hiding, policy_decision, policy_reason_codes_json, "
                    "citizen_confirmed_at, created_at) "
                    "VALUES ('g-pre-1', 'GRV-2026-PRE1', 'sess-pre', 'Road broken', 'Road broken', "
                    "'en', 'Nanded', 'Station Road', 'high', 'SUBMITTED', 0.9, 0, 0, 'AUTO_ELIGIBLE', "
                    "'[]', :ts, :ts)"
                ),
                {"ts": now_iso},
            )
            conn.execute(
                text(
                    "INSERT INTO human_reviews (review_id, grievance_id, reason_codes_json, decision, created_at) "
                    "VALUES ('r-pre-1', 'g-pre-1', '[\"LOW_CONFIDENCE\"]', 'PENDING', :ts)"
                ),
                {"ts": now_iso},
            )

        # Upgrade to 0008 and confirm existing records preserved with version=1
        command.upgrade(cfg, "0008_grievance_review_concurrency")
        insp_after = inspect(engine)
        assert "version" in {c["name"] for c in insp_after.get_columns("grievances")}
        assert "version" in {c["name"] for c in insp_after.get_columns("human_reviews")}

        with engine.connect() as conn:
            g_row = conn.execute(
                text("SELECT original_text, version FROM grievances WHERE grievance_id = 'g-pre-1'")
            ).one()
            r_row = conn.execute(
                text("SELECT decision, version FROM human_reviews WHERE review_id = 'r-pre-1'")
            ).one()
            assert g_row[0] == "Road broken" and g_row[1] == 1
            assert r_row[0] == "PENDING" and r_row[1] == 1

        # Downgrade back to 0007 removes only version columns and preserves data
        command.downgrade(cfg, "0007_intake_session_leases")
        insp_down = inspect(engine)
        g_cols_down = {c["name"] for c in insp_down.get_columns("grievances")}
        r_cols_down = {c["name"] for c in insp_down.get_columns("human_reviews")}
        assert "version" not in g_cols_down
        assert "version" not in r_cols_down
        assert {"grievance_id", "public_reference", "status"}.issubset(g_cols_down)
        assert {"review_id", "grievance_id", "decision"}.issubset(r_cols_down)
    finally:
        engine.dispose()


def test_postgres_for_update_compilation_and_deterministic_ordering(tmp_path: Path):
    """Locking SQL builders compile FOR UPDATE on PostgreSQL and sort/deduplicate multiple IDs."""
    pg = postgresql.dialect()
    sql_single = str(build_lock_grievance_stmt("GRV-1", for_update=True).compile(dialect=pg))
    sql_multi = str(
        build_lock_grievances_stmt(["grv-z", "grv-a", "grv-z"], for_update=True).compile(dialect=pg)
    )
    sql_review = str(build_lock_human_review_stmt("rev-1", for_update=True).compile(dialect=pg))
    assert "FOR UPDATE" in sql_single
    assert "FOR UPDATE" in sql_multi
    assert "ORDER BY grievances.grievance_id ASC" in sql_multi
    assert "FOR UPDATE" in sql_review

    assert canonical_entity_lock_keys(
        [
            (ENTITY_NS_HUMAN_REVIEW, "rev-b"),
            (ENTITY_NS_GRIEVANCE, "grv-z"),
            (ENTITY_NS_GRIEVANCE, "grv-a"),
            (ENTITY_NS_HUMAN_REVIEW, "rev-a"),
            (ENTITY_NS_GRIEVANCE, "grv-a"),
        ]
    ) == [
        (ENTITY_NS_GRIEVANCE, "grv-a"),
        (ENTITY_NS_GRIEVANCE, "grv-z"),
        (ENTITY_NS_HUMAN_REVIEW, "rev-a"),
        (ENTITY_NS_HUMAN_REVIEW, "rev-b"),
    ]

    # DB helper behavior on missing records, multiple sorted IDs, and no internal commit/rollback
    _url, engine, SessionMaker = _make_sqlite_session(tmp_path, "locks.db")
    try:
        with SessionMaker() as db:
            _insert_sample_grievance(db, gid="grv-b", pub_ref="GRV-2026-B")
            _insert_sample_grievance(db, gid="grv-a", pub_ref="GRV-2026-A")
            db.add(
                HumanReview(
                    review_id="rev-100",
                    grievance_id="grv-a",
                    reason_codes_json='["SENSITIVE_CASE"]',
                    decision="PENDING",
                    created_at=datetime.now(timezone.utc),
                )
            )
            db.commit()

        with SessionMaker() as db:
            with pytest.raises(HTTPException) as exc_g:
                lock_grievance_for_update(db, "does-not-exist")
            assert exc_g.value.status_code == 404

            with pytest.raises(HTTPException) as exc_r:
                lock_human_review_for_update(db, "rev-missing")
            assert exc_r.value.status_code == 404

            with pytest.raises(HTTPException) as exc_multi:
                lock_grievances_for_update(db, ["grv-b", "grv-missing"])
            assert exc_multi.value.status_code == 404

            # Deduplicate ID + public_ref pointing to same record and sort canonically
            locked = lock_grievances_for_update(db, ["GRV-2026-B", "grv-a", "grv-b"])
            assert [g.grievance_id for g in locked] == ["grv-a", "grv-b"]
            rev = lock_human_review_for_update(db, "rev-100")
            assert rev.review_id == "rev-100"
    finally:
        engine.dispose()


def test_sqlite_process_locks_serialize_cleanup_and_isolate_namespaces():
    """SQLite fallback process locks serialize threads, release on exceptions, clean refcounts, and isolate namespaces."""
    assert active_process_lock_count() == 0

    # Concurrent serialization check
    shared = {"counter": 0}
    barrier = threading.Barrier(4)

    def _increment(_i: int):
        barrier.wait(timeout=5)
        with acquire_entity_process_lock(ENTITY_NS_GRIEVANCE, "grv-serial-1"):
            cur = shared["counter"]
            time.sleep(0.02)
            shared["counter"] = cur + 1

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(_increment, range(4)))

    assert shared["counter"] == 4
    assert get_process_lock_refcount(ENTITY_NS_GRIEVANCE, "grv-serial-1") == 0
    assert active_process_lock_count() == 0

    # Exception safety & refcount cleanup
    with pytest.raises(RuntimeError, match="boom"):
        with acquire_entities_process_locks(
            [
                (ENTITY_NS_GRIEVANCE, "grv-ex-2"),
                (ENTITY_NS_HUMAN_REVIEW, "rev-ex-1"),
                (ENTITY_NS_GRIEVANCE, "grv-ex-1"),
            ]
        ):
            assert get_process_lock_refcount(ENTITY_NS_GRIEVANCE, "grv-ex-1") == 1
            assert get_process_lock_refcount(ENTITY_NS_HUMAN_REVIEW, "rev-ex-1") == 1
            raise RuntimeError("boom")

    assert get_process_lock_refcount(ENTITY_NS_GRIEVANCE, "grv-ex-1") == 0
    assert get_process_lock_refcount(ENTITY_NS_GRIEVANCE, "grv-ex-2") == 0
    assert get_process_lock_refcount(ENTITY_NS_HUMAN_REVIEW, "rev-ex-1") == 0
    assert active_process_lock_count() == 0

    # Separate namespaces with identical ID do not block one another
    entered_review = threading.Event()
    release_grievance = threading.Event()

    def _hold_grievance():
        with acquire_entity_process_lock(ENTITY_NS_GRIEVANCE, "same-id-1"):
            assert entered_review.wait(timeout=2)
            release_grievance.set()

    t = threading.Thread(target=_hold_grievance)
    t.start()
    try:
        with acquire_entity_process_lock(ENTITY_NS_HUMAN_REVIEW, "same-id-1"):
            entered_review.set()
            assert release_grievance.wait(timeout=2)
    finally:
        t.join(timeout=2)

    assert active_process_lock_count() == 0


def test_expected_version_request_schemas_backward_compatibility():
    """Schemas allow omitted expected_version, accept >= 1, and reject <= 0."""
    # Omitted remains valid
    a1 = AssignGrievanceRequest(department_id="D001", reason="Route to Water Supply.")
    s1 = UpdateStatusRequest(status="IN_PROGRESS", reason="Inspection started.")
    h1 = HumanReviewDecisionRequest(decision="APPROVED", reason="Verified sensitive review.")
    assert a1.expected_version is None and s1.expected_version is None and h1.expected_version is None

    # Positive >= 1 accepted
    a2 = AssignGrievanceRequest(department_id="D001", reason="Route to Water Supply.", expected_version=1)
    s2 = UpdateStatusRequest(status="IN_PROGRESS", reason="Inspection started.", expected_version=3)
    h2 = HumanReviewDecisionRequest(decision="REASSIGNED", reason="Reassigned cleanly.", expected_version=2)
    assert a2.expected_version == 1 and s2.expected_version == 3 and h2.expected_version == 2

    # 0 and negative rejected
    for bad_val in (0, -1, -100):
        with pytest.raises(ValidationError):
            AssignGrievanceRequest(department_id="D001", reason="Route to Water Supply.", expected_version=bad_val)
        with pytest.raises(ValidationError):
            UpdateStatusRequest(status="IN_PROGRESS", reason="Inspection started.", expected_version=bad_val)
        with pytest.raises(ValidationError):
            HumanReviewDecisionRequest(decision="APPROVED", reason="Verified sensitive review.", expected_version=bad_val)
