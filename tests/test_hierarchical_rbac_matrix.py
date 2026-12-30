import base64
import secrets
import sys
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for p in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.core.config import DEFAULT_RAW_DIR, Settings  # noqa: E402
from app.core.security import create_access_token, provision_staff_account  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import Grievance, HumanReview  # noqa: E402
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from import_data import import_data  # noqa: E402


def test_complete_hierarchical_rbac_matrix_and_department_isolation(tmp_path: Path):
    db_file = tmp_path / "rbac_matrix.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)

    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    with TestingSession() as db:
        g_d1 = Grievance(
            grievance_id="grv-rbac-d1",
            public_reference="GRV-2026-RBAC1",
            citizen_session_id="sess-cit-1",
            original_text="Road pothole in Ward 1",
            normalised_text="Road pothole in Ward 1",
            language="en",
            category_id="C001",
            department_id="D001",
            broad_location_taluka="Nanded",
            broad_location_locality="Shivaji Nagar",
            urgency="medium",
            status="ASSIGNED",
            confidence=0.9,
            sensitive=False,
            identity_hiding=False,
            policy_decision="AUTO_ELIGIBLE",
        )
        g_d2 = Grievance(
            grievance_id="grv-rbac-d2",
            public_reference="GRV-2026-RBAC2",
            citizen_session_id="sess-cit-1",
            original_text="Water pipe burst in Waghala",
            normalised_text="Water pipe burst in Waghala",
            language="en",
            category_id="C002",
            department_id="D002",
            broad_location_taluka="Nanded",
            broad_location_locality="Waghala",
            urgency="high",
            status="HUMAN_REVIEW",
            confidence=0.88,
            sensitive=True,
            identity_hiding=True,
            policy_decision="HUMAN_REVIEW",
        )
        db.add_all([g_d1, g_d2])
        db.flush()
        db.add(
            HumanReview(
                review_id="rev-rbac-1",
                grievance_id="grv-rbac-d2",
                reason_codes_json='["SENSITIVE_CATEGORY"]',
                decision="PENDING",
            )
        )
        provision_staff_account(
            db,
            username="collector_rbac",
            full_name="Collector RBAC",
            staff_tier="DISTRICT_ADMIN",
            department_id=None,
            password="CollectorRbac#2026",
            provisioned_by="test",
        )
        db.commit()

    secret_key = "test-secret-hierarchical-rbac-matrix-key"
    enc_key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    dev_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=db_url,
        auth_secret_key=secret_key,
        checkpoint_encryption_key=enc_key,
        rate_limit_backend="memory",
        sla_sweep_enabled=False,
    )
    prod_settings = Settings(
        _env_file=None,
        app_env="production",
        database_url="",
        auth_secret_key=secret_key,
        checkpoint_encryption_key=enc_key,
        rate_limit_backend="memory",
        sla_sweep_enabled=False,
    )
    app = create_application(dev_settings, db_engine=engine)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db

    def _hdr(role: str, actor_id: str, dept: str | None = None, session_id: str | None = None):
        tok = create_access_token(
            actor_type=role,  # type: ignore[arg-type]
            actor_id=actor_id,
            department_id=dept,
            session_id=session_id,
            auth_secret=secret_key,
        )
        return {"Authorization": f"Bearer {tok}"}

    cit_hdr = _hdr("CITIZEN", "cit-1", session_id="sess-cit-1")
    off_d2 = _hdr("OFFICER", "off_d002", dept="D002")
    sup_d2 = _hdr("SUPERVISOR", "sup_d002", dept="D002")
    rev_hdr = _hdr("HUMAN_REVIEWER", "rev_01")
    adm_hdr = _hdr("SUPERVISOR", "collector_rbac", dept=None, session_id="staff-adm-1")

    try:
        with TestClient(app) as client:
            app.state.settings = prod_settings
            # 0. Unauthenticated fails 401
            assert client.get("/api/grievances").status_code == 401
            assert client.get("/api/auth/staff").status_code == 401
            assert client.get("/api/reviews").status_code == 401

            # 1. CITIZEN: own cases & intake allowed; all staff/admin endpoints 403
            assert client.get("/api/grievances/GRV-2026-RBAC1", headers=cit_hdr).status_code == 200
            assert client.get("/api/grievances", headers=cit_hdr).status_code == 403
            assert client.get("/api/dashboard/sla-risk", headers=cit_hdr).status_code == 403
            assert client.get("/api/reviews", headers=cit_hdr).status_code == 403
            assert client.get("/api/auth/staff", headers=cit_hdr).status_code == 403
            assert client.post("/api/dashboard/sla-risk/sweep", headers=cit_hdr).status_code == 403

            # 2. DEPARTMENT_OFFICER (D002): D002 allowed; D001, reviews, admin, intake 403
            off_list = client.get("/api/grievances", headers=off_d2)
            assert off_list.status_code == 200
            assert [g["department_id"] for g in off_list.json()] == ["D002"]
            assert client.get("/api/grievances/GRV-2026-RBAC1", headers=off_d2).status_code == 403
            assert client.get("/api/reviews", headers=off_d2).status_code == 403
            assert client.get("/api/auth/staff", headers=off_d2).status_code == 403
            assert client.post("/api/dashboard/sla-risk/sweep", headers=off_d2).status_code == 403
            assert (
                client.post(
                    "/api/intake/sessions",
                    headers=off_d2,
                    json={"text": "Officer intake forbidden", "language_hint": "en"},
                ).status_code
                == 403
            )

            # 3. DEPARTMENT_SUPERVISOR (D002): D002 department & officer ops allowed; D001, reviews, admin, intake 403
            sup_list = client.get("/api/grievances", headers=sup_d2)
            assert sup_list.status_code == 200
            assert [g["department_id"] for g in sup_list.json()] == ["D002"]
            assert client.get("/api/grievances?department_id=D001", headers=sup_d2).status_code == 403
            assert client.get("/api/grievances/GRV-2026-RBAC1", headers=sup_d2).status_code == 403
            assert (
                client.patch(
                    "/api/grievances/GRV-2026-RBAC2/assign",
                    headers=sup_d2,
                    json={"department_id": "D001", "reason": "Cross-dept blocked"},
                ).status_code
                == 403
            )
            assert client.get("/api/reviews", headers=sup_d2).status_code == 403
            assert (
                client.post(
                    "/api/reviews/rev-rbac-1/decision",
                    headers=sup_d2,
                    json={"decision": "APPROVED", "reason": "Forbidden for dept sup"},
                ).status_code
                == 403
            )
            assert client.get("/api/auth/staff", headers=sup_d2).status_code == 403
            assert client.post("/api/dashboard/sla-risk/sweep", headers=sup_d2).status_code == 403
            assert (
                client.post(
                    "/api/intake/sessions",
                    headers=sup_d2,
                    json={"text": "Dept sup intake forbidden", "language_hint": "en"},
                ).status_code
                == 403
            )

            # 4. HUMAN_REVIEWER: review endpoints allowed; staff provisioning, sweep, assign, intake 403
            assert client.get("/api/reviews", headers=rev_hdr).status_code == 200
            assert client.get("/api/auth/staff", headers=rev_hdr).status_code == 403
            assert client.post("/api/dashboard/sla-risk/sweep", headers=rev_hdr).status_code == 403
            assert (
                client.patch(
                    "/api/grievances/GRV-2026-RBAC2/assign",
                    headers=rev_hdr,
                    json={"department_id": "D001", "reason": "Direct assign forbidden for reviewer"},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/intake/sessions",
                    headers=rev_hdr,
                    json={"text": "Reviewer intake forbidden", "language_hint": "en"},
                ).status_code
                == 403
            )

            # 5. DISTRICT_ADMIN (SUPERVISOR with dept=None): all 5 portals' backend endpoints allowed without minting a CITIZEN token
            adm_list = client.get("/api/grievances", headers=adm_hdr)
            assert adm_list.status_code == 200
            assert {g["department_id"] for g in adm_list.json()} == {"D001", "D002"}
            assert client.get("/api/reviews", headers=adm_hdr).status_code == 200
            assert client.get("/api/auth/staff", headers=adm_hdr).status_code == 200
            assert client.post("/api/dashboard/sla-risk/sweep", headers=adm_hdr).status_code == 200
            adm_intake = client.post(
                "/api/intake/sessions",
                headers=adm_hdr,
                json={"text": "Collector verifying citizen intake workflow in Ward 3.", "language_hint": "en"},
            )
            assert adm_intake.status_code == 201
            assert client.get(f"/api/intake/sessions/{adm_intake.json()['request_id']}", headers=adm_hdr).status_code == 200
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
