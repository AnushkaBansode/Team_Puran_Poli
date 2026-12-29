from datetime import timedelta

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.core.security import ActorContext
from app.db.base import Base
from app.db.models import CategoryMaster, Department, EscalationEvent, HumanReview
from app.services.escalation_service import (
    escalate_grievance_on_missed_deadline,
    submit_citizen_dispute,
)
from app.services.grievance_service import create_confirmed_grievance


def test_dispute_and_deadline_escalation_preserve_case():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Department(
            department_id="D005", department_name="Electricity",
            service_scope="Streetlights", jurisdiction_type="District",
            jurisdiction_mapping="Nanded", contact_email_demo="test@example.invalid",
            contact_channel="SIMULATED_EMAIL", mock_webhook_id="test",
            is_real_contact=False, notes="Test",
        ))
        db.add(CategoryMaster(
            category_id="C009", category="Street lighting", subcategory="Outage",
            responsible_department_id="D005", responsible_department="Electricity",
            default_assignee="Duty queue", sla_days=5, sensitive=False,
            identity_hiding=False, default_priority="high",
            auto_resolution_allowed=True, policy_note="Test SLA",
        ))
        db.commit()
        case = create_confirmed_grievance(
            db, actor=ActorContext(actor_type="AI_SYSTEM", actor_id="test"),
            citizen_session_id="citizen-test", original_text="Streetlight outage",
            normalised_text="Streetlight outage", language="en", category_id="C009",
            broad_location_taluka="Nanded", broad_location_locality="Market Road",
            urgency="high", confidence=0.95, citizen_confirmed=True,
        )
        case.status = "RESOLVED"
        case.resolution_note = "Lamp replaced"
        db.commit()
        original_id, reference, submitted = case.grievance_id, case.public_reference, case.created_at
        _, case = submit_citizen_dispute(
            db, id_or_ref=reference,
            actor=ActorContext(actor_type="CITIZEN", actor_id="citizen-test", session_id="citizen-test"),
            dispute_reason="PROBLEM_RETURNED", explanation="The lamp stopped working again.",
        )
        assert case.grievance_id == original_id
        assert case.public_reference == reference
        assert case.created_at == submitted
        assert case.escalation_level == "SUPERVISOR"
        for expected in ("SENIOR_OFFICER", "HUMAN_INTERVENTION"):
            deadline = case.due_at
            assert deadline is not None
            event = escalate_grievance_on_missed_deadline(
                db, grievance_id=original_id, now=deadline + timedelta(seconds=1)
            )
            assert event is not None
            db.commit()
            assert case.escalation_level == expected
        events = db.scalars(select(EscalationEvent).where(EscalationEvent.grievance_id == original_id)).all()
        assert len(events) == 3
        assert case.human_intervention_required
        assert db.scalar(select(HumanReview).where(HumanReview.grievance_id == original_id)) is not None
    engine.dispose()
