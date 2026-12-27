# MASTERmind AI — Complete Project Handover & Account Migration Report

- **Generated:** 2026-12-27T23:10:00+05:30
- **Purpose:** Complete technical handover for seamless continuation of MASTERmind AI development after switching AntiGravity Google accounts.
- **Audit Scope:** Direct repository, Git, Alembic/database revision, test-suite, and live HTTP production endpoint inspection (no application code, database schema, environment variables, or Git state modified by this report).

---

## 1. Project Overview

- **Project Name:** MASTERmind AI
- **Tagline:** *Every Complaint Has a Strategy. Every Voice Deserves a Resolution.*
- **Localization Context:** Civic prototype configured for **Nanded District, Maharashtra** (`16` Nanded talukas, multilingual **English (`en`)**, **Marathi (`mr`)**, and **Hindi (`hi`)** interfaces).
- **Important Disclosure:** MASTERmind AI is a civic grievance redressal **prototype** (`SYNTHETIC_DEMO` historical and department datasets, simulated notification sink); it must not be presented as an officially authorized government portal.

### Problem Statement
Conventional civic grievance portals suffer from delayed manual triage, miscategorized departments, unresolved duplicate complaints, opaque tracking, unflagged urgent/sensitive cases (e.g., harassment, corruption/bribery, minors/safety), and weak cross-department SLA monitoring.

### Project Objectives & Target Users
1. **Citizens:** Submit grievances via text or voice (Marathi, Hindi, English, or code-mixed speech), review and edit AI-extracted drafts before explicit confirmation, respond to clarification prompts, and track live status/SLA/audit history via anonymous sessions or registered accounts.
2. **Department Officers (`OFFICER`):** View department-scoped assigned grievances, advisory RAG precedents, duplicate/incident clusters, SLA breach probabilities, and update status/resolution notes.
3. **Human Reviewers (`HUMAN_REVIEWER`):** Adjudicate sensitive, identity-protected, uncertain, or policy-blocked complaints that are deterministically barred from autonomous AI closure.
4. **Department Supervisors & District Admin / Collector (`SUPERVISOR`):** Monitor district-wide workloads, analytics, department SLA escalation alerts, distributed SLA sweep triggers, incident linking, and immutable audit trails.
5. **AI Orchestration System (`AI_SYSTEM`):** Execute bounded multi-agent analysis cleanly behind deterministic backend policy gates.

### Implementation Status Summary

| Area | Status | Notes |
|---|---|---|
| Core 5-Layer Architecture & UI Portals (Citizen, Officer, Department, Human Review, Admin/Collector) | **Completed** | Implemented, wired to FastAPI APIs, localized in EN/MR/HI |
| Landing Page Milestones 1–10 (Language Switcher, Citizen Auth, Staff Auth, Registration, Forgot Password, Overview, Citizen Help, Grievance Help, Privacy/Terms/Accessibility, Live Health Indicator) | **Completed** | Public routes and modals operational |
| Database Schema & Migrations (`0001`–`0010`) | **Completed** | Live Supabase PostgreSQL 17.12 sits at `0010_cache_ratelimit_indexes (head)` |
| Scalability Hardening (Pool limits, Durable Intake Leases, Concurrency Row/Version Locks, Distributed SLA Scheduler Lease, DB Cache & Rate Limiting, Load Benchmark Harness) | **Completed (Code & Local Tests)** | Live Supabase pooler compatible; live scheduler currently disabled (`SLA_SWEEP_ENABLED=false`) on Render |
| Production Hosting Split (Vercel SPA + Render Backend + Supabase DB) | **Deployed, Partially Operational** | Live `/api/health` is `operational`; `/api/health/ready` is `ready` with `health_state: "degraded"` due to missing SLA & RAG disk artifacts on Render |
| Multilingual Voice Transcription (`POST /api/intake/voice/transcribe` + Gemini STT) | **Implemented, Live Production Debugging In Progress** | Works locally with real English `.wav` audio; Render reported `HTTP 503` with `ClientError`. Safe structured diagnostic logging (`f417169`, PR #11) is merged to `origin/main` and awaits Render log inspection |
| Real Email Delivery (`SMTP`) & SMS/WhatsApp Dispatch | **Stubbed / External Config Pending** | Password reset uses `NullPasswordResetProvider` until SMTP env vars are set; operational alerts remain a complete `[SIMULATED]` sink |
| Live ML/RAG Persistence on Render | **Pending** | Render `/api/health/ready` reports `sla_model` (`missing_artifact`) and `rag_vector_store` (`missing_chroma_directory`) as `degraded` |

---

## 2. Complete System Architecture

MASTERmind AI follows a **five-layer architecture** separating presentation, API policy/workflow control, intelligence/ML, persistent storage, and controlled side effects:

1. **Experience Layer (`frontend/`)**
   - React 19 + TypeScript SPA styled with Tailwind CSS v4 (`Dark` / `Midnight` default + `Light` toggle) and `LanguageContext` (`en`, `mr`, `hi` persisted in `localStorage` key `mastermind_lang`).
   - Five role-guarded portals enforced via `ProtectedRoute` and `PORTAL_ALLOWED_ROLES` in `frontend/src/services/apiClient.ts`.
   - Direct `fetch()` integration via `getApiBaseUrl()` (`VITE_API_BASE_URL`), `BackendStatusIndicator` polling `/api/health/ready`, and `VoiceCapturePanel` (`MediaRecorder` + audio upload + pre-analysis transcription).

2. **Backend & Workflow Layer (`backend/app/api/`, `backend/app/core/`, `backend/app/workflows/`)**
   - **FastAPI** application built in `backend/app/main.py` (`create_application`) with lifespan startup/shutdown managing `validate_production_configuration()`, `CheckpointManager`, SLA model warmup, RAG store warmup, `SlaSweepScheduler`, `LangSmithTraceManager`, and SQLAlchemy engine disposal.
   - **Middleware (`backend/app/core/middleware.py`):** `X-Request-ID` correlation, query/request timing telemetry, sanitized HTTP/validation/SQLAlchemy error handling, security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`), and `DistributedRateLimiter` (PostgreSQL `rate_limit_counters` with memory fallback; sensitive auth endpoints fail closed `503` when DB limiter fails in `RATE_LIMIT_SENSITIVE_FAIL_CLOSED=true` mode).
   - **CORS:** Configured in `backend/app/main.py` via `CORSMiddleware` reading `CORS_ORIGINS`.
   - **LangGraph Orchestration (`backend/app/workflows/intake_graph.py`):** Compiled graph cached thread-safely per checkpointer, wrapped in `FencedCheckpointer` (`backend/app/workflows/fenced_checkpointer.py`) to reject stale worker writes after lease takeover.
   - **Concurrency & Durable Leases (`intake_session_service.py`, `concurrency_service.py`):**
     - `IntakeSession` uses durable DB leases (`lease_token`, `lease_expires_at`, `CONFIRMING` / `CLARIFYING` state locks, heartbeat renewal).
     - `Grievance` and `HumanReview` use optimistic `version` columns + PostgreSQL `SELECT ... FOR UPDATE` row locking / advisory locks.

3. **Intelligence Layer (`backend/app/agents/`, `backend/app/services/`)**
   - **Google Gemini SDK (`google-genai`):** Used by `GeminiStructuredClient` (`llm_client.py`) for structured JSON extraction, language normalization, classification, clarification generation/merging, and multimodal audio speech-to-text (`transcribe_audio`).
   - **Local RAG (`rag_service.py`):** 100% offline scikit-learn `TfidfVectorizer` (`FeatureUnion`) + `TruncatedSVD` (192 dims) + `Normalizer` pipeline (`tfidf_rag_pipeline.joblib`) querying local persistent ChromaDB collection `historical_grievances_v1` (`800` indexed synthetic records locally).
   - **Duplicate Detection (`duplicate_service.py`):** Multi-signal weighted scoring across TF-IDF semantic similarity + token Jaccard overlap, Nanded taluka/locality matching (masked/protected excluded), and temporal proximity.
   - **SLA Risk Prediction (`sla_service.py`):** Leakage-free Scikit-learn Logistic Regression pipeline (`sla_breach_model_v1.joblib`) with rule-based `deterministic-sla-fallback-v1` fallback when the artifact is absent or invalid.

4. **Data & Knowledge Layer (`backend/app/db/`, `backend/alembic/`, `data/`)**
   - Primary relational store: **Supabase Managed PostgreSQL 17.12** via **SQLAlchemy 2.0** + `psycopg` v3 (SQLite fallback locally in `APP_ENV=development` only; forbidden when `APP_ENV=production`).
   - LangGraph persistence: Dedicated `psycopg_pool.ConnectionPool` driving `PostgresSaver` with **AES-256-GCM** application-level payload encryption (`AesGcmCheckpointCipher` in `checkpointer.py`) and strict `JsonPlusSerializer(pickle_fallback=False)`.

5. **Action & Integration Layer (`audit_service.py`, `notification_service.py`, `email_delivery_service.py`, `langsmith_service.py`)**
   - **RBAC:** `CITIZEN`, `OFFICER`, `SUPERVISOR`, `HUMAN_REVIEWER`, `AI_SYSTEM` via HS256 JWTs (`backend/app/core/security.py`). Production blocks the dev convenience endpoint `POST /api/auth/token`.
   - **Audit Logging:** Immutable `audit_events` rows recording actor, agent/model version, action, entity, policy rule, and redacted reasoning summaries.
   - **SLA Monitoring & Escalation:** `SlaSweepScheduler` executes periodic SLA warning/escalation checks using `SchedulerLease` distributed leader election and fencing tokens.
   - **Notifications:** Persisted into `notifications` tagged `[SIMULATED | ...]` (`is_simulated=True`) with PII redaction; no external SMS/WhatsApp/webhook calls.
   - **Password Reset Email:** `SmtpPasswordResetProvider` if `SMTP_HOST` + `SMTP_FROM_EMAIL` are set; otherwise `NullPasswordResetProvider` (`delivery_status="pending_external_provider"`).
   - **Voice Transcription Flow:** Browser `MediaRecorder` / audio `<input type="file">` -> client validates format & `<=10 MB` -> `POST /api/intake/voice/transcribe` (CITIZEN JWT, rate-limited `"voice"` bucket, worker thread via `run_in_threadpool`) -> `GeminiStructuredClient.transcribe_audio()` -> editable transcript returned to citizen BEFORE analysis -> `POST /api/intake/voice` runs LangGraph intake -> mandatory citizen confirmation creates `Grievance`.

---

## 3. Technology Stack (Verified Versions)

### Frontend (`frontend/package.json`)
- **React:** `^19.0.0` (`react`, `react-dom`)
- **TypeScript:** `~5.7.2`
- **Routing:** `react-router-dom` `^7.2.0`
- **Build Tool:** Vite (`@vitejs/plugin-react` `^4.3.4`; local build used Vite `v7.3.8`)
- **Styling:** Tailwind CSS `^4.0.9` + `@tailwindcss/vite` `^4.0.9`
- **Icons:** `lucide-react` `^0.475.0`
- **Frontend Testing:** Vitest `^3.0.7`, `@testing-library/react` `^16.2.0`, `@testing-library/jest-dom` `^6.6.3`, `jsdom` `^26.0.0`
- **Local Toolchain Observed:** Node `v25.9.0`, npm `11.19.1`

### Backend (`backend/requirements.txt` & Local Environment Python `3.13.13`)
- **Web Framework / ASGI:** `fastapi==0.135.3` (`>=0.115.0`), `uvicorn==0.44.0` (`>=0.32.0`), `python-multipart==0.0.34` (`>=0.0.20`)
- **Validation / Config:** `pydantic==2.14.4` (`>=2.10.0`), `pydantic-settings==2.16.4` (`>=2.7.0`), `python-dotenv==1.2.4` (`>=1.0.1`)
- **Database / Migrations:** `sqlalchemy==2.0.59` (`>=2.0.36,<2.1.0`), `alembic==1.20.1` (`>=1.14.0`), `psycopg==3.3.9` (`psycopg[binary]>=3.2.0`), `psycopg-pool==3.3.4` (`>=3.3.0`), Supabase Managed PostgreSQL `17.12`
- **Agent Orchestration & LLM:** `langgraph==1.3.0` (`>=1.3.0,<1.4.0`), `langgraph-checkpoint==4.3.2`, `langgraph-checkpoint-postgres==3.2.1`, `langchain-core==1.9.2`, `google-genai==3.8.0` (`>=3.8.0,<4.0.0`), `langsmith==0.16.10`, `ormsgpack==1.12.2` (pinned `==1.12.2` due to Windows App Control DLL block on `1.13.1`)
- **ML / Vector Store:** `scikit-learn==1.6.1`, `scipy==1.15.2`, `joblib==1.6.0` (`>=1.4.2,<2.0.0`), `chromadb==1.5.9` (`>=1.5.0,<2.0.0`)
- **Auth & Encryption:** `cryptography==51.0.1` (`AESGCM`), stdlib `hmac`/`hashlib`/`pbkdf2_hmac`/`scrypt`
- **Testing & HTTP:** `pytest==9.2.0`, `httpx==0.28.1`
- **Deployment Platforms:** **Vercel** (Static React SPA), **Render** (Native Python `3.13.13` Web Service), **Supabase** (PostgreSQL 17.12), optional **Docker** (`python:3.13-slim`, `node:22-alpine`, `nginx:1.27-alpine`, `postgres:16-alpine`)

---

## 4. Complete Project Directory Structure

### Top-Level Layout
```text
MASTERmind AI/
├── .dockerignore
├── .env                    (local secrets — gitignored, NEVER commit)
├── .env.example            (safe template of all env variables)
├── .gitignore
├── .python-version         (contains exact: 3.13.13)
├── README.md
├── docker-compose.yml
├── backend/
├── benchmarks/
├── data/
├── docs/
├── frontend/
├── scripts/
└── tests/
```

### Important Backend Directories & Modules (`backend/`)
- `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/versions/` (`0001`–`0010`): Alembic configuration and all 10 schema migrations.
- `backend/app/main.py`: FastAPI `create_application` factory, lifespan startup/shutdown, `CORSMiddleware`, router registration.
- `backend/app/core/`:
  - `config.py`: `Settings` (Pydantic Settings loading `.env`), `PROJECT_ROOT`-relative SLA/Chroma path resolvers, PostgreSQL URL normalization + SSL enforcement (`supabase.co`/`supabase.com`), production configuration validator.
  - `security.py`: HS256 JWT issuance/verification, PBKDF2-SHA256 / scrypt password hashing, 5-role RBAC dependencies (`require_roles`, `get_current_actor`), staff credential lookup (`OFFICER_LOGIN_PASSWORD`, `SUPERVISOR_LOGIN_PASSWORD`, `HUMAN_REVIEWER_LOGIN_PASSWORD`, `STAFF_AUTH_CREDENTIALS_JSON`).
  - `middleware.py`: `X-Request-ID`, SQL/request latency telemetry, sanitized error handlers, distributed/in-memory rate limiting.
- `backend/app/db/`:
  - `base.py`, `session.py`: SQLAlchemy `Base`, `build_engine`, retry helper, Session vs Transaction mode prepared-statement config.
  - `models.py`: 19 ORM models (`Department` through `CacheVersion`).
  - `checkpointer.py`: `CheckpointManager`, `AesGcmCheckpointCipher`, `PostgresSaver` / `InMemorySaver`.
- `backend/app/agents/`:
  - `intake_state.py`: `IntakeState` TypedDict & PII masking (`mask_pii_text`).
  - `language_agent.py`: EN/MR/HI language understanding, code-mixing detection, normalization, sensitivity keyword screening, PII scrubbing before external LLM.
  - `extraction_agent.py`: Structured complaint extraction (issue, taluka/locality, urgency, dates, evidence, missing fields).
  - `clarification_agent.py`: Targeted follow-up question generation & multi-turn response merging.
  - `classification_agent.py`: Official `CategoryMaster` (`C001`–`C030`) matching & uncertainty detection.
  - `policy_agent.py`: Deterministic backend safety & human-review routing gates.
- `backend/app/workflows/`:
  - `intake_graph.py`: 9-node LangGraph StateGraph with `interrupt()` confirmation gate.
  - `fenced_checkpointer.py`: Ensures stale worker leases cannot overwrite newer checkpoints.
- `backend/app/schemas/`: `api_models.py`, `data_models.py`, `intake_models.py`.
- `backend/app/api/`:
  - `routes.py`: Health/readiness, auth/registration/password-reset, master data, grievances CRUD/status/assign, incidents, human reviews, audit logs, SLA dashboard/sweep, RAG precedents, notifications (`30` `@router` endpoints).
  - `intake_routes.py`: Citizen intake workflow (`/api/intake/text`, `/voice/transcribe`, `/voice`, `/sessions`, `/sessions/{request_id}`, `/{request_id}/clarify`, `/{request_id}/confirm`).
- `backend/app/services/`:
  - `llm_client.py`: Cached `genai.Client` wrapper, `generate_structured`, `transcribe_audio`, `classify_gemini_error`, AI telemetry.
  - `grievance_service.py`: Grievance creation, state machine transitions, assignments, department RBAC checks, incident linking, optimistic locking.
  - `intake_session_service.py`: Intake session ownership, durable lease acquisition/heartbeat/recovery.
  - `concurrency_service.py`: PostgreSQL advisory/row locks, SQLite lock emulation, savepoint/version helpers.
  - `policy_service.py`, `audit_service.py`, `rag_service.py`, `duplicate_service.py`, `sla_service.py`, `scheduler_lease_service.py`, `cache_service.py`, `rate_limit_service.py`, `notification_service.py`, `email_delivery_service.py`, `langsmith_service.py`.

### Important Frontend Directories & Files (`frontend/`)
- `frontend/src/App.tsx`: `AppRoutes` covering public routes (`/`, `/register`, `/forgot-password`, `/help`, `/faq`, `/citizen-assistance`, `/grievance-help`, `/privacy-policy`, `/terms-of-use`, `/accessibility`) and the 5 portals (`/citizen/*`, `/officer/*`, `/department/*`, `/human-review/*`, `/admin/*`, plus aliases `/track/*`, `/reviewer`, `/supervisor`).
- `frontend/src/context/`: `LanguageContext.tsx` (`en`/`mr`/`hi`), `ThemeContext.tsx`.
- `frontend/src/services/`: `apiClient.ts` (JWT session storage, `getApiBaseUrl`, `isDemoPreviewEnabled`, `apiRequest`), `grievanceService.ts`, `healthService.ts`, `demoPreviewData.ts`.
- `frontend/src/components/`: `BackendStatusIndicator.tsx`, `ProtectedRoute.tsx`, `StaffLoginModal.tsx`, `VoiceCapturePanel.tsx`, `PortalInfoModal.tsx`, `LandingGovFooter.tsx`, `DashboardLayout.tsx`, `ExplainabilityWidgets.tsx`, `SlaRiskCard.tsx`, `AuditTrailTimeline.tsx`, UI primitives under `components/ui/`.
- `frontend/src/pages/`: Public landing/help/auth pages (`pages/public/`), `CitizenIntakePage.tsx`, `CitizenTrackingPage.tsx`, role portal pages (`pages/citizen/`, `pages/officer/`, `pages/department/`, `pages/human-review/`, `pages/admin/`).
- `frontend/src/i18n/`: `en.ts`, `mr.ts`, `hi.ts` + dedicated `citizenHelp*`, `grievanceHelp*`, `legalInfo*` dictionaries.
- `frontend/vercel.json`, `frontend/Dockerfile`, `frontend/nginx.conf`, `frontend/vite.config.ts`, `frontend/vitest.config.ts`.

### Data, Scripts, Docs, Benchmarks & Tests
- `data/raw/`: `department_directory.csv` (`20` rows), `grievance_category_master.csv` (`30` rows), `mock_grievance_history.csv` (`800` rows).
- `data/chroma/`: `chroma.sqlite3` + `tfidf_rag_pipeline.joblib` + HNSW index segment (`800` indexed synthetic vectors locally; gitignored/not committed for Render remote builds).
- `data/models/sla_breach_model_v1.joblib`: Trained Scikit-learn Logistic Regression SLA model.
- `scripts/`: `import_data.py`, `migrate_to_postgres.py`, `index_historical_grievances.py`, `train_sla_model.py`, `demo_seed.py`, `run_load_benchmark.py`.
- `docs/`: `DATA_DICTIONARY.md`, `DEMO_AND_DEPLOYMENT.md`, and this report `MASTERmind_AI_COMPLETE_HANDOVER_REPORT.md`.
- `benchmarks/`: Phase 7 load benchmark harness & reports (`benchmarks/results/phase7_summary.md`).
- `tests/`: `37` pytest test modules (`tests/test_layer1_data.py` through `tests/test_voice_transcription.py`).

---

## 5. Database & Migration Status

### Database Architecture & Models (`backend/app/db/models.py`)
19 ORM tables across application, auth, intake, and scalability subsystems:
- **Master & Historical:** `Department` (`departments`), `CategoryMaster` (`categories`), `HistoricalGrievance` (`historical_grievances`)
- **Core Grievance Workflow:** `Incident` (`incidents`), `Grievance` (`grievances`, includes `version` column + `public_reference`), `StatusHistory` (`status_history`), `CaseLink` (`case_links`), `PrecedentLink` (`precedent_links`), `SlaPrediction` (`sla_predictions`), `Escalation` (`escalations`), `HumanReview` (`human_reviews`, includes `version` column), `Notification` (`notifications`), `AuditEvent` (`audit_events`)
- **Intake & Citizen Auth:** `IntakeSession` (`intake_sessions`, includes `lease_token` & `lease_expires_at`), `CitizenAccount` (`citizen_accounts`), `CitizenPasswordResetToken` (`citizen_password_reset_tokens`)
- **Distributed Infrastructure:** `SchedulerLease` (`scheduler_leases`), `RateLimitCounter` (`rate_limit_counters`), `CacheVersion` (`cache_versions`)
- **LangGraph Checkpointer Tables (managed by `PostgresSaver.setup()` / `0002`):** `checkpoint_migrations`, `checkpoints`, `checkpoint_blobs`, `checkpoint_writes`.

### Alembic Revision Chain (Live Supabase Confirmed at Head)
Live check (`python -m alembic -c backend/alembic.ini current`) confirmed **`0010_cache_ratelimit_indexes (head)`**; **0 pending migrations**.

| # | Migration File | Revision ID | Down Revision | Purpose |
|---|---|---|---|---|
| 1 | `0001_initial_schema.py` | `0001_initial_schema` | `None` | Core 13 domain tables |
| 2 | `0002_intake_checkpoints.py` | `0002_intake_checkpoints` | `0001_initial_schema` | `intake_sessions` + LangGraph checkpoint tables |
| 3 | `0003_production_indexes.py` | `0003_production_indexes` | `0002_intake_checkpoints` | Composite query indexes |
| 4 | `0004_citizen_accounts.py` | `0004_citizen_accounts` | `0003_production_indexes` | `citizen_accounts` table |
| 5 | `0005_citizen_registration_fields.py` | `0005_citizen_registration_fields` | `0004_citizen_accounts` | Mobile number, consent, verification fields |
| 6 | `0006_citizen_password_reset_tokens.py` | `0006_citizen_reset_tokens` | `0005_citizen_registration_fields` | Hashed single-use password reset tokens |
| 7 | `0007_intake_session_leases.py` | `0007_intake_session_leases` | `0006_citizen_reset_tokens` | Durable `IntakeSession` lease fencing columns |
| 8 | `0008_grievance_review_concurrency.py` | `0008_concurrency_versioning` | `0007_intake_session_leases` | Optimistic `version` columns on `grievances` & `human_reviews` (shortened `<=32` chars for `alembic_version.version_num` `VARCHAR(32)`) |
| 9 | `0009_distributed_sla_scheduler.py` | `0009_distributed_sla_scheduler` | `0008_concurrency_versioning` | `scheduler_leases` distributed leader lock table |
| 10 | `0010_caching_rate_limiting_indexes.py` | `0010_cache_ratelimit_indexes` | `0009_distributed_sla_scheduler` | `rate_limit_counters`, `cache_versions`, composite indexes (shortened `<=32` chars) |

### Connection Pooling, Concurrency & Scheduler Leases
- **SQLAlchemy Runtime Pool (`session.py`, `config.py`):** `pool_size=3`, `max_overflow=2`, `pool_timeout=15.0`, `pool_recycle=300`, `pool_pre_ping=True`. Disables prepared statements (`prepare_threshold=None`) automatically if PgBouncer Transaction Mode (`:6543`) is detected, while runtime defaults to Supabase **Session Pooler (`:5432`)** because LangGraph `PostgresSaver` uses `autocommit=True, prepare_threshold=0`.
- **LangGraph Checkpoint Pool (`checkpointer.py`):** `min_size=1`, `max_size=2`, `timeout=15.0`, `max_idle=120.0`, `autocommit=True`, `prepare_threshold=0`, `row_factory=dict_row`.
- **Max Client Budget:** Per worker process caps at `3 + 2 (SQLAlchemy) + 2 (Checkpointer) = 7` connections (keeping safely under Supabase Session Pooler's 15-client ceiling with `--workers 1`).
- **Scheduler Lease (`scheduler_lease_service.py`):** Atomic SQL `INSERT ... ON CONFLICT DO UPDATE` with fencing tokens, `lease_ttl=90s`, `renew_interval=25s`, standby tracking when another worker leads, and environment-aware `schema_pending` handling.

---

## 6. AI & Agentic Implementation

### Implemented Agents & LangGraph Workflow (`intake_graph.py`)
1. `language_understanding_node` (`language_agent.py`): Detects primary language (`en`/`mr`/`hi`), `is_code_mixed`, normalizes to English (`normalised_text`), runs sensitivity/identity-hiding keyword screening, and masks PII before any Gemini call. Falls back deterministically if Gemini is blocked/unavailable.
2. `information_extraction_node` (`extraction_agent.py`): Extracts description, broad taluka/locality (`NANDED_TALUKAS`), incident date/time, urgency (`low`/`medium`/`high`), department hint, missing fields, and evidence. Deterministic rule extraction backup if Gemini is blocked/fails.
3. `clarification_node` (`clarification_agent.py`): Evaluates completeness; generates EN/MR/HI clarification questions and merges citizen clarification replies cleanly on resume.
4. `category_classification_node` (`classification_agent.py`): Matches against official `CategoryMaster` (`C001`–`C030`), scores alternatives, flags `classification_uncertain` below threshold (`0.75`). Sensitive cases stay deterministic (`Gemini` bypassed).
5. `policy_validation_node` (`policy_agent.py`): Deterministic gate checking sensitive categories (`C010, C017, C018, C026, C030`), privacy/harassment/threat flags, category uncertainty, or conflicting signals -> routes `HUMAN_REVIEW` and enforces `auto_close_blocked=True`.
6. `_confirmation_gate_node`: Calls LangGraph `interrupt(...)`, pausing execution until the citizen submits `/clarify` (`reclassify` loop) or `/confirm` (`confirmed=True`). Only on explicit confirmation does `create_confirmed_grievance()` persist a `Grievance`.
7. Post-confirmation Intelligence Nodes (`rag_precedent`, `duplicate_detection`, `sla_prediction`):
   - **RAG & Case Memory:** `rag_service.py` retrieves top advisory matches from ChromaDB `historical_grievances_v1` (masking sensitive metadata and filtering from citizen exposure) and writes `PrecedentLink` rows.
   - **Duplicate Detection:** `duplicate_service.py` computes semantic + location + time similarity against recent grievances and proposes `duplicate_candidates` (staff links manually via `/api/incidents/link`).
   - **SLA Prediction & Explainability:** `sla_service.py` computes `breach_probability` + `risk_band` (`LOW`/`MEDIUM`/`HIGH`/`CRITICAL`) + contributing factors and stores `SlaPrediction`.
- **LangSmith Tracing:** `LangSmithTraceManager` redacts PII/secrets and forcibly disables external tracing (`tracing_context(enabled=False)`) whenever `sensitive=True` or `identity_hiding=True`.

### Implemented vs Missing/Pending in Cloud
- **Implemented & Verified Locally:** All 5 intake agents, LangGraph PostgreSQL encrypted checkpoints, RAG retrieval (`800` vectors), SLA ML inference (`sla_breach_model_v1.joblib`), duplicate detection, explainability widgets.
- **Degraded on Render Currently:** `sla_model` (`missing_artifact`) and `rag_vector_store` (`missing_chroma_directory`) because `data/models` / `data/chroma` must exist at `SLA_MODEL_PATH` / `CHROMA_PERSIST_DIRECTORY` on Render's disk (or be built via `AUTO_BUILD_LOCAL_ARTIFACTS=true` / one-off commands).
- **Planned / Out of Prototype Scope:** Real external SMS/WhatsApp alerts, automated attachment object storage (`FileUpload` UI exists without binary backend storage; disclosed honestly on Legal pages), external SMTP active credentials.

---

## 7. Voice Transcription — Current Status

### Architecture Implemented (`feature/voice-transcription`, PR #10 & PR #11)
1. **Backend Endpoint (`POST /api/intake/voice/transcribe`):**
   - Protected by `require_roles("CITIZEN")` and governed by the `"voice"` bucket in `rate_limit_service.py` (`20 req / 60s`).
   - Supports **Marathi (`mr` -> `mr-IN`)**, **Hindi (`hi` -> `hi-IN`)**, **English (`en` -> `en-IN`)**, and code-mixed civic speech via `GeminiStructuredClient.transcribe_audio()`.
   - Accepts `audio/webm`, `video/webm` (normalized -> `audio/webm`), `audio/wav`/`x-wav`/`wave`, `audio/mpeg`/`mp3`/`x-mpeg`, `audio/ogg`, `audio/mp4`/`m4a`/`x-m4a`/`mp4a-latm`, `audio/aac`, `audio/flac` (plus filename-extension fallback when browser sends `application/octet-stream`), rejecting non-audio files (`415`), empty audio (`400`), and >`10 MB` (`VOICE_MAX_AUDIO_BYTES`, `413`). Scrubs `raw_bytes` in `finally:`.
   - Blocks external upload (`503`) if `sensitive_hint=true` or `allow_external_transcription=false`.
   - Returns `VoiceTranscriptionResponse`: `{ transcript, detected_language, language_bcp47, confidence, provider }`.
2. **Gemini Configuration & Fixes Applied:**
   - Fixed `GeminiTranscriptionSchema` in `llm_client.py` from `ConfigDict(extra="forbid")` to `ConfigDict(extra="ignore")` (previously, `extra="forbid"` emitted `additional_properties` in `generation_config.response_schema`, causing Gemini `400 INVALID_ARGUMENT`).
   - Added `http_options=types.HttpOptions(timeout=audio_timeout_ms)` giving a 30s timeout floor for audio STT when `GEMINI_TIMEOUT_SECONDS >= 10.0`.
   - Distinguished `GeminiRateLimitError` (`429`), `GeminiTimeoutError` (`504`), and `GeminiUnavailableError`/`GeminiInvocationError`/`GeminiMalformedResponseError` (`503`).
3. **Frontend Workflow (`VoiceCapturePanel.tsx`, `CitizenIntakePage.tsx`, `grievanceService.ts`):**
   - Records via `MediaRecorder` preserving `recorder.mimeType` or uploads audio files with client-side MIME + `<=10 MB` validation.
   - Distinguishes mic permission denial (`NotAllowedError`), missing microphone (`NotFoundError`), and unsupported browsers.
   - Automatically calls `transcribeVoiceAudio()` (`40_000ms` timeout) on capture/upload, displays loading state, populates **Editable Speech Transcript** *before* grievance analysis with detected language (`mr-IN`/`hi-IN`/`en-IN`), supports **"Retry Transcription"**, keeps **"Simulate Voice Transcription (Preview)"** strictly separate, and never silently substitutes preview text for real audio failures.
4. **Git & PR Status:**
   - Branch `feature/voice-transcription` commits:
     - `f62f3a4` (`feat(voice): enable Gemini audio transcription and editable voice intake`) — merged into `origin/main` via **PR #10 (`3e6dd59`)**.
     - `f417169` (`fix(voice): add safe Gemini error diagnostics`) — merged into `origin/main` via **PR #11 (`c6692e4`)**.
5. **Current Production Issue & Diagnostic Logging:**
   - Prior to PR #11, production Render logs emitted `Gemini audio STT call failed (ClientError); fallback required.` and `POST /api/intake/voice/transcribe` returned `HTTP 503` (hidden provider cause).
   - **PR #11 (`c6692e4`)** added `_sanitize_provider_message()`, `_extract_provider_details()`, and `classify_gemini_error()` in `llm_client.py` to log structured, secret-redacted fields: `category` (`authentication`, `permission`, `quota`, `invalid_model`, `invalid_request`, `other_client_error`), `http_status`, `provider_code`, `model`, and sanitized `provider_message`.
   - **Note:** As of this report, PR #11 (`c6692e4`) is merged on GitHub `origin/main`; once Render auto-deploys `c6692e4` and a live transcription attempt runs, inspect Render logs for the exact `category`, `http_status`, `provider_code`, `model`, and `message`. **Do NOT assume the production `ClientError` is resolved until verified live.**

### Next Debugging Steps After Diagnostic Deploy
1. Trigger one audio upload/recording on `https://mastermind-ai-rho.vercel.app/citizen/register-grievance` (Voice Input tab).
2. Read the `Gemini audio STT call failed (ClientError); category=... http_status=... provider_code=... model=... message=...` line in Render logs.
3. Apply the targeted fix matching `category`:
   - `authentication` (`400 API_KEY_INVALID` / `401`): fix/replace `GEMINI_API_KEY` on Render (ensure no whitespace/quotes).
   - `permission` (`403 PERMISSION_DENIED`): enable Generative Language API / unrestrict or rotate key if revoked/leaked.
   - `invalid_model` (`404 NOT_FOUND`): set `GEMINI_MODEL=gemini-2.5-flash` on Render.
   - `invalid_request` (`400 INVALID_ARGUMENT`): inspect sanitized `provider_message` for codec/MIME/payload constraint.

---

## 8. GitHub & Version Control

- **Repository URL:** `https://github.com/AnushkaBansode/mastermind-ai.git`
- **Current Local Checkout Branch:** `feature/voice-transcription` (`HEAD` = `f4171690b3a70d17b8281eff7c7305134dbcb783`)
- **Working Tree Status:** Clean (`git status --short --untracked-files=all` returns empty)
- **`origin/main`:** `c6692e4` (`Merge pull request #11 from AnushkaBansode/feature/voice-transcription`) — **contains latest code including PR #10 and PR #11**
- **Local `main`:** Stale at `8dcf62d` (`feat: complete MASTERmind AI hackathon implementation`); needs fast-forward pull from `origin/main` before working on `main` locally.
- **`origin/develop`:** `5f2488e` (`Merge pull request #6 from AnushkaBansode/feature/anushka-core` — behind `origin/main` PRs #7, #9, #10, #11).
- **Other Branches Observed:**
  - Local + Remote: `feature/anushka-core` (`7dee1d8`), `feature/render-python313-fix` (`8b6c5d0`, merged via PR #9)
  - Remote Only: `feature/karuna-frontend`, `feature/pragati-analytics`, `feature/pragati-qa` (`8dcf62d`), `feature/yash-duplicate-detection`
- **Recent Merged PRs Confirmed in Git Log on `origin/main`:**
  - **PR #11** (`c6692e4`): from `feature/voice-transcription` (`f417169`)
  - **PR #10** (`3e6dd59`): from `feature/voice-transcription` (`f62f3a4`)
  - **PR #9** (`817b1e8`): from `feature/render-python313-fix` (`8b6c5d0`)
  - **PR #7** (`bcd5eb2`): from `develop` (`5f2488e`)
  - **PR #5** (`c739f72`): from `develop` (`4da745f`)
- **Unmerged PRs:** GitHub PR list could not be queried via `gh` CLI (not installed locally), so open PRs on GitHub UI (e.g., older teammate PRs if any remain open) could not be directly verified. Note `origin/develop` (`5f2488e`) is behind `origin/main`.

---

## 9. Deployment Configuration (Zero Secrets Included)

### Vercel (Frontend Static SPA)
- **Production URL:** `https://mastermind-ai-rho.vercel.app` (Live check verified bundle `/assets/index-LksYUrxY.js` serving `200 OK`; older alias/project `https://mastermind-ai-project.vercel.app` also returns `200 OK`).
- **Root Directory:** `frontend` (per `docs/DEMO_AND_DEPLOYMENT.md`; Vercel dashboard internal project ID/name/auto-deploy link could not be verified directly without Vercel CLI auth).
- **Build Command / Output:** `npm run build` (`tsc -b && vite build`) -> `dist`
- **SPA Routing:** Configured in `frontend/vercel.json` (`/(.*)` -> `/index.html`).
- **Confirmed Baked Env Vars in Live Bundle (`/assets/index-LksYUrxY.js`):**
  - `VITE_API_BASE_URL` (`https://mastermind-ai-backend-prod.onrender.com`)
  - `VITE_DEMO_PREVIEW_MODE` (`false`, verified `isDemoPreviewEnabled()` compiled to `return!1`)

### Render (Backend Native Python Runtime)
- **Backend Service URL:** `https://mastermind-ai-backend-prod.onrender.com`
- **Runtime Version:** Python `3.13.13` (pinned in repository `.python-version` and `PYTHON_VERSION=3.13.13` checklist)
- **Build Command (Documented):** `pip install --only-binary=:all: -r backend/requirements.txt`
- **Start Command (Documented):** `python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT --workers 1`
- **Live Health Probes Observed (`2026-12-27T17:37:36Z` UTC):**
  - `GET /api/health` -> `HTTP 200` (`{"status":"ok","health_state":"operational","database_dialect":"postgresql","postgres_configured":true,"auth_mode":"production"}`)
  - `GET /api/health/ready` -> `HTTP 200` (`status: "ready"`, `health_state: "degraded"`, `degraded_components: ["sla_model", "rag_vector_store"]`, `auth_mode: "production"`, `database: ready`, `master_data: 30 categories / 20 departments`, `checkpointer: ready (persistent_postgres: true)`, `ai_services: ready (gemini_configured: true)`, `sla_scheduler: disabled`)
  - `OPTIONS /api/health/ready` with `Origin: https://mastermind-ai-rho.vercel.app` -> `HTTP 200 OK` (`access-control-allow-origin: https://mastermind-ai-rho.vercel.app`)
- **Render Dashboard Items Not Directly Inspectable Locally:** Render service name/ID, plan tier (Free vs Starter + Persistent Disk), exact latest deployed commit hash on Render (though `/api/intake/voice/transcribe` behavior indicates `f62f3a4` or `c6692e4` is deployed/deploying), and exact Render Dashboard env var list beyond what `/api/health/ready` & `CORS` expose (`APP_ENV=production`, `DATABASE_URL` PostgreSQL, `CHECKPOINT_ENCRYPTION_KEY`, `AUTH_SECRET_KEY`, `GEMINI_API_KEY`, `CORS_ORIGINS`, `SLA_SWEEP_ENABLED=false`).

### Supabase (Managed PostgreSQL)
- **Version & Host:** PostgreSQL `17.12` on `aws-1-ap-south-1.pooler.supabase.com` (Mumbai `ap-south-1`)
- **Connection Strategy:** Session Pooler port `:5432` (`postgresql+psycopg://...`, `sslmode=require`), conservative pools (`DB_POOL_SIZE=3`, `DB_MAX_OVERFLOW=2`, `CHECKPOINT_POOL_MIN_SIZE=1`, `CHECKPOINT_POOL_MAX_SIZE=2`)
- **Migration Revision:** `0010_cache_ratelimit_indexes (head)` (directly verified via `alembic current`)

---

## 10. Environment Variables & Secrets Checklist (Names Only — Zero Secret Values)

### Backend Environment Variables (`backend/app/core/config.py`, `.env.example`, `.env`)

| Variable Name | Scope | Purpose | Required in Prod | Currently Configured In | Recreate on Account Switch? |
|---|---|---|---|---|---|
| `PYTHON_VERSION` | Render Runtime | Pin Python `3.13.13` | Recommended | Render Dashboard + `.python-version` | No (if keeping Render acct); Yes if new Render acct |
| `APP_ENV` | Backend | `development` or `production` (enforces Postgres, disables `/api/auth/token`) | **Yes** | Render (`production`); local defaults `development` | Set in Render |
| `DATABASE_URL` | Backend | Runtime PostgreSQL Session Pooler URI (`:5432`) | **Yes** | Local `.env`, Render | **Preserve/Transfer** Supabase creds |
| `MIGRATION_DATABASE_URL` | Backend / CLI | Dedicated Session/Direct URI for Alembic DDL | Recommended | `.env.example` (falls back to `DATABASE_URL`) | Preserve Supabase creds |
| `DB_CONNECTION_MODE` | Backend | `session` / `transaction` / `direct` | Optional (`session`) | Default in `config.py` | No |
| `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT_SECONDS`, `DB_POOL_RECYCLE_SECONDS` | Backend | SQLAlchemy pool sizing (`3`, `2`, `15.0`, `300`) | Recommended | Defaults in `config.py` | No |
| `DB_MIGRATION_POOL_SIZE`, `DB_MIGRATION_MAX_OVERFLOW` | Backend / CLI | Alembic pool (`1`, `1`) | Optional | Defaults in `config.py` | No |
| `CHECKPOINT_POOL_MIN_SIZE`, `CHECKPOINT_POOL_MAX_SIZE`, `CHECKPOINT_POOL_TIMEOUT_SECONDS`, `CHECKPOINT_POOL_MAX_IDLE_SECONDS` | Backend | LangGraph `PostgresSaver` pool (`1`, `2`, `15.0`, `120.0`) | Recommended | Defaults in `config.py` | No |
| `AUTH_SECRET_KEY` | Backend | HMAC-SHA256 JWT signing secret (`>=32` chars) | **Yes** | Render (dev uses ephemeral fallback locally) | Keep stable if preserving sessions |
| `CHECKPOINT_ENCRYPTION_KEY` | Backend | 32-byte AES-256-GCM key (`urlsafe-base64` or `64-hex`) for checkpoints | **Yes** | Local `.env`, Render | **CRITICAL:** Keep exact key or existing DB checkpoints become unreadable |
| `OFFICER_LOGIN_PASSWORD`, `SUPERVISOR_LOGIN_PASSWORD`, `HUMAN_REVIEWER_LOGIN_PASSWORD` | Backend | Staff login secrets or PBKDF2/scrypt hashes | **Yes** (or JSON map) | Render | Preserve or rotate on new Render |
| `STAFF_AUTH_CREDENTIALS_JSON` | Backend | Optional per-user credential JSON map | Optional | `.env.example` | Optional |
| `CORS_ORIGINS` | Backend | Allowed frontend origins (`https://mastermind-ai-rho.vercel.app`) | **Yes** | Render (observed active) | Re-verify after Vercel deploy |
| `TRUSTED_PROXY_CIDRS` | Backend | Reverse-proxy CIDRs for `X-Forwarded-For` | Optional | `.env.example` | Optional |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_BACKEND`, `RATE_LIMIT_SENSITIVE_FAIL_CLOSED` | Backend | `true`, `database`, `true` | Optional (defaults set) | Defaults in `config.py` | No |
| `AUTH_RATE_LIMIT_*`, `AUTH_LOGIN_*`, `AUTH_REGISTER_*`, `AUTH_RESET_*`, `INTAKE_*`, `VOICE_*`, `AI_ENDPOINT_*`, `PUBLIC_API_*` | Backend | Rate-limit windows and caps (`VOICE_RATE_LIMIT_REQUESTS=20`, `VOICE_MAX_AUDIO_BYTES=10485760`) | Optional (defaults set) | Defaults in `config.py` | No |
| `GEMINI_API_KEY` | Backend | Google Gemini API key for agents & audio STT | **Yes** for AI/Voice | Local `.env`, Render (`gemini_configured: true`) | **Yes — generate/verify under new Google/AI Studio account if quota exhausted** |
| `GEMINI_MODEL`, `GEMINI_TIMEOUT_SECONDS`, `GEMINI_MAX_RETRIES` | Backend | Model (`gemini-2.5-flash` default; local `.env` uses `gemini-3.5-flash`), timeout (`15.0`), retries (`1`) | Optional | Local `.env`, Render | Re-verify on Render |
| `LANGCHAIN_TRACING_V2`, `LANGCHAIN_API_KEY`, `LANGCHAIN_PROJECT`, `LANGCHAIN_ENDPOINT` (+ `LANGSMITH_*` aliases) | Backend | LangSmith observability | Optional | Local `.env` | Recreate only if using a new LangSmith account |
| `CHROMA_PERSIST_DIRECTORY`, `SLA_MODEL_PATH`, `AUTO_BUILD_LOCAL_ARTIFACTS` | Backend | Paths for ChromaDB & SLA joblib (`/app/data/...` on disk) | Recommended | Defaults `./data/...`; Render uses `/app/data/...` if disk attached | Verify Render persistent disk |
| `SLA_SWEEP_ENABLED`, `SLA_SWEEP_INTERVAL_SECONDS`, `SLA_SWEEP_BATCH_SIZE`, `SLA_SCHEDULER_LEASE_*`, `SLA_WARNING_HOURS`, `SLA_ESCALATION_HOURS` | Backend | SLA scheduler & distributed lease (`Render` currently has `SLA_SWEEP_ENABLED=false`) | Optional | Defaults in `config.py`; Render disabled | Intentional on Free tier |
| `INTAKE_LEASE_TTL_SECONDS`, `INTAKE_LEASE_RENEW_INTERVAL_SECONDS` | Backend | Intake session durable lease TTL (`60s` / `15s`) | Optional | Defaults in `config.py` | No |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_USE_TLS`, `PASSWORD_RESET_BASE_URL`, `PASSWORD_RESET_TOKEN_TTL_SECONDS` | Backend | Optional real password-reset emails (`PASSWORD_RESET_BASE_URL=https://mastermind-ai-rho.vercel.app/forgot-password`) | Optional | `.env.example` | Configure if enabling real reset email |
| `MASTER_CACHE_*`, `DASHBOARD_CACHE_TTL_SECONDS`, `SLOW_*_THRESHOLD_MS`, `DB_STARTUP_RETRY_ATTEMPTS`, `CONFIDENCE_THRESHOLD`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `RUN_MIGRATIONS_ON_STARTUP` | Backend | Caching, slow query telemetry (`100ms`/`500ms`), startup flags | Optional | Defaults / `.env.example` | No |

### Frontend Environment Variables (`frontend/.env`, `frontend/.env.example`, Vercel)

| Variable Name | Scope | Purpose | Required in Prod | Currently Configured In | Recreate on Account Switch? |
|---|---|---|---|---|---|
| `VITE_API_BASE_URL` | Frontend (Build-time) | Backend origin URL (`https://mastermind-ai-backend-prod.onrender.com`) | **Yes** | Local `frontend/.env` (`http://127.0.0.1:8000`), Vercel (`mastermind-ai-rho`) | Set in Vercel |
| `VITE_DEMO_PREVIEW_MODE` | Frontend (Build-time) | Must be `false` in prod so failed API calls don't fall back to demo data | **Yes** | Local `frontend/.env`, Vercel (`false` confirmed in bundle) | Set in Vercel |
| `DOCKER_FRONTEND_API_BASE_URL` | Docker Compose only | Build arg for `frontend/Dockerfile` (`/`) | Docker only | `.env.example` | No |

---

## 11. Testing & Verification

### Verified Most-Recent Test & Check Results
1. **Backend Voice, Diagnostic Logging, Concurrency & Stage 5.2 Regression Suite (Latest — Run After Commit `f417169` Diagnostic Edit):**
   - Command: `python -m pytest tests/test_voice_transcription.py tests/test_layer5_stage2_voice_notifications_sla.py tests/test_phase2_step2_concurrency_reuse.py -v`
   - Result: **`19 passed`** (`24.63s`, 1 pytest anyio deprecation warning), **0 failures, 0 skipped**.
   - Covers: `mr-IN`/`hi-IN`/`en-IN` transcription handling, `GeminiTranscriptionSchema` schema check, `415`/`413`/`400`/`401`/`403`/`429`/`503`/`504` responses, `ClientError` classification across all 6 categories, secret redaction in logs, voice event-loop offloading, compiled graph reuse, ChromaDB reuse.
2. **Live Real-Audio End-to-End Backend STT Check (Run After Voice Implementation `f62f3a4` Before Logging Addition):**
   - Command: Synthesized Windows TTS English speech `.wav` sent via `TestClient` to `POST /api/intake/voice/transcribe` hitting live `gemini-3.5-flash` with in-memory rate limiter.
   - Result: **`HTTP 200 OK`**, `duration_ms=18055.85`, returned `{'transcript': 'Broken water pipeline near Vazirabad Square in Nanded', 'detected_language': 'en', 'language_bcp47': 'en-IN', 'confidence': 0.95, 'provider': 'gemini'}`.
3. **Frontend Vitest, TypeScript Check & Production Build (Run at `f62f3a4` Before Backend-Only Diagnostic Logging Edit `f417169`):**
   - Commands: `npm test`, `npx tsc --noEmit`, `npm run build` (`tsc -b && vite build`).
   - Result: **`5 test files passed, 41 tests passed`** (`VoiceTranscription.test.tsx`, `IntakeIntegration.test.tsx`, `App.test.tsx`, `PortalsRedesign.test.tsx`, `NandedTransformation.test.tsx`), zero TypeScript errors, production bundle built cleanly.
4. **Live Production HTTP Verification (Verified `2026-12-27T17:37Z`):**
   - `https://mastermind-ai-backend-prod.onrender.com/api/health` -> `200 OK` (`operational`).
   - `https://mastermind-ai-backend-prod.onrender.com/api/health/ready` -> `200 OK` (`ready`, `health_state: "degraded"` for missing SLA/RAG artifacts; `gemini_configured: true`).
   - `OPTIONS /api/health/ready` (`Origin: https://mastermind-ai-rho.vercel.app`) -> `200 OK` with matching `access-control-allow-origin`.
   - `https://mastermind-ai-rho.vercel.app` -> serves `/assets/index-LksYUrxY.js` with production Render URL, `VITE_DEMO_PREVIEW_MODE=false`, and `/api/intake/voice/transcribe`.

### Test Limitations & Items Not Re-Run in Latest Session
- **Full 37-file `tests/` pytest suite & live PostgreSQL batch tests:** Were not re-run in full after the latest `f417169` voice diagnostic edits (only the 3 relevant voice/concurrency test files were re-run after `f417169`).
- **Live Marathi & Hindi Real Audio:** Locally synthesized TTS on Windows tested real **English** audio only (`System.Speech` lacked MR/HI voices); `mr-IN` and `hi-IN` audio handling was verified via mocked Gemini responses in unit tests, NOT with live spoken Marathi/Hindi audio against Gemini or on the deployed site yet.
- **Load Benchmarks (`benchmarks/results/phase7_summary.md`):** Run on local temporary SQLite WAL (`smoke` 24.9 RPS, `baseline` 24.4 RPS, `p95` degrades to 15–20s under `load`/`stress`/`spike`), not representative of live Supabase PostgreSQL latency.

---

## 12. Known Issues & Technical Debt

1. **Production Gemini Voice `ClientError` (`HTTP 503`):**
   - Production Render logs reported `Gemini audio STT call failed (ClientError); fallback required.` and `POST /api/intake/voice/transcribe` returned `503`. Safe diagnostic logging (`f417169`, PR #11) was merged to `origin/main` to reveal the exact `category`/`http_status`/`provider_code`/`model`/`message`. Unresolved until logs from deployed `c6692e4` are inspected and the underlying key/model/request issue is fixed.
2. **SLA Prediction Model Degraded on Render:**
   - Live `/api/health/ready` shows `"sla_model": {"status": "degraded", "reason": "missing_artifact"}`. Backend currently falls back to `deterministic-sla-fallback-v1`. Requires mounting/seeding `/app/data/models/sla_breach_model_v1.joblib` on Render Persistent Disk or copying/building during boot.
3. **RAG Vector Store Degraded on Render:**
   - Live `/api/health/ready` shows `"rag_vector_store": {"status": "degraded", "reason": "missing_chroma_directory", "indexed_vectors": 0}`. Requires persistent disk at `/app/data/chroma` populated via `scripts/index_historical_grievances.py --ensure-ready` (or `AUTO_BUILD_LOCAL_ARTIFACTS=true` if disk is persisted).
4. **Render Instance Limitations & Ephemeral Filesystem:**
   - Free tier sleeps on idle (notice `last_request_ms: 3213.14` and `max_query_ms: 373.26` on live `/api/health/ready`), has no persistent disk across deploys, and runs limited RAM (`~310–370 MB` observed locally with ChromaDB + scikit-learn).
   - `SLA_SWEEP_ENABLED=false` is currently set on Render, keeping periodic SLA sweep monitoring disabled (`ownership_status: "disabled"`).
5. **Notification Simulation & SMTP Unconfigured:**
   - Operational alerts (`notifications` table) are explicitly `[SIMULATED]` (`is_simulated=True`) with no external SMS/WhatsApp/webhook integration.
   - Password-reset email delivery (`email_delivery_service.py`) uses `NullPasswordResetProvider` unless `SMTP_*` env vars are configured.
6. **FileAttachment Binary Storage & End-to-End Live MR/HI Voice Verification:**
   - `FileUpload` component is UI-only (documented honestly in legal/help pages); no object storage backend exists for photos/documents.
   - Live Marathi (`mr-IN`) and Hindi (`hi-IN`) browser audio end-to-end tests are still needed once Render's `ClientError` is resolved.
7. **Git Housekeeping:**
   - Local `main` (`8dcf62d`) is far behind `origin/main` (`c6692e4`); `origin/develop` (`5f2488e`) is behind `origin/main` (PRs #7, #9, #10, #11).

---

## 13. Immediate Next Steps (Ordered Roadmap)

1. **Verify Render Deployment of PR #11 (`c6692e4`):** Ensure Render `mastermind-ai-backend-prod` has deployed `c6692e4` (`fix(voice): add safe Gemini error diagnostics`).
2. **Capture Exact Gemini `ClientError` Cause:** Open `/citizen/register-grievance` -> Voice Input, trigger one audio upload/recording, and inspect Render logs for `category`, `http_status`, `provider_code`, `model`, and redacted `message`.
3. **Apply Smallest Fix for Voice `ClientError`:**
   - Update `GEMINI_API_KEY` on Render if `authentication`/`permission`, set `GEMINI_MODEL=gemini-2.5-flash` if `invalid_model`, or fix codec/request handling if `invalid_request`.
4. **End-to-End Multilingual Voice Verification:** Test real browser `MediaRecorder` (`recorded-voice.webm`) and uploaded audio files in **Marathi (`mr-IN`)**, **Hindi (`hi-IN`)**, and **English (`en-IN`)**, verifying editable transcript return before analysis, citizen edit, confirmation gate, and grievance creation in Supabase.
5. **Production Readiness Follow-Through:**
   - Provision Render Persistent Disk at `/app/data` (or configure `AUTO_BUILD_LOCAL_ARTIFACTS=true` if disk-backed) and populate `sla_breach_model_v1.joblib` + `/app/data/chroma` until `/api/health/ready?strict=true` returns `HTTP 200` with `health_state: "operational"`.
   - Decide whether to enable `SLA_SWEEP_ENABLED=true` on a non-sleeping Render plan and configure `SMTP_*` if real password reset emails are needed.
   - Sync local `main` and `develop` with `origin/main` (`c6692e4`) cleanly once approved.

---

## 14. Account Switching Procedure (AntiGravity Google Account Migration)

When switching from the current Google AntiGravity account (reaching quota limit) to a new Google account, **do not assume the new account inherits workspace context, cloud logins, or API quotas**.

| Item / Dependency | Where It Lives | Impact of Switching AntiGravity Account | Action Required |
|---|---|---|---|
| **Local Workspace Directory** (`c:\Users\Abhinav\OneDrive\Documents\MASTERmind AI`) | Local Windows disk / OneDrive | **Preserved** on same PC | Open exact same workspace folder in new AntiGravity account |
| **Git Repository, History & Branches** | `.git/` locally + GitHub `AnushkaBansode/mastermind-ai` | **Preserved** on disk & GitHub | Verify `git status` clean & pull/fast-forward `main` from `origin/main` (`c6692e4`) |
| **Local `.env` and `frontend/.env`** | Local disk (gitignored) | **Preserved** on disk (not in GitHub!) | **Back up safely** (never commit!) before moving PCs; keep `CHECKPOINT_ENCRYPTION_KEY` identical |
| **Supabase Database & Backup** | Supabase Project (`aws-1-ap-south-1`, `0010_cache_ratelimit_indexes`) + local `C:\Users\Abhinav\db_backups\mastermind_supabase_pre_0008_20261227_131457.dump` | Independent of AntiGravity unless tied to same Google OAuth login | Keep Supabase login/password + `DATABASE_URL` accessible |
| **Render & Vercel Dashboards** | Render (`mastermind-ai-backend-prod`) & Vercel (`mastermind-ai-rho`) | Independent hosting accounts (may use GitHub OAuth) | Ensure new workspace/developer has access to Render, Vercel, and GitHub `AnushkaBansode/mastermind-ai` |
| **GitHub Authentication (`git` & optional `gh` CLI)** | Windows Git Credential Manager | Preserved on same Windows user | Optionally install GitHub plugin (`antigravity-plugins-official/plugin/github`) in new AntiGravity account |
| **Google Gemini API Key (`GEMINI_API_KEY`)** | Google AI Studio / Google Cloud project + `.env` + Render | **CRITICAL:** If `GEMINI_API_KEY` belongs to the exhausted/old Google account or hits billing/quota limits, voice STT & AI calls may fail | Generate/verify active `GEMINI_API_KEY` in the active Google AI Studio account and update both local `.env` and Render if rotated |
| **LangSmith Key (`LANGCHAIN_API_KEY`)** | LangSmith account + `.env` | Optional observability | Keep or rotate if switching LangSmith account |
| **Python 3.13.13 & Node v25.9.0 + `node_modules`** | Local OS (`C:\Users\Abhinav\AppData\Local\Programs\Python\Python313\`, `frontend/node_modules`) | Preserved on same Windows user | Remember Windows App Control blocks `pip.exe` (use `python -m pip` / `python -m pytest` / `python -m uvicorn` / `python -m alembic`) |
| **AntiGravity Chat History, Conversation Artifacts, Task Logs, Custom Plugins/Auth** | Tied to **current AntiGravity Google account** (`%AppData%`/account brain) | **LOST / INACCESSIBLE** in new Google account's chat list | Use **Section 15 (Master Continuation Prompt)** below + this saved report (`docs/MASTERmind_AI_COMPLETE_HANDOVER_REPORT.md`) as the single source of truth |

---

## 15. Master Continuation Prompt

Copy and paste the block below directly into the **new Google AntiGravity account** inside the `MASTERmind AI` workspace:

```text
You are continuing active production-readiness development on **MASTERmind AI** ("Every Complaint Has a Strategy. Every Voice Deserves a Resolution."), a Nanded District multilingual (English, Marathi, Hindi) Agentic AI Grievance Redressal prototype.

FIRST: Read these project documents before inspecting or changing any code:
1. `docs/MASTERmind_AI_COMPLETE_HANDOVER_REPORT.md`
2. `docs/DEMO_AND_DEPLOYMENT.md`
3. `docs/DATA_DICTIONARY.md`

CURRENT VERIFIED BASELINE STATE:
- Repository: `https://github.com/AnushkaBansode/mastermind-ai.git` (`origin/main` at `c6692e4`, containing PR #9 Render Python 3.13.13 fix, PR #10 Gemini audio STT & editable voice UI, and PR #11 safe Gemini `ClientError` diagnostic logging).
- Database: Supabase PostgreSQL 17.12 (`aws-1-ap-south-1.pooler.supabase.com:5432`, Session Pooler) at Alembic revision `0010_cache_ratelimit_indexes (head)`. Do NOT modify `.env`, `CHECKPOINT_ENCRYPTION_KEY`, or database schemas/migrations without explicit user approval.
- Live Hosting: Frontend on Vercel (`https://mastermind-ai-rho.vercel.app`, `VITE_DEMO_PREVIEW_MODE=false`), Backend on Render (`https://mastermind-ai-backend-prod.onrender.com`, Python `3.13.13`).
- Five-Layer Architecture to Preserve:
  1. Experience Layer (React 19, TypeScript, Vite, Tailwind v4, 5 role-guarded portals + EN/MR/HI localization).
  2. Backend & Workflow Layer (FastAPI, 9-node LangGraph `intake_graph.py` with mandatory citizen `interrupt()` confirmation gate, AES-256-GCM PostgreSQL checkpointer, fenced durable leases, optimistic row locks).
  3. Intelligence Layer (Google Gemini structured outputs + audio STT in `llm_client.py`; local TF-IDF+SVD+ChromaDB RAG in `rag_service.py`; multi-signal duplicate detection; Scikit-learn SLA predictor + deterministic fallback).
  4. Data Layer (SQLAlchemy 2.0, 19 ORM models, Supabase PostgreSQL Session Mode with conservative pooling).
  5. Action Layer (5-role RBAC, immutable `AuditEvent`, `[SIMULATED]` notifications, distributed `SchedulerLease`, LangSmith PII-scrubbed tracing with sensitive-case exclusion).

STRICT ENGINEERING RULES:
- Inspect actual workspace files, Git state (`git status`, `git branch`, `origin/main`), and test outputs before proposing or editing anything.
- Preserve existing architecture, security boundaries, deterministic `CategoryMaster` policy gates, and human-review protections; avoid duplicate implementations or blind overwrites.
- Never print, log, commit, or expose `.env` secrets, API keys, database URIs, tokens, or `CHECKPOINT_ENCRYPTION_KEY`.
- Never fabricate test results or claim features work end-to-end without directly executing verification against real inputs.
- On Windows, note `pip.exe` may be blocked by Application Control; invoke Python tools via `python -m ...` (`pytest`, `uvicorn`, `alembic`), and keep `ormsgpack==1.12.2`.
- Run relevant backend (`python -m pytest ...`) and frontend (`npm --prefix frontend test`, `typecheck`, `build`) checks before committing.

IMMEDIATE OBJECTIVE:
First sync/inspect the local Git branch against `origin/main` cleanly without discarding work, verify Render has deployed `c6692e4` (`fix(voice): add safe Gemini error diagnostics`), diagnose the production Gemini `ClientError` (`HTTP 503` on `POST /api/intake/voice/transcribe`) from structured Render logs (`category`, `http_status`, `provider_code`, `model`, `message`), propose and apply the minimal fix after confirmation, and verify Marathi (`mr-IN`), Hindi (`hi-IN`), and English (`en-IN`) real voice transcription end-to-end before proceeding to remaining Render SLA/RAG persistence and production-readiness tasks.
```
