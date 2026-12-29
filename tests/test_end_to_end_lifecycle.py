import base64
from datetime import datetime, timedelta, timezone
import secrets
import sys
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
SCRIPTS_DIR = PROJECT_ROOT / "scripts"
for p in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.agents.classification_agent import GeminiClassificationSchema  # noqa: E402
from app.agents.extraction_agent import GeminiExtractionSchema  # noqa: E402
from app.agents.language_agent import GeminiLanguageSchema  # noqa: E402
from app.api.intake_routes import (  # noqa: E402
    get_checkpoint_manager,
    get_intake_llm_client,
    get_intake_settings,
    get_langsmith_trace_manager,
)
from app.core.config import DEFAULT_RAW_DIR, Settings  # noqa: E402
from app.core.security import create_access_token, provision_staff_account  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.checkpointer import build_checkpoint_serializer  # noqa: E402
from app.db.models import (  # noqa: E402
    AuditEvent,
    Department,
    Escalation,
    Grievance,
    HistoricalGrievance,
    HumanReview,
    Incident,
    Notification,
    PrecedentLink,
    SlaPrediction,
    StatusHistory,
)
from app.db.session import build_engine, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.langsmith_service import LangSmithTraceManager  # noqa: E402
from app.services.llm_client import GeminiStructuredClient  # noqa: E402
from app.services.sla_service import run_periodic_sla_sweep, train_and_evaluate_sla_models  # noqa: E402
from import_data import import_data  # noqa: E402
from index_historical_grievances import index_historical_grievances_from_db  # noqa: E402


class _FakeModels:
    def __init__(self, handler):
        self._handler = handler

    def generate_content(self, *, model, contents, config):
        return self._handler(model=model, contents=contents, config=config)


class _FakeGenAiClient:
    def __init__(self, handler):
        self.models = _FakeModels(handler)


class _IsolatedCheckpointerManager:
    def __init__(self, key_b64: str) -> None:
        self._saver = InMemorySaver(
            serde=build_checkpoint_serializer(
                Settings(checkpoint_encryption_key=key_b64),
                require_encryption=True,
            )
        )

    def get_checkpointer(self):
        return self._saver

    def shutdown(self) -> None:
        return None


@pytest.fixture()
def full_lifecycle_env(tmp_path: Path):
    db_file = tmp_path / "e2e_lifecycle.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    chroma_dir = tmp_path / "chroma_store"
    model_path = tmp_path / "models" / "sla_model.joblib"

    import_data(raw_dir=DEFAULT_RAW_DIR, database_url=db_url)
    indexed_summary = index_historical_grievances_from_db(
        database_url=db_url,
        persist_directory=chroma_dir,
        batch_size=200,
    )
    assert indexed_summary.collection_count == 800

    engine = build_engine(database_url=db_url)
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

    with TestingSession() as db:
        hist_rows = list(
            db.scalars(
                select(HistoricalGrievance).order_by(HistoricalGrievance.grievance_id.asc())
            ).all()
        )
        # Provision real RBAC staff users across the tiers
        provision_staff_account(
            db,
            username="officer_water_e2e",
            full_name="Water Field Officer",
            staff_tier="DEPARTMENT_OFFICER",
            department_id="D002",
            password="OfficerPass#123",
            provisioned_by="bootstrap",
        )
        provision_staff_account(
            db,
            username="supervisor_water_e2e",
            full_name="Water Dept Supervisor",
            staff_tier="DEPARTMENT_SUPERVISOR",
            department_id="D002",
            password="SupervisorPass#123",
            provisioned_by="bootstrap",
        )
        provision_staff_account(
            db,
            username="reviewer_e2e",
            full_name="District Human Reviewer",
            staff_tier="HUMAN_REVIEWER",
            department_id=None,
            password="ReviewerPass#123",
            provisioned_by="bootstrap",
        )
        provision_staff_account(
            db,
            username="collector_e2e",
            full_name="District Collector Admin",
            staff_tier="DISTRICT_ADMIN",
            department_id=None,
            password="CollectorPass#123",
            provisioned_by="bootstrap",
        )
        train_and_evaluate_sla_models(hist_rows, model_output_path=model_path, random_state=42)
        db.commit()

    def _gemini_handler(*, model, contents, config):
        if "Masked citizen complaint" in contents:
            return SimpleNamespace(
                parsed=GeminiLanguageSchema(
                    primary_language="en",
                    is_code_mixed=False,
                    detected_languages=["en"],
                    normalised_english_text="Water supply contamination and pipe burst near Vazirabad Chowk Nanded.",
                    intent_summary="Report contaminated water pipeline leak.",
                    confidence=0.94,
                )
            )
        if "Normalized English text" in contents:
            return SimpleNamespace(
                parsed=GeminiExtractionSchema(
                    grievance_description="Water supply contamination and pipe burst near Vazirabad Chowk Nanded.",
                    issue_type="water_supply_or_leakage",
                    location="Vazirabad Chowk",
                    affected_area="Vazirabad",
                    incident_date="2026-12-29",
                    incident_time=None,
                    department_hint="Water Supply",
                    urgency="high",
                    people_affected=None,
                    available_evidence=[],
                    missing_information=[],
                    extraction_confidence=0.93,
                )
            )
        if "Official Category Master" in contents:
            return SimpleNamespace(
                parsed=GeminiClassificationSchema(
                    category_id="C003",
                    classification_confidence=0.95,
                    alternative_categories=[],
                    classification_reason="Water supply leakage / contamination falls under Water Supply & Sanitation.",
                    evidence_phrases=["Water supply contamination and pipe burst"],
                )
            )
        raise AssertionError(f"Unexpected Gemini call: {contents}")

    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    test_settings = Settings(
        database_url="",
        chroma_persist_directory=str(chroma_dir),
        sla_model_path=str(model_path),
        gemini_api_key="test-gemini-key",
        checkpoint_encryption_key=key_b64,
        confidence_threshold=0.75,
        auth_mode="development",
    )
    mock_gemini = GeminiStructuredClient(
        app_settings=test_settings,
        client_factory=lambda _k, _t: _FakeGenAiClient(_gemini_handler),
    )
    saver_mgr = _IsolatedCheckpointerManager(key_b64)

    def _override_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_checkpoint_manager] = lambda: saver_mgr
    app.dependency_overrides[get_intake_llm_client] = lambda: mock_gemini
    app.dependency_overrides[get_intake_settings] = lambda: test_settings
    app.dependency_overrides[get_langsmith_trace_manager] = lambda: LangSmithTraceManager(
        app_settings=test_settings, client_factory=None
    )

    try:
        with TestClient(app) as client:
            yield client, TestingSession, test_settings
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_complete_end_to_end_grievance_lifecycle_with_human_review_escalation_sla_and_audit(
    full_lifecycle_env,
):
    client, TestingSession, test_settings = full_lifecycle_env

    # 0. Authenticate real Citizen + 4 Staff roles
    cit_reg = client.post(
        "/api/auth/register",
        json={
            "full_name": "Test Citizen E2E",
            "email": "e2e.citizen@nanded.gov.in",
            "mobile_number": "9876543210",
            "password": "CitizenPass#123",
            "confirm_password": "CitizenPass#123",
            "preferred_language": "en",
            "privacy_consent": True,
        },
    )
    assert cit_reg.status_code == 201
    assert cit_reg.json()["verification_status"] == "VERIFIED"

    cit_login = client.post(
        "/api/auth/citizen-login",
        json={"email": "e2e.citizen@nanded.gov.in", "password": "CitizenPass#123"},
    )
    assert cit_login.status_code == 200
    cit_hdr = {"Authorization": f"Bearer {cit_login.json()['access_token']}"}

    def _staff_hdr(role: str, username: str, password: str) -> dict[str, str]:
        resp = client.post(
            "/api/auth/login",
            json={"role": role, "username": username, "password": password},
        )
        assert resp.status_code == 200, resp.text
        return {"Authorization": f"Bearer {resp.json()['access_token']}"}

    off_hdr = _staff_hdr("OFFICER", "officer_water_e2e", "OfficerPass#123")
    sup_hdr = _staff_hdr("SUPERVISOR", "supervisor_water_e2e", "SupervisorPass#123")
    rev_hdr = _staff_hdr("HUMAN_REVIEWER", "reviewer_e2e", "ReviewerPass#123")
    col_hdr = _staff_hdr("SUPERVISOR", "collector_e2e", "CollectorPass#123")

    # 1-5. Citizen intake -> LangGraph -> AI classification -> draft review -> DB confirm + RAG + Duplicate + SLA
    intake_res = client.post(
        "/api/intake/text",
        headers=cit_hdr,
        json={
            "text": "Water supply contamination and pipe burst near Vazirabad Chowk in Nanded since today.",
            "language_hint": "en",
        },
    )
    assert intake_res.status_code == 200, intake_res.text
    intake_data = intake_res.json()
    request_id = intake_data["request_id"]
    assert intake_data["requires_confirmation"] is True
    assert intake_data["classification"]["category_id"] == "C003"

    confirm_res = client.post(
        f"/api/intake/{request_id}/confirm",
        headers={**cit_hdr, "Idempotency-Key": request_id},
        json={"confirmed": True, "language": "en", "draft": intake_data["draft"]},
    )
    assert confirm_res.status_code == 200, confirm_res.text
    receipt = confirm_res.json()
    grievance_id = receipt["grievance_id"]
    pub_ref = receipt["public_reference"]
    assert pub_ref.startswith("GRV-")
    assert receipt["category_id"] == "C003"
    assert receipt["department_id"] is not None
    assert receipt["status"] == "ASSIGNED"
    assert len(receipt["precedents"]) == 3
    assert receipt["sla_prediction"]["risk_band"] in {"LOW", "MEDIUM", "HIGH", "CRITICAL"}
    trace_nodes = [step["node_name"] for step in receipt["workflow_trace"]]
    assert trace_nodes.index("action") < trace_nodes.index("rag") < trace_nodes.index("duplicate_detection") < trace_nodes.index("sla_prediction")

    # 6. Duplicate submission preserves individual ticket & links under root incident
    dup_start = client.post(
        "/api/intake/text",
        headers=cit_hdr,
        json={
            "text": "Contaminated water pipe burst still leaking near Vazirabad Chowk Nanded.",
            "language_hint": "en",
        },
    ).json()
    dup_draft = dict(dup_start["draft"])
    dup_draft["broad_location_taluka"] = "Nanded"
    dup_draft["broad_location_locality"] = "Vazirabad Chowk"
    dup_confirm = client.post(
        f"/api/intake/{dup_start['request_id']}/confirm",
        headers={**cit_hdr, "Idempotency-Key": dup_start["request_id"]},
        json={"confirmed": True, "language": "en", "draft": dup_draft},
    )
    assert dup_confirm.status_code == 200
    dup_receipt = dup_confirm.json()
    assert dup_receipt["public_reference"] != pub_ref
    assert dup_receipt["root_incident_id"] is not None
    assert any(c["public_reference"] == pub_ref for c in dup_receipt["duplicate_candidates"])

    # Verify supervisor / collector assignment to D002 Water Supply & officer_water_e2e
    assign_res = client.patch(
        f"/api/grievances/{pub_ref}/assign",
        headers=col_hdr,
        json={
            "department_id": "D002",
            "assignee_id": "officer_water_e2e",
            "reason": "Assigning water contamination case to Vazirabad duty engineer.",
        },
    )
    assert assign_res.status_code == 200, assign_res.text
    assert assign_res.json()["department_id"] == "D002"
    assert assign_res.json()["assignee_id"] == "officer_water_e2e"

    # 7. Officer starts investigation -> then escalates case to HUMAN_REVIEW
    in_prog_res = client.patch(
        f"/api/grievances/{pub_ref}/status",
        headers=off_hdr,
        json={"status": "IN_PROGRESS", "reason": "Field water quality test underway at Vazirabad."},
    )
    assert in_prog_res.status_code == 200
    assert in_prog_res.json()["status"] == "IN_PROGRESS"

    esc_review_res = client.patch(
        f"/api/grievances/{pub_ref}/status",
        headers=off_hdr,
        json={"status": "HUMAN_REVIEW", "reason": "Contamination severity warrants independent human oversight."},
    )
    assert esc_review_res.status_code == 200
    assert esc_review_res.json()["status"] == "HUMAN_REVIEW"

    # 8. SLA scheduler sweep detects approaching deadline & triggers Escalation + Supervisor Acknowledge
    with TestingSession() as db:
        grv = db.get(Grievance, grievance_id)
        assert grv is not None
        grv.due_at = datetime.now(timezone.utc) + timedelta(hours=3.0)
        db.commit()
        sweep_summary = run_periodic_sla_sweep(db, model_path=test_settings.sla_model_path)
        assert sweep_summary["escalated_count"] >= 1

    sup_dash = client.get("/api/dashboard/sla-risk", headers=sup_hdr)
    assert sup_dash.status_code == 200
    esc_items = [e for e in sup_dash.json()["escalations"] if e["public_reference"] == pub_ref]
    assert len(esc_items) == 1
    ack_res = client.post(
        f"/api/dashboard/sla-risk/{esc_items[0]['escalation_id']}/acknowledge",
        headers=sup_hdr,
    )
    assert ack_res.status_code == 200 and ack_res.json()["acknowledged"] is True

    # 9. Human Reviewer sees the escalated case in /api/reviews and records APPROVED
    reviews_res = client.get("/api/reviews", headers=rev_hdr)
    assert reviews_res.status_code == 200
    matching_reviews = [r for r in reviews_res.json() if r["public_reference"] == pub_ref]
    assert len(matching_reviews) == 1
    assert matching_reviews[0]["decision"] == "PENDING"
    assert "ESCALATED_BY_OFFICER" in matching_reviews[0]["reason_codes"]

    # Attempting RESOLVED prior to approval must remain blocked (403)
    pre_resolve = client.patch(
        f"/api/grievances/{pub_ref}/status",
        headers=rev_hdr,
        json={"status": "RESOLVED", "reason": "Premature resolve attempt before human decision"},
    )
    assert pre_resolve.status_code == 403

    approve_res = client.post(
        f"/api/reviews/{matching_reviews[0]['review_id']}/decision",
        headers=rev_hdr,
        json={"decision": "APPROVED", "reason": "Verified field inspection evidence and approved resolution path."},
    )
    assert approve_res.status_code == 200
    assert approve_res.json()["decision"] == "APPROVED"

    # 10. Post-approval final resolution by Human Reviewer -> Citizen tracking & Audit Logs
    resolve_res = client.patch(
        f"/api/grievances/{pub_ref}/status",
        headers=rev_hdr,
        json={"status": "RESOLVED", "reason": "Contaminated valve isolated and safe supply restored."},
    )
    assert resolve_res.status_code == 200
    assert resolve_res.json()["status"] == "RESOLVED"
    assert resolve_res.json()["resolved_at"] is not None

    # Citizen tracking sees full updated timeline & resolved status
    tracked = client.get(f"/api/grievances/{pub_ref}", headers=cit_hdr)
    assert tracked.status_code == 200
    tracked_json = tracked.json()
    assert tracked_json["status"] == "RESOLVED"
    statuses_recorded = [s["to_status"] for s in tracked_json["status_history"]]
    assert "SUBMITTED" in statuses_recorded
    assert "HUMAN_REVIEW" in statuses_recorded
    assert "RESOLVED" in statuses_recorded

    # Audit logs verify end-to-end actor accountability
    audits = client.get(f"/api/audit-logs?entity_id={grievance_id}", headers=col_hdr)
    assert audits.status_code == 200
    actions = {a["action"] for a in audits.json()}
    assert {
        "CREATE_GRIEVANCE",
        "CITIZEN_CONFIRM_INTAKE",
        "RAG_PRECEDENT_RETRIEVAL",
        "DUPLICATE_DETECTION_RUN",
        "ASSIGN_GRIEVANCE",
        "UPDATE_STATUS",
    }.issubset(actions)
