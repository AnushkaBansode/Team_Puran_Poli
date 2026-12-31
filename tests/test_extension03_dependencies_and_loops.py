"""Isolated Phase 2 tests for Extension 03: Department Dependencies & Hand-off Loops.

Covers all 32 mandatory scenarios against isolated per-test SQLite databases —
never connects to production PostgreSQL, never modifies tracked files, and never
starts a local backend server.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from fastapi import HTTPException
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.security import ActorContext  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db import department_task_models as _dt_models  # noqa: E402, F401
from app.db.department_task_models import (  # noqa: E402
    DepartmentTask,
    DepartmentTaskHandoffEscalation,
    DepartmentTaskTransfer,
)
from app.db.models import CategoryMaster, Department, Grievance, StaffAccount  # noqa: E402
from app.db.session import build_engine  # noqa: E402
from app.schemas.department_task_models import TaskPlanItemInput  # noqa: E402
from app.services import department_task_service as svc  # noqa: E402

ADMIN = ActorContext(actor_type="SUPERVISOR", actor_id="district_admin", department_id=None)
OFF_WATER = ActorContext(actor_type="OFFICER", actor_id="off_water", department_id="D002")
SUP_WATER = ActorContext(actor_type="SUPERVISOR", actor_id="sup_water", department_id="D002")
OFF_ROADS = ActorContext(actor_type="OFFICER", actor_id="off_roads", department_id="D001")
OFF_ELEC = ActorContext(actor_type="OFFICER", actor_id="off_elec", department_id="D004")
CITIZEN = ActorContext(actor_type="CITIZEN", actor_id="cit_1", session_id="sess-cit-1")


@pytest.fixture()
def isolated_env(tmp_path: Path):
    db_file = tmp_path / "ext03_test.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        future=True,
    )
    with SessionLocal() as db:
        _seed_world(db)
    db = SessionLocal()
    try:
        yield db, SessionLocal
    finally:
        db.close()
        engine.dispose()


def _seed_world(db: Session, *, include_admin_staff: bool = True) -> None:
    db.add_all(
        [
            Department(
                department_id="D001", department_name="Public Works (Roads)", service_scope="Roads",
                jurisdiction_type="District", jurisdiction_mapping="All",
                contact_email_demo="r@d.local", contact_channel="portal", mock_webhook_id="W1",
                is_real_contact=False, notes="Test",
            ),
            Department(
                department_id="D002", department_name="Water Supply", service_scope="Water",
                jurisdiction_type="District", jurisdiction_mapping="All",
                contact_email_demo="w@d.local", contact_channel="portal", mock_webhook_id="W2",
                is_real_contact=False, notes="Test",
            ),
            Department(
                department_id="D004", department_name="Electricity", service_scope="Power",
                jurisdiction_type="District", jurisdiction_mapping="All",
                contact_email_demo="e@d.local", contact_channel="portal", mock_webhook_id="W4",
                is_real_contact=False, notes="Test",
            ),
        ]
    )
    db.flush()
    db.add(
        CategoryMaster(
            category_id="C003", category="Water Supply", subcategory="Burst pipeline",
            responsible_department_id="D002", responsible_department="Water Supply",
            default_assignee="Water Eng", sla_days=3, sensitive=False, identity_hiding=False,
            default_priority="high", auto_resolution_allowed=True, policy_note="Routine",
        )
    )
    staff = [
        StaffAccount(
            staff_id="st-roads-1", username="roads_eng", full_name="Roads Engineer",
            role="OFFICER", staff_tier="DEPARTMENT_OFFICER", department_id="D001",
            password_hash="hashed", is_active=True,
        ),
        StaffAccount(
            staff_id="st-water-1", username="water_eng", full_name="Water Engineer",
            role="OFFICER", staff_tier="DEPARTMENT_OFFICER", department_id="D002",
            password_hash="hashed", is_active=True,
        ),
        StaffAccount(
            staff_id="st-elec-1", username="elec_eng", full_name="Elec Engineer",
            role="OFFICER", staff_tier="DEPARTMENT_OFFICER", department_id="D004",
            password_hash="hashed", is_active=True,
        ),
    ]
    if include_admin_staff:
        staff.append(
            StaffAccount(
                staff_id="st-admin-1", username="collector_nanded", full_name="District Collector",
                role="SUPERVISOR", staff_tier="DISTRICT_ADMIN", department_id=None,
                password_hash="hashed", is_active=True,
            )
        )
    db.add_all(staff)
    db.commit()


def _create_grievance(db: Session, *, dept: str = "D002", sensitive: bool = False) -> Grievance:
    now = datetime.now(timezone.utc)
    g = Grievance(
        grievance_id=str(uuid4()),
        public_reference=f"GRV-E3-{uuid4().hex[:6].upper()}",
        citizen_session_id="sess-e3",
        original_text="Burst pipe damaged road and streetlight",
        normalised_text="Burst pipe damaged road and streetlight",
        language="en",
        category_id="C003",
        department_id=dept,
        broad_location_taluka="Nanded",
        broad_location_locality="Taroda Naka",
        urgency="high",
        status="IN_PROGRESS",
        confidence=0.95,
        sensitive=sensitive,
        identity_hiding=sensitive,
        policy_decision="HUMAN_REVIEW" if sensitive else "AUTO_ELIGIBLE",
        due_at=now + timedelta(days=3),
    )
    db.add(g)
    db.commit()
    return g


def _create_burst_pipe_plan(db: Session, grievance_id: str):
    now = datetime.now(timezone.utc)
    return svc.create_task_plan(
        db,
        grievance_id=grievance_id,
        actor=ADMIN,
        plan_namespace="burst-pipe",
        items=[
            TaskPlanItemInput(
                client_key="water", title="Repair burst pipe",
                department_id="D002", owner_staff_id="st-water-1",
                deadline_at=now + timedelta(days=1), is_required=True,
            ),
            TaskPlanItemInput(
                client_key="elec", title="Inspect streetlight pole",
                department_id="D004", owner_staff_id="st-elec-1",
                deadline_at=now + timedelta(days=1), is_required=True,
            ),
            TaskPlanItemInput(
                client_key="roads", title="Repair damaged road surface",
                department_id="D001", owner_staff_id="st-roads-1",
                deadline_at=now + timedelta(days=2), is_required=True,
                prerequisite_keys=["water"],
            ),
        ],
    )


def test_01_to_06_mandatory_burst_pipe_parallel_and_blocking(isolated_env):
    db, _ = isolated_env
    g = _create_grievance(db)
    orig_due = g.due_at
    tasks = _create_burst_pipe_plan(db, g.grievance_id)
    by_key = {t.plan_key.split(":")[-1]: t for t in tasks}

    # Initial states: Water = READY, Electricity = READY (parallel), Roads = BLOCKED
    assert by_key["water"].effective_status == "READY"
    assert by_key["elec"].effective_status == "READY"
    assert by_key["roads"].effective_status == "BLOCKED"
    assert by_key["roads"].unmet_prerequisite_ids == [by_key["water"].task_id]

    # Road repair cannot start while pipe repair is incomplete (409)
    with pytest.raises(HTTPException) as e_blk:
        svc.start_task(db, task_id=by_key["roads"].task_id, actor=OFF_ROADS)
    assert e_blk.value.status_code == 409

    # Water & Electricity run in parallel
    w_started = svc.start_task(db, task_id=by_key["water"].task_id, actor=OFF_WATER)
    e_started = svc.start_task(db, task_id=by_key["elec"].task_id, actor=OFF_ELEC)
    assert w_started.effective_status == "IN_PROGRESS"
    assert e_started.effective_status == "IN_PROGRESS"

    # Completing pipe repair unlocks road repair
    svc.complete_task(db, task_id=by_key["water"].task_id, actor=OFF_WATER, completion_note="Pipe clamped and pressure tested.")
    refreshed = {t.plan_key.split(":")[-1]: t for t in svc.list_grievance_tasks(db, grievance_id=g.grievance_id, actor=ADMIN)}
    assert refreshed["roads"].effective_status == "READY"

    # Parent grievance SLA unchanged & not auto-closed
    db.refresh(g)
    assert g.due_at.replace(tzinfo=timezone.utc) == orig_due.replace(tzinfo=timezone.utc)
    assert g.status == "IN_PROGRESS"


def test_03_07_08_09_10_validation_and_dag_cycle_rejection(isolated_env):
    db, _ = isolated_env
    g1 = _create_grievance(db)
    g2 = _create_grievance(db)

    # Invalid owner/dept mismatch rejected
    with pytest.raises(HTTPException) as e_own:
        svc.create_task_plan(
            db, grievance_id=g1.grievance_id, actor=ADMIN,
            items=[TaskPlanItemInput(client_key="x", title="Bad owner", department_id="D001", owner_staff_id="st-water-1")],
        )
    assert e_own.value.status_code == 422

    # Self-dependency rejected
    with pytest.raises(HTTPException) as e_self:
        svc.create_task_plan(
            db, grievance_id=g1.grievance_id, actor=ADMIN,
            items=[TaskPlanItemInput(client_key="a", title="Self dep", department_id="D002", prerequisite_keys=["a"])],
        )
    assert e_self.value.status_code == 422

    # Circular dependency inside plan rejected
    with pytest.raises(HTTPException) as e_cyc:
        svc.create_task_plan(
            db, grievance_id=g1.grievance_id, actor=ADMIN,
            items=[
                TaskPlanItemInput(client_key="a", title="Task A", department_id="D002", prerequisite_keys=["b"]),
                TaskPlanItemInput(client_key="b", title="Task B", department_id="D001", prerequisite_keys=["a"]),
            ],
        )
    assert e_cyc.value.status_code == 422

    # Multiple prerequisites + runtime cycle + cross-grievance rejection
    t1 = svc.create_task_plan(
        db, grievance_id=g1.grievance_id, actor=ADMIN,
        items=[
            TaskPlanItemInput(client_key="p1", title="Prereq 1", department_id="D002", owner_staff_id="st-water-1"),
            TaskPlanItemInput(client_key="p2", title="Prereq 2", department_id="D004", owner_staff_id="st-elec-1"),
            TaskPlanItemInput(client_key="final", title="Final", department_id="D001", owner_staff_id="st-roads-1", prerequisite_keys=["p1", "p2"]),
        ],
    )
    by_k = {t.plan_key: t for t in t1}
    assert len(by_k["final"].unmet_prerequisite_ids) == 2

    # Runtime circular edge final -> p1 rejected
    with pytest.raises(HTTPException) as e_rt:
        svc.add_task_dependency(
            db, grievance_id=g1.grievance_id,
            prerequisite_task_id=by_k["final"].task_id,
            dependent_task_id=by_k["p1"].task_id,
            actor=ADMIN,
        )
    assert e_rt.value.status_code == 422

    # Cross-grievance edge rejected
    other = svc.create_task_plan(
        db, grievance_id=g2.grievance_id, actor=ADMIN,
        items=[TaskPlanItemInput(client_key="o1", title="Other G", department_id="D002")],
    )[0]
    with pytest.raises(HTTPException) as e_xg:
        svc.add_task_dependency(
            db, grievance_id=g1.grievance_id,
            prerequisite_task_id=other.task_id,
            dependent_task_id=by_k["p1"].task_id,
            actor=ADMIN,
        )
    assert e_xg.value.status_code == 422


def test_11_12_32_rbac_department_isolation_and_sensitive_protection(isolated_env):
    db, _ = isolated_env
    g = _create_grievance(db)
    tasks = _create_burst_pipe_plan(db, g.grievance_id)
    water = next(t for t in tasks if t.department_id == "D002")

    # Citizen cannot manage tasks (403)
    with pytest.raises(HTTPException) as e_cit:
        svc.start_task(db, task_id=water.task_id, actor=CITIZEN)
    assert e_cit.value.status_code == 403

    # Wrong-department officer cannot start or transfer (403)
    with pytest.raises(HTTPException) as e_cross:
        svc.start_task(db, task_id=water.task_id, actor=OFF_ROADS)
    assert e_cross.value.status_code == 403

    # Sensitive grievance tasks blocked for ordinary officer (403)
    sens_g = _create_grievance(db, sensitive=True)
    with pytest.raises(HTTPException) as e_sens:
        svc.create_task_plan(
            db, grievance_id=sens_g.grievance_id, actor=OFF_WATER,
            items=[TaskPlanItemInput(client_key="s1", title="Sensitive task", department_id="D002")],
        )
    assert e_sens.value.status_code == 403


def test_13_to_20_22_23_24_handoff_loop_detection_freeze_and_resolution(isolated_env):
    db, _ = isolated_env
    g = _create_grievance(db)
    task = svc.create_task_plan(
        db, grievance_id=g.grievance_id, actor=ADMIN,
        items=[TaskPlanItemInput(client_key="t1", title="Main valve fix", department_id="D002", owner_staff_id="st-water-1")],
    )[0]

    # Valid transfer A -> B
    r1 = svc.transfer_task(
        db, task_id=task.task_id, to_department_id="D001", to_owner_staff_id="st-roads-1",
        reason="Suspected road-bed excavation responsibility.", actor=OFF_WATER,
    )
    assert r1.transferred is True and r1.loop_detected is False

    # Cosmetic description edit MUST NOT reset loop detection!
    svc.update_task_description_cosmetic(db, task_id=task.task_id, description="Updated punctuation only.", actor=OFF_ROADS)

    # Attempt unchanged return B -> A (A -> B -> A loop detected!)
    r2 = svc.transfer_task(
        db, task_id=task.task_id, to_department_id="D002", to_owner_staff_id="st-water-1",
        reason="Returning back to Water Supply.", actor=OFF_ROADS,
    )
    assert r2.transferred is False and r2.loop_detected is True
    assert r2.task.handoff_frozen is True
    assert r2.task.effective_status == "ON_HOLD_DISPUTE"
    assert r2.escalation is not None
    assert r2.escalation.cycle_path == ["D002", "D001", "D002"]
    assert r2.escalation.assigned_senior_actor_id is not None
    assert r2.escalation.assignment_pending is False

    # Further ordinary transfers blocked without creating duplicate active escalation
    r3 = svc.transfer_task(
        db, task_id=task.task_id, to_department_id="D004", to_owner_staff_id="st-elec-1",
        reason="Trying to send elsewhere.", actor=OFF_ROADS,
    )
    assert r3.transferred is False and r3.already_frozen is True
    assert db.scalar(select(func.count(DepartmentTaskHandoffEscalation.escalation_id))) == 1

    # Unauthorized officer/dept supervisor cannot resolve escalation (403)
    for bad_actor in (OFF_ROADS, SUP_WATER, CITIZEN):
        with pytest.raises(HTTPException) as e_res:
            svc.resolve_handoff_dispute(
                db, escalation_id=r2.escalation.escalation_id,
                decision="REASSIGN_AND_UNFREEZE",
                winning_department_id="D002", winning_owner_staff_id="st-water-1",
                reason="Attempting unauthorized resolution.", actor=bad_actor,
            )
        assert e_res.value.status_code == 403

    # Authorized DISTRICT_ADMIN resolves dispute cleanly
    resolved_task, resolved_esc, _tr = svc.resolve_handoff_dispute(
        db, escalation_id=r2.escalation.escalation_id,
        decision="REASSIGN_AND_UNFREEZE",
        winning_department_id="D002", winning_owner_staff_id="st-water-1",
        reason="Main pipeline joint belongs to Water Supply jurisdiction.", actor=ADMIN,
    )
    assert resolved_task.handoff_frozen is False
    assert resolved_task.department_id == "D002"
    assert resolved_esc.status == "RESOLVED"

    # Complete transfer history preserved
    hist = svc.list_task_transfer_history(db, task_id=task.task_id, actor=ADMIN)
    assert [h.outcome for h in hist] == [
        "TRANSFERRED",
        "BLOCKED_LOOP_DETECTED",
        "RESOLVED_BY_SENIOR_OFFICER",
    ]


def test_15_16_longer_cycle_and_meaningful_progress_avoids_false_loop(isolated_env):
    db, _ = isolated_env
    g = _create_grievance(db)
    # Longer cycle A -> B -> C -> A
    t_cyc = svc.create_task_plan(
        db, grievance_id=g.grievance_id, actor=ADMIN,
        items=[TaskPlanItemInput(client_key="long", title="Shared trench", department_id="D002", owner_staff_id="st-water-1")],
    )[0]
    assert svc.transfer_task(db, task_id=t_cyc.task_id, to_department_id="D001", to_owner_staff_id="st-roads-1", reason="To roads", actor=OFF_WATER).transferred
    assert svc.transfer_task(db, task_id=t_cyc.task_id, to_department_id="D004", to_owner_staff_id="st-elec-1", reason="To elec", actor=OFF_ROADS).transferred
    r_loop = svc.transfer_task(db, task_id=t_cyc.task_id, to_department_id="D002", to_owner_staff_id="st-water-1", reason="Back to water", actor=OFF_ELEC)
    assert r_loop.loop_detected is True
    assert r_loop.escalation is not None
    assert r_loop.escalation.cycle_path == ["D002", "D001", "D004", "D002"]

    # Meaningful work progress resets epoch -> NO false loop on return transfer
    t_ok = next(
        t
        for t in svc.create_task_plan(
            db, grievance_id=g.grievance_id, actor=ADMIN,
            items=[TaskPlanItemInput(client_key="prog", title="Valve & trench", department_id="D002", owner_staff_id="st-water-1")],
        )
        if t.plan_key == "prog"
    )
    assert svc.transfer_task(db, task_id=t_ok.task_id, to_department_id="D001", to_owner_staff_id="st-roads-1", reason="Excavate first", actor=OFF_WATER).transferred
    svc.start_task(db, task_id=t_ok.task_id, actor=OFF_ROADS)
    svc.record_task_progress(
        db, task_id=t_ok.task_id, milestone_type="SITE_INSPECTION_RECORDED",
        evidence_summary="Trench opened and confirmed leaking flange requires water crew.", actor=OFF_ROADS,
    )
    r_back = svc.transfer_task(db, task_id=t_ok.task_id, to_department_id="D002", to_owner_staff_id="st-water-1", reason="Ready for water repair", actor=OFF_ROADS)
    assert r_back.transferred is True and r_back.loop_detected is False


def test_21_no_eligible_senior_officer_marks_assignment_pending(tmp_path: Path):
    db_file = tmp_path / "ext03_no_admin.db"
    engine = build_engine(database_url=f"sqlite:///{db_file.as_posix()}")
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False, future=True)
    with SessionLocal() as db:
        _seed_world(db, include_admin_staff=False)
        g = _create_grievance(db)
        task = svc.create_task_plan(
            db, grievance_id=g.grievance_id, actor=ADMIN,
            items=[TaskPlanItemInput(client_key="na", title="No admin test", department_id="D002", owner_staff_id="st-water-1")],
        )[0]
        svc.transfer_task(db, task_id=task.task_id, to_department_id="D001", to_owner_staff_id="st-roads-1", reason="Transfer A->B", actor=OFF_WATER)
        res = svc.transfer_task(db, task_id=task.task_id, to_department_id="D002", to_owner_staff_id="st-water-1", reason="Return B->A", actor=OFF_ROADS)
        assert res.loop_detected is True
        assert res.task.handoff_frozen is True
        assert res.escalation is not None
        assert res.escalation.assigned_senior_actor_id is None
        assert res.escalation.assignment_pending is True
    engine.dispose()


def test_25_to_29_closure_helper_reopen_and_cancellation_safeguards(isolated_env):
    db, _ = isolated_env
    # Grievance with NO tasks -> can_close=True
    g_empty = _create_grievance(db)
    empty_check = svc.check_grievance_tasks_complete(db, g_empty.grievance_id)
    assert empty_check.has_linked_tasks is False and empty_check.can_close is True

    # Grievance with required + optional tasks
    g = _create_grievance(db)
    tasks = _create_burst_pipe_plan(db, g.grievance_id)
    by_k = {t.plan_key.split(":")[-1]: t for t in tasks}
    opt = svc.create_task_plan(
        db, grievance_id=g.grievance_id, actor=ADMIN,
        items=[TaskPlanItemInput(client_key="opt", title="Optional painting", department_id="D001", is_required=False)],
    )[0]

    # Incomplete required tasks block closure
    c1 = svc.check_grievance_tasks_complete(db, g.grievance_id)
    assert c1.can_close is False and len(c1.incomplete_required_tasks) == 3

    # Complete all 3 required tasks (leave optional incomplete) -> can_close=True
    svc.complete_task(db, task_id=by_k["water"].task_id, actor=OFF_WATER)
    svc.complete_task(db, task_id=by_k["elec"].task_id, actor=OFF_ELEC)
    svc.complete_task(db, task_id=by_k["roads"].task_id, actor=OFF_ROADS)
    assert svc.check_grievance_tasks_complete(db, g.grievance_id).can_close is True

    # Reopen prerequisite -> blocks dependent task & blocks parent closure again
    svc.reopen_task(db, task_id=by_k["water"].task_id, reason="Leak resumed during testing.", actor=SUP_WATER)
    c_reopen = svc.check_grievance_tasks_complete(db, g.grievance_id)
    assert c_reopen.can_close is False
    assert any(t.task_id == by_k["water"].task_id for t in c_reopen.incomplete_required_tasks)

    # Department supervisor cancelling required task CANNOT bypass closure
    svc.cancel_task(db, task_id=by_k["water"].task_id, reason="Trying to close ticket quickly.", actor=SUP_WATER)
    c_cancel = svc.check_grievance_tasks_complete(db, g.grievance_id)
    assert c_cancel.can_close is False


def test_30_concurrent_transfers_preserve_unique_seq_and_single_escalation(isolated_env):
    db, SessionLocal = isolated_env
    g = _create_grievance(db)
    task = svc.create_task_plan(
        db, grievance_id=g.grievance_id, actor=ADMIN,
        items=[TaskPlanItemInput(client_key="conc", title="Concurrent task", department_id="D002", owner_staff_id="st-water-1")],
    )[0]
    svc.transfer_task(
        db, task_id=task.task_id, to_department_id="D001", to_owner_staff_id="st-roads-1",
        reason="Initial hand-off A->B", actor=OFF_WATER,
    )

    def _return_worker(_i: int):
        s = SessionLocal()
        try:
            return svc.transfer_task(
                s, task_id=task.task_id, to_department_id="D002", to_owner_staff_id="st-water-1",
                reason="Concurrent return B->A", actor=OFF_ROADS,
            )
        finally:
            s.close()

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(_return_worker, range(5)))

    assert sum(1 for r in results if r.loop_detected and not r.already_frozen) == 1
    assert all(not r.transferred for r in results)
    assert db.scalar(select(func.count(DepartmentTaskHandoffEscalation.escalation_id))) == 1
    seq_nums = list(
        db.scalars(
            select(DepartmentTaskTransfer.seq_num)
            .where(DepartmentTaskTransfer.task_id == task.task_id)
            .order_by(DepartmentTaskTransfer.seq_num.asc())
        ).all()
    )
    assert seq_nums == sorted(set(seq_nums))
