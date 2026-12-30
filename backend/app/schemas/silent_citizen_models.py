from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class CitizenFollowUpOut(BaseModel):
    """Serialized CitizenFollowUp tracking event (PII-safe)."""

    model_config = ConfigDict(from_attributes=True)

    follow_up_id: str
    grievance_id: str
    public_reference: str
    reminder_stage: int
    event_type: str
    notification_id: str | None = None
    notification_channel: str
    notified_at: datetime | None = None
    citizen_responded_at: datetime | None = None
    delivery_status: str
    status_note: str | None = None
    created_at: datetime


class CitizenResponseRequest(BaseModel):
    """Citizen clarification response submitted against an open grievance."""

    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=3, max_length=2000)
    answers: dict[str, Any] = Field(default_factory=dict)
    evidence_reference: str | None = Field(default=None, max_length=500)
    client_captured_at: datetime | None = None


class SilentCitizenSweepSummaryOut(BaseModel):
    """Bounded periodic silent-citizen reminder & escalation sweep telemetry."""

    scanned_count: int
    first_reminders_sent: int
    second_reminders_sent: int
    prolonged_silence_marked: int
    skipped_protected: int
    errors_count: int
    completed_at: datetime
