"""Phase 5B — Isolated local SQLite database builder & deterministic operational test seeder.

Target DB: E:\\HackFusion4\\mastermind-ai\\.pytest_cache\\phase5b_testing\\analytics_phase5b.db
Safety guarantees:
- Sets process-local isolated env vars BEFORE any app import; zero contact with Supabase/PostgreSQL.
- Never modifies root .env or official data/raw/*.csv files.
- Keeps the 800 official mock historical records strictly in `historical_grievances`
  and the 30 deterministic synthetic test grievances strictly in `grievances`.
"""

from __future__ import annotations

import csv
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
TEST_DIR = REPO_ROOT / ".pytest_cache" / "phase5b_testing"
DB_PATH = TEST_DIR / "analytics_phase5b.db"
DB_URL = f"sqlite:///{DB_PATH.as_posix()}"
BACKEND_DIR = REPO_ROOT / "backend"
RAW_DIR = REPO_ROOT / "data" / "raw"

os.environ.update(
    {
        "DATABASE_URL": DB_URL,
        "MIGRATION_DATABASE_URL": "",
        "SUPABASE_URL": "",
        "SUPABASE_ANON_KEY": "",
        "SUPABASE_SERVICE_ROLE_KEY": "",
        "GEMINI_API_KEY": "",
        "LANGSMITH_TRACING": "false",
        "SLA_SCHEDULER_ENABLED": "false",
        "RATE_LIMIT_ENABLED": "false",
        "CORS_ORIGINS": '["http://127.0.0.1:5173","http://localhost:5173"]',
    }
)

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine, func, select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    CategoryMaster,
    Department,
    Grievance,
    HistoricalGrievance,
    SlaPrediction,
)
from app.schemas.data_models import (  # noqa: E402
    CategoryMasterCsvRow,
    DepartmentCsvRow,
    HistoricalGrievanceCsvRow,
)

UTC = timezone.utc


def _load_csv_validated(path: Path, model_cls):
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return [model_cls.model_validate(row) for row in csv.DictReader(handle)]


def _dt(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(UTC)


def build_and_seed() -> dict:
    TEST_DIR.mkdir(parents=True, exist_ok=True)
    if DB_PATH.exists():
        DB_PATH.unlink()

    departments = _load_csv_validated(RAW_DIR / "department_directory.csv", DepartmentCsvRow)
    categories = _load_csv_validated(RAW_DIR / "grievance_category_master.csv", CategoryMasterCsvRow)
    history = _load_csv_validated(RAW_DIR / "mock_grievance_history.csv", HistoricalGrievanceCsvRow)

    engine = create_engine(DB_URL, future=True, connect_args={"check_same_thread": False})
    try:
        Base.metadata.create_all(bind=engine)
        now = datetime.now(UTC)

        with Session(engine) as session:
            for d in departments:
                session.merge(Department(**d.model_dump()))
            session.flush()
            for c in categories:
                session.merge(CategoryMaster(**c.model_dump()))
            session.flush()
            for h in history:
                session.merge(HistoricalGrievance(**h.model_dump()))
            session.flush()

            past_due_3d = now - timedelta(days=3)
            past_due_5d = now - timedelta(days=5)
            future_due_4d = now + timedelta(days=4)
            future_due_6d = now + timedelta(days=6)
            future_due_10d = now + timedelta(days=10)

            specs = [
                # --- D001 (Public Works, 9 rows) ---
                ("op-01", "D001", "C001", "Nanded", "Taroda Naka", "SUBMITTED", "2026-12-05T06:00:00Z", past_due_3d, None, False, False, [(0.88, "CRITICAL", "seeded-test-ml-v1", 60)]),
                ("op-02", "D001", "C001", "Nanded", "Taroda Naka", "IN_PROGRESS", "2026-12-10T06:00:00Z", future_due_4d, None, False, False, [(0.25, "LOW", "seeded-test-ml-v1", 120), (0.91, "CRITICAL", "seeded-test-ml-v1", 5)]),
                ("op-03", "D001", "C002", "Nanded", "Vazirabad", "ASSIGNED", "2026-12-12T06:00:00Z", future_due_6d, None, False, False, [(0.74, "HIGH", "deterministic-sla-fallback-v1", 15)]),
                ("op-04", "D001", "C001", "Nanded", "Taroda Naka", "TRIAGED", "2026-12-14T06:00:00Z", future_due_6d, None, False, False, [(0.22, "LOW", "seeded-test-ml-v1", 30)]),
                ("op-05", "D001", "C001", "Biloli", "Station Road", "RESOLVED", "2026-09-10T06:00:00Z", _dt("2026-09-15T06:00:00Z"), _dt("2026-11-05T06:00:00Z"), False, False, []),
                ("op-06", "D001", "C002", "Biloli", "Station Road", "CLOSED", "2026-10-08T06:00:00Z", _dt("2026-10-15T06:00:00Z"), _dt("2026-10-12T06:00:00Z"), False, False, []),
                ("op-07", "D001", "C001", "Mukhed", "Bus Stand Area", "RESOLVED", "2026-11-10T06:00:00Z", _dt("2026-11-15T06:00:00Z"), _dt("2026-11-14T06:00:00Z"), False, False, []),
                ("op-08", "D001", "C002", "Nanded", "Vazirabad", "CLOSED", "2026-10-20T06:00:00Z", _dt("2026-10-27T06:00:00Z"), _dt("2026-10-29T06:00:00Z"), False, False, []),
                ("op-09", "D001", "C001", "Nanded", "Taroda Naka", "LEGACY_HOLD", "2026-10-22T06:00:00Z", None, None, False, False, []),

                # --- D002 (Water Supply, 8 rows) ---
                ("op-10", "D002", "C003", "Nanded", "Taroda Naka", "IN_PROGRESS", "2026-12-01T06:00:00Z", past_due_5d, None, False, False, [(0.81, "HIGH", "seeded-test-ml-v1", 20)]),
                ("op-11", "D002", "C003", "Biloli", "Station Road", "SUBMITTED", "2026-11-30T19:30:00Z", future_due_4d, None, False, False, [(0.78, "HIGH", "seeded-test-ml-v1", 10)]),
                ("op-12", "D002", "C004", "Biloli", "Station Road", "ASSIGNED", "2026-12-11T06:00:00Z", future_due_10d, None, False, False, [(0.45, "MEDIUM", "seeded-test-ml-v1", 25)]),
                ("op-13", "D002", "C003", "Mukhed", "Bus Stand Area", "WAITING_FOR_CITIZEN", "2026-12-15T06:00:00Z", future_due_10d, None, False, False, []),
                ("op-14", "D002", "C004", "Nanded", "Taroda Naka", "RESOLVED", "2026-09-12T06:00:00Z", _dt("2026-09-17T06:00:00Z"), _dt("2026-11-12T06:00:00Z"), False, False, []),
                ("op-15", "D002", "C003", "Biloli", "Station Road", "CLOSED", "2026-10-11T06:00:00Z", _dt("2026-10-14T06:00:00Z"), _dt("2026-10-13T06:00:00Z"), False, False, []),
                ("op-16", "D002", "C004", "Mukhed", "Bus Stand Area", "RESOLVED", "2026-11-08T06:00:00Z", _dt("2026-11-13T06:00:00Z"), _dt("2026-11-11T06:00:00Z"), False, False, []),
                ("op-17", "D002", "C003", "Nanded", "Vazirabad", "CLOSED", "2026-11-02T06:00:00Z", None, _dt("2026-11-06T06:00:00Z"), False, False, []),

                # --- D003 (Sanitation, 6 rows) ---
                ("op-18", "D003", "C006", "Biloli", "Station Road", "IN_PROGRESS", "2026-12-03T06:00:00Z", past_due_3d, None, False, False, [(0.65, "MEDIUM", "seeded-test-ml-v1", 10)]),
                ("op-19", "D003", "C008", "Mukhed", "Bus Stand Area", "SUBMITTED", "2026-12-04T06:00:00Z", past_due_5d, None, False, False, [(0.92, "CRITICAL", "deterministic-sla-fallback-v1", 10)]),
                ("op-20", "D003", "C006", "Mukhed", "Bus Stand Area", "ASSIGNED", "2026-12-13T06:00:00Z", future_due_4d, None, False, False, [(0.72, "HIGH", "seeded-test-ml-v1", 10)]),
                ("op-21", "D003", "C008", "Kinwat", "Market Ward", "TRIAGED", "2026-12-16T06:00:00Z", future_due_6d, None, False, False, [(0.31, "LOW", "seeded-test-ml-v1", 10)]),
                ("op-22", "D003", "C006", "Kinwat", "Market Ward", "RESOLVED", "2026-10-05T06:00:00Z", _dt("2026-10-07T06:00:00Z"), _dt("2026-10-06T06:00:00Z"), False, False, []),
                ("op-23", "D003", "C008", "Kinwat", "Market Ward", "CLOSED", "2026-11-05T06:00:00Z", _dt("2026-11-07T06:00:00Z"), _dt("2026-11-09T06:00:00Z"), False, False, []),

                # --- D017 (District Women Support Cell — 5 sensitive / identity_hiding=True rows) ---
                ("op-24", "D017", "C017", "Nanded", "Secret Lane A", "HUMAN_REVIEW", "2026-12-06T06:00:00Z", future_due_4d, None, True, True, [(0.86, "CRITICAL", "seeded-test-ml-v1", 10)]),
                ("op-25", "D017", "C017", "Kinwat", "Private Colony B", "HUMAN_REVIEW", "2026-12-07T06:00:00Z", future_due_6d, None, True, True, [(0.42, "MEDIUM", "seeded-test-ml-v1", 10)]),
                ("op-26", "D017", "C017", "Biloli", "Confidential St C", "IN_PROGRESS", "2026-12-08T06:00:00Z", future_due_6d, None, True, True, []),
                ("op-27", "D017", "C017", "Mukhed", "Protected Rd D", "SUBMITTED", "2026-12-09T06:00:00Z", None, None, True, True, []),
                ("op-28", "D017", "C017", "Nanded", "Hidden Area E", "RESOLVED", "2026-10-18T06:00:00Z", _dt("2026-10-19T06:00:00Z"), _dt("2026-10-19T03:00:00Z"), True, True, []),

                # --- UNASSIGNED / UNRESOLVED (2 rows, missing due_at) ---
                ("op-29", None, None, "Nanded", "Vazirabad", "HUMAN_REVIEW", "2026-12-17T06:00:00Z", None, None, False, False, []),
                ("op-30", None, None, "Kinwat", "Market Ward", "HUMAN_REVIEW", "2026-12-18T06:00:00Z", None, None, False, False, []),
            ]

            for (
                gid,
                dept_id,
                cat_id,
                taluka,
                locality,
                st,
                created_iso,
                due_dt,
                resolved_dt,
                sensitive,
                id_hide,
                preds,
            ) in specs:
                created_dt = _dt(created_iso)
                session.add(
                    Grievance(
                        grievance_id=gid,
                        public_reference=f"P5B-TEST-{gid.upper()}",
                        citizen_session_id=f"test-sess-{gid}",
                        original_text=f"SYNTHETIC_TEST_PII_SENTINEL_{gid}: should never appear in analytics or CSV.",
                        normalised_text=f"SYNTHETIC_TEST_NORMALIZED_{gid}: should never appear in analytics or CSV.",
                        ai_summary=f"SYNTHETIC_TEST_SUMMARY_{gid}",
                        language="en",
                        category_id=cat_id,
                        department_id=dept_id,
                        assignee_id=None,
                        broad_location_taluka=taluka,
                        broad_location_locality=locality,
                        urgency="high" if sensitive else "medium",
                        status=st,
                        confidence=0.45 if cat_id is None else 0.92,
                        sensitive=sensitive,
                        identity_hiding=id_hide,
                        policy_decision="HUMAN_REVIEW" if sensitive or cat_id is None else "AUTO_ASSIGN",
                        policy_reason_codes_json="[]",
                        citizen_confirmed_at=created_dt,
                        created_at=created_dt,
                        due_at=due_dt,
                        resolved_at=resolved_dt,
                    )
                )
                for idx, (risk, band, model_ver, mins_ago) in enumerate(preds):
                    session.add(
                        SlaPrediction(
                            id=f"pred-{gid}-{idx}",
                            grievance_id=gid,
                            predicted_risk=risk,
                            risk_band=band,
                            predicted_resolution_hours=48.0,
                            model_version=model_ver,
                            drivers_json=json.dumps(["seeded_phase5b_test"]),
                            created_at=now - timedelta(minutes=mins_ago),
                        )
                    )
            session.commit()

            summary = {
                "db_path": str(DB_PATH),
                "departments": session.scalar(select(func.count()).select_from(Department)),
                "categories": session.scalar(select(func.count()).select_from(CategoryMaster)),
                "historical_grievances": session.scalar(select(func.count()).select_from(HistoricalGrievance)),
                "operational_grievances": session.scalar(select(func.count()).select_from(Grievance)),
                "sla_predictions": session.scalar(select(func.count()).select_from(SlaPrediction)),
            }
    finally:
        engine.dispose()

    print(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    build_and_seed()
