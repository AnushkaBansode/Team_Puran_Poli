from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import secrets
import sys
import threading

from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
import pytest
from sqlalchemy import create_engine, func, inspect, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for path_str in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if path_str not in sys.path:
        sys.path.insert(0, path_str)

from app.api.intake_routes import (  # noqa: E402
    get_checkpoint_manager,
    get_intake_llm_client,
    get_intake_settings,
    get_langsmith_trace_manager,
)
from app.core.config import DEFAULT_RAW_DIR, Settings, settings as live_settings  # noqa: E402
from app.core.security import ActorContext, create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.checkpointer import build_checkpoint_serializer  # noqa: E402
from app.db.models import (  # noqa: E402
    AuditEvent,
    Grievance,
    HumanReview,
    Notification,
    StatusHistory,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.concurrency_service import active_process_lock_count  # noqa: E402
from app.services.grievance_service import (  # noqa: E402
    create_confirmed_grievance,
    record_human_review_decision,
    record_human_review_decision_tx,
)
from app.services.langsmith_service import LangSmithTraceManager  # noqa: E402
from import_data import import_data  # noqa: E402


class _IsolatedCheckpointerManager:
    def __init__(self, key_b64: str) -> None:
        self._saver = InMemorySaver(
            serde=build_checkpoint_serializer(
                Settings(_env_file=None, checkpoint_encryption_key=key_b64),
                require_encryption=True,
            )
        )

    def get_checkpointer(self):
        return self._saver

    def shutdown(self) -> None:
        return None


@pytest.fixture()
def step42_env(tmp_path: Path):
    db_file = tmp_path / "phase2_step4_2.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    engine = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=4,
        max_overflow=2,
        pool_timeout=10.0,
        connect_args={"check_same_thread": False},
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    test_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        gemini_api_key="",
        auth_secret_key="phase2-step4-2-secret",
        checkpoint_encryption_key=key_b64,
        langchain_tracing_v2=False,
        sla_sweep_enabled=False,
        rate_limit_enabled=False,
    )
    local_app = create_application(test_settings, db_engine=engine)
    mgr = _IsolatedCheckpointerManager(key_b64)

    def _override_get_db():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    local_app.dependency_overrides[get_db] = _override_get_db
    local_app.dependency_overrides[get_checkpoint_manager] = lambda: mgr
    local_app.dependency_overrides[get_intake_settings] = lambda: test_settings
    local_app.dependency_overrides[get_intake_llm_client] = lambda: None
    local_app.dependency_overrides[get_langsmith_trace_manager] = lambda: LangSmithTraceManager(
        app_settings=test_settings
    )
    try:
        yield local_app, engine, TestingSession, test_settings
    finally:
        local_app.dependency_overrides.clear()
        engine.dispose()


def _hdr(auth_secret: str, role: str, actor_id: str, dept: str | None = None, sid: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        session_id=sid,
        auth_secret=auth_secret,
    )
    return {"Authorization": f"Bearer {tok}"}


def _seed_sensitive_pending_review(TestingSession, *, suffix: str = "1") -> tuple[str, str, str]:
    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id=f"cit-sess-42-{suffix}",
            original_text=f"Sensitive safety complaint #{suffix}.",
            normalised_text=f"Sensitive safety complaint #{suffix}.",
            language="en",
            category_id="C017",
            broad_location_taluka="Nanded",
            broad_location_locality="Secret Protected Street",
            urgency="high",
            confidence=0.9,
            citizen_confirmed=True,
            idempotency_key=f"step42-idem-{suffix}",
        )
        rev = db.scalar(select(HumanReview).where(HumanReview.grievance_id == g.grievance_id))
        assert rev is not None
        assert g.status == "HUMAN_REVIEW"
        assert g.version == 1
        assert rev.version == 1
        return g.grievance_id, g.public_reference, rev.review_id


def test_single_decision_and_second_decision_rejection(step42_env):
    """Tests A & B: Single decision persists cleanly with version bump; conflicting second decision returns 409 with zero duplicates."""
    local_app, _engine, TestingSession, test_settings = step42_env
    gid, pub_ref, rev_id = _seed_sensitive_pending_review(TestingSession, suffix="ab")
    rev1_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "reviewer-alpha")
    rev2_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "reviewer-beta")

    with TestClient(local_app) as client:
        ok_resp = client.post(
            f"/api/reviews/{rev_id}/decision",
            headers=rev1_hdr,
            json={"decision": "APPROVED", "reason": "Verified protected safety review."},
        )
        assert ok_resp.status_code == 200
        ok_body = ok_resp.json()
        assert ok_body["decision"] == "APPROVED"
        assert ok_body["reviewer_id"] == "reviewer-alpha"
        assert ok_body["reviewed_at"] is not None

        with TestingSession() as db:
            rev_row = db.get(HumanReview, rev_id)
            grv_row = db.get(Grievance, gid)
            assert rev_row is not None and grv_row is not None
            assert rev_row.version == 2
            assert grv_row.status == "IN_PROGRESS"
            assert grv_row.version == 2
            audit_count_after_first = db.scalar(select(func.count(AuditEvent.event_id)))
            notif_count_after_first = db.scalar(select(func.count(Notification.notification_id)))
            hist_count_after_first = db.scalar(
                select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid)
            )

        # Second conflicting decision must return 409 and mutate nothing
        conflict_resp = client.post(
            f"/api/reviews/{rev_id}/decision",
            headers=rev2_hdr,
            json={"decision": "INFO_REQUESTED", "reason": "Conflicting overwrite attempt."},
        )
        assert conflict_resp.status_code == 409

        with TestingSession() as db:
            rev_after = db.get(HumanReview, rev_id)
            grv_after = db.get(Grievance, gid)
            assert rev_after is not None and grv_after is not None
            assert rev_after.decision == "APPROVED"
            assert rev_after.reviewer_id == "reviewer-alpha"
            assert rev_after.version == 2
            assert grv_after.status == "IN_PROGRESS"
            assert grv_after.version == 2
            assert db.scalar(select(func.count(AuditEvent.event_id))) == audit_count_after_first
            assert db.scalar(select(func.count(Notification.notification_id))) == notif_count_after_first
            assert (
                db.scalar(
                    select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid)
                )
                == hist_count_after_first
            )

    assert active_process_lock_count() == 0


def test_concurrent_reviewers_using_independent_sessions_and_canonical_order(step42_env, monkeypatch):
    """Test C & canonical lock order: Simultaneous reviewers on separate sessions yield [200, 409] with consistent DB state."""
    local_app, _engine, TestingSession, test_settings = step42_env
    gid, _pub_ref, rev_id = _seed_sensitive_pending_review(TestingSession, suffix="conc")

    # Verify canonical lock ordering directly (Grievance locked strictly before HumanReview)
    import app.services.grievance_service as gs_mod

    lock_order: list[str] = []
    orig_lock_grv = gs_mod.lock_grievance_for_update
    orig_lock_rev = gs_mod.lock_human_review_for_update

    def _spy_lock_grv(db, id_or_ref):
        lock_order.append(f"grievance:{id_or_ref}")
        return orig_lock_grv(db, id_or_ref)

    def _spy_lock_rev(db, r_id):
        lock_order.append(f"human_review:{r_id}")
        return orig_lock_rev(db, r_id)

    monkeypatch.setattr(gs_mod, "lock_grievance_for_update", _spy_lock_grv)
    monkeypatch.setattr(gs_mod, "lock_human_review_for_update", _spy_lock_rev)

    rev1_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "reviewer-1")
    rev2_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "reviewer-2")

    barrier = threading.Barrier(2)

    def _submit(worker_idx: int):
        hdr = rev1_hdr if worker_idx == 0 else rev2_hdr
        decision = "APPROVED" if worker_idx == 0 else "INFO_REQUESTED"
        reason = f"Simultaneous reviewer {worker_idx + 1} decision"
        with TestClient(local_app) as client:
            barrier.wait(timeout=5)
            return decision, client.post(
                f"/api/reviews/{rev_id}/decision",
                headers=hdr,
                json={"decision": decision, "reason": reason},
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(_submit, range(2)))

    codes = sorted(resp.status_code for _dec, resp in outcomes)
    assert codes == [200, 409]
    winner_decision, winner_resp = next((dec, resp) for dec, resp in outcomes if resp.status_code == 200)
    expected_status = "WAITING_FOR_CITIZEN" if winner_decision == "INFO_REQUESTED" else "IN_PROGRESS"

    assert lock_order[:2] == [f"grievance:{gid}", f"human_review:{rev_id}"]

    with TestingSession() as db:
        rev_row = db.get(HumanReview, rev_id)
        grv_row = db.get(Grievance, gid)
        assert rev_row is not None and grv_row is not None
        assert rev_row.decision == winner_decision
        assert rev_row.version == 2
        assert grv_row.status == expected_status
        assert grv_row.version == 2
        review_audits = list(
            db.scalars(
                select(AuditEvent).where(
                    AuditEvent.entity_type == "human_review",
                    AuditEvent.entity_id == rev_id,
                )
            ).all()
        )
        assert len(review_audits) == 1
        assert review_audits[0].action == f"HUMAN_REVIEW_{winner_decision}"
        assert winner_resp.json()["decision"] == winner_decision

    assert active_process_lock_count() == 0


def test_expected_version_validation_and_backward_compatibility(step42_env):
    """Test D: Current expected_version succeeds, stale expected_version fails 409, omitted stays compatible."""
    local_app, _engine, TestingSession, test_settings = step42_env
    gid1, _ref1, rev_id1 = _seed_sensitive_pending_review(TestingSession, suffix="v1")
    gid2, _ref2, rev_id2 = _seed_sensitive_pending_review(TestingSession, suffix="v2")
    rev_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "reviewer-ver")

    with TestClient(local_app) as client:
        # Stale expected_version=2 when review is at version=1 fails 409 without mutating anything
        stale_pending = client.post(
            f"/api/reviews/{rev_id1}/decision",
            headers=rev_hdr,
            json={"decision": "APPROVED", "reason": "Stale version check.", "expected_version": 2},
        )
        assert stale_pending.status_code == 409
        with TestingSession() as db:
            rev1 = db.get(HumanReview, rev_id1)
            grv1 = db.get(Grievance, gid1)
            assert rev1 is not None and grv1 is not None
            assert rev1.decision == "PENDING" and rev1.version == 1
            assert grv1.status == "HUMAN_REVIEW" and grv1.version == 1

        # Matching expected_version=1 succeeds and increments version to 2
        ok_ver = client.post(
            f"/api/reviews/{rev_id1}/decision",
            headers=rev_hdr,
            json={"decision": "REASSIGNED", "reason": "Version 1 verified.", "expected_version": 1},
        )
        assert ok_ver.status_code == 200
        with TestingSession() as db:
            rev1 = db.get(HumanReview, rev_id1)
            assert rev1 is not None and rev1.version == 2 and rev1.decision == "REASSIGNED"

        # Stale expected_version=1 after version incremented returns 409
        stale_after = client.post(
            f"/api/reviews/{rev_id1}/decision",
            headers=rev_hdr,
            json={"decision": "APPROVED", "reason": "Stale retry.", "expected_version": 1},
        )
        assert stale_after.status_code == 409

        # Omitted expected_version remains backward compatible
        compat_resp = client.post(
            f"/api/reviews/{rev_id2}/decision",
            headers=rev_hdr,
            json={"decision": "APPROVED", "reason": "Backward compatible decision without version."},
        )
        assert compat_resp.status_code == 200
        with TestingSession() as db:
            rev2 = db.get(HumanReview, rev_id2)
            grv2 = db.get(Grievance, gid2)
            assert rev2 is not None and grv2 is not None
            assert rev2.version == 2 and grv2.version == 2


def test_authorization_and_br03_safeguards_preserved(step42_env):
    """Test E: Unauthorized roles rejected 403; cross-dept officer scope and BR-03 sensitive resolution block remain enforced."""
    local_app, _engine, TestingSession, test_settings = step42_env
    gid, pub_ref, rev_id = _seed_sensitive_pending_review(TestingSession, suffix="rbac")

    cit_hdr = _hdr(test_settings.auth_secret_key, "CITIZEN", "cit-1", sid="cit-sess-42-rbac")
    off_d017_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-d017", dept="D017")
    off_other_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-d001", dept="D001")
    ai_hdr = _hdr(test_settings.auth_secret_key, "AI_SYSTEM", "ai-agent")
    rev_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "rev-rbac")
    sup_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-rbac")

    with TestClient(local_app) as client:
        for bad_hdr in (cit_hdr, off_d017_hdr, ai_hdr):
            assert (
                client.post(
                    f"/api/reviews/{rev_id}/decision",
                    headers=bad_hdr,
                    json={"decision": "APPROVED", "reason": "Unauthorized role test"},
                ).status_code
                == 403
            )

        # Cross-department officer cannot inspect or close grievance
        assert client.get(f"/api/grievances/{pub_ref}", headers=off_other_hdr).status_code == 403

        # Reviewer approves review cleanly
        assert (
            client.post(
                f"/api/reviews/{rev_id}/decision",
                headers=rev_hdr,
                json={"decision": "APPROVED", "reason": "Approved by authorized reviewer"},
            ).status_code
            == 200
        )

        # BR-03: Even after APPROVED decision, OFFICER and AI_SYSTEM still blocked from closing sensitive case
        for restricted_hdr in (off_d017_hdr, ai_hdr):
            blocked = client.patch(
                f"/api/grievances/{pub_ref}/status",
                headers=restricted_hdr,
                json={"status": "RESOLVED", "reason": "Unauthorized sensitive closure attempt"},
            )
            assert blocked.status_code == 403

        # SUPERVISOR can resolve after APPROVED human review decision
        sup_ok = client.patch(
            f"/api/grievances/{pub_ref}/status",
            headers=sup_hdr,
            json={"status": "RESOLVED", "reason": "Resolved after verified human review approval"},
        )
        assert sup_ok.status_code == 200
        assert sup_ok.json()["status"] == "RESOLVED"


def test_failure_recovery_rolls_back_all_review_grievance_audit_and_notifications(step42_env, monkeypatch):
    """Test F: Mid-flight failure inside record_human_review_decision_tx rolls back review, grievance, audit, history, notifications."""
    local_app, _engine, TestingSession, test_settings = step42_env
    gid, _pub_ref, rev_id = _seed_sensitive_pending_review(TestingSession, suffix="fail")

    import app.services.grievance_service as gs_mod

    with TestingSession() as db:
        audits_before = db.scalar(select(func.count(AuditEvent.event_id)))
        notifs_before = db.scalar(select(func.count(Notification.notification_id)))
        hist_before = db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid))

    orig_write_audit = gs_mod.write_audit_event

    def _fail_audit(*args, **kwargs):
        raise RuntimeError("simulated audit write failure")

    monkeypatch.setattr(gs_mod, "write_audit_event", _fail_audit)
    with TestingSession() as db:
        with pytest.raises(RuntimeError, match="simulated audit write failure"):
            record_human_review_decision_tx(
                db,
                review_id=rev_id,
                decision="APPROVED",
                reason="Should roll back cleanly",
                actor=ActorContext(actor_type="HUMAN_REVIEWER", actor_id="rev-fail"),
                expected_version=1,
            )

    monkeypatch.setattr(gs_mod, "write_audit_event", orig_write_audit)

    # Confirm complete rollback in a clean session
    with TestingSession() as db:
        rev_row = db.get(HumanReview, rev_id)
        grv_row = db.get(Grievance, gid)
        assert rev_row is not None and grv_row is not None
        assert rev_row.decision == "PENDING"
        assert rev_row.reviewer_id is None
        assert rev_row.reviewed_at is None
        assert rev_row.version == 1
        assert grv_row.status == "HUMAN_REVIEW"
        assert grv_row.version == 1
        assert db.scalar(select(func.count(AuditEvent.event_id))) == audits_before
        assert db.scalar(select(func.count(Notification.notification_id))) == notifs_before
        assert (
            db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid))
            == hist_before
        )

    # Clean retry succeeds afterwards
    with TestingSession() as db:
        done = record_human_review_decision(
            db,
            review_id=rev_id,
            decision="APPROVED",
            reason="Clean retry after transient failure.",
            actor=ActorContext(actor_type="HUMAN_REVIEWER", actor_id="rev-fail"),
            expected_version=1,
        )
        assert done.decision == "APPROVED" and done.version == 2
    assert active_process_lock_count() == 0


def test_postgresql_human_review_row_lock_serialization_across_connections():
    """Test G: Live PostgreSQL row-lock serialization when migration 0008 columns exist."""
    if not live_settings.is_postgres_configured():
        pytest.skip("PostgreSQL is not configured.")

    engine_a = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    engine_b = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    try:
        try:
            insp = inspect(engine_a)
            g_cols = {c["name"] for c in insp.get_columns("grievances")}
            r_cols = {c["name"] for c in insp.get_columns("human_reviews")}
        except Exception as exc:
            pytest.skip(f"Live PostgreSQL unavailable in current environment: {type(exc).__name__}")

        if "version" not in g_cols or "version" not in r_cols:
            pytest.skip("Alembic 0008_grievance_review_concurrency (version columns) not yet applied on live Supabase.")

        SessionA = sessionmaker(bind=engine_a, autoflush=False, autocommit=False, future=True)
        SessionB = sessionmaker(bind=engine_b, autoflush=False, autocommit=False, future=True)
        gid = f"pg-step42-{secrets.token_hex(6)}"
        pub_ref = f"GRV-PG42-{secrets.token_hex(3).upper()}"
        rev_id = f"rev-pg42-{secrets.token_hex(6)}"

        try:
            with SessionA() as seed_db:
                g = Grievance(
                    grievance_id=gid,
                    public_reference=pub_ref,
                    citizen_session_id="sess-pg42",
                    original_text="PG concurrency test.",
                    normalised_text="PG concurrency test.",
                    language="en",
                    category_id="C017",
                    department_id="D017",
                    broad_location_taluka="Nanded",
                    broad_location_locality="Protected",
                    urgency="high",
                    status="HUMAN_REVIEW",
                    confidence=0.9,
                    sensitive=True,
                    identity_hiding=True,
                    policy_decision="HUMAN_REVIEW",
                )
                seed_db.add(g)
                seed_db.flush()
                seed_db.add(
                    HumanReview(
                        review_id=rev_id,
                        grievance_id=gid,
                        reason_codes_json='["SENSITIVE_CASE"]',
                        decision="PENDING",
                    )
                )
                seed_db.commit()

            barrier = threading.Barrier(2)

            def _pg_worker(idx: int):
                S = SessionA if idx == 0 else SessionB
                dec = "APPROVED" if idx == 0 else "INFO_REQUESTED"
                with S() as db:
                    barrier.wait(timeout=5)
                    try:
                        record_human_review_decision(
                            db,
                            review_id=rev_id,
                            decision=dec,
                            reason=f"PG worker {idx}",
                            actor=ActorContext(actor_type="HUMAN_REVIEWER", actor_id=f"pg-rev-{idx}"),
                        )
                        return 200
                    except Exception as exc:
                        return getattr(exc, "status_code", 500)

            with ThreadPoolExecutor(max_workers=2) as pool:
                codes = sorted(pool.map(_pg_worker, range(2)))
            assert codes == [200, 409]
        finally:
            with SessionB() as cleanup_db:
                for cls, col, val in (
                    (Notification, Notification.grievance_id, gid),
                    (StatusHistory, StatusHistory.grievance_id, gid),
                    (AuditEvent, AuditEvent.entity_id, rev_id),
                    (HumanReview, HumanReview.review_id, rev_id),
                    (Grievance, Grievance.grievance_id, gid),
                ):
                    cleanup_db.query(cls).filter(col == val).delete()
                cleanup_db.commit()
    finally:
        engine_a.dispose()
        engine_b.dispose()
