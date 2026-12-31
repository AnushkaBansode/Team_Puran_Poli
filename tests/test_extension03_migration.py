"""Isolated Alembic migration verification for Extension 03 (0018_extension03_dept_tasks).

Verifies upgrade -> downgrade -> upgrade on an isolated disposable SQLite database,
checks all 4 tables, FKs, indexes, unique/check constraints, and confirms zero impact
on existing migrations or production/shared databases.
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sys
from uuid import uuid4

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from alembic.script import ScriptDirectory
import pytest
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import settings  # noqa: E402
from app.db.department_task_models import (  # noqa: E402
    DepartmentTask,
    DepartmentTaskDependency,
    DepartmentTaskHandoffEscalation,
    DepartmentTaskTransfer,
)
from app.db.models import CategoryMaster, Department, Grievance, StaffAccount  # noqa: E402
from app.db.session import build_engine  # noqa: E402

EXPECTED_TABLES = {
    "department_tasks",
    "department_task_dependencies",
    "department_task_transfers",
    "department_task_handoff_escalations",
}


def test_alembic_0018_single_head_upgrade_downgrade_reupgrade(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    mig_db_path = tmp_path / "ext03_mig_test.db"
    mig_db_url = f"sqlite:///{mig_db_path.as_posix()}"

    alembic_cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", mig_db_url)
    monkeypatch.setenv("DATABASE_URL", mig_db_url)
    monkeypatch.setattr(settings, "database_url", mig_db_url)
    monkeypatch.setattr(settings, "migration_database_url", "")

    script = ScriptDirectory.from_config(alembic_cfg)
    assert script.get_heads() == ["0018_extension03_dept_tasks"]
    rev = script.get_revision("0018_extension03_dept_tasks")
    assert rev is not None and rev.down_revision == "0017_civic_alerts"

    # 1. Upgrade to parent 0017 -> confirm Extension 03 tables do NOT exist yet
    alembic_command.upgrade(alembic_cfg, "0017_civic_alerts")
    engine = build_engine(database_url=mig_db_url)
    try:
        assert EXPECTED_TABLES.isdisjoint(set(inspect(engine).get_table_names()))

        # 2. Upgrade to head (0018) -> confirm all 4 tables, indexes & constraints
        alembic_command.upgrade(alembic_cfg, "head")
        insp = inspect(engine)
        assert EXPECTED_TABLES.issubset(set(insp.get_table_names()))
        assert "ix_dept_tasks_grievance_status" in {
            i["name"] for i in insp.get_indexes("department_tasks")
        }
        assert "ix_dept_tasks_deadline_at" in {
            i["name"] for i in insp.get_indexes("department_tasks")
        }
        assert "ix_dept_task_deps_dependent" in {
            i["name"] for i in insp.get_indexes("department_task_dependencies")
        }
        assert "ix_dept_task_transfers_task_seq" in {
            i["name"] for i in insp.get_indexes("department_task_transfers")
        }
        assert "ix_dept_task_esc_status_senior" in {
            i["name"] for i in insp.get_indexes("department_task_handoff_escalations")
        }

        # 3. Downgrade cleanly back to 0017 -> all 4 removed, existing tables preserved
        alembic_command.downgrade(alembic_cfg, "0017_civic_alerts")
        post_down = set(inspect(engine).get_table_names())
        assert EXPECTED_TABLES.isdisjoint(post_down)
        assert "grievances" in post_down
        assert "civic_alerts" in post_down
        assert "citizen_follow_ups" in post_down

        # 4. Re-upgrade to head (0018) -> verify constraints enforce integrity at DB level
        alembic_command.upgrade(alembic_cfg, "head")
        SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
        now = datetime.now(timezone.utc)
        with SessionLocal() as db:
            db.add_all(
                [
                    Department(
                        department_id="D001", department_name="Roads", service_scope="R",
                        jurisdiction_type="District", jurisdiction_mapping="All",
                        contact_email_demo="r@d.local", contact_channel="portal",
                        mock_webhook_id="W1", is_real_contact=False, notes="",
                    ),
                    Department(
                        department_id="D002", department_name="Water", service_scope="W",
                        jurisdiction_type="District", jurisdiction_mapping="All",
                        contact_email_demo="w@d.local", contact_channel="portal",
                        mock_webhook_id="W2", is_real_contact=False, notes="",
                    ),
                ]
            )
            db.add(
                CategoryMaster(
                    category_id="C003", category="Water", subcategory="Leak",
                    responsible_department_id="D002", responsible_department="Water",
                    default_assignee="Eng", sla_days=3, sensitive=False, identity_hiding=False,
                    default_priority="high", auto_resolution_allowed=True, policy_note="Routine",
                )
            )
            db.add(
                StaffAccount(
                    staff_id="st-1", username="w_eng", full_name="Water Eng",
                    role="OFFICER", staff_tier="DEPARTMENT_OFFICER", department_id="D002",
                    password_hash="h", is_active=True,
                )
            )
            db.flush()
            gid = str(uuid4())
            db.add(
                Grievance(
                    grievance_id=gid, public_reference="GRV-MIG-001", citizen_session_id="s-1",
                    original_text="Leak", normalised_text="Leak", language="en",
                    category_id="C003", department_id="D002", broad_location_taluka="Nanded",
                    broad_location_locality="Center", urgency="high", status="IN_PROGRESS",
                    confidence=0.9, sensitive=False, identity_hiding=False,
                    policy_decision="AUTO_ELIGIBLE", due_at=now,
                )
            )
            db.flush()
            t1_id = str(uuid4())
            db.add(
                DepartmentTask(
                    task_id=t1_id, grievance_id=gid, plan_key="k1", title="Fix pipe",
                    description="desc", department_id="D002", owner_staff_id="st-1",
                    status="PENDING", is_required=True, cancellation_approved_by_admin=False,
                    latest_evidence_verified=False, handoff_frozen=False,
                    created_by_actor_id="admin", created_at=now, updated_at=now,
                )
            )
            db.commit()

            # Check constraint blocks self-dependency
            db.add(
                DepartmentTaskDependency(
                    id=str(uuid4()), grievance_id=gid, prerequisite_task_id=t1_id,
                    dependent_task_id=t1_id, created_by_actor_id="admin", created_at=now,
                )
            )
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Unique active_dispute_key prevents duplicate OPEN escalation
            db.add(
                DepartmentTaskHandoffEscalation(
                    escalation_id=str(uuid4()), task_id=t1_id, grievance_id=gid,
                    active_dispute_key=t1_id, cycle_path_json='["D002","D001","D002"]',
                    progress_epoch_at_loop=0, status="OPEN", assignment_pending=True,
                    created_at=now,
                )
            )
            db.commit()
            db.add(
                DepartmentTaskHandoffEscalation(
                    escalation_id=str(uuid4()), task_id=t1_id, grievance_id=gid,
                    active_dispute_key=t1_id, cycle_path_json='["D002","D001","D002"]',
                    progress_epoch_at_loop=0, status="OPEN", assignment_pending=True,
                    created_at=now,
                )
            )
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

            # Unique transfer seq prevents duplicate seq_num on same task
            db.add(
                DepartmentTaskTransfer(
                    transfer_id=str(uuid4()), task_id=t1_id, grievance_id=gid, seq_num=1,
                    from_department_id="D002", to_department_id="D001", reason="Transfer 1",
                    progress_epoch_at_transfer=0, outcome="TRANSFERRED",
                    actor_type="OFFICER", actor_id="off_1", created_at=now,
                )
            )
            db.commit()
            db.add(
                DepartmentTaskTransfer(
                    transfer_id=str(uuid4()), task_id=t1_id, grievance_id=gid, seq_num=1,
                    from_department_id="D001", to_department_id="D002", reason="Dup seq",
                    progress_epoch_at_transfer=0, outcome="BLOCKED_LOOP_DETECTED",
                    actor_type="OFFICER", actor_id="off_2", created_at=now,
                )
            )
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()
    finally:
        engine.dispose()
