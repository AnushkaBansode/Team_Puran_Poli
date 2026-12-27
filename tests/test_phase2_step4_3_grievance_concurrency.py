from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import logging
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
    CategoryMaster,
    Grievance,
    HumanReview,
    Notification,
    StatusHistory,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.concurrency_service import active_process_lock_count  # noqa: E402
from app.services.grievance_service import (  # noqa: E402
    assign_grievance_department,
    create_confirmed_grievance,
    update_grievance_status,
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
def step43_env(tmp_path: Path):
    db_file = tmp_path / "phase2_step4_3.db"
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
        auth_secret_key="phase2-step4-3-secret",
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


def _seed_routine_grievance(TestingSession, *, suffix: str = "1", status_val: str = "ASSIGNED") -> tuple[str, str, str]:
    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id=f"cit-sess-43-{suffix}",
            original_text=f"Water pipeline leak #{suffix}.",
            normalised_text=f"Water pipeline leak #{suffix}.",
            language="en",
            category_id="C001",
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency="medium",
            confidence=0.92,
            citizen_confirmed=True,
            idempotency_key=f"step43-idem-{suffix}",
        )
        if status_val != g.status:
            update_grievance_status(
                db,
                id_or_ref=g.grievance_id,
                new_status=status_val,
                reason="Advance status for test setup.",
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="seed-sup"),
            )
            db.refresh(g)
        assert g.department_id is not None
        return g.grievance_id, g.public_reference, g.department_id


def test_concurrent_conflicting_status_updates_serialize_and_reject_invalid(step43_env):
    """Test A: Two concurrent mutually-exclusive status updates (RESOLVED -> CLOSED vs IN_PROGRESS) produce [200, 409],
    and concurrent IN_PROGRESS -> RESOLVED vs WAITING_FOR_CITIZEN with expected_version also produce [200, 409]."""
    local_app, _engine, TestingSession, test_settings = step43_env
    gid, pub_ref, dept_id = _seed_routine_grievance(TestingSession, suffix="a", status_val="RESOLVED")
    off_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-a", dept=dept_id)
    sup_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-a")

    with TestingSession() as db:
        initial_hist_count = db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid))
        row_init = db.get(Grievance, gid)
        assert row_init is not None
        init_ver = row_init.version

    barrier = threading.Barrier(2)

    def _run_transition(idx: int):
        target_status = "CLOSED" if idx == 0 else "IN_PROGRESS"
        hdr = sup_hdr if idx == 0 else off_hdr
        with TestClient(local_app) as client:
            barrier.wait(timeout=5)
            resp = client.patch(
                f"/api/grievances/{pub_ref}/status",
                headers=hdr,
                json={"status": target_status, "reason": f"Concurrent transition #{idx + 1}"},
            )
            return target_status, resp

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(_run_transition, range(2)))

    codes = sorted(r.status_code for _st, r in results)
    assert codes == [200, 409]
    win_status, _win_resp = next((st, r) for st, r in results if r.status_code == 200)

    with TestingSession() as db:
        row = db.get(Grievance, gid)
        assert row is not None
        assert row.status == win_status
        assert row.version == init_ver + 1
        hist = list(
            db.scalars(
                select(StatusHistory)
                .where(StatusHistory.grievance_id == gid)
                .order_by(StatusHistory.created_at.asc())
            ).all()
        )
        assert len(hist) == int(initial_hist_count or 0) + 1
        assert hist[-1].from_status == "RESOLVED"
        assert hist[-1].to_status == win_status

    # Also verify concurrent IN_PROGRESS -> RESOLVED vs WAITING_FOR_CITIZEN with expected_version -> [200, 409]
    gid_v, pub_ref_v, dept_v = _seed_routine_grievance(TestingSession, suffix="a2", status_val="IN_PROGRESS")
    off_hdr_v = _hdr(test_settings.auth_secret_key, "OFFICER", "off-a2", dept=dept_v)
    with TestingSession() as db:
        init_ver_v = int(db.get(Grievance, gid_v).version)  # type: ignore[union-attr]

    b2 = threading.Barrier(2)

    def _run_ver_race(idx: int):
        target_status = "RESOLVED" if idx == 0 else "WAITING_FOR_CITIZEN"
        hdr = sup_hdr if idx == 0 else off_hdr_v
        with TestClient(local_app) as client:
            b2.wait(timeout=5)
            return target_status, client.patch(
                f"/api/grievances/{pub_ref_v}/status",
                headers=hdr,
                json={"status": target_status, "reason": f"Versioned race #{idx + 1}", "expected_version": init_ver_v},
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        v_results = list(pool.map(_run_ver_race, range(2)))

    assert sorted(r.status_code for _st, r in v_results) == [200, 409]
    v_win_status, _ = next((st, r) for st, r in v_results if r.status_code == 200)
    with TestingSession() as db:
        row_v = db.get(Grievance, gid_v)
        assert row_v is not None and row_v.status == v_win_status and row_v.version == init_ver_v + 1

    assert active_process_lock_count() == 0


def test_stale_expected_version_and_same_status_noop_behavior(step43_env):
    """Tests B & C: expected_version rejects stale updates with 409; same-status PATCH avoids duplicates and version bump."""
    local_app, _engine, TestingSession, test_settings = step43_env
    gid, pub_ref, dept_id = _seed_routine_grievance(TestingSession, suffix="bc", status_val="ASSIGNED")
    off_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-bc", dept=dept_id)

    with TestClient(local_app) as client:
        # Stale expected_version on status fails 409
        stale_st = client.patch(
            f"/api/grievances/{pub_ref}/status",
            headers=off_hdr,
            json={"status": "IN_PROGRESS", "reason": "Wrong version.", "expected_version": 99},
        )
        assert stale_st.status_code == 409

        # Current expected_version=1 succeeds and increments version -> 2
        ok_st = client.patch(
            f"/api/grievances/{pub_ref}/status",
            headers=off_hdr,
            json={"status": "IN_PROGRESS", "reason": "Inspection started.", "expected_version": 1},
        )
        assert ok_st.status_code == 200

        with TestingSession() as db:
            row = db.get(Grievance, gid)
            assert row is not None and row.version == 2 and row.status == "IN_PROGRESS"
            hist_cnt = db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid))
            notif_cnt = db.scalar(select(func.count(Notification.notification_id)).where(Notification.grievance_id == gid))
            audit_cnt = db.scalar(
                select(func.count(AuditEvent.event_id)).where(
                    AuditEvent.entity_id == gid,
                    AuditEvent.action == "UPDATE_STATUS",
                )
            )

        # Retry with stale expected_version=1 returns 409
        stale_retry = client.patch(
            f"/api/grievances/{pub_ref}/status",
            headers=off_hdr,
            json={"status": "RESOLVED", "reason": "Stale version retry.", "expected_version": 1},
        )
        assert stale_retry.status_code == 409

        # Test C: Same-status no-op (IN_PROGRESS -> IN_PROGRESS) returns 200 without duplicating history/notif/audit or bumping version
        noop_resp = client.patch(
            f"/api/grievances/{pub_ref}/status",
            headers=off_hdr,
            json={"status": "IN_PROGRESS", "reason": "Repeated inspection click.", "expected_version": 2},
        )
        assert noop_resp.status_code == 200
        assert noop_resp.json()["status"] == "IN_PROGRESS"

        with TestingSession() as db:
            row = db.get(Grievance, gid)
            assert row is not None and row.version == 2
            assert db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid)) == hist_cnt
            assert db.scalar(select(func.count(Notification.notification_id)).where(Notification.grievance_id == gid)) == notif_cnt
            assert (
                db.scalar(
                    select(func.count(AuditEvent.event_id)).where(
                        AuditEvent.entity_id == gid,
                        AuditEvent.action == "UPDATE_STATUS",
                    )
                )
                == audit_cnt
            )

        # Identical no-op /assign preserves 200 without incrementing version or adding duplicate audit/notif
        cur_assignee = ok_st.json()["assignee_id"]
        first_assign_audits = db.scalar(
            select(func.count(AuditEvent.event_id)).where(
                AuditEvent.entity_id == gid,
                AuditEvent.action == "ASSIGN_GRIEVANCE",
            )
        )
        noop_assign = client.patch(
            f"/api/grievances/{pub_ref}/assign",
            headers=off_hdr,
            json={
                "department_id": dept_id,
                "assignee_id": cur_assignee,
                "reason": "Identical re-save",
                "expected_version": 2,
            },
        )
        assert noop_assign.status_code == 200
        with TestingSession() as db:
            row = db.get(Grievance, gid)
            assert row is not None and row.version == 2
            assert (
                db.scalar(
                    select(func.count(AuditEvent.event_id)).where(
                        AuditEvent.entity_id == gid,
                        AuditEvent.action == "ASSIGN_GRIEVANCE",
                    )
                )
                == first_assign_audits
            )


def test_concurrent_assignments_cross_dept_toctou_and_terminal_protection(step43_env, monkeypatch):
    """Tests D, E, F: Concurrent assignments serialize consistently, cross-dept TOCTOU is blocked 403, terminal assign returns 409."""
    local_app, _engine, TestingSession, test_settings = step43_env
    gid1, ref1, dept1 = _seed_routine_grievance(TestingSession, suffix="d1", status_val="ASSIGNED")
    gid2, ref2, dept2 = _seed_routine_grievance(TestingSession, suffix="d2", status_val="ASSIGNED")
    assert dept1 == "D001" and dept2 == "D001"

    sup1_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-1")
    sup2_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-2")
    off1_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-d001", dept="D001")

    # Test D: Two supervisors race with expected_version=1 -> [200, 409]
    b1 = threading.Barrier(2)

    def _sup_assign(idx: int):
        target_dept = "D002" if idx == 0 else "D003"
        hdr = sup1_hdr if idx == 0 else sup2_hdr
        with TestClient(local_app) as client:
            b1.wait(timeout=5)
            return target_dept, client.patch(
                f"/api/grievances/{ref1}/assign",
                headers=hdr,
                json={
                    "department_id": target_dept,
                    "assignee_id": f"Officer-{target_dept}",
                    "reason": f"Concurrent assign #{idx}",
                    "expected_version": 1,
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        assign_res = list(pool.map(_sup_assign, range(2)))

    assert sorted(r.status_code for _d, r in assign_res) == [200, 409]
    win_dept, _win_r = next((d, r) for d, r in assign_res if r.status_code == 200)
    with TestingSession() as db:
        r1 = db.get(Grievance, gid1)
        assert r1 is not None and r1.department_id == win_dept and r1.assignee_id == f"Officer-{win_dept}" and r1.version == 2

    # Test E: Deterministic D001 -> D002 TOCTOU reproduction:
    # Officer in D001 resolves canonical grievance ID before lock, pauses; Supervisor moves ticket D001 -> D002;
    # Officer unblocks -> post-lock enforce_officer_department_scope rejects with 403!
    import app.services.grievance_service as gs_mod

    orig_resolve = gs_mod._resolve_canonical_grievance_id
    officer_resolved = threading.Event()
    supervisor_moved = threading.Event()
    officer_gate = threading.Lock()
    entered_ref2 = False

    def _paused_resolve(db, id_or_ref):
        nonlocal entered_ref2
        res = orig_resolve(db, id_or_ref)
        should_pause = False
        if id_or_ref == ref2:
            with officer_gate:
                if not entered_ref2:
                    entered_ref2 = True
                    should_pause = True
        if should_pause:
            officer_resolved.set()
            assert supervisor_moved.wait(timeout=5)
        return res

    monkeypatch.setattr(gs_mod, "_resolve_canonical_grievance_id", _paused_resolve)
    officer_outcome: dict[str, int] = {}

    def _stale_officer_assign():
        with TestClient(local_app) as client:
            resp = client.patch(
                f"/api/grievances/{ref2}/assign",
                headers=off1_hdr,
                json={"department_id": "D001", "assignee_id": "Stale D001 Officer", "reason": "Stale internal reassign"},
            )
            officer_outcome["status"] = resp.status_code

    t_off = threading.Thread(target=_stale_officer_assign, name="toctou-officer")
    t_off.start()
    assert officer_resolved.wait(timeout=5)

    with TestClient(local_app) as client:
        sup_move = client.patch(
            f"/api/grievances/{ref2}/assign",
            headers=sup1_hdr,
            json={"department_id": "D002", "assignee_id": "D002 Lead", "reason": "Reassigned to Roads"},
        )
        assert sup_move.status_code == 200
    supervisor_moved.set()
    t_off.join(timeout=5)
    assert officer_outcome["status"] == 403

    monkeypatch.setattr(gs_mod, "_resolve_canonical_grievance_id", orig_resolve)
    with TestingSession() as db:
        r2 = db.get(Grievance, gid2)
        assert r2 is not None and r2.department_id == "D002" and r2.assignee_id == "D002 Lead"

    # Test F: Terminal status protection (RESOLVED / CLOSED cannot be reassigned -> 409)
    with TestClient(local_app) as client:
        assert (
            client.patch(
                f"/api/grievances/{ref2}/status",
                headers=sup1_hdr,
                json={"status": "RESOLVED", "reason": "Resolved cleanly"},
            ).status_code
            == 200
        )
        term_assign_res = client.patch(
            f"/api/grievances/{ref2}/assign",
            headers=sup1_hdr,
            json={"department_id": "D003", "reason": "Should fail on RESOLVED"},
        )
        assert term_assign_res.status_code == 409

        assert (
            client.patch(
                f"/api/grievances/{ref2}/status",
                headers=sup1_hdr,
                json={"status": "CLOSED", "reason": "Closed cleanly"},
            ).status_code
            == 200
        )
        term_assign_closed = client.patch(
            f"/api/grievances/{ref2}/assign",
            headers=sup1_hdr,
            json={"department_id": "D004", "reason": "Should fail on CLOSED"},
        )
        assert term_assign_closed.status_code == 409

    with TestingSession() as db:
        r2_final = db.get(Grievance, gid2)
        assert r2_final is not None and r2_final.department_id == "D002" and r2_final.status == "CLOSED"
    assert active_process_lock_count() == 0


def test_human_review_versus_staff_status_race_and_failure_rollback(step43_env, monkeypatch):
    """Tests G & H: Concurrent reviewer decision + staff status update respect canonical locks & BR-03; failures roll back."""
    local_app, _engine, TestingSession, test_settings = step43_env

    # Sensitive category requiring HUMAN_REVIEW (OFFICER always blocked 403 even after approval; SUPERVISOR allowed after approval)
    with TestingSession() as db:
        sens_cat = db.scalar(select(CategoryMaster).where(CategoryMaster.sensitive.is_(True)).limit(1))
        assert sens_cat is not None
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id="cit-sess-43-hr",
            original_text="Sensitive grievance requiring human review.",
            normalised_text="Sensitive grievance requiring human review.",
            language="en",
            category_id=sens_cat.category_id,
            broad_location_taluka="Nanded",
            broad_location_locality="Station Road",
            urgency="high",
            confidence=0.45,
            citizen_confirmed=True,
            idempotency_key="step43-hr-1",
        )
        rev = db.scalar(select(HumanReview).where(HumanReview.grievance_id == g.grievance_id))
        assert rev is not None and g.status == "HUMAN_REVIEW"
        gid, pub_ref, rev_id, hr_dept_id = g.grievance_id, g.public_reference, rev.review_id, g.department_id
        assert hr_dept_id is not None

    rev_hdr = _hdr(test_settings.auth_secret_key, "HUMAN_REVIEWER", "rev-43")
    sup_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-43")
    off_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-43", dept=hr_dept_id)

    # Test G: Officer resolves vs Reviewer approves concurrently -> officer always blocked 403 by pending review / state
    barrier = threading.Barrier(2)

    def _race_hr(idx: int):
        with TestClient(local_app) as client:
            barrier.wait(timeout=5)
            if idx == 0:
                return (
                    "reviewer",
                    client.post(
                        f"/api/reviews/{rev_id}/decision",
                        headers=rev_hdr,
                        json={"decision": "APPROVED", "reason": "Verified category match."},
                    ).status_code,
                )
            return (
                "officer",
                client.patch(
                    f"/api/grievances/{pub_ref}/status",
                    headers=off_hdr,
                    json={"status": "RESOLVED", "reason": "Officer premature resolve"},
                ).status_code,
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = dict(pool.map(_race_hr, range(2)))

    assert outcomes == {"reviewer": 200, "officer": 403}
    with TestingSession() as db:
        r_row = db.get(HumanReview, rev_id)
        g_row = db.get(Grievance, gid)
        assert r_row is not None and g_row is not None
        assert r_row.decision == "APPROVED"
        assert g_row.status == "IN_PROGRESS"

    # Test H: Inject failures during update_grievance_status and assign_grievance_department -> complete rollback
    import app.services.grievance_service as gs_mod

    orig_write_audit = gs_mod.write_audit_event

    def _boom_audit(*args, **kwargs):
        raise RuntimeError("simulated lifecycle audit failure")

    with TestingSession() as db:
        pre_g = db.get(Grievance, gid)
        assert pre_g is not None
        pre_ver = pre_g.version
        pre_status = pre_g.status
        pre_dept = pre_g.department_id
        pre_hist_cnt = db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid))
        pre_audit_cnt = db.scalar(select(func.count(AuditEvent.event_id)))
        pre_notif_cnt = db.scalar(select(func.count(Notification.notification_id)))

    monkeypatch.setattr(gs_mod, "write_audit_event", _boom_audit)
    with TestingSession() as db:
        with pytest.raises(RuntimeError, match="simulated lifecycle audit failure"):
            update_grievance_status(
                db,
                id_or_ref=gid,
                new_status="RESOLVED",
                reason="Should roll back",
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-43"),
            )
    with TestingSession() as db:
        with pytest.raises(RuntimeError, match="simulated lifecycle audit failure"):
            assign_grievance_department(
                db,
                id_or_ref=gid,
                department_id="D002",
                assignee_id="Should Rollback",
                reason="Should roll back",
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-43"),
            )
    monkeypatch.setattr(gs_mod, "write_audit_event", orig_write_audit)

    with TestingSession() as db:
        after_g = db.get(Grievance, gid)
        assert after_g is not None
        assert after_g.status == pre_status
        assert after_g.department_id == pre_dept
        assert after_g.version == pre_ver
        assert db.scalar(select(func.count(StatusHistory.id)).where(StatusHistory.grievance_id == gid)) == pre_hist_cnt
        assert db.scalar(select(func.count(AuditEvent.event_id))) == pre_audit_cnt
        assert db.scalar(select(func.count(Notification.notification_id))) == pre_notif_cnt

    # Supervisor resolves cleanly afterwards
    with TestClient(local_app) as client:
        assert (
            client.patch(
                f"/api/grievances/{pub_ref}/status",
                headers=sup_hdr,
                json={"status": "RESOLVED", "reason": "Clean resolution after retry"},
            ).status_code
            == 200
        )
    assert active_process_lock_count() == 0


def test_assign_sla_persistence_failure_is_logged_and_audited_transparently(step43_env, monkeypatch, caplog):
    """Test I: When post-assignment SLA persistence fails, assignment remains committed and failure is logged & audited."""
    local_app, _engine, TestingSession, test_settings = step43_env
    gid, pub_ref, _dept = _seed_routine_grievance(TestingSession, suffix="sla", status_val="ASSIGNED")
    sup_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-sla")

    import app.api.routes as routes_mod

    def _fail_sla(*_args, **_kwargs):
        raise RuntimeError("simulated sla persistence failure")

    monkeypatch.setattr(routes_mod, "persist_sla_prediction_and_escalation", _fail_sla)
    monkeypatch.setattr(routes_mod.logger, "disabled", False)
    caplog.set_level(logging.WARNING, logger="mastermind.api")

    with TestClient(local_app) as client:
        resp = client.patch(
            f"/api/grievances/{pub_ref}/assign",
            headers=sup_hdr,
            json={"department_id": "D002", "assignee_id": "Roads Lead", "reason": "Assign even if SLA storage degrades"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["department_id"] == "D002"
        assert body["assignee_id"] == "Roads Lead"

    assert any("Post-assignment SLA persistence deferred" in rec.message for rec in caplog.records)
    with TestingSession() as db:
        row = db.get(Grievance, gid)
        assert row is not None and row.department_id == "D002" and row.version == 2
        deferred = db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == gid,
                AuditEvent.action == "SLA_PREDICTION_DEFERRED",
            )
        )
        assert deferred is not None and deferred.result == "DEGRADED"
    assert active_process_lock_count() == 0


def test_postgresql_grievance_row_lock_serialization_across_connections():
    """Test J: Live PostgreSQL row-lock serialization when migration 0008 columns exist."""
    if not live_settings.is_postgres_configured():
        pytest.skip("PostgreSQL is not configured.")

    engine_a = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    engine_b = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    try:
        try:
            insp = inspect(engine_a)
            g_cols = {c["name"] for c in insp.get_columns("grievances")}
        except Exception as exc:
            pytest.skip(f"Live PostgreSQL unavailable in current environment: {type(exc).__name__}")

        if "version" not in g_cols:
            pytest.skip("Alembic 0008_grievance_review_concurrency (grievances.version) not yet applied on live Supabase.")

        SessionA = sessionmaker(bind=engine_a, autoflush=False, autocommit=False, future=True)
        SessionB = sessionmaker(bind=engine_b, autoflush=False, autocommit=False, future=True)
        gid = f"pg-step43-{secrets.token_hex(6)}"
        pub_ref = f"GRV-PG43-{secrets.token_hex(3).upper()}"

        try:
            with SessionA() as seed_db:
                seed_db.add(
                    Grievance(
                        grievance_id=gid,
                        public_reference=pub_ref,
                        citizen_session_id="sess-pg43",
                        original_text="PG status concurrency test.",
                        normalised_text="PG status concurrency test.",
                        language="en",
                        category_id="C001",
                        department_id="D001",
                        broad_location_taluka="Nanded",
                        broad_location_locality="Station Road",
                        urgency="medium",
                        status="IN_PROGRESS",
                        confidence=0.9,
                        sensitive=False,
                        identity_hiding=False,
                        policy_decision="AUTO_ELIGIBLE",
                    )
                )
                seed_db.commit()

            barrier = threading.Barrier(2)

            def _pg_worker(idx: int):
                S = SessionA if idx == 0 else SessionB
                target = "RESOLVED" if idx == 0 else "WAITING_FOR_CITIZEN"
                with S() as db:
                    barrier.wait(timeout=5)
                    try:
                        update_grievance_status(
                            db,
                            id_or_ref=gid,
                            new_status=target,
                            reason=f"PG status worker {idx}",
                            actor=ActorContext(actor_type="SUPERVISOR", actor_id=f"pg-sup-{idx}"),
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
                    (AuditEvent, AuditEvent.entity_id, gid),
                    (Grievance, Grievance.grievance_id, gid),
                ):
                    cleanup_db.query(cls).filter(col == val).delete()
                cleanup_db.commit()
    finally:
        engine_a.dispose()
        engine_b.dispose()
