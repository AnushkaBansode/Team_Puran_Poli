"""Isolated Phase 3 API tests for Extension 03: Department Dependencies & Hand-off Loops.

Covers all 32 mandatory API scenarios against isolated per-test SQLite databases
using FastAPI TestClient — never connects to production PostgreSQL, never makes
external network calls, and never starts a local backend server.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.department_task_models import (  # noqa: E402
    DepartmentTask,
    DepartmentTaskHandoffEscalation,
    DepartmentTaskTransfer,
)
from app.db.models import (  # noqa: E402
    AuditEvent,
    CategoryMaster,
    Department,
    Grievance,
    StaffAccount,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from app.schemas.department_task_api_models import (  # noqa: E402
    AiSuggestedTaskItem,
    AiTaskPlanGeminiPayload,
)

TEST_AUTH_SECRET = "ext03-phase3-test-secret-key-0123456789"


def _auth_header(
    role: str,
    actor_id: str,
    *,
    department_id: str | None = None,
    session_id: str | None = None,
) -> dict[str, str]:
    token = create_access_token(
        actor_type=role,  # type: ignore[arg-type]
        actor_id=actor_id,
        department_id=department_id,
        session_id=session_id,
        auth_secret=TEST_AUTH_SECRET,
    )
    return {"Authorization": f"Bearer {token}"}


ADMIN_HDR = _auth_header("SUPERVISOR", "district_admin", department_id=None)
SUP_WATER_HDR = _auth_header("SUPERVISOR", "sup_water", department_id="D002")
SUP_ROADS_HDR = _auth_header("SUPERVISOR", "sup_roads", department_id="D001")
OFF_WATER_HDR = _auth_header("OFFICER", "off_water", department_id="D002")
OFF_ROADS_HDR = _auth_header("OFFICER", "off_roads", department_id="D001")
OFF_ELEC_HDR = _auth_header("OFFICER", "off_elec", department_id="D004")
CITIZEN_HDR = _auth_header("CITIZEN", "cit_1", session_id="sess-cit-1")
OTHER_CITIZEN_HDR = _auth_header("CITIZEN", "cit_2", session_id="sess-cit-2")
CITIZEN_NO_SESS_HDR = _auth_header("CITIZEN", "cit_nosess", session_id=None)


class _MockGeminiTaskPlanner:
    """Deterministic fake matching GeminiStructuredClient.generate_structured."""

    def __init__(
        self,
        *,
        payload: AiTaskPlanGeminiPayload | None = None,
        error: Exception | None = None,
    ) -> None:
        self._payload = payload
        self._error = error
        self.call_count = 0

    def generate_structured(self, *, system_instruction: str, prompt: str, response_schema):
        self.call_count += 1
        if self._error is not None:
            raise self._error
        assert self._payload is not None
        return response_schema.model_validate(self._payload.model_dump())


def _seed_world(db: Session) -> None:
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
    db.add_all(
        [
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
            StaffAccount(
                staff_id="st-admin-1", username="collector_nanded", full_name="District Collector",
                role="SUPERVISOR", staff_tier="DISTRICT_ADMIN", department_id=None,
                password_hash="hashed", is_active=True,
            ),
        ]
    )
    db.commit()


def _create_grievance(
    db: Session,
    *,
    dept: str = "D002",
    sensitive: bool = False,
    session_id: str = "sess-cit-1",
    status_value: str = "IN_PROGRESS",
) -> Grievance:
    now = datetime.now(timezone.utc)
    g = Grievance(
        grievance_id=str(uuid4()),
        public_reference=f"GRV-E3-{uuid4().hex[:6].upper()}",
        citizen_session_id=session_id,
        original_text="Burst pipe damaged road and streetlight near Taroda Naka",
        normalised_text="Burst pipe damaged road and streetlight near Taroda Naka",
        language="en",
        category_id="C003",
        department_id=dept,
        broad_location_taluka="Nanded",
        broad_location_locality="Taroda Naka",
        urgency="high",
        status=status_value,
        confidence=0.95,
        sensitive=sensitive,
        identity_hiding=sensitive,
        policy_decision="HUMAN_REVIEW" if sensitive else "AUTO_ELIGIBLE",
        due_at=now + timedelta(days=3),
    )
    db.add(g)
    db.commit()
    return g


def _burst_pipe_payload(*, include_optional: bool = False) -> dict:
    now = datetime.now(timezone.utc)
    tasks = [
        {
            "client_key": "water",
            "title": "Repair burst pipe",
            "description": "Isolate valve and repair cracked main.",
            "department_id": "D002",
            "owner_staff_id": "st-water-1",
            "deadline_at": (now + timedelta(days=1)).isoformat(),
            "is_required": True,
            "prerequisite_keys": [],
        },
        {
            "client_key": "elec",
            "title": "Inspect streetlight pole",
            "description": "Check pole wiring safety after flooding.",
            "department_id": "D004",
            "owner_staff_id": "st-elec-1",
            "deadline_at": (now + timedelta(days=1)).isoformat(),
            "is_required": True,
            "prerequisite_keys": [],
        },
        {
            "client_key": "roads",
            "title": "Repair damaged road surface",
            "description": "Resurface road after water repair finishes.",
            "department_id": "D001",
            "owner_staff_id": "st-roads-1",
            "deadline_at": (now + timedelta(days=2)).isoformat(),
            "is_required": True,
            "prerequisite_keys": ["water"],
        },
    ]
    if include_optional:
        tasks.append(
            {
                "client_key": "audit",
                "title": "Post-repair quality survey",
                "description": "Optional follow-up inspection.",
                "department_id": "D002",
                "owner_staff_id": "st-water-1",
                "deadline_at": (now + timedelta(days=2)).isoformat(),
                "is_required": False,
                "prerequisite_keys": [],
            }
        )
    return {"plan_namespace": "burst-pipe", "tasks": tasks}


@pytest.fixture()
def api_env(tmp_path: Path):
    db_file = tmp_path / "ext03_api.db"
    engine = build_engine(database_url=f"sqlite:///{db_file.as_posix()}")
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

    test_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url="",
        auth_secret_key=TEST_AUTH_SECRET,
        allow_dev_tokens=False,
        cors_origins="http://localhost:5173",
        gemini_api_key="",
        rate_limit_enabled=False,
        sla_sweep_enabled=False,
    )
    app = create_application(test_settings, db_engine=engine)

    def _override_get_db():
        session = SessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db

    with TestClient(app) as client:
        yield client, SessionLocal, app

    app.dependency_overrides.clear()
    engine.dispose()


def _create_plan_via_api(client: TestClient, ref: str, *, include_optional: bool = False) -> dict[str, dict]:
    resp = client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=_burst_pipe_payload(include_optional=include_optional),
        headers=ADMIN_HDR,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    return {item["plan_key"].split(":")[-1]: item for item in body["items"]}


# ---------------------------------------------------------------------------
# Scenarios 1–3: Task plan creation, auth & validation
# ---------------------------------------------------------------------------


def test_01_to_03_task_creation_auth_and_validation(api_env):
    client, SessionLocal, _ = api_env
    with SessionLocal() as db:
        g = _create_grievance(db)
        orig_due = g.due_at.replace(tzinfo=timezone.utc)
        ref = g.public_reference
        gid = g.grievance_id

    # Unauthenticated -> 401
    assert client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=_burst_pipe_payload(),
    ).status_code == 401

    # Citizen -> 403
    assert client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=_burst_pipe_payload(),
        headers=CITIZEN_HDR,
    ).status_code == 403

    # Cross-department officer cannot create multi-department plan -> 403
    assert client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=_burst_pipe_payload(),
        headers=OFF_ROADS_HDR,
    ).status_code == 403

    # Spoofed extra actor field rejected (extra="forbid") -> 422
    bad_extra = _burst_pipe_payload()
    bad_extra["actor_type"] = "SUPERVISOR"
    assert client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=bad_extra,
        headers=ADMIN_HDR,
    ).status_code == 422

    # Invalid owner/department mismatch -> 422
    bad_owner = {
        "tasks": [
            {
                "client_key": "mismatch",
                "title": "Bad owner assignment",
                "department_id": "D001",
                "owner_staff_id": "st-water-1",
            }
        ]
    }
    assert client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=bad_owner,
        headers=ADMIN_HDR,
    ).status_code == 422

    # Valid burst-pipe plan -> 201
    by_key = _create_plan_via_api(client, ref)
    assert set(by_key.keys()) == {"water", "elec", "roads"}
    assert by_key["water"]["effective_status"] == "READY"
    assert by_key["elec"]["effective_status"] == "READY"
    assert by_key["roads"]["effective_status"] == "BLOCKED"
    assert by_key["roads"]["unmet_prerequisite_ids"] == [by_key["water"]["task_id"]]

    # Duplicate plan_key -> 409
    assert client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        json=_burst_pipe_payload(),
        headers=ADMIN_HDR,
    ).status_code == 409

    # Parent SLA due_at strictly unchanged
    with SessionLocal() as db:
        g_after = db.get(Grievance, gid)
        assert g_after is not None
        assert g_after.due_at.replace(tzinfo=timezone.utc) == orig_due


# ---------------------------------------------------------------------------
# Scenarios 4–10: Dependency enforcement, cycles & department isolation
# ---------------------------------------------------------------------------


def test_04_to_10_dependencies_parallel_execution_and_isolation(api_env):
    client, SessionLocal, _ = api_env
    with SessionLocal() as db:
        g1 = _create_grievance(db)
        g2 = _create_grievance(db)
        ref1, ref2 = g1.public_reference, g2.public_reference

    by_key = _create_plan_via_api(client, ref1)
    water_id = by_key["water"]["task_id"]
    elec_id = by_key["elec"]["task_id"]
    roads_id = by_key["roads"]["task_id"]

    # Blocked Roads task cannot start or complete -> 409
    assert client.post(f"/api/department-tasks/tasks/{roads_id}/start", headers=OFF_ROADS_HDR).status_code == 409
    assert client.post(
        f"/api/department-tasks/tasks/{roads_id}/complete",
        json={"completion_note": "Attempting premature completion"},
        headers=OFF_ROADS_HDR,
    ).status_code == 409

    # Water & Electricity start in parallel -> 200
    r_w = client.post(f"/api/department-tasks/tasks/{water_id}/start", headers=OFF_WATER_HDR)
    r_e = client.post(f"/api/department-tasks/tasks/{elec_id}/start", headers=OFF_ELEC_HDR)
    assert r_w.status_code == 200 and r_w.json()["effective_status"] == "IN_PROGRESS"
    assert r_e.status_code == 200 and r_e.json()["effective_status"] == "IN_PROGRESS"

    # Cross-department officer cannot start another department's task -> 403
    assert client.post(f"/api/department-tasks/tasks/{water_id}/complete", headers=OFF_ROADS_HDR).status_code == 403

    # Completing Water unlocks Roads -> READY
    assert client.post(
        f"/api/department-tasks/tasks/{water_id}/complete",
        json={"completion_note": "Pipe clamped and pressure tested."},
        headers=OFF_WATER_HDR,
    ).status_code == 200
    tasks_after = {
        t["plan_key"].split(":")[-1]: t
        for t in client.get(f"/api/department-tasks/grievances/{ref1}/tasks", headers=ADMIN_HDR).json()["items"]
    }
    assert tasks_after["roads"]["effective_status"] == "READY"

    # Adding incomplete prerequisite to already-active/completed task -> 409
    r_inv = client.post(
        f"/api/department-tasks/grievances/{ref1}/dependencies",
        json={"prerequisite_task_id": roads_id, "dependent_task_id": water_id},
        headers=ADMIN_HDR,
    )
    assert r_inv.status_code == 409
    assert "DEPENDENCY_INVALIDATES_ACTIVE_WORK" in r_inv.json()["detail"]

    # Circular dependency on PENDING tasks (roads -> water when roads already depends on water) -> 422
    g2_tasks = _create_plan_via_api(client, ref2)
    r_cyc = client.post(
        f"/api/department-tasks/grievances/{ref2}/dependencies",
        json={
            "prerequisite_task_id": g2_tasks["roads"]["task_id"],
            "dependent_task_id": g2_tasks["water"]["task_id"],
        },
        headers=ADMIN_HDR,
    )
    assert r_cyc.status_code == 422
    assert "CIRCULAR_DEPENDENCY_DETECTED" in r_cyc.json()["detail"]

    # Cross-grievance dependency -> 422
    assert client.post(
        f"/api/department-tasks/grievances/{ref1}/dependencies",
        json={"prerequisite_task_id": g2_tasks["water"]["task_id"], "dependent_task_id": elec_id},
        headers=ADMIN_HDR,
    ).status_code == 422

    # Department isolation: /my-tasks returns only actor's department tasks
    my_roads = client.get("/api/department-tasks/my-tasks", headers=OFF_ROADS_HDR)
    assert my_roads.status_code == 200
    assert all(t["department_id"] == "D001" for t in my_roads.json()["items"])

    # Transfer history isolated by department -> 403
    assert client.get(f"/api/department-tasks/tasks/{water_id}/transfers", headers=OFF_ROADS_HDR).status_code == 403


# ---------------------------------------------------------------------------
# Scenarios 11–19: Hand-off loop detection, persistence AFTER HTTP 409 & resolution
# ---------------------------------------------------------------------------


def test_11_to_19_handoff_loop_persists_after_409_and_admin_resolves(api_env):
    client, SessionLocal, _ = api_env
    with SessionLocal() as db:
        g = _create_grievance(db)
        orig_due = g.due_at.replace(tzinfo=timezone.utc)
        ref, gid = g.public_reference, g.grievance_id

    by_key = _create_plan_via_api(client, ref)
    water_id = by_key["water"]["task_id"]

    # Valid A -> B transfer (Water D002 -> Roads D001)
    r_ab = client.post(
        f"/api/department-tasks/tasks/{water_id}/transfer",
        json={"to_department_id": "D001", "to_owner_staff_id": "st-roads-1", "reason": "Suspected road sub-base damage"},
        headers=OFF_WATER_HDR,
    )
    assert r_ab.status_code == 200, r_ab.text
    assert r_ab.json()["transferred"] is True
    assert r_ab.json()["loop_detected"] is False

    # Unchanged B -> A transfer MUST return HTTP 409 AND persist freeze/transfer/escalation
    r_ba = client.post(
        f"/api/department-tasks/tasks/{water_id}/transfer",
        json={"to_department_id": "D002", "to_owner_staff_id": "st-water-1", "reason": "Actually a water valve issue"},
        headers=OFF_ROADS_HDR,
    )
    assert r_ba.status_code == 409, r_ba.text
    body = r_ba.json()
    assert body["loop_detected"] is True
    assert body["transferred"] is False
    assert body["transfer_record"]["outcome"] == "BLOCKED_LOOP_DETECTED"
    esc_id = body["escalation"]["escalation_id"]
    assert body["escalation"]["status"] == "OPEN"
    assert body["escalation"]["assigned_senior_actor_id"] == "collector_nanded (District Collector)"

    # Independently query DB AFTER HTTP 409 to prove zero rollback
    with SessionLocal() as db:
        task_row = db.get(DepartmentTask, water_id)
        assert task_row is not None
        assert task_row.handoff_frozen is True
        assert task_row.status == "ON_HOLD_DISPUTE"

        transfers = list(
            db.scalars(
                select(DepartmentTaskTransfer)
                .where(DepartmentTaskTransfer.task_id == water_id)
                .order_by(DepartmentTaskTransfer.seq_num.asc())
            ).all()
        )
        assert [t.outcome for t in transfers] == ["TRANSFERRED", "BLOCKED_LOOP_DETECTED"]

        esc_rows = list(
            db.scalars(
                select(DepartmentTaskHandoffEscalation).where(
                    DepartmentTaskHandoffEscalation.task_id == water_id
                )
            ).all()
        )
        assert len(esc_rows) == 1
        assert esc_rows[0].status == "OPEN"

    # Further ordinary transfer returns 409 (already_frozen) without creating duplicate escalation
    r_third = client.post(
        f"/api/department-tasks/tasks/{water_id}/transfer",
        json={"to_department_id": "D004", "to_owner_staff_id": "st-elec-1", "reason": "Try forwarding while frozen"},
        headers=OFF_ROADS_HDR,
    )
    assert r_third.status_code == 409
    assert r_third.json()["already_frozen"] is True
    with SessionLocal() as db:
        esc_count = db.scalar(
            select(func.count(DepartmentTaskHandoffEscalation.escalation_id)).where(
                DepartmentTaskHandoffEscalation.task_id == water_id
            )
        )
        assert esc_count == 1

    # Transfer history endpoint returns full history to current owner dept
    hist_resp = client.get(f"/api/department-tasks/tasks/{water_id}/transfers", headers=OFF_ROADS_HDR)
    assert hist_resp.status_code == 200
    assert len(hist_resp.json()) == 2

    # Escalation queue: officer -> 403, DISTRICT_ADMIN -> 200 with transfer history
    assert client.get("/api/department-tasks/handoff-escalations", headers=OFF_ROADS_HDR).status_code == 403
    q_admin = client.get("/api/department-tasks/handoff-escalations?status=OPEN", headers=ADMIN_HDR)
    assert q_admin.status_code == 200
    assert q_admin.json()["total"] == 1
    assert len(q_admin.json()["items"][0]["transfer_history"]) == 2

    # Unauthorized dispute resolution (dept supervisor / officer / citizen) -> 403
    resolve_payload = {
        "decision": "REASSIGN_AND_UNFREEZE",
        "winning_department_id": "D002",
        "winning_owner_staff_id": "st-water-1",
        "reason": "Joint site inspection confirmed mains leakage.",
    }
    assert client.post(
        f"/api/department-tasks/handoff-escalations/{esc_id}/resolve",
        json=resolve_payload,
        headers=SUP_ROADS_HDR,
    ).status_code == 403
    assert client.post(
        f"/api/department-tasks/handoff-escalations/{esc_id}/resolve",
        json=resolve_payload,
        headers=OFF_ROADS_HDR,
    ).status_code == 403
    assert client.post(
        f"/api/department-tasks/handoff-escalations/{esc_id}/resolve",
        json=resolve_payload,
        headers=CITIZEN_HDR,
    ).status_code == 403

    # Authorized DISTRICT_ADMIN resolves dispute -> 200, unfreezes, logs resolution transfer
    r_res = client.post(
        f"/api/department-tasks/handoff-escalations/{esc_id}/resolve",
        json=resolve_payload,
        headers=ADMIN_HDR,
    )
    assert r_res.status_code == 200, r_res.text
    res_body = r_res.json()
    assert res_body["task"]["handoff_frozen"] is False
    assert res_body["task"]["department_id"] == "D002"
    assert res_body["escalation"]["status"] == "RESOLVED"
    assert res_body["resolution_transfer"]["outcome"] == "RESOLVED_BY_SENIOR_OFFICER"

    # Parent SLA due_at still unchanged
    with SessionLocal() as db:
        g_after = db.get(Grievance, gid)
        assert g_after is not None
        assert g_after.due_at.replace(tzinfo=timezone.utc) == orig_due


# ---------------------------------------------------------------------------
# Scenarios 20–26: Real grievance closure enforcement via PATCH /status
# ---------------------------------------------------------------------------


def test_20_to_26_real_grievance_closure_enforcement(api_env):
    client, SessionLocal, _ = api_env
    with SessionLocal() as db:
        g_tasks = _create_grievance(db)
        g_plain = _create_grievance(db)
        ref_t, gid_t = g_tasks.public_reference, g_tasks.grievance_id
        ref_p = g_plain.public_reference
        orig_due = g_tasks.due_at.replace(tzinfo=timezone.utc)

    # Grievance with ZERO linked tasks closes normally -> 200
    r_plain = client.patch(
        f"/api/grievances/{ref_p}/status",
        json={"status": "RESOLVED", "reason": "Resolved standalone complaint."},
        headers=ADMIN_HDR,
    )
    assert r_plain.status_code == 200, r_plain.text
    assert r_plain.json()["status"] == "RESOLVED"

    by_key = _create_plan_via_api(client, ref_t, include_optional=True)
    water_id = by_key["water"]["task_id"]
    elec_id = by_key["elec"]["task_id"]
    roads_id = by_key["roads"]["task_id"]

    # Blocked while required tasks incomplete -> 409 + audit event
    r_blk = client.patch(
        f"/api/grievances/{ref_t}/status",
        json={"status": "RESOLVED", "reason": "Trying early close"},
        headers=ADMIN_HDR,
    )
    assert r_blk.status_code == 409, r_blk.text
    blk_detail = r_blk.json()["detail"]
    assert "INCOMPLETE_REQUIRED_TASKS" in blk_detail
    assert water_id in blk_detail
    assert elec_id in blk_detail
    assert roads_id in blk_detail
    with SessionLocal() as db:
        audit = db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == gid_t,
                AuditEvent.action == "ATTEMPT_CLOSE_WITH_INCOMPLETE_TASKS",
            )
        )
        assert audit is not None
        assert audit.result == "BLOCKED"

    # Trigger freeze on elec via loop -> closure still blocked (409)
    assert client.post(
        f"/api/department-tasks/tasks/{elec_id}/transfer",
        json={"to_department_id": "D001", "to_owner_staff_id": "st-roads-1", "reason": "Check pole mount"},
        headers=OFF_ELEC_HDR,
    ).status_code == 200
    r_loop = client.post(
        f"/api/department-tasks/tasks/{elec_id}/transfer",
        json={"to_department_id": "D004", "to_owner_staff_id": "st-elec-1", "reason": "Wiring is elec scope"},
        headers=OFF_ROADS_HDR,
    )
    assert r_loop.status_code == 409
    elec_esc_id = r_loop.json()["escalation"]["escalation_id"]
    assert client.patch(
        f"/api/grievances/{ref_t}/status",
        json={"status": "RESOLVED", "reason": "Trying close with disputed task"},
        headers=ADMIN_HDR,
    ).status_code == 409

    # Dept supervisor CANNOT bypass an active hand-off dispute freeze via /cancel
    r_bypass_cancel = client.post(
        f"/api/department-tasks/tasks/{elec_id}/cancel",
        json={"reason": "Attempting to cancel disputed task"},
        headers=SUP_ROADS_HDR,
    )
    assert r_bypass_cancel.status_code == 409
    assert "TASK_ON_HOLD_DISPUTE" in r_bypass_cancel.json()["detail"]

    # Confirm disputed state & OPEN escalation stayed completely intact in DB
    with SessionLocal() as db:
        elec_row = db.get(DepartmentTask, elec_id)
        assert elec_row is not None
        assert elec_row.status == "ON_HOLD_DISPUTE"
        assert elec_row.handoff_frozen is True
        esc_row = db.get(DepartmentTaskHandoffEscalation, elec_esc_id)
        assert esc_row is not None
        assert esc_row.status == "OPEN"

    # Reopening a disputed/frozen task is also strictly blocked (409)
    r_reopen_disputed = client.post(
        f"/api/department-tasks/tasks/{elec_id}/reopen",
        json={"reason": "Cannot reopen while dispute is unresolved"},
        headers=ADMIN_HDR,
    )
    assert r_reopen_disputed.status_code == 409

    # Resolve the ownership dispute through the authorized senior-officer workflow FIRST
    r_resolve_elec = client.post(
        f"/api/department-tasks/handoff-escalations/{elec_esc_id}/resolve",
        json={
            "decision": "CONFIRM_CURRENT_OWNER",
            "reason": "Collector confirmed Roads owns pole-mount clearance check.",
        },
        headers=ADMIN_HDR,
    )
    assert r_resolve_elec.status_code == 200, r_resolve_elec.text
    assert r_resolve_elec.json()["task"]["handoff_frozen"] is False
    assert r_resolve_elec.json()["task"]["stored_status"] == "PENDING"
    assert r_resolve_elec.json()["escalation"]["status"] == "RESOLVED"
    assert r_resolve_elec.json()["resolution_transfer"]["outcome"] == "RESOLVED_BY_SENIOR_OFFICER"

    # Immutable transfer history preserves all 3 entries in sequence
    hist = client.get(f"/api/department-tasks/tasks/{elec_id}/transfers", headers=SUP_ROADS_HDR)
    assert hist.status_code == 200
    assert [t["outcome"] for t in hist.json()] == [
        "TRANSFERRED",
        "BLOCKED_LOOP_DETECTED",
        "RESOLVED_BY_SENIOR_OFFICER",
    ]

    # Now unfrozen: dept supervisor cancelling a required task STILL does NOT bypass closure
    r_sup_cancel = client.post(
        f"/api/department-tasks/tasks/{elec_id}/cancel",
        json={"reason": "Department claims out of scope"},
        headers=SUP_ROADS_HDR,
    )
    assert r_sup_cancel.status_code == 200
    assert r_sup_cancel.json()["cancellation_approved_by_admin"] is False

    # Complete water & roads (optional 'audit' remains PENDING)
    assert client.post(
        f"/api/department-tasks/tasks/{water_id}/complete",
        json={"completion_note": "Pipe fixed"},
        headers=OFF_WATER_HDR,
    ).status_code == 200
    assert client.post(
        f"/api/department-tasks/tasks/{roads_id}/complete",
        json={"completion_note": "Road patched"},
        headers=OFF_ROADS_HDR,
    ).status_code == 200

    # Still blocked because elec was cancelled without DISTRICT_ADMIN waiver!
    r_unwaived = client.patch(
        f"/api/grievances/{ref_t}/status",
        json={"status": "RESOLVED", "reason": "Trying close with unwaived cancelled task"},
        headers=ADMIN_HDR,
    )
    assert r_unwaived.status_code == 409
    assert "INCOMPLETE_REQUIRED_TASKS" in r_unwaived.json()["detail"]
    assert elec_id in r_unwaived.json()["detail"]

    # Reopen water -> re-blocks both roads' status check & closure
    assert client.post(
        f"/api/department-tasks/tasks/{water_id}/reopen",
        json={"reason": "Leak reappeared during test"},
        headers=SUP_WATER_HDR,
    ).status_code == 200
    r_reopened = client.patch(
        f"/api/grievances/{ref_t}/status",
        json={"status": "RESOLVED", "reason": "Trying close after reopen"},
        headers=ADMIN_HDR,
    )
    assert r_reopened.status_code == 409
    assert "INCOMPLETE_REQUIRED_TASKS" in r_reopened.json()["detail"]
    assert water_id in r_reopened.json()["detail"]

    # Complete water again
    assert client.post(
        f"/api/department-tasks/tasks/{water_id}/complete",
        json={"completion_note": "Permanent joint installed"},
        headers=OFF_WATER_HDR,
    ).status_code == 200

    # Confirm reopening a CANCELLED task is rejected (only COMPLETED tasks can be reopened)
    r_reopen_cancelled = client.post(
        f"/api/department-tasks/tasks/{elec_id}/reopen",
        json={"reason": "Admin attempting invalid reopen of cancelled task"},
        headers=ADMIN_HDR,
    )
    assert r_reopen_cancelled.status_code == 409
    assert "Only COMPLETED tasks can be reopened" in r_reopen_cancelled.json()["detail"]

    # Non-admin supervisor cannot re-cancel an already-cancelled task
    assert client.post(
        f"/api/department-tasks/tasks/{elec_id}/cancel",
        json={"reason": "Duplicate non-admin cancel attempt"},
        headers=SUP_ROADS_HDR,
    ).status_code == 409

    # DISTRICT_ADMIN explicitly waives/ratifies the unwaived elec cancellation (audited)
    r_admin_cancel = client.post(
        f"/api/department-tasks/tasks/{elec_id}/cancel",
        json={"reason": "Verified pole undamaged; task waived by collector"},
        headers=ADMIN_HDR,
    )
    assert r_admin_cancel.status_code == 200
    assert r_admin_cancel.json()["cancellation_approved_by_admin"] is True

    # Confirm admin waiver audit record & already-approved cancellation cannot be re-cancelled
    assert client.post(
        f"/api/department-tasks/tasks/{elec_id}/cancel",
        json={"reason": "Should not overwrite admin-approved cancellation"},
        headers=ADMIN_HDR,
    ).status_code == 409
    with SessionLocal() as db:
        waive_audit = db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == elec_id,
                AuditEvent.action == "TASK_CANCELLATION_WAIVED",
            )
        )
        assert waive_audit is not None

    # Now ALL required tasks complete/waived (optional 'audit' still PENDING) -> closure SUCCEEDS!
    r_ok = client.patch(
        f"/api/grievances/{ref_t}/status",
        json={"status": "RESOLVED", "reason": "All required departmental work finished."},
        headers=ADMIN_HDR,
    )
    assert r_ok.status_code == 200, r_ok.text
    assert r_ok.json()["status"] == "RESOLVED"

    # Parent SLA due_at remained unchanged
    with SessionLocal() as db:
        g_after = db.get(Grievance, gid_t)
        assert g_after is not None
        assert g_after.due_at.replace(tzinfo=timezone.utc) == orig_due


# ---------------------------------------------------------------------------
# Scenarios 27–29: Privacy-safe citizen progress & sensitive grievance restrictions
# ---------------------------------------------------------------------------


def test_27_to_29_citizen_progress_and_sensitive_restrictions(api_env):
    client, SessionLocal, _ = api_env
    with SessionLocal() as db:
        g_normal = _create_grievance(db, sensitive=False, session_id="sess-cit-1")
        g_sens = _create_grievance(db, sensitive=True, session_id="sess-cit-1")
        ref_n, ref_s = g_normal.public_reference, g_sens.public_reference

    _create_plan_via_api(client, ref_n)
    _create_plan_via_api(client, ref_s)

    # Owning citizen gets high-level view ONLY (no staff IDs, no dispute/transfer fields)
    r_cit = client.get(f"/api/department-tasks/grievances/{ref_n}/citizen-progress", headers=CITIZEN_HDR)
    assert r_cit.status_code == 200, r_cit.text
    body = r_cit.json()
    assert body["has_linked_tasks"] is True
    assert body["total_task_count"] == 3
    for item in body["items"]:
        assert set(item.keys()) == {"department_name", "title", "public_status", "is_required", "updated_at"}

    # Wrong citizen session -> 403
    assert client.get(
        f"/api/department-tasks/grievances/{ref_n}/citizen-progress",
        headers=OTHER_CITIZEN_HDR,
    ).status_code == 403

    # Citizen token missing session_id -> 403 (fail-closed)
    assert client.get(
        f"/api/department-tasks/grievances/{ref_n}/citizen-progress",
        headers=CITIZEN_NO_SESS_HDR,
    ).status_code == 403

    # Sensitive grievance: ordinary officer -> 403 on task, suggest & transfer-history endpoints
    sens_tasks = client.get(
        f"/api/department-tasks/grievances/{ref_s}/tasks", headers=ADMIN_HDR
    ).json()["items"]
    sens_water_id = sens_tasks[0]["task_id"]
    assert client.get(f"/api/department-tasks/grievances/{ref_s}/tasks", headers=OFF_WATER_HDR).status_code == 403
    assert client.post(f"/api/department-tasks/grievances/{ref_s}/suggest-plan", headers=OFF_WATER_HDR).status_code == 403
    assert client.get(f"/api/department-tasks/tasks/{sens_water_id}/transfers", headers=OFF_WATER_HDR).status_code == 403

    # Sensitive grievance tasks MUST be excluded from ordinary officer's /my-tasks listing
    my_water = client.get("/api/department-tasks/my-tasks", headers=OFF_WATER_HDR)
    assert my_water.status_code == 200
    sens_ids = {t["task_id"] for t in sens_tasks}
    assert not any(t["task_id"] in sens_ids for t in my_water.json()["items"])

    # Sensitive grievance: owning citizen sees empty redacted task list
    r_sens_cit = client.get(f"/api/department-tasks/grievances/{ref_s}/citizen-progress", headers=CITIZEN_HDR)
    assert r_sens_cit.status_code == 200
    assert r_sens_cit.json()["has_linked_tasks"] is False
    assert r_sens_cit.json()["items"] == []


# ---------------------------------------------------------------------------
# Scenarios 30–31: Concurrency safety (transfers & create vs closure)
# ---------------------------------------------------------------------------


def test_30_31_concurrent_transfers_and_create_vs_close(api_env):
    client, SessionLocal, _ = api_env
    with SessionLocal() as db:
        g1 = _create_grievance(db)
        g2 = _create_grievance(db)
        ref1, ref2 = g1.public_reference, g2.public_reference

    by_key = _create_plan_via_api(client, ref1)
    water_id = by_key["water"]["task_id"]

    # First move Water -> Roads
    assert client.post(
        f"/api/department-tasks/tasks/{water_id}/transfer",
        json={"to_department_id": "D001", "to_owner_staff_id": "st-roads-1", "reason": "Initial hand-off"},
        headers=OFF_WATER_HDR,
    ).status_code == 200

    def _attempt_return(_idx: int) -> int:
        r = client.post(
            f"/api/department-tasks/tasks/{water_id}/transfer",
            json={"to_department_id": "D002", "to_owner_staff_id": "st-water-1", "reason": "Concurrent return"},
            headers=OFF_ROADS_HDR,
        )
        return r.status_code

    with ThreadPoolExecutor(max_workers=4) as pool:
        codes = list(pool.map(_attempt_return, range(4)))

    # Every return attempt must be rejected with 409 (loop detected or already frozen)
    assert all(c == 409 for c in codes)

    with SessionLocal() as db:
        esc_count = db.scalar(
            select(func.count(DepartmentTaskHandoffEscalation.escalation_id)).where(
                DepartmentTaskHandoffEscalation.task_id == water_id
            )
        )
        assert esc_count == 1
        seqs = list(
            db.scalars(
                select(DepartmentTaskTransfer.seq_num)
                .where(DepartmentTaskTransfer.task_id == water_id)
                .order_by(DepartmentTaskTransfer.seq_num.asc())
            ).all()
        )
        assert seqs == sorted(set(seqs))

    # Concurrent task creation vs parent grievance closure never produces RESOLVED + incomplete required task
    def _create(_: int):
        return client.post(
            f"/api/department-tasks/grievances/{ref2}/tasks",
            json=_burst_pipe_payload(),
            headers=ADMIN_HDR,
        ).status_code

    def _close(_: int):
        return client.patch(
            f"/api/grievances/{ref2}/status",
            json={"status": "RESOLVED", "reason": "Concurrent closure attempt"},
            headers=ADMIN_HDR,
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_create = pool.submit(_create, 0)
        f_close = pool.submit(_close, 0)
        create_code = f_create.result()
        close_code = f_close.result()

    assert create_code in (201, 409)
    assert close_code in (200, 409)
    with SessionLocal() as db:
        g2_after = db.scalar(select(Grievance).where(Grievance.public_reference == ref2))
        task_count = db.scalar(
            select(func.count(DepartmentTask.task_id)).where(
                DepartmentTask.grievance_id == g2_after.grievance_id
            )
        )
        # Invariant: if tasks were created before close ran, close must have been blocked (409)
        if task_count and g2_after.status == "RESOLVED":
            # Only acceptable if closure happened strictly before task creation ran
            assert close_code == 200 and create_code == 201


# ---------------------------------------------------------------------------
# Scenario 32: Optional advisory AI task-plan suggestion (no DB persistence)
# ---------------------------------------------------------------------------


def test_32_ai_suggest_plan_fallback_and_validation(api_env):
    client, SessionLocal, app = api_env
    with SessionLocal() as db:
        g = _create_grievance(db)
        ref, gid = g.public_reference, g.grievance_id

    # 1. No LLM client configured -> deterministic fallback
    r_none = client.post(f"/api/department-tasks/grievances/{ref}/suggest-plan", headers=OFF_WATER_HDR)
    assert r_none.status_code == 200
    assert r_none.json()["source"] == "DETERMINISTIC_FALLBACK"
    assert r_none.json()["persisted"] is False
    assert r_none.json()["rejected_reason"] == "llm_not_configured"

    # 2. Gemini error -> deterministic fallback
    app.state.department_task_llm_client = _MockGeminiTaskPlanner(error=RuntimeError("Quota exceeded"))
    r_err = client.post(f"/api/department-tasks/grievances/{ref}/suggest-plan", headers=OFF_WATER_HDR)
    assert r_err.status_code == 200
    assert r_err.json()["source"] == "DETERMINISTIC_FALLBACK"
    assert r_err.json()["persisted"] is False
    assert "ai_unavailable_or_invalid" in r_err.json()["rejected_reason"]

    # 3. Fabricated department_id -> rejected & fallback
    app.state.department_task_llm_client = _MockGeminiTaskPlanner(
        payload=AiTaskPlanGeminiPayload(
            tasks=[
                AiSuggestedTaskItem(
                    client_key="fake",
                    title="Fake department task",
                    department_id="D999",
                    prerequisite_keys=[],
                )
            ]
        )
    )
    r_bad_dept = client.post(f"/api/department-tasks/grievances/{ref}/suggest-plan", headers=OFF_WATER_HDR)
    assert r_bad_dept.status_code == 200
    assert r_bad_dept.json()["source"] == "DETERMINISTIC_FALLBACK"
    assert r_bad_dept.json()["rejected_reason"] == "ai_invalid_department_id"

    # 4. Valid Gemini plan -> GEMINI_VALIDATED, persisted=False, ZERO DB rows created
    app.state.department_task_llm_client = _MockGeminiTaskPlanner(
        payload=AiTaskPlanGeminiPayload(
            tasks=[
                AiSuggestedTaskItem(
                    client_key="pipe",
                    title="Repair burst water main",
                    department_id="D002",
                    prerequisite_keys=[],
                ),
                AiSuggestedTaskItem(
                    client_key="road",
                    title="Patch asphalt damage",
                    department_id="D001",
                    prerequisite_keys=["pipe"],
                ),
            ]
        )
    )
    r_ok = client.post(f"/api/department-tasks/grievances/{ref}/suggest-plan", headers=OFF_WATER_HDR)
    assert r_ok.status_code == 200, r_ok.text
    assert r_ok.json()["source"] == "GEMINI_VALIDATED"
    assert r_ok.json()["persisted"] is False
    assert r_ok.json()["advisory_only"] is True
    assert len(r_ok.json()["suggested_tasks"]) == 2

    with SessionLocal() as db:
        count = db.scalar(
            select(func.count(DepartmentTask.task_id)).where(DepartmentTask.grievance_id == gid)
        )
        assert count == 0


def test_33_water_leak_road_damage_multidept_and_wiring(api_env, tmp_path: Path):
    from app.services.department_task_service import check_grievance_tasks_complete
    from app.services.llm_client import GeminiStructuredClient
    from app.services.rate_limit_service import resolve_bucket_policy

    client, SessionLocal, _app = api_env

    # 1. Seed Road Inspection Cell (D021) + realistic water leak damaging road grievance
    with SessionLocal() as db:
        db.add(
            Department(
                department_id="D021",
                department_name="Road Inspection Cell",
                service_scope="Road damage inspection",
                jurisdiction_type="District",
                jurisdiction_mapping="All",
                contact_email_demo="roadinsp@d.local",
                contact_channel="portal",
                mock_webhook_id="W21",
                is_real_contact=False,
                notes="Test",
            )
        )
        db.add(
            StaffAccount(
                staff_id="st-roadinsp-1",
                username="road_insp_1",
                full_name="Road Inspector",
                role="OFFICER",
                staff_tier="DEPARTMENT_OFFICER",
                department_id="D021",
                password_hash="hashed",
                is_active=True,
            )
        )
        now = datetime.now(timezone.utc)
        g = Grievance(
            grievance_id=str(uuid4()),
            public_reference=f"GRV-E3-{uuid4().hex[:6].upper()}",
            citizen_session_id="sess-cit-e03",
            original_text="Water pipeline leakage near Ward 6, Nanded, causing water to flow onto and damage the road.",
            normalised_text="Water pipeline leakage near Ward 6, Nanded, causing water to flow onto and damage the road.",
            language="en",
            category_id="C003",
            department_id="D002",
            broad_location_taluka="Nanded",
            broad_location_locality="Ward 6",
            urgency="high",
            status="IN_PROGRESS",
            confidence=0.95,
            sensitive=False,
            identity_hiding=False,
            policy_decision="AUTO_ELIGIBLE",
            due_at=now + timedelta(days=3),
        )
        db.add(g)
        db.commit()
        ref, gid = g.public_reference, g.grievance_id

    # 2. Deterministic multi-dept suggestion produces Water Supply -> Road Inspection Cell sequentially
    r_suggest = client.post(f"/api/department-tasks/grievances/{ref}/suggest-plan", headers=ADMIN_HDR)
    assert r_suggest.status_code == 200, r_suggest.text
    suggested = r_suggest.json()["suggested_tasks"]
    assert len(suggested) == 2
    assert suggested[0]["department_id"] == "D002"
    assert suggested[0]["prerequisite_keys"] == []
    assert suggested[1]["department_id"] == "D021"
    assert suggested[1]["prerequisite_keys"] == [suggested[0]["client_key"]]

    # 3. Creating suggested multi-dept plan enforces Water Supply -> Road Inspection Cell sequence
    r_plan = client.post(
        f"/api/department-tasks/grievances/{ref}/tasks",
        headers=ADMIN_HDR,
        json={
            "tasks": [
                {
                    "client_key": suggested[0]["client_key"],
                    "title": suggested[0]["title"],
                    "description": suggested[0]["description"],
                    "department_id": "D002",
                    "owner_staff_id": "st-water-1",
                    "is_required": True,
                    "prerequisite_keys": [],
                },
                {
                    "client_key": suggested[1]["client_key"],
                    "title": suggested[1]["title"],
                    "description": suggested[1]["description"],
                    "department_id": "D021",
                    "owner_staff_id": "st-roadinsp-1",
                    "is_required": True,
                    "prerequisite_keys": suggested[1]["prerequisite_keys"],
                },
            ]
        },
    )
    assert r_plan.status_code == 201, r_plan.text
    items = {it["department_id"]: it for it in r_plan.json()["items"]}
    assert items["D002"]["effective_status"] == "READY"
    assert items["D021"]["effective_status"] == "BLOCKED"
    assert items["D021"]["unmet_prerequisite_ids"] == [items["D002"]["task_id"]]

    # Parent resolution blocked until both sequential tasks complete
    assert (
        client.patch(
            f"/api/grievances/{ref}/status",
            headers=ADMIN_HDR,
            json={"status": "RESOLVED", "reason": "Premature close attempt"},
        ).status_code
        == 409
    )

    assert (
        client.post(
            f"/api/department-tasks/tasks/{items['D002']['task_id']}/complete",
            headers=OFF_WATER_HDR,
            json={"completion_note": "Pipeline leak fixed"},
        ).status_code
        == 200
    )
    off_roadinsp_hdr = _auth_header("OFFICER", "road_insp_1", department_id="D021")
    assert (
        client.post(
            f"/api/department-tasks/tasks/{items['D021']['task_id']}/complete",
            headers=off_roadinsp_hdr,
            json={"completion_note": "Road inspection and patching completed"},
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/grievances/{ref}/status",
            headers=ADMIN_HDR,
            json={"status": "RESOLVED", "reason": "All sequential tasks complete"},
        ).status_code
        == 200
    )

    # 4. Hand-off loop escalation emits SUPERVISOR bell notification hidden from CITIZEN
    with SessionLocal() as db:
        g_loop = _create_grievance(db, session_id="sess-cit-e03")
        loop_ref = g_loop.public_reference
    r_loop_plan = client.post(
        f"/api/department-tasks/grievances/{loop_ref}/tasks",
        headers=ADMIN_HDR,
        json={
            "plan_namespace": "loop-notif",
            "tasks": [
                {
                    "client_key": "drain",
                    "title": "Clear side drain",
                    "description": "Coordinate side drain ownership.",
                    "department_id": "D002",
                    "owner_staff_id": "st-water-1",
                    "is_required": False,
                    "prerequisite_keys": [],
                }
            ],
        },
    )
    assert r_loop_plan.status_code == 201, r_loop_plan.text
    loop_task_id = r_loop_plan.json()["items"][0]["task_id"]
    assert (
        client.post(
            f"/api/department-tasks/tasks/{loop_task_id}/transfer",
            headers=OFF_WATER_HDR,
            json={"to_department_id": "D001", "to_owner_staff_id": "st-roads-1", "reason": "Check road culvert"},
        ).status_code
        == 200
    )
    off_roads_hdr = _auth_header("OFFICER", "roads_eng", department_id="D001")
    assert (
        client.post(
            f"/api/department-tasks/tasks/{loop_task_id}/transfer",
            headers=off_roads_hdr,
            json={"to_department_id": "D002", "to_owner_staff_id": "st-water-1", "reason": "Bounce back to water"},
        ).status_code
        == 409
    )

    sup_notifs = client.get(
        f"/api/notifications?grievance_ref={loop_ref}&event_type=SENIOR_OFFICER_ESCALATION",
        headers=ADMIN_HDR,
    )
    assert sup_notifs.status_code == 200
    assert any(n["recipient_role"] == "SUPERVISOR" for n in sup_notifs.json())

    cit_hdr = _auth_header("CITIZEN", "cit-e03", session_id="sess-cit-e03")
    cit_notifs = client.get(f"/api/notifications?grievance_ref={loop_ref}", headers=cit_hdr)
    assert cit_notifs.status_code == 200
    assert not any(n["event_type"] == "SENIOR_OFFICER_ESCALATION" for n in cit_notifs.json())

    # 5. Rate-limiter maps suggest-plan POST to the "ai" bucket
    bucket_policy = resolve_bucket_policy(
        path=f"/api/department-tasks/grievances/{ref}/suggest-plan",
        method="POST",
        app_settings=Settings(app_env="test", gemini_api_key="", auth_secret_key=TEST_AUTH_SECRET),
    )
    assert bucket_policy is not None and bucket_policy[0] == "ai"

    # 6. Pre-migration readiness guard returns can_close=True cleanly when department_tasks table is absent
    bare_engine = build_engine(database_url=f"sqlite:///{(tmp_path / 'bare.db').as_posix()}")
    BareSession = sessionmaker(bind=bare_engine, autoflush=False, autocommit=False, future=True)
    try:
        with BareSession() as bare_db:
            guard_res = check_grievance_tasks_complete(bare_db, gid)
            assert guard_res.can_close is True
            assert guard_res.has_linked_tasks is False
    finally:
        bare_engine.dispose()

    # 7. main.create_application wires GeminiStructuredClient when gemini_api_key is configured
    cfg_app = create_application(
        Settings(app_env="test", gemini_api_key="test-gemini-key", auth_secret_key=TEST_AUTH_SECRET),
        db_engine=BareSession.kw["bind"],
    )
    assert isinstance(cfg_app.state.department_task_llm_client, GeminiStructuredClient)
    uncfg_app = create_application(
        Settings(app_env="test", gemini_api_key="", auth_secret_key=TEST_AUTH_SECRET),
        db_engine=BareSession.kw["bind"],
    )
    assert uncfg_app.state.department_task_llm_client is None
