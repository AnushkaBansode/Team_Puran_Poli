# MASTERmind AI — Deployment & Hackathon Demo Runbook (Stage 5.4 + 5.5)

This guide covers environment configuration, database migrations, persistent storage, Docker Compose packaging, production hosting recommendations, and exact steps to demonstrate the three HackFusion scenarios.

---

## 1. Environment Configuration

Copy `.env.example` to `.env` (never commit `.env`):

```powershell
Copy-Item .env.example .env
```

### Mandatory Production Variables (`APP_ENV=production`)
- `DATABASE_URL` — Supabase PostgreSQL Session/Transaction Pooler URI (`postgresql+psycopg://...`). SQLite fallback is rejected in production.
- `MIGRATION_DATABASE_URL` — Optional dedicated Session/Direct URI used by Alembic (`alembic/env.py`).
- `AUTH_SECRET_KEY` — Strong HMAC signing key for citizen/staff JWTs (`POST /api/auth/token` is disabled in production).
- `CHECKPOINT_ENCRYPTION_KEY` — Stable 32-byte AES-256 key (`urlsafe-base64` or `64-char hex`) for encrypted LangGraph checkpoints.
- `OFFICER_LOGIN_PASSWORD`, `SUPERVISOR_LOGIN_PASSWORD`, `HUMAN_REVIEWER_LOGIN_PASSWORD` (or `STAFF_AUTH_CREDENTIALS_JSON`) — Plaintext env secrets or `pbkdf2_sha256$`/`scrypt$` hashes for `/api/auth/login`.
- `CORS_ORIGINS` — Comma-separated or JSON list of permitted frontend origins.

### Optional AI & Telemetry Variables
- `GEMINI_API_KEY`, `GEMINI_MODEL` (`gemini-2.5-flash`), `GEMINI_TIMEOUT_SECONDS` (`15.0`)
- `LANGCHAIN_TRACING_V2=true`, `LANGCHAIN_API_KEY`, `LANGCHAIN_PROJECT=mastermind-ai`, `LANGCHAIN_ENDPOINT=https://api.smith.langchain.com`
- `CHROMA_PERSIST_DIRECTORY=./data/chroma`, `SLA_MODEL_PATH=./data/models/sla_breach_model_v1.joblib`

- `TRUSTED_PROXY_CIDRS` — Comma-separated or JSON list of reverse-proxy CIDRs (e.g., Render edge CIDRs) authorized to forward `X-Forwarded-For`. Leave empty if traffic hits the ASGI server directly.
- `RATE_LIMIT_BACKEND=database`, `RATE_LIMIT_SENSITIVE_FAIL_CLOSED=true` — PostgreSQL-shared distributed rate limiter failing closed (`503`) on sensitive auth endpoints during DB outage.
- `MASTER_CACHE_ENABLED=true`, `MASTER_CACHE_TTL_SECONDS=300.0`, `MASTER_CACHE_SYNC_INTERVAL_SECONDS=5.0` — Cross-worker versioned reference cache.
- `SLA_SCHEDULER_LEASE_NAME=sla_periodic_sweep`, `SLA_SCHEDULER_LEASE_TTL_SECONDS=90.0`, `SLA_SCHEDULER_LEASE_RENEW_INTERVAL_SECONDS=25.0` — Single-leader DB lease settings across backend replicas.

---

## 2. Database Migrations, Persistent Artifacts & Controlled Migration Procedure

> **CRITICAL SCHEMA GATE:** Live Supabase currently sits at **`0007_intake_session_leases`**. Migrations `0008_concurrency_versioning`, `0009_distributed_sla_scheduler`, and `0010_cache_ratelimit_indexes` MUST be applied before deploying updated ORM backend code.

### 10-Step Controlled Migration & Verification Runbook (Manual Operator Execution)
1. **Database Backup:** Create a full Supabase snapshot / `pg_dump` backup prior to DDL changes.
2. **Migration Dependency Verification:** Inspect `python -m alembic -c backend/alembic.ini current` (expected: `0007_intake_session_leases`) and `python -m alembic -c backend/alembic.ini history` (`0007 -> 0008 -> 0009 -> 0010`).
3. **Controlled Migration Execution (Session/Direct Connection):** Using `MIGRATION_DATABASE_URL` (`:5432`, `DB_CONNECTION_MODE=session`), run:
   ```powershell
   python -m alembic -c backend/alembic.ini upgrade head
   ```
4. **Schema Verification:** Confirm `python -m alembic -c backend/alembic.ini current` reports `0010_cache_ratelimit_indexes (head)`, verify `version` columns (`grievances`, `human_reviews`), `scheduler_leases`, `rate_limit_counters`, `cache_versions`, and Phase 6 composite indexes exist.
5. **Live PostgreSQL Concurrency Tests:** Run row-lock and lease takeover checks against PostgreSQL:
   `python -m pytest tests/test_phase2_step3_1_durable_leases_and_fencing.py tests/test_phase2_step4_2_human_review_concurrency.py tests/test_phase2_step4_3_grievance_concurrency.py tests/test_phase2_step4_4_incident_sla_concurrency.py -v`
6. **Distributed Scheduler Tests:** Run `python -m pytest tests/test_phase5_distributed_sla_scheduler.py::test_postgresql_distributed_scheduler_lease_and_fencing -v`.
7. **Distributed Rate-Limiter & Cache Tests:** Run `python -m pytest tests/test_phase6_caching_ratelimit_api.py::test_postgresql_distributed_rate_limit_and_cache_version -v`.
8. **Backend Deployment:** Deploy backend container/service (`UVICORN_WORKERS=1`, `DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=2`, `CHECKPOINT_POOL_MIN_SIZE=1`, `CHECKPOINT_POOL_MAX_SIZE=2` to stay within Supabase's 15-client Session Pooler cap across up to 2 replicas + migration buffer).
9. **Health & Readiness Verification:** Probe `GET /api/health` and `GET /api/health/ready?strict=true` -> confirm HTTP `200`, `health_state: "operational"`, `database.dialect: "postgresql"`, `checkpointer.persistent_postgres: true`, `sla_model.status: "ready"`, and `rag_vector_store.status: "ready"`.
10. **Rollback Procedure:** Stop new backend traffic / revert backend container tag to previous release first, then downgrade schema safely using:
    `python -m alembic -c backend/alembic.ini downgrade 0007_intake_session_leases`
    (or restore pre-migration backup snapshot if post-deployment writes need point-in-time recovery).

Verify/seed official master datasets (`20` departments, `30` categories, `800` synthetic historical grievances) and local AI artifacts (mounted on persistent storage at `/app/data/chroma` and `/app/data/models` in containers):

```powershell
python scripts/migrate_to_postgres.py
python scripts/index_historical_grievances.py
python scripts/train_sla_model.py
```

> **Graceful Degradation:** If `./data/chroma` or `./data/models/sla_breach_model_v1.joblib` are temporarily absent, `GET /api/health/ready` still returns HTTP `200` with `degraded` status on optional ML/RAG subsystems and deterministic fallbacks remain active. Pass `GET /api/health/ready?strict=true` to require `ready` on both optional stores (HTTP `503` otherwise).

---

## 3. Local Run Commands (Without Docker)

Start backend:
```powershell
python -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

Start frontend:
```powershell
npm --prefix frontend run dev
```

Verify health endpoints:
```powershell
curl.exe -s http://127.0.0.1:8000/api/health
curl.exe -s http://127.0.0.1:8000/api/health/ready
```

---

## 4. Docker & Docker Compose Deployment

> **Environment Note:** Docker CLI/Engine is not installed on the local development workstation used during Stage 5.4, so live `docker build` / `docker compose up` container runtime execution must be run on a host with Docker installed.

Files included:
- `backend/Dockerfile` + `backend/docker-entrypoint.sh` — Non-root Python 3.13 multi-stage image serving FastAPI on port `8000` with `/api/health/ready` healthcheck.
- `frontend/Dockerfile` + `frontend/nginx.conf` — Node 22 build stage + Nginx 1.27 runtime serving the SPA on port `80`, proxying `/api/*` to `http://backend:8000/api/*`, allowing 15 MB audio uploads, and exposing `/nginx-health`.
- `docker-compose.yml` — Wires `backend` + `frontend` (`condition: service_healthy`), persistent named volumes `mastermind_chroma` (`/app/data/chroma`) and `mastermind_models` (`/app/data/models`), plus an optional `--profile local-db` PostgreSQL container.
- `.dockerignore` & `frontend/.dockerignore` — Prevents `.env`, local `.db` files, `.venv`, `tests/`, and `node_modules` from being baked into images.

### Start Stack Against Configured `.env` (Supabase PostgreSQL)
```powershell
docker compose build
docker compose up -d
```

Optional one-shot migration / artifact population inside the container:
```powershell
docker compose exec backend python -m alembic -c backend/alembic.ini upgrade head
docker compose exec backend python scripts/index_historical_grievances.py --ensure-ready
docker compose exec backend python scripts/train_sla_model.py
```

> **Persistence & Startup Guard:** `mastermind_chroma` persists ChromaDB vectors across container restarts on a single Docker host. Cloud platforms without durable local volumes require mounting a persistent disk at `/app/data/chroma` (or setting `AUTO_BUILD_LOCAL_ARTIFACTS=true` on boot, which verifies vectorizer integrity, collection existence, and `indexed_vectors > 0` before indexing only when missing/empty/invalid). When `AUTO_BUILD_LOCAL_ARTIFACTS=false`, missing volumes intentionally keep RAG in truthful `degraded` readiness.

Check container status and readiness:
```powershell
docker compose ps
curl.exe -s http://127.0.0.1:8080/api/health/ready
```

---

## 5. Production Hosting Setup (Render Native Python + Vercel + Supabase)

No cloud deployment has been executed yet. Target split architecture:
1. **Database:** Existing Supabase Managed PostgreSQL (`Session Pooler :5432` URI for `MIGRATION_DATABASE_URL` and runtime `DATABASE_URL`; LangGraph `PostgresSaver` relies on `autocommit=True` + `prepare_threshold=0`, which requires Session Mode rather than Transaction Mode `:6543`). Enforce SSL (`sslmode=require`) and size pool limits (`DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=2`, `CHECKPOINT_POOL_MIN_SIZE=1`, `CHECKPOINT_POOL_MAX_SIZE=2`) to stay within Supabase's 15-client Session Pooler cap. Live schema sits at `0010_cache_ratelimit_indexes (head)`.
2. **Backend (Render Native Python Runtime — NOT Docker):**
   - **Runtime:** Python `3.13.13` (pinned via repository root `.python-version`; also set `PYTHON_VERSION=3.13.13` in Render Dashboard so Render does not default to Python `3.14.x`, where `scipy==1.15.2` / `scikit-learn==1.6.1` lack `cp314` binary wheels)
   - **Root Directory:** repository root (`.`)
   - **Build Command:** `pip install --only-binary=:all: -r backend/requirements.txt && python scripts/index_historical_grievances.py --csv-path data/raw/mock_grievance_history.csv --ensure-ready` (prebuilt `cp313` binary wheels + pre-indexed 800-vector ChromaDB & TF-IDF+SVD store into `./data/chroma`)
   - **Start Command:** `python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT --workers 1`
   - **Health Check Path:** `/api/health/ready`
   - **Instance Sizing:** At least `1 GB` RAM (`~310–370 MB` observed local peak RSS per worker + ChromaDB/scikit-learn); keep `--workers 1`.
   - **SLA Model Artifact & ChromaDB RAG Storage:**
     - `SLA_MODEL_PATH=./data/models/sla_breach_model_v1.joblib` — Use the version-controlled `data/models/sla_breach_model_v1.joblib` artifact (`~5.6 KB`) bundled in the repository so Render Native Python resolves it immediately without relying on an ephemeral filesystem or an empty `/app/data` mount. (If `SLA_MODEL_PATH=/app/data/models/sla_breach_model_v1.joblib` is configured for Docker compatibility and that container path is absent on Render Native Python, `Settings.resolve_sla_model_path()` also safely resolves to the bundled repository artifact.)
     - `CHROMA_PERSIST_DIRECTORY=./data/chroma` and `AUTO_BUILD_LOCAL_ARTIFACTS=true` — On Render Free/Starter plans without a paid Persistent Disk, build-time indexing populates `./data/chroma` in the slug and `AUTO_BUILD_LOCAL_ARTIFACTS=true` ensures startup idempotently rebuilds `./data/chroma` from `data/raw/mock_grievance_history.csv` (~2.7s) if an ephemeral container spins up clean without it (never duplicating when already healthy). If `CHROMA_PERSIST_DIRECTORY=/app/data/chroma` is configured on Render Native Python without `/app/data` present/writable, `Settings.resolve_chroma_persist_directory()` automatically falls back to `./data/chroma`. Verify `GET /api/health/ready?strict=true` returns `rag_vector_store.status == "ready"` after deployment.
3. **Frontend (Vercel Static SPA):**
   - **Root Directory:** `frontend`
   - **Build Command:** `npm run build` (`tsc -b && vite build`)
   - **Output Directory:** `dist` (`frontend/dist`)
   - **SPA Routing:** Configured via `frontend/vercel.json` rewriting `/(.*)` to `/index.html` so React Router routes work on page refresh and direct links.

### Required Environment-Variable Checklist (Safe Placeholders Only)

**Render Backend Service:**
```ini
PYTHON_VERSION=3.13.13
APP_ENV=production
DATABASE_URL=postgresql://<user>:<password>@<supabase-session-pooler-host>:5432/postgres?sslmode=require
MIGRATION_DATABASE_URL=postgresql://<user>:<password>@<supabase-session-pooler-host>:5432/postgres?sslmode=require
DB_CONNECTION_MODE=session
DB_POOL_SIZE=3
DB_MAX_OVERFLOW=2
DB_POOL_TIMEOUT_SECONDS=15.0
DB_POOL_RECYCLE_SECONDS=300
CHECKPOINT_POOL_MIN_SIZE=1
CHECKPOINT_POOL_MAX_SIZE=2
CHECKPOINT_POOL_TIMEOUT_SECONDS=15.0
CHECKPOINT_POOL_MAX_IDLE_SECONDS=120.0

AUTH_SECRET_KEY=<generate-32+-char-random-secret>
CHECKPOINT_ENCRYPTION_KEY=<32-byte-urlsafe-base64-or-64-hex-key>
OFFICER_LOGIN_PASSWORD=<strong-password-or-pbkdf2_sha256-hash>
SUPERVISOR_LOGIN_PASSWORD=<strong-password-or-pbkdf2_sha256-hash>
HUMAN_REVIEWER_LOGIN_PASSWORD=<strong-password-or-pbkdf2_sha256-hash>
# Optional per-user map: STAFF_AUTH_CREDENTIALS_JSON={"officer_01":{"password":"...","role":"OFFICER","department_id":"D002"}}

# Replace with the exact deployed Vercel origin (no trailing slash) once Vercel URL is known
CORS_ORIGINS=https://<your-vercel-project>.vercel.app
TRUSTED_PROXY_CIDRS=<render-ingress-proxy-cidrs-if-known>
RATE_LIMIT_ENABLED=true
RATE_LIMIT_BACKEND=database
RATE_LIMIT_SENSITIVE_FAIL_CLOSED=true

CHROMA_PERSIST_DIRECTORY=./data/chroma
AUTO_BUILD_LOCAL_ARTIFACTS=true
SLA_MODEL_PATH=./data/models/sla_breach_model_v1.joblib
SLA_SWEEP_ENABLED=true
SLA_SWEEP_INTERVAL_SECONDS=300

GEMINI_API_KEY=<optional-gemini-api-key>
LANGCHAIN_TRACING_V2=false
LANGSMITH_TRACING=false
LANGSMITH_API_KEY=<optional-langsmith-api-key>

# Optional SMTP for citizen forgot-password emails (update URL once Vercel URL is known)
SMTP_HOST=<optional-smtp-host>
SMTP_PORT=587
SMTP_USERNAME=<optional-smtp-username>
SMTP_PASSWORD=<optional-smtp-password>
SMTP_FROM_EMAIL=<optional-from-address>
SMTP_USE_TLS=true
PASSWORD_RESET_BASE_URL=https://<your-vercel-project>.vercel.app/forgot-password
```

**Vercel Frontend Project (`frontend`):**
```ini
VITE_API_BASE_URL=https://<your-render-backend>.onrender.com
VITE_DEMO_PREVIEW_MODE=false
```

---

## 6. Hackathon Demo Seed & Three-Scenario Runbook

### Deterministic Safe Demo Seed / Reset
`scripts/demo_seed.py` seeds reserved synthetic IDs (`DEMO-2026-S1`, `DEMO-2026-S2`, `DEMO-2026-S3A`, `DEMO-2026-S3B`, and incident `DEMO-INC-2026-001`) using real `CategoryMaster` & `Department` records from the DB. `--reset` deletes **only** those deterministic demo records and preserves all existing grievances and historical records untouched.

```powershell
# Seed idempotently (safe to run repeatedly)
python scripts/demo_seed.py --seed

# Reset ONLY the 4 reserved DEMO-2026-* records and re-seed cleanly
python scripts/demo_seed.py --reset
```

> **Note on Mocked Services:** All portal notifications use the PostgreSQL `notifications` table tagged `[SIMULATED]` (`is_simulated=True`); no external SMS or email is sent. Voice STT uses browser microphone upload + Gemini audio/transcription or safe transcript override/fallback if `GEMINI_API_KEY` is absent.

### Scenario 1 — Normal Routine Grievance (`DEMO-2026-S1`)
1. Open `/` (**Submit Grievance**), choose English, Marathi, or Hindi, and enter or record:
   *"There is a severe water supply pipeline leakage on Station Road near Ward 4 for 2 days."*
2. Inspect AI draft stages: language detection, normalized English text, extracted fields (`broad_location_taluka`, `broad_location_locality`, `urgency`), and `CategoryMaster` suggestion (`C003 — Water Supply: Pipeline leakage`).
3. If details are missing (e.g., omit locality first), submit clarification on Step 2 and verify previously extracted fields persist.
4. Confirm draft on Step 3 → receive unique `GRV-YYYY-XXXXXX` tracking ID, navigate to `/track/<ref>` (or inspect `DEMO-2026-S1`), and show department assignment (`Water Supply Department`), RAG precedents, SLA risk prediction, and simulated notification card.

### Scenario 2 — Sensitive Harassment Complaint (`DEMO-2026-S2`)
1. Submit a sensitive complaint (e.g., harassment / threat at workplace or transit stop, `C017` `Women safety / harassment concern`).
2. Highlight security controls:
   - External Gemini LLM calls are blocked locally for sensitive/identity-hiding cases.
   - Citizen identity & exact location show `Protected (Identity Masked)` in general queues.
   - `Human Review Required` banner is triggered automatically (`HUMAN_REVIEW`), and autonomous AI resolution/closure is forbidden.
3. Open **Human Review** (`/reviews`), sign in via Staff Login as `HUMAN_REVIEWER`, inspect `DEMO-2026-S2` policy trigger codes, and record an authorized decision. Verify `CITIZEN`/`OFFICER` cannot resolve sensitive cases autonomously.

### Scenario 3 — Duplicate Complaints & Proactive SLA Escalation (`DEMO-2026-S3A`, `DEMO-2026-S3B`)
1. Submit two similar water leakage complaints from separate citizen sessions in the same locality (`Station Road`, `Mudkhed`) — or track seeded `DEMO-2026-S3A` and `DEMO-2026-S3B`.
2. Show that **both** citizens retain unique tracking IDs, separate status histories, and separate simulated notifications, while **Duplicate Cluster Card** links both to shared incident `DEMO-INC-2026-001`.
3. Open **Supervisor Console** (`/supervisor`) as `SUPERVISOR`: review department workloads, ML/fallback **SLA Risk Score** & contributing drivers, proactive pre-deadline escalation alert (`DEMO-2026-S3A` within escalation window), **Acknowledge** the alert, and optionally click **Run SLA Sweep** to prove idempotency (zero duplicate escalation alerts created).
