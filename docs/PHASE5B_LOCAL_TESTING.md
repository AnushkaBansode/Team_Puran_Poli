# Phase 5B — Reproducible Isolated Local Analytics Testing

This guide explains how reviewers can reproduce the isolated database-backed analytics tests **without connecting to Supabase or modifying shared `.env` files**.

All databases, caches, and generated exports stay strictly on `E:` drive inside gitignored `.pytest_cache/phase5b_testing/`.

## Scripts (in `tests/analytics_local/`)
- `setup_phase5b_db.py`: Builds `analytics_phase5b.db` (SQLite), imports the official `data/raw/` CSVs (`20` departments, `30` categories, `800` historical records), and seeds `30` deterministic synthetic operational test grievances (`14` seeded SLA predictions, incl. dual-prediction tie-break & fallback provenance).
- `run_phase5b_server.py`: Standalone FastAPI harness bound strictly to `127.0.0.1:8001` mounting `app.api.analytics_routes.router` with **test-only** `dependency_overrides` (`X-Phase5B-Test-Actor` header — NEVER used in production code).
- `verify_phase5b_api.py`: Automated end-to-end verifier checking live (`30` rows) & historical (`800` rows) math, IST month boundaries, cross-month resolutions, suppression, authorization matrix (`401`/`403`/`200`), and PII sentinel exclusion.

## Run locally (PowerShell)
```powershell
# 1. Build & seed isolated SQLite DB on E: drive
.\.venv\Scripts\python.exe tests\analytics_local\setup_phase5b_db.py

# 2. Run programmatic API/RBAC/privacy/export verification
.\.venv\Scripts\python.exe tests\analytics_local\verify_phase5b_api.py

# 3. Start isolated analytics API server (127.0.0.1:8001)
.\.venv\Scripts\python.exe tests\analytics_local\run_phase5b_server.py

# 4. In another terminal, start Vite frontend dev server (127.0.0.1:5173)
Set-Location frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **`http://127.0.0.1:5173/analytics-connected.html`** (connected to local SQLite; zero static fallback data).

## Safety notes
- `X-Phase5B-Test-Actor` exists **solely** in the standalone test harness (`tests/analytics_local/run_phase5b_server.py`). Production `backend/app/main.py` does NOT import it.
- `SLA_SCHEDULER_ENABLED=false`, `LANGSMITH_TRACING=false`, `SUPABASE_URL=""`, and `RATE_LIMIT_ENABLED=false` are overridden process-locally before app imports.
- Do **not** commit `.db`, `.pytest_cache/`, or generated CSV exports.
- Dev-only pages (`analytics-preview.html`, `analytics-connected.html`) are excluded from `frontend/dist/`.
