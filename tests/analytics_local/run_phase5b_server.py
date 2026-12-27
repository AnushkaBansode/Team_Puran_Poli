"""Phase 5B — Isolated local FastAPI analytics server (127.0.0.1:8001 ONLY).

Safety guarantees:
- Strictly standalone test harness inside gitignored .pytest_cache/phase5b_testing/.
- Reads ONLY local SQLite analytics_phase5b.db; zero contact with Supabase/PostgreSQL.
- Disables schedulers, tracing, LLM, and rate-limiter DB side effects.
- Uses test-only header (`X-Phase5B-Test-Actor`) via FastAPI dependency_overrides;
  NEVER used in production code and does NOT grant SUPERVISOR district-wide access.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Generator

REPO_ROOT = Path(__file__).resolve().parents[2]
TEST_DIR = REPO_ROOT / ".pytest_cache" / "phase5b_testing"
DB_PATH = TEST_DIR / "analytics_phase5b.db"
DB_URL = f"sqlite:///{DB_PATH.as_posix()}"
BACKEND_DIR = REPO_ROOT / "backend"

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

from fastapi import FastAPI, Header, HTTPException, status  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from sqlalchemy import create_engine, func, select  # noqa: E402
from sqlalchemy.orm import Session, sessionmaker  # noqa: E402

from app.api.analytics_routes import (  # noqa: E402
    AnalyticsActorContext,
    AnalyticsAuthPolicy,
    get_analytics_actor,
    get_analytics_db,
    get_analytics_policy,
    router as analytics_router,
)
from app.db.models import CategoryMaster, Department, Grievance, HistoricalGrievance  # noqa: E402

if not DB_PATH.exists():
    raise RuntimeError(f"Isolated DB not found at {DB_PATH}. Run setup_phase5b_db.py first.")

engine = create_engine(DB_URL, future=True, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)

TEST_ACTORS: dict[str, AnalyticsActorContext] = {
    "district_admin": AnalyticsActorContext(
        actor_type="DISTRICT_ADMIN_TEST",
        actor_id="p5b-district-admin",
        department_id=None,
        session_id="p5b-sess-admin",
    ),
    "officer_d001": AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="p5b-officer-d001",
        department_id="D001",
        session_id="p5b-sess-d001",
    ),
    "officer_d002": AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="p5b-officer-d002",
        department_id="D002",
        session_id="p5b-sess-d002",
    ),
    "officer_unassigned": AnalyticsActorContext(
        actor_type="OFFICER",
        actor_id="p5b-officer-missing-dept",
        department_id=None,
        session_id="p5b-sess-nodept",
    ),
    "supervisor": AnalyticsActorContext(
        actor_type="SUPERVISOR",
        actor_id="p5b-supervisor",
        department_id=None,
        session_id="p5b-sess-sup",
    ),
    "human_reviewer": AnalyticsActorContext(
        actor_type="HUMAN_REVIEWER",
        actor_id="p5b-reviewer",
        department_id=None,
        session_id="p5b-sess-rev",
    ),
    "citizen": AnalyticsActorContext(
        actor_type="CITIZEN",
        actor_id="p5b-citizen",
        department_id=None,
        session_id="p5b-sess-cit",
    ),
}

app = FastAPI(title="MASTERmind AI — Phase 5B Isolated Analytics Test Harness")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=False,
    allow_methods=["GET", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Phase5B-Test-Actor"],
)


def _override_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _override_policy() -> AnalyticsAuthPolicy:
    return AnalyticsAuthPolicy(
        district_wide_roles=frozenset({"DISTRICT_ADMIN_TEST"}),
        department_scoped_roles=frozenset({"OFFICER"}),
        min_group_size=5,
    )


def _override_actor(
    x_phase5b_test_actor: str | None = Header(default=None),
) -> AnalyticsActorContext:
    key = (x_phase5b_test_actor or "").strip().lower()
    if not key or key == "anonymous":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="AUTHENTICATION_REQUIRED: No test actor header supplied (Phase 5B isolated harness).",
            headers={"WWW-Authenticate": "Bearer", "Cache-Control": "no-store"},
        )
    actor = TEST_ACTORS.get(key)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"ANALYTICS_ACCESS_DENIED: Unknown test actor '{key}'.",
            headers={"Cache-Control": "no-store"},
        )
    return actor


app.dependency_overrides[get_analytics_db] = _override_db
app.dependency_overrides[get_analytics_policy] = _override_policy
app.dependency_overrides[get_analytics_actor] = _override_actor
app.include_router(analytics_router)


@app.get("/phase5b/info")
def phase5b_info() -> dict:
    with SessionLocal() as db:
        return {
            "environment": "PHASE_5B_ISOLATED_LOCAL_SQLITE",
            "database_path": str(DB_PATH),
            "supabase_connected": False,
            "scheduler_enabled": False,
            "counts": {
                "departments": db.scalar(select(func.count()).select_from(Department)),
                "categories": db.scalar(select(func.count()).select_from(CategoryMaster)),
                "historical_grievances": db.scalar(select(func.count()).select_from(HistoricalGrievance)),
                "operational_grievances": db.scalar(select(func.count()).select_from(Grievance)),
            },
            "test_actors": list(TEST_ACTORS.keys()),
        }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8001, log_level="info")
