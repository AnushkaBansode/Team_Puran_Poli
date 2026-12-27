from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import secrets
import sys
import threading

from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
import pytest
from sqlalchemy import create_engine, func, select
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
from app.core.config import DEFAULT_RAW_DIR, Settings  # noqa: E402
from app.core.security import ActorContext, create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.checkpointer import build_checkpoint_serializer  # noqa: E402
from app.db.models import (  # noqa: E402
    AuditEvent,
    CaseLink,
    Escalation,
    Grievance,
    HumanReview,
    Incident,
    SlaPrediction,
    StatusHistory,
)
from app.db.session import get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.concurrency_service import active_process_lock_count  # noqa: E402
from app.services.duplicate_service import detect_and_group_duplicates  # noqa: E402
from app.services.grievance_service import create_confirmed_grievance  # noqa: E402
from app.services.langsmith_service import LangSmithTraceManager  # noqa: E402
from app.services.sla_service import predict_sla_breach, persist_sla_prediction_and_escalation, run_periodic_sla_sweep  # noqa: E402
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
def step45_env(tmp_path: Path):
    db_file = tmp_path / "phase2_step4_5.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    engine = create_engine(
        db_url,
        poolclass=QueuePool,
        pool_size=3,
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
        auth_secret_key="phase2-step4-5-secret",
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


def _hdr(auth_secret: str, role: str, actor_id: str, dept: str | None = None, session_id: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        session_id=session_id,
        auth_secret=auth_secret,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_concurrent_grievance_creation_with_same_idempotency_key(step45_env, monkeypatch):
    """Step 4.5 fix check: Simultaneous POST /api/grievances with same Idempotency-Key both return 200 & create 1 row."""
    local_app, engine, TestingSession, test_settings = step45_env
    cit_hdr = _hdr(test_settings.auth_secret_key, "CITIZEN", "cit-45", session_id="sess-45-idem")
    idem_key = "step45-concurrent-create-key"

    import app.services.grievance_service as gs_mod

    # Synchronize right after evaluate_category_policy so BOTH threads execute past the initial idempotency lookup
    orig_eval = gs_mod.evaluate_category_policy
    eval_barrier = threading.Barrier(2)

    def _synchronized_eval(*args, **kwargs):
        res = orig_eval(*args, **kwargs)
        eval_barrier.wait(timeout=5)
        return res

    monkeypatch.setattr(gs_mod, "evaluate_category_policy", _synchronized_eval)

    def _post_create(_idx: int):
        with TestClient(local_app) as client:
            return client.post(
                "/api/grievances",
                headers={**cit_hdr, "Idempotency-Key": idem_key},
                json={
                    "citizen_session_id": "sess-45-idem",
                    "original_text": "Overflowing stormwater drain on Station Road.",
                    "normalised_text": "Overflowing stormwater drain on Station Road.",
                    "language": "en",
                    "category_id": "C001",
                    "broad_location_taluka": "Nanded",
                    "broad_location_locality": "Station Road",
                    "urgency": "high",
                    "confidence": 0.91,
                    "citizen_confirmed": True,
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(_post_create, range(2)))

    monkeypatch.setattr(gs_mod, "evaluate_category_policy", orig_eval)

    assert [r.status_code for r in responses] == [201, 201]
    ids = {r.json()["grievance_id"] for r in responses}
    refs = {r.json()["public_reference"] for r in responses}
    assert len(ids) == 1
    assert len(refs) == 1
    gid = next(iter(ids))

    with TestingSession() as db:
        assert db.scalar(select(func.count(Grievance.grievance_id)).where(Grievance.idempotency_key == idem_key)) == 1
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == gid)) == 1
        assert (
            db.scalar(
                select(func.count(AuditEvent.event_id)).where(
                    AuditEvent.entity_id == gid,
                    AuditEvent.action == "CREATE_GRIEVANCE",
                )
            )
            == 1
        )
        # Exactly 2 StatusHistory rows for 1 creation: DRAFT -> SUBMITTED, SUBMITTED -> ASSIGNED
        assert db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid)) == 2

    assert engine.pool.checkedout() == 0
    assert active_process_lock_count() == 0


def test_concurrent_duplicate_grouping_storm_convergence(step45_env):
    """Verify simultaneous detect_and_group_duplicates workers converge cleanly on 1 shared Incident without duplicates."""
    _local_app, engine, TestingSession, _test_settings = step45_env

    with TestingSession() as db:
        g1 = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id="cit-dup-1",
            original_text="Major water pipe burst flooding Vazirabad main road near circle and school.",
            normalised_text="Major water pipe burst flooding Vazirabad main road near circle and school.",
            language="en",
            category_id="C001",
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency="high",
            confidence=0.93,
            citizen_confirmed=True,
            idempotency_key="step45-dup-1",
        )
        g2 = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id="cit-dup-2",
            original_text="Major water pipe burst flooding Vazirabad main road near circle.",
            normalised_text="Major water pipe burst flooding Vazirabad main road near circle.",
            language="en",
            category_id="C001",
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency="high",
            confidence=0.93,
            citizen_confirmed=True,
            idempotency_key="step45-dup-2",
        )
        g3 = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id="cit-dup-3",
            original_text="Major water pipe burst flooding Vazirabad main road near school.",
            normalised_text="Major water pipe burst flooding Vazirabad main road near school.",
            language="en",
            category_id="C001",
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency="high",
            confidence=0.93,
            citizen_confirmed=True,
            idempotency_key="step45-dup-3",
        )
        gids = [g1.grievance_id, g2.grievance_id, g3.grievance_id]

    barrier = threading.Barrier(2)

    def _run_dup(idx: int):
        target_gid = gids[idx + 1]
        with TestingSession() as db:
            row = db.get(Grievance, target_gid)
            assert row is not None
            barrier.wait(timeout=5)
            return detect_and_group_duplicates(db, grievance=row, commit_audit=True)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(_run_dup, range(2)))

    assert all(len(cands) >= 1 for cands in results)

    with TestingSession() as db:
        incidents = list(db.scalars(select(Incident)).all())
        assert len(incidents) == 1
        shared_inc_id = incidents[0].incident_id
        for gid in gids:
            g = db.get(Grievance, gid)
            assert g is not None and g.root_incident_id == shared_inc_id

        links = list(db.scalars(select(CaseLink)).all())
        # Symmetric unordered pairs must never repeat (neither (A,B) twice nor (A,B)+(B,A))
        unordered_pairs = {tuple(sorted((lnk.grievance_id, lnk.related_grievance_id))) for lnk in links}
        assert len(links) == len(unordered_pairs)
        assert len(links) >= 2

    assert engine.pool.checkedout() == 0
    assert active_process_lock_count() == 0


def test_mixed_lifecycle_and_sla_storm_no_deadlock_or_pool_leak(step45_env):
    """Mixed multi-worker concurrency storm across review, status, assign, SLA sweep, and ack leaves DB & pool clean."""
    local_app, engine, TestingSession, test_settings = step45_env

    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id="cit-storm-45",
            original_text="Mixed lifecycle stress test grievance needing human review.",
            normalised_text="Mixed lifecycle stress test grievance needing human review.",
            language="en",
            category_id="C001",
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency="high",
            confidence=0.45,
            citizen_confirmed=True,
            idempotency_key="step45-storm-1",
        )
        g.due_at = datetime.now(timezone.utc) + timedelta(hours=2.0)
        db.commit()
        db.refresh(g)
        pred = predict_sla_breach(db, grievance=g, model_path=test_settings.sla_model_path)
        pred.escalation_triggered = True
        _p, esc = persist_sla_prediction_and_escalation(db, grievance=g, prediction=pred, commit_audit=True)
        rev = db.scalar(select(HumanReview).where(HumanReview.grievance_id == g.grievance_id))
        assert esc is not None and rev is not None and g.department_id is not None
        gid, pub_ref, rev_id, esc_id, dept_id = (
            g.grievance_id,
            g.public_reference,
            rev.review_id,
            esc.escalation_id,
            g.department_id,
        )

    rev_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "rev-storm")
    sup_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-storm")
    off_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-storm", dept=dept_id)

    barrier = threading.Barrier(6)

    def _worker(kind: int):
        if kind == 0:
            with TestClient(local_app) as c:
                barrier.wait(timeout=5)
                return ("review", c.post(f"/api/reviews/{rev_id}/decision", headers=rev_hdr, json={"decision": "APPROVED", "reason": "Verified"}).status_code)
        if kind == 1:
            with TestClient(local_app) as c:
                barrier.wait(timeout=5)
                return ("officer_status", c.patch(f"/api/grievances/{pub_ref}/status", headers=off_hdr, json={"status": "RESOLVED", "reason": "Attempt resolve"}).status_code)
        if kind == 2:
            with TestClient(local_app) as c:
                barrier.wait(timeout=5)
                return ("sup_assign", c.patch(f"/api/grievances/{pub_ref}/assign", headers=sup_hdr, json={"department_id": "D002", "assignee_id": "Roads Lead", "reason": "Route roads"}).status_code)
        if kind == 3:
            with TestingSession() as db_s:
                barrier.wait(timeout=5)
                summary = run_periodic_sla_sweep(db_s, model_path=test_settings.sla_model_path)
                return ("sweep_errors", int(summary["errors_count"]))
        if kind == 4:
            with TestClient(local_app) as c:
                barrier.wait(timeout=5)
                return ("ack_1", c.post(f"/api/dashboard/sla-risk/{esc_id}/acknowledge", headers=sup_hdr).status_code)
        with TestClient(local_app) as c:
            barrier.wait(timeout=5)
            return ("ack_2", c.post(f"/api/dashboard/sla-risk/{esc_id}/acknowledge", headers=sup_hdr).status_code)

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_worker, range(6)))

    result_map = dict(results)
    assert result_map["review"] == 200
    assert result_map["sup_assign"] in {200, 409}
    assert result_map["sweep_errors"] == 0
    assert result_map["ack_1"] == 200 and result_map["ack_2"] == 200
    assert result_map["officer_status"] in {200, 403}  # Never 500 or deadlock

    with TestingSession() as db:
        r_final = db.get(HumanReview, rev_id)
        e_final = db.get(Escalation, esc_id)
        g_final = db.get(Grievance, gid)
        assert r_final is not None and r_final.decision == "APPROVED"
        assert e_final is not None and e_final.acknowledged is True
        assert g_final is not None
        if result_map["sup_assign"] == 200:
            assert g_final.department_id == "D002"
        else:
            assert g_final.status == "RESOLVED"
        assert db.scalar(select(func.count(AuditEvent.event_id)).where(AuditEvent.entity_id == rev_id, AuditEvent.action == "HUMAN_REVIEW_APPROVED")) == 1
        assert db.scalar(select(func.count(AuditEvent.event_id)).where(AuditEvent.entity_id == esc_id, AuditEvent.action == "SUPERVISOR_ACK_ESCALATION")) == 1
        assert db.scalar(select(func.count(Escalation.escalation_id)).where(Escalation.grievance_id == gid)) == 1
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == gid)) == 1

    assert engine.pool.checkedout() == 0
    assert active_process_lock_count() == 0
