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
from sqlalchemy import create_engine, func, inspect, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError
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
    CaseLink,
    Escalation,
    Grievance,
    Incident,
    Notification,
    SlaPrediction,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.concurrency_service import (  # noqa: E402
    ENTITY_NS_ESCALATION,
    ENTITY_NS_GRIEVANCE,
    ENTITY_NS_HUMAN_REVIEW,
    ENTITY_NS_INCIDENT,
    active_process_lock_count,
    build_lock_escalation_stmt,
    build_lock_incident_stmt,
    canonical_entity_lock_keys,
)
from app.services.grievance_service import (  # noqa: E402
    create_confirmed_grievance,
    link_grievances_to_incident,
)
from app.services.langsmith_service import LangSmithTraceManager  # noqa: E402
from app.services.sla_service import (  # noqa: E402
    SlaPredictionResult,
    acknowledge_supervisor_escalation_tx,
    persist_sla_prediction_and_escalation,
    predict_sla_breach,
    run_periodic_sla_sweep,
)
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
def step44_env(tmp_path: Path):
    db_file = tmp_path / "phase2_step4_4.db"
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
        auth_secret_key="phase2-step4-4-secret",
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


def _hdr(auth_secret: str, role: str, actor_id: str, dept: str | None = None) -> dict[str, str]:
    tok = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=dept,
        auth_secret=auth_secret,
    )
    return {"Authorization": f"Bearer {tok}"}


def _seed_grievance(
    TestingSession,
    *,
    suffix: str,
    category_id: str = "C001",
    urgency: str = "medium",
    due_in_hours: float | None = None,
) -> tuple[str, str, str]:
    with TestingSession() as db:
        g = create_confirmed_grievance(
            db,
            actor=ActorContext(actor_type="AI_SYSTEM", actor_id="intake_agent"),
            citizen_session_id=f"cit-sess-44-{suffix}",
            original_text=f"Water pipeline burst near Vazirabad junction #{suffix}.",
            normalised_text=f"Water pipeline burst near Vazirabad junction #{suffix}.",
            language="en",
            category_id=category_id,
            broad_location_taluka="Nanded",
            broad_location_locality="Vazirabad",
            urgency=urgency,
            confidence=0.92,
            citizen_confirmed=True,
            idempotency_key=f"step44-idem-{suffix}",
        )
        if due_in_hours is not None:
            g.due_at = datetime.now(timezone.utc) + timedelta(hours=due_in_hours)
            db.commit()
            db.refresh(g)
        assert g.department_id is not None
        return g.grievance_id, g.public_reference, g.department_id


def test_global_lock_order_and_postgres_for_update_sql_helpers():
    """Verify global lock order Grievance -> HumanReview -> Incident -> Escalation & FOR UPDATE SQL compilation."""
    pg = postgresql.dialect()
    inc_sql = str(build_lock_incident_stmt("inc-1", for_update=True).compile(dialect=pg))
    esc_sql = str(build_lock_escalation_stmt("ESC-GRV-1", for_update=True).compile(dialect=pg))
    assert "FOR UPDATE" in inc_sql
    assert "FOR UPDATE" in esc_sql

    ordered = canonical_entity_lock_keys(
        [
            (ENTITY_NS_ESCALATION, "esc-2"),
            (ENTITY_NS_INCIDENT, "inc-2"),
            (ENTITY_NS_HUMAN_REVIEW, "rev-2"),
            (ENTITY_NS_GRIEVANCE, "grv-b"),
            (ENTITY_NS_GRIEVANCE, "grv-a"),
            (ENTITY_NS_ESCALATION, "esc-1"),
        ]
    )
    assert ordered == [
        (ENTITY_NS_GRIEVANCE, "grv-a"),
        (ENTITY_NS_GRIEVANCE, "grv-b"),
        (ENTITY_NS_HUMAN_REVIEW, "rev-2"),
        (ENTITY_NS_INCIDENT, "inc-2"),
        (ENTITY_NS_ESCALATION, "esc-1"),
        (ENTITY_NS_ESCALATION, "esc-2"),
    ]


def test_concurrent_overlapping_repeated_and_reverse_incident_linking(step44_env):
    """Tests A, B & C: Concurrent overlapping links, repeated links, and reverse-order A->B / B->A serialize cleanly."""
    local_app, _engine, TestingSession, test_settings = step44_env
    g1_id, g1_ref, dept_id = _seed_grievance(TestingSession, suffix="inc1")
    g2_id, g2_ref, _ = _seed_grievance(TestingSession, suffix="inc2")
    g3_id, g3_ref, _ = _seed_grievance(TestingSession, suffix="inc3")
    g4_id, g4_ref, _ = _seed_grievance(TestingSession, suffix="inc4")
    off_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-inc", dept=dept_id)

    # Test C: Concurrent reverse-order A->B and B->A linking
    b_rev = threading.Barrier(2)

    def _link_rev(idx: int):
        p_ref = g1_ref if idx == 0 else g2_ref
        d_ref = g2_ref if idx == 0 else g1_ref
        with TestClient(local_app) as client:
            b_rev.wait(timeout=5)
            return client.post(
                "/api/incidents/link",
                headers=off_hdr,
                json={
                    "primary_id_or_ref": p_ref,
                    "duplicate_id_or_ref": d_ref,
                    "similarity_score": 0.91,
                    "explanation": "Reverse-order concurrency test.",
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        rev_responses = list(pool.map(_link_rev, range(2)))

    assert [r.status_code for r in rev_responses] == [200, 200]
    inc_ids_rev = {r.json()["incident_id"] for r in rev_responses}
    assert len(inc_ids_rev) == 1
    shared_inc_id = next(iter(inc_ids_rev))

    with TestingSession() as db:
        assert db.scalar(select(func.count(Incident.incident_id))) == 1
        assert db.scalar(select(func.count(CaseLink.id))) == 1
        link_audits = db.scalar(
            select(func.count(AuditEvent.event_id)).where(
                AuditEvent.action == "LINK_INCIDENT",
                AuditEvent.entity_id == shared_inc_id,
            )
        )
        assert link_audits == 1

    # Test B: Repeated identical link call is a clean idempotent no-op
    with TestClient(local_app) as client:
        repeat_resp = client.post(
            "/api/incidents/link",
            headers=off_hdr,
            json={
                "primary_id_or_ref": g1_ref,
                "duplicate_id_or_ref": g2_ref,
                "similarity_score": 0.91,
                "explanation": "Repeated link should be idempotent.",
            },
        )
        assert repeat_resp.status_code == 200
        assert repeat_resp.json()["incident_id"] == shared_inc_id

    with TestingSession() as db:
        assert db.scalar(select(func.count(Incident.incident_id))) == 1
        assert db.scalar(select(func.count(CaseLink.id))) == 1
        assert db.scalar(select(func.count(AuditEvent.event_id)).where(AuditEvent.action == "LINK_INCIDENT")) == 1

    # Test A: Concurrent overlapping operations link (G3, G4) sequentially vs (G1, G3) concurrently
    # First link G1 & G3 and G1 & G4 concurrently so both touch G1 and share shared_inc_id without duplicates!
    b_overlap = threading.Barrier(2)

    def _link_overlap(idx: int):
        target_dup = g3_ref if idx == 0 else g4_ref
        with TestClient(local_app) as client:
            b_overlap.wait(timeout=5)
            return client.post(
                "/api/incidents/link",
                headers=off_hdr,
                json={
                    "primary_id_or_ref": g1_ref,
                    "duplicate_id_or_ref": target_dup,
                    "similarity_score": 0.89,
                    "explanation": f"Overlapping link #{idx}.",
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        overlap_res = list(pool.map(_link_overlap, range(2)))

    assert [r.status_code for r in overlap_res] == [200, 200]
    assert {r.json()["incident_id"] for r in overlap_res} == {shared_inc_id}

    with TestingSession() as db:
        assert db.scalar(select(func.count(Incident.incident_id))) == 1
        assert db.scalar(select(func.count(CaseLink.id))) == 3
        for gid in (g1_id, g2_id, g3_id, g4_id):
            row = db.get(Grievance, gid)
            assert row is not None and row.root_incident_id == shared_inc_id

    assert active_process_lock_count() == 0


def test_concurrent_sla_persistence_escalation_and_savepoint_conflict_recovery(step44_env, monkeypatch):
    """Tests D & E: Concurrent SLA persistence + sweep vs assign escalation creation + SAVEPOINT IntegrityError recovery."""
    local_app, _engine, TestingSession, test_settings = step44_env
    gid, pub_ref, _dept = _seed_grievance(TestingSession, suffix="sla-race", urgency="high", due_in_hours=4.0)
    sup_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-sla-race")

    # Test D: Two workers concurrently call persist_sla_prediction_and_escalation with escalation_triggered=False
    pred_low = SlaPredictionResult(
        breach_probability=0.35,
        risk_level="MEDIUM",
        predicted_resolution_hours=24.0,
        due_at=None,
        remaining_hours=48.0,
        predicted_model="sklearn-sla-predictor-v1-logistic_regression",
        model_source="trained_ml_model",
        risk_factors=["Routine ticket load"],
        escalation_triggered=False,
        recommended_action="Track normally",
        prediction_timestamp=datetime.now(timezone.utc).isoformat(),
    )
    b_pred = threading.Barrier(2)

    def _persist_worker(_idx: int):
        with TestingSession() as db:
            g = db.get(Grievance, gid)
            assert g is not None
            b_pred.wait(timeout=5)
            persist_sla_prediction_and_escalation(db, grievance=g, prediction=pred_low, commit_audit=True)
            return True

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(_persist_worker, range(2))) == [True, True]

    with TestingSession() as db:
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == gid)) == 1
        assert (
            db.scalar(
                select(func.count(AuditEvent.event_id)).where(
                    AuditEvent.entity_id == gid,
                    AuditEvent.action == "PREDICT_SLA_RISK",
                )
            )
            == 1
        )

    # Test D2: Genuine SAVEPOINT IntegrityError recovery when Escalation PK insert hits a competing row
    gid_sp, ref_sp, _ = _seed_grievance(TestingSession, suffix="sp", urgency="high", due_in_hours=3.0)
    with TestingSession() as peer_db:
        peer_db.add(
            Escalation(
                escalation_id=f"ESC-{ref_sp}",
                grievance_id=gid_sp,
                risk_band="HIGH",
                reason_summary="Inserted concurrently by peer worker",
                acknowledged=False,
                created_at=datetime.now(timezone.utc),
            )
        )
        peer_db.commit()

    with TestingSession() as db:
        g_sp = db.get(Grievance, gid_sp)
        assert g_sp is not None
        res_sp = predict_sla_breach(db, grievance=g_sp, model_path=test_settings.sla_model_path)
        res_sp.escalation_triggered = True
        res_sp.risk_level = "CRITICAL"

        orig_scalar = db.scalar
        missed_once = False

        def _miss_first_esc_select(stmt, *args, **kwargs):
            nonlocal missed_once
            if not missed_once and "FROM escalations" in str(stmt):
                missed_once = True
                return None
            return orig_scalar(stmt, *args, **kwargs)

        monkeypatch.setattr(db, "scalar", _miss_first_esc_select)
        pred_row, esc_row = persist_sla_prediction_and_escalation(
            db, grievance=g_sp, prediction=res_sp, commit_audit=True
        )
        assert missed_once is True
        assert pred_row is not None and esc_row is not None
        assert esc_row.escalation_id == f"ESC-{ref_sp}"
        assert esc_row.risk_band == "CRITICAL"

    with TestingSession() as db:
        assert db.scalar(select(func.count(Escalation.escalation_id)).where(Escalation.grievance_id == gid_sp)) == 1
        # Recovering via SAVEPOINT conflict reuse must NOT emit duplicate PROACTIVE_SLA_ESCALATION audit
        assert (
            db.scalar(
                select(func.count(AuditEvent.event_id)).where(
                    AuditEvent.entity_id == f"ESC-{ref_sp}",
                    AuditEvent.action == "PROACTIVE_SLA_ESCALATION",
                )
            )
            == 0
        )

    # Test E: Concurrent assignment-triggered escalation persistence vs run_periodic_sla_sweep
    gid_e, ref_e, _ = _seed_grievance(TestingSession, suffix="esc-race", urgency="high", due_in_hours=2.0)
    b_esc = threading.Barrier(2)

    def _run_assign_or_sweep(idx: int):
        if idx == 0:
            with TestClient(local_app) as client:
                b_esc.wait(timeout=5)
                resp = client.patch(
                    f"/api/grievances/{ref_e}/assign",
                    headers=sup_hdr,
                    json={"department_id": "D002", "assignee_id": "Roads Rapid Lead", "reason": "Concurrent assign"},
                )
                return ("assign", resp.status_code)
        with TestingSession() as db:
            b_esc.wait(timeout=5)
            summary = run_periodic_sla_sweep(db, model_path=test_settings.sla_model_path)
            return ("sweep", summary["errors_count"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = dict(pool.map(_run_assign_or_sweep, range(2)))

    assert outcomes == {"assign": 200, "sweep": 0}
    with TestingSession() as db:
        escs = list(db.scalars(select(Escalation).where(Escalation.grievance_id == gid_e)).all())
        assert len(escs) == 1
        assert escs[0].escalation_id == f"ESC-{ref_e}"
        assert escs[0].acknowledged is False
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == gid_e)) == 1
        assert (
            db.scalar(
                select(func.count(AuditEvent.event_id)).where(
                    AuditEvent.entity_id == f"ESC-{ref_e}",
                    AuditEvent.action == "PROACTIVE_SLA_ESCALATION",
                )
            )
            == 1
        )
        notifs = list(db.scalars(select(Notification).where(Notification.grievance_id == gid_e)).all())
        sup_esc_notifs = [n for n in notifs if "SLA_ESCALATED | TO:SUPERVISOR" in n.payload_redacted]
        off_esc_notifs = [n for n in notifs if "SLA_ESCALATED | TO:OFFICER" in n.payload_redacted]
        assert len(sup_esc_notifs) == 1
        assert len(off_esc_notifs) == 1

    assert active_process_lock_count() == 0


def test_concurrent_supervisor_escalation_acknowledgement_rbac_and_missing(step44_env):
    """Tests F & G: Concurrent acknowledgement emits exactly 1 audit event; RBAC enforced post-lock; missing returns 404."""
    local_app, _engine, TestingSession, test_settings = step44_env
    gid, pub_ref, dept_id = _seed_grievance(TestingSession, suffix="ack", urgency="high", due_in_hours=2.0)

    with TestingSession() as db:
        g = db.get(Grievance, gid)
        assert g is not None
        res = predict_sla_breach(db, grievance=g, model_path=test_settings.sla_model_path)
        res.escalation_triggered = True
        res.risk_level = "CRITICAL"
        _p, esc = persist_sla_prediction_and_escalation(db, grievance=g, prediction=res, commit_audit=True)
        assert esc is not None
        esc_id = esc.escalation_id

    sup1_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-ack-1")
    sup2_hdr = _hdr(test_settings.auth_secret_key, "SUPERVISOR", "sup-ack-2")
    wrong_dept = "D002" if dept_id != "D002" else "D003"
    wrong_off_hdr = _hdr(test_settings.auth_secret_key, "OFFICER", "off-wrong", dept=wrong_dept)

    # Test G: Missing escalation returns 404 and creates ZERO audit events
    with TestClient(local_app) as client:
        missing_res = client.post("/api/dashboard/sla-risk/ESC-DOES-NOT-EXIST/acknowledge", headers=sup1_hdr)
        assert missing_res.status_code == 404
        # Cross-department officer blocked 403
        forbidden_res = client.post(f"/api/dashboard/sla-risk/{esc_id}/acknowledge", headers=wrong_off_hdr)
        assert forbidden_res.status_code == 403

    with TestingSession() as db:
        assert (
            db.scalar(
                select(func.count(AuditEvent.event_id)).where(AuditEvent.action == "SUPERVISOR_ACK_ESCALATION")
            )
            == 0
        )

    # Test F: Concurrent supervisor acknowledgements -> both 200 OK, acknowledged once, ONLY 1 audit event
    b_ack = threading.Barrier(2)

    def _ack_worker(idx: int):
        hdr = sup1_hdr if idx == 0 else sup2_hdr
        with TestClient(local_app) as client:
            b_ack.wait(timeout=5)
            return client.post(f"/api/dashboard/sla-risk/{esc_id}/acknowledge", headers=hdr)

    with ThreadPoolExecutor(max_workers=2) as pool:
        ack_responses = list(pool.map(_ack_worker, range(2)))

    assert [r.status_code for r in ack_responses] == [200, 200]
    assert all(r.json() == {"escalation_id": esc_id, "acknowledged": True} for r in ack_responses)

    with TestingSession() as db:
        esc_row = db.get(Escalation, esc_id)
        assert esc_row is not None and esc_row.acknowledged is True
        ack_audits = list(
            db.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "SUPERVISOR_ACK_ESCALATION",
                    AuditEvent.entity_id == esc_id,
                )
            ).all()
        )
        assert len(ack_audits) == 1

    assert active_process_lock_count() == 0


def test_incident_sla_and_ack_failure_recovery_rollback(step44_env, monkeypatch):
    """Test H: Simulated DB/audit failures roll back cleanly without leaving partial records or unusable sessions."""
    _local_app, _engine, TestingSession, test_settings = step44_env
    g1_id, g1_ref, _ = _seed_grievance(TestingSession, suffix="rec1")
    g2_id, g2_ref, _ = _seed_grievance(TestingSession, suffix="rec2", urgency="high", due_in_hours=2.0)

    import app.services.grievance_service as gs_mod
    import app.services.sla_service as sla_mod

    orig_gs_audit = gs_mod.write_audit_event
    orig_sla_audit = sla_mod.write_audit_event

    def _boom(*_args, **_kwargs):
        raise RuntimeError("simulated mid-transaction failure")

    # 1. Incident linking failure rolls back Incident + CaseLink + root_incident_id
    monkeypatch.setattr(gs_mod, "write_audit_event", _boom)
    with TestingSession() as db:
        with pytest.raises(RuntimeError, match="simulated mid-transaction failure"):
            link_grievances_to_incident(
                db,
                primary_id_or_ref=g1_ref,
                duplicate_id_or_ref=g2_ref,
                similarity_score=0.90,
                explanation="Should roll back cleanly",
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-rec"),
            )
    monkeypatch.setattr(gs_mod, "write_audit_event", orig_gs_audit)

    with TestingSession() as db:
        assert db.scalar(select(func.count(Incident.incident_id))) == 0
        assert db.scalar(select(func.count(CaseLink.id))) == 0
        assert db.get(Grievance, g1_id).root_incident_id is None  # type: ignore[union-attr]
        assert db.get(Grievance, g2_id).root_incident_id is None  # type: ignore[union-attr]

    # 2. SLA persistence non-recoverable failure rolls back SlaPrediction + Escalation + notifications
    monkeypatch.setattr(sla_mod, "write_audit_event", _boom)
    with TestingSession() as db:
        g2 = db.get(Grievance, g2_id)
        assert g2 is not None
        res2 = predict_sla_breach(db, grievance=g2, model_path=test_settings.sla_model_path)
        res2.escalation_triggered = True
        with pytest.raises(RuntimeError, match="simulated mid-transaction failure"):
            persist_sla_prediction_and_escalation(db, grievance=g2, prediction=res2, commit_audit=True)
    monkeypatch.setattr(sla_mod, "write_audit_event", orig_sla_audit)

    with TestingSession() as db:
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == g2_id)) == 0
        assert db.scalar(select(func.count(Escalation.escalation_id)).where(Escalation.grievance_id == g2_id)) == 0

    # 2b. Non-uniqueness IntegrityError (no peer row present) re-raises and rolls back SlaPrediction + Escalation
    with TestingSession() as db:
        g2 = db.get(Grievance, g2_id)
        assert g2 is not None
        res2 = predict_sla_breach(db, grievance=g2, model_path=test_settings.sla_model_path)
        res2.escalation_triggered = True
        orig_flush = db.flush

        def _non_conflict_integrity_error(*args, **kwargs):
            if any(isinstance(obj, Escalation) for obj in db.new):
                raise IntegrityError("INSERT INTO escalations ...", {}, Exception("fk violation"))
            return orig_flush(*args, **kwargs)

        monkeypatch.setattr(db, "flush", _non_conflict_integrity_error)
        with pytest.raises(IntegrityError):
            persist_sla_prediction_and_escalation(db, grievance=g2, prediction=res2, commit_audit=True)

    with TestingSession() as db:
        assert db.scalar(select(func.count(SlaPrediction.id)).where(SlaPrediction.grievance_id == g2_id)) == 0
        assert db.scalar(select(func.count(Escalation.escalation_id)).where(Escalation.grievance_id == g2_id)) == 0

    # Clean retry succeeds, then acknowledgement failure rolls back Escalation.acknowledged
    with TestingSession() as db:
        g2 = db.get(Grievance, g2_id)
        assert g2 is not None
        res2 = predict_sla_breach(db, grievance=g2, model_path=test_settings.sla_model_path)
        res2.escalation_triggered = True
        _p, esc = persist_sla_prediction_and_escalation(db, grievance=g2, prediction=res2, commit_audit=True)
        assert esc is not None
        esc_id = esc.escalation_id

    monkeypatch.setattr(sla_mod, "write_audit_event", _boom)
    with TestingSession() as db:
        with pytest.raises(RuntimeError, match="simulated mid-transaction failure"):
            acknowledge_supervisor_escalation_tx(
                db,
                escalation_id=esc_id,
                actor=ActorContext(actor_type="SUPERVISOR", actor_id="sup-rec"),
            )
    monkeypatch.setattr(sla_mod, "write_audit_event", orig_sla_audit)

    with TestingSession() as db:
        esc_after = db.get(Escalation, esc_id)
        assert esc_after is not None and esc_after.acknowledged is False
        assert (
            db.scalar(
                select(func.count(AuditEvent.event_id)).where(AuditEvent.action == "SUPERVISOR_ACK_ESCALATION")
            )
            == 0
        )

    assert active_process_lock_count() == 0


def test_postgresql_incident_and_escalation_row_lock_serialization():
    """Test I: Live PostgreSQL FOR UPDATE serialization across independent connections when migration 0008 exists."""
    if not live_settings.is_postgres_configured():
        pytest.skip("PostgreSQL is not configured.")

    engine_a = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    engine_b = build_engine(app_settings=live_settings, pool_size=1, max_overflow=0)
    try:
        try:
            insp = inspect(engine_a)
            g_cols = {c["name"] for c in insp.get_columns("grievances")}
        except Exception as exc:
            pytest.skip(f"PostgreSQL unreachable in current environment: {type(exc).__name__}")
        if "version" not in g_cols:
            pytest.skip("Migration 0008 has not been applied to live PostgreSQL yet.")

        SessionA = sessionmaker(bind=engine_a, autoflush=False, autocommit=False, future=True)
        SessionB = sessionmaker(bind=engine_b, autoflush=False, autocommit=False, future=True)

        g1_id: str | None = None
        g2_id: str | None = None
        esc_id: str | None = None
        with SessionA() as db_seed:
            g1 = create_confirmed_grievance(
                db_seed,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="pg44_seed"),
                citizen_session_id="pg44-sess-1",
                original_text="PG Step 4.4 test A",
                normalised_text="PG Step 4.4 test A",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Vazirabad",
                urgency="high",
                confidence=0.9,
                citizen_confirmed=True,
                idempotency_key=f"pg44-a-{secrets.token_hex(6)}",
            )
            g2 = create_confirmed_grievance(
                db_seed,
                actor=ActorContext(actor_type="AI_SYSTEM", actor_id="pg44_seed"),
                citizen_session_id="pg44-sess-2",
                original_text="PG Step 4.4 test B",
                normalised_text="PG Step 4.4 test B",
                language="en",
                category_id="C001",
                broad_location_taluka="Nanded",
                broad_location_locality="Vazirabad",
                urgency="high",
                confidence=0.9,
                citizen_confirmed=True,
                idempotency_key=f"pg44-b-{secrets.token_hex(6)}",
            )
            g1_id, g2_id = g1.grievance_id, g2.grievance_id
            res = predict_sla_breach(db_seed, grievance=g1, model_path=live_settings.sla_model_path)
            res.escalation_triggered = True
            _p, esc = persist_sla_prediction_and_escalation(db_seed, grievance=g1, prediction=res, commit_audit=True)
            assert esc is not None
            esc_id = esc.escalation_id

        try:
            # Verify reverse-order PostgreSQL linking across two independent connections creates 1 Incident & 1 CaseLink
            b_pg = threading.Barrier(2)

            def _pg_link(idx: int):
                Maker = SessionA if idx == 0 else SessionB
                a_id, b_id = (g1_id, g2_id) if idx == 0 else (g2_id, g1_id)
                assert a_id is not None and b_id is not None
                with Maker() as db_tx:
                    b_pg.wait(timeout=5)
                    inc = link_grievances_to_incident(
                        db_tx,
                        primary_id_or_ref=a_id,
                        duplicate_id_or_ref=b_id,
                        similarity_score=0.91,
                        explanation="PG cross-connection reverse link",
                        actor=ActorContext(actor_type="SUPERVISOR", actor_id=f"pg-sup-{idx}"),
                    )
                    return inc.incident_id

            with ThreadPoolExecutor(max_workers=2) as pool:
                pg_inc_ids = list(pool.map(_pg_link, range(2)))
            assert len(set(pg_inc_ids)) == 1

            # Verify concurrent PostgreSQL escalation ack creates 1 audit event
            b_pg_ack = threading.Barrier(2)

            def _pg_ack(idx: int):
                Maker = SessionA if idx == 0 else SessionB
                assert esc_id is not None
                with Maker() as db_tx:
                    b_pg_ack.wait(timeout=5)
                    row = acknowledge_supervisor_escalation_tx(
                        db_tx,
                        escalation_id=esc_id,
                        actor=ActorContext(actor_type="SUPERVISOR", actor_id=f"pg-sup-ack-{idx}"),
                    )
                    return row.acknowledged

            with ThreadPoolExecutor(max_workers=2) as pool:
                assert list(pool.map(_pg_ack, range(2))) == [True, True]

            with SessionA() as db_chk:
                assert (
                    db_chk.scalar(
                        select(func.count(AuditEvent.event_id)).where(
                            AuditEvent.action == "SUPERVISOR_ACK_ESCALATION",
                            AuditEvent.entity_id == esc_id,
                        )
                    )
                    == 1
                )
        finally:
            if g1_id and g2_id:
                with SessionA() as db_clean:
                    from app.db.models import StatusHistory

                    g_rows = [g for g in (db_clean.get(Grievance, g1_id), db_clean.get(Grievance, g2_id)) if g]
                    inc_ids = {g.root_incident_id for g in g_rows if g.root_incident_id}
                    db_clean.query(CaseLink).filter(CaseLink.grievance_id.in_([g1_id, g2_id])).delete(synchronize_session=False)
                    db_clean.query(Notification).filter(Notification.grievance_id.in_([g1_id, g2_id])).delete(synchronize_session=False)
                    db_clean.query(StatusHistory).filter(StatusHistory.grievance_id.in_([g1_id, g2_id])).delete(synchronize_session=False)
                    db_clean.query(SlaPrediction).filter(SlaPrediction.grievance_id.in_([g1_id, g2_id])).delete(synchronize_session=False)
                    db_clean.query(Escalation).filter(Escalation.grievance_id.in_([g1_id, g2_id])).delete(synchronize_session=False)
                    if esc_id:
                        db_clean.query(AuditEvent).filter(AuditEvent.entity_id == esc_id).delete(synchronize_session=False)
                    for inc_id in inc_ids:
                        db_clean.query(AuditEvent).filter(AuditEvent.entity_id == inc_id).delete(synchronize_session=False)
                    db_clean.query(AuditEvent).filter(AuditEvent.entity_id.in_([g1_id, g2_id])).delete(synchronize_session=False)
                    for g in g_rows:
                        db_clean.delete(g)
                    for inc_id in inc_ids:
                        inc_obj = db_clean.get(Incident, inc_id)
                        if inc_obj is not None:
                            db_clean.delete(inc_obj)
                    db_clean.commit()
    finally:
        engine_a.dispose()
        engine_b.dispose()
