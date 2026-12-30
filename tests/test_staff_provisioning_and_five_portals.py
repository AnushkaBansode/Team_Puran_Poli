import base64
import secrets
import sys
from pathlib import Path

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import inspect, select
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for p in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.core.config import DEFAULT_RAW_DIR, Settings, settings  # noqa: E402
from app.core.security import (  # noqa: E402
    create_access_token,
    provision_staff_account,
    verify_password,
)
from app.db.base import Base  # noqa: E402
from app.db.models import AuditEvent, CitizenAccount, Grievance, HumanReview, StaffAccount  # noqa: E402
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import create_application  # noqa: E402
from import_data import import_data  # noqa: E402


def _make_key_b64() -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")


def test_alembic_0011_staff_accounts_upgrade_and_downgrade(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    mig_db_path = tmp_path / "alembic_0011.db"
    mig_db_url = f"sqlite:///{mig_db_path.as_posix()}"

    alembic_cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", mig_db_url)
    monkeypatch.setenv("DATABASE_URL", mig_db_url)
    monkeypatch.setattr(settings, "database_url", mig_db_url)
    monkeypatch.setattr(settings, "migration_database_url", "")

    alembic_command.upgrade(alembic_cfg, "0010_cache_ratelimit_indexes")
    engine = build_engine(database_url=mig_db_url)
    assert "staff_accounts" not in inspect(engine).get_table_names()

    alembic_command.upgrade(alembic_cfg, "0011_staff_accounts")
    inspector = inspect(engine)
    assert "staff_accounts" in inspector.get_table_names()
    cols = {c["name"] for c in inspector.get_columns("staff_accounts")}
    assert {
        "staff_id",
        "username",
        "full_name",
        "role",
        "staff_tier",
        "department_id",
        "password_hash",
        "is_active",
        "provisioned_by",
        "last_login_at",
        "created_at",
        "updated_at",
    }.issubset(cols)
    idx_names = {idx["name"] for idx in inspector.get_indexes("staff_accounts")}
    assert "ix_staff_accounts_username" in idx_names

    alembic_command.downgrade(alembic_cfg, "0010_cache_ratelimit_indexes")
    assert "staff_accounts" not in inspect(engine).get_table_names()
    alembic_command.upgrade(alembic_cfg, "0011_staff_accounts")
    assert "staff_accounts" in inspect(engine).get_table_names()
    engine.dispose()


def test_five_portal_identities_provisioning_login_department_scoping_and_citizen_flow(tmp_path: Path):
    db_file = tmp_path / "five_portals_auth.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)

    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    admin_pw = "AdminCollector#2026"
    officer_pw = "OfficerWater#2026"
    sup_pw = "SupWater#2026"
    rev_pw = "ReviewerNanded#2026"
    citizen_pw = "CitizenUser#2026"

    # Bootstrap initial District Administrator / Collector cleanly (no hardcoded passwords in app code)
    with TestingSession() as db:
        admin_row = provision_staff_account(
            db,
            username="collector_bootstrap",
            full_name="Nanded District Collector",
            staff_tier="DISTRICT_ADMIN",
            department_id=None,
            password=admin_pw,
            provisioned_by="test_bootstrap",
        )
        assert admin_row.role == "SUPERVISOR"
        assert admin_row.department_id is None
        assert admin_row.password_hash.startswith("pbkdf2_sha256$")
        assert verify_password(admin_pw, admin_row.password_hash) is True

        # Seed grievances in D001 and D002 + a pending HumanReview to test cross-dept & review isolation
        g_d1 = Grievance(
            grievance_id="grv-auth-d1",
            public_reference="GRV-2026-AUTHD1",
            citizen_session_id="sess-cit-d1",
            original_text="Road pothole near Station Road.",
            normalised_text="Road pothole near Station Road.",
            language="en",
            category_id="C001",
            department_id="D001",
            broad_location_taluka="Nanded",
            broad_location_locality="Station Road",
            urgency="medium",
            status="ASSIGNED",
            policy_decision="AUTO_ELIGIBLE",
            policy_reason_codes_json="[]",
        )
        g_d2 = Grievance(
            grievance_id="grv-auth-d2",
            public_reference="GRV-2026-AUTHD2",
            citizen_session_id="sess-cit-d2",
            original_text="Water pipeline leak in Shivaji Nagar.",
            normalised_text="Water pipeline leak in Shivaji Nagar.",
            language="en",
            category_id="C002",
            department_id="D002",
            broad_location_taluka="Nanded",
            broad_location_locality="Shivaji Nagar",
            urgency="high",
            status="ASSIGNED",
            policy_decision="AUTO_ELIGIBLE",
            policy_reason_codes_json="[]",
        )
        rev_item = HumanReview(
            review_id="rev-auth-1",
            grievance_id="grv-auth-d1",
            reason_codes_json='["SENSITIVE_CASE"]',
            decision="PENDING",
        )
        db.add_all([g_d1, g_d2, rev_item])
        db.commit()

    prod_settings = Settings(
        _env_file=None,
        app_env="production",
        database_url="",
        auth_secret_key="five-portals-auth-secret-32bytes!",
        checkpoint_encryption_key=_make_key_b64(),
        rate_limit_enabled=True,
        rate_limit_backend="memory",
        auth_rate_limit_requests=100,
        auth_rate_limit_window_seconds=60,
        sla_sweep_enabled=False,
    )
    app = create_application(
        Settings(
            _env_file=None,
            app_env="development",
            database_url=db_url,
            auth_secret_key=prod_settings.auth_secret_key,
            rate_limit_backend="memory",
            sla_sweep_enabled=False,
        ),
        db_engine=engine,
    )

    def override_db():
        with TestingSession() as db:
            yield db

    app.dependency_overrides[get_db] = override_db

    try:
        with TestClient(app) as client:
            app.state.settings = prod_settings

            # 1. Public / unauthenticated staff provisioning is strictly rejected (no public staff self-registration)
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    json={
                        "username": "rogue_admin",
                        "full_name": "Rogue User",
                        "staff_tier": "DISTRICT_ADMIN",
                        "password": admin_pw,
                    },
                ).status_code
                == 401
            )

            # 2. Citizen creates account -> District Admin verifies -> Citizen logs in with CITIZEN RBAC
            cit_reg = client.post(
                "/api/auth/register",
                json={
                    "full_name": "Asha Patil",
                    "email": "asha.patil@nanded.example.in",
                    "mobile_number": "9876501234",
                    "password": citizen_pw,
                    "confirm_password": citizen_pw,
                    "preferred_language": "mr",
                    "privacy_consent": True,
                },
            )
            assert cit_reg.status_code == 201
            acct_id = cit_reg.json()["account_id"]

            # Citizen cannot verify own account or provision staff
            cit_anon = client.post("/api/auth/citizen-session", json={"language_hint": "mr"}).json()
            cit_anon_hdr = {"Authorization": f"Bearer {cit_anon['access_token']}"}
            assert client.post(f"/api/auth/citizens/{acct_id}/verify", headers=cit_anon_hdr).status_code == 403
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    headers=cit_anon_hdr,
                    json={
                        "username": "cit_escalate",
                        "full_name": "Escalate",
                        "staff_tier": "DISTRICT_ADMIN",
                        "password": admin_pw,
                    },
                ).status_code
                == 403
            )

            # District Admin logs in cleanly (department_id=None -> district-wide)
            adm_login = client.post(
                "/api/auth/login",
                json={"username": "collector_bootstrap", "password": admin_pw, "role": "SUPERVISOR"},
            )
            assert adm_login.status_code == 200
            adm_data = adm_login.json()
            assert adm_data["actor_type"] == "SUPERVISOR"
            assert adm_data["department_id"] is None
            adm_hdr = {"Authorization": f"Bearer {adm_data['access_token']}"}

            # District Admin verifies registered citizen -> citizen can now log in!
            verify_res = client.post(f"/api/auth/citizens/{acct_id}/verify", headers=adm_hdr)
            assert verify_res.status_code == 200
            assert verify_res.json()["is_verified"] is True

            cit_login = client.post(
                "/api/auth/citizen-login",
                json={"email": "asha.patil@nanded.example.in", "password": citizen_pw},
            )
            assert cit_login.status_code == 200
            assert cit_login.json()["actor_type"] == "CITIZEN"
            assert cit_login.json()["auth_kind"] == "registered"

            # 3. District Admin provisions Department Officer, Department Supervisor, and Human Reviewer
            off_prov = client.post(
                "/api/auth/staff/provision",
                headers=adm_hdr,
                json={
                    "username": "water_officer_01",
                    "full_name": "Water Duty Officer",
                    "staff_tier": "DEPARTMENT_OFFICER",
                    "department_id": "D002",
                    "password": officer_pw,
                },
            )
            assert off_prov.status_code == 201
            assert off_prov.json()["role"] == "OFFICER"
            assert off_prov.json()["department_id"] == "D002"
            assert "password" not in off_prov.json()

            sup_prov = client.post(
                "/api/auth/staff/provision",
                headers=adm_hdr,
                json={
                    "username": "water_sup_01",
                    "full_name": "Water Department Supervisor",
                    "staff_tier": "DEPARTMENT_SUPERVISOR",
                    "department_id": "D002",
                    "password": sup_pw,
                },
            )
            assert sup_prov.status_code == 201
            assert sup_prov.json()["role"] == "SUPERVISOR"
            assert sup_prov.json()["department_id"] == "D002"

            rev_prov = client.post(
                "/api/auth/staff/provision",
                headers=adm_hdr,
                json={
                    "username": "reviewer_01",
                    "full_name": "Human Review Specialist",
                    "staff_tier": "HUMAN_REVIEWER",
                    "password": rev_pw,
                },
            )
            assert rev_prov.status_code == 201
            assert rev_prov.json()["role"] == "HUMAN_REVIEWER"
            assert rev_prov.json()["department_id"] is None

            # Reject duplicate username (case-insensitive) & invalid role-department combinations
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    headers=adm_hdr,
                    json={
                        "username": "WATER_OFFICER_01",
                        "full_name": "Duplicate",
                        "staff_tier": "DEPARTMENT_OFFICER",
                        "department_id": "D002",
                        "password": officer_pw,
                    },
                ).status_code
                == 409
            )
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    headers=adm_hdr,
                    json={
                        "username": "bad_sup",
                        "full_name": "Missing Dept",
                        "staff_tier": "DEPARTMENT_SUPERVISOR",
                        "password": sup_pw,
                    },
                ).status_code
                == 422
            )
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    headers=adm_hdr,
                    json={
                        "username": "bad_rev",
                        "full_name": "Dept Reviewer",
                        "staff_tier": "HUMAN_REVIEWER",
                        "department_id": "D002",
                        "password": rev_pw,
                    },
                ).status_code
                == 422
            )

            # 4. Department Officer logs in -> scoped strictly to D002
            off_login = client.post(
                "/api/auth/login",
                json={"username": "water_officer_01", "password": officer_pw, "role": "OFFICER"},
            )
            assert off_login.status_code == 200
            assert off_login.json()["department_id"] == "D002"
            off_hdr = {"Authorization": f"Bearer {off_login.json()['access_token']}"}
            off_list = client.get("/api/grievances", headers=off_hdr)
            assert off_list.status_code == 200
            assert [g["department_id"] for g in off_list.json()] == ["D002"]
            assert client.get("/api/grievances/GRV-2026-AUTHD1", headers=off_hdr).status_code == 403
            assert client.get("/api/reviews", headers=off_hdr).status_code == 403
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    headers=off_hdr,
                    json={
                        "username": "off_created",
                        "full_name": "Forbidden",
                        "staff_tier": "DEPARTMENT_OFFICER",
                        "department_id": "D002",
                        "password": officer_pw,
                    },
                ).status_code
                == 403
            )

            # 5. Department Supervisor logs in -> scoped strictly to D002, blocked from admin/reviews/sweep
            sup_login = client.post(
                "/api/auth/login",
                json={"username": "water_sup_01", "password": sup_pw, "role": "SUPERVISOR"},
            )
            assert sup_login.status_code == 200
            assert sup_login.json()["department_id"] == "D002"
            sup_hdr = {"Authorization": f"Bearer {sup_login.json()['access_token']}"}
            sup_list = client.get("/api/grievances", headers=sup_hdr)
            assert sup_list.status_code == 200
            assert [g["department_id"] for g in sup_list.json()] == ["D002"]
            assert client.get("/api/grievances?department_id=D001", headers=sup_hdr).status_code == 403
            assert client.get("/api/grievances/GRV-2026-AUTHD1", headers=sup_hdr).status_code == 403
            assert client.get("/api/reviews", headers=sup_hdr).status_code == 403
            assert client.post("/api/dashboard/sla-risk/sweep", headers=sup_hdr).status_code == 403
            assert (
                client.post(
                    "/api/auth/staff/provision",
                    headers=sup_hdr,
                    json={
                        "username": "dept_sup_created",
                        "full_name": "Forbidden",
                        "staff_tier": "DEPARTMENT_OFFICER",
                        "department_id": "D002",
                        "password": officer_pw,
                    },
                ).status_code
                == 403
            )
            # Client cannot spoof a different department on login
            assert (
                client.post(
                    "/api/auth/login",
                    json={"username": "water_sup_01", "password": sup_pw, "role": "SUPERVISOR", "department_id": "D001"},
                ).status_code
                == 401
            )

            # 6. Human Reviewer logs in -> permitted on /api/reviews, blocked from district sweep/provisioning
            rev_login = client.post(
                "/api/auth/login",
                json={"username": "reviewer_01", "password": rev_pw, "role": "HUMAN_REVIEWER"},
            )
            assert rev_login.status_code == 200
            assert rev_login.json()["department_id"] is None
            rev_hdr = {"Authorization": f"Bearer {rev_login.json()['access_token']}"}
            assert client.get("/api/reviews", headers=rev_hdr).status_code == 200
            assert client.post("/api/dashboard/sla-risk/sweep", headers=rev_hdr).status_code == 403
            assert client.get("/api/auth/staff", headers=rev_hdr).status_code == 403

            # 7. District Admin retains district-wide access (D001 + D002, /reviews, /sweep, /auth/staff)
            adm_list = client.get("/api/grievances", headers=adm_hdr)
            assert adm_list.status_code == 200
            assert {g["department_id"] for g in adm_list.json()} == {"D001", "D002"}
            assert client.get("/api/reviews", headers=adm_hdr).status_code == 200
            assert client.post("/api/dashboard/sla-risk/sweep", headers=adm_hdr).status_code == 200
            staff_list = client.get("/api/auth/staff", headers=adm_hdr)
            assert staff_list.status_code == 200
            assert len(staff_list.json()) == 4
            for item in staff_list.json():
                assert "password" not in item
                assert "password_hash" not in item
    finally:
        app.dependency_overrides.clear()
        engine.dispose()
