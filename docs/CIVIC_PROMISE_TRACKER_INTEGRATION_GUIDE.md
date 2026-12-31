# Civic Promise Tracker — Integration & Handover Guide

**Branch:** `feature/pragati-civic-promise-tracker`
**HEAD:** `f7bcbce` (`merge: integrate latest develop and finalize civic promise compatibility`)
**Alembic Migration:** `0017_civic_promise_tracker` (single head; revises `0016_extension05_silent_conn`)
**Dependencies Added:** None (reuses existing Python `.venv` and React/Vite/Tailwind packages)

---

## 1. Feature Overview & Unique Value

**Problem:** Traditional grievance SLA systems track only a single ticket-level deadline (e.g., 7 days). An officer can promise concrete interim actions (*"arrange a water tanker tomorrow, inspect within two days, complete repairs within five days"*) that silently slip while the parent grievance stays "within SLA."

**Civic Promise Tracker** turns officer commitments into individually trackable, time-bound, auditable promises **without modifying the existing grievance lifecycle or SLA engine**:

- Extracts multiple commitments from natural-language officer responses (English, Hindi, Marathi).
- Separates vague intent (*"we will look into it soon"*) from actionable commitments — requesting clarification instead of inventing deadlines.
- Requires explicit officer confirmation before any commitment becomes official or citizen-visible.
- Tracks individual deadlines, revisions (preserving `original_due_at`), fulfilments, and supervisor cancellations in an append-only event log.
- Surfaces three deterministic accountability indicators — **zero arbitrary risk scores**.
- Detects overdue commitments inside the existing periodic `SlaSweepScheduler` with distributed-lease safety and duplicate-alert prevention.

### Comparison vs. Existing Grievance SLA Monitoring

| Dimension | Existing Grievance SLA | Civic Promise Tracker |
| --- | --- | --- |
| Granularity | 1 deadline per grievance | Multiple individual commitments per grievance |
| Source | Policy/category `sla_days` | Officer-confirmed commitments from responses |
| Overdue detection | Parent grievance breaches SLA | Individual promise breaches even while parent grievance remains within SLA |
| Mutation authority | Triggers Ext 07 escalation tiers | Advisory/accountability only — **never** closes, reopens, reassigns, or escalates a grievance |

---

## 2. Architecture & End-to-End Workflow

```text
Officer Response (EN / HI / MR)
  │
  ▼
[Ext 02 Security Guard]  inspect_untrusted_input(..., source="OFFICER_RESPONSE")
  • Neutralizes prompt-injection directives; logs privacy-safe AuditEvent
  • Masks direct PII/secrets before any external LLM call
  │
  ▼
[Ext 01 Privacy Gate]  evaluate_effective_category_policy(...) + persisted flags
  • Sensitive / identity-hiding / auto_close_blocked -> 100% local fallback (no Gemini)
  • Fails closed on unexpected policy resolution errors
  │
  ▼
[Extraction Engine]  promise_extraction_service.py
  • Releases DB session strictly before external Gemini HTTP call
  • GeminiStructuredClient (extra="ignore") OR deterministic EN/HI/MR fallback
  • Verifies verbatim source_quote, action lexical overlap & deadline_phrase grounding
  • Resolves dates deterministically in Asia/Kolkata (IST) -> stored UTC
  • Validates authorities against real Department / StaffAccount rows
  • Flags vague commitments as VAGUE (needs_clarification=true, proposed_due_at=null)
  │
  ▼
[Officer Review & Explicit Confirmation]  POST .../promises/confirm
  • Advisory drafts are NOT stored and NOT visible to citizens
  • Requires officer_confirmed=true; supports Idempotency-Key
  • Writes civic_promises + append-only civic_promise_events + AuditEvent + [SIMULATED] notification
  │
  ▼
[Tracking & Monitoring]
  • Live display statuses: PENDING | APPROACHING_DEADLINE (≤24h) | OVERDUE | FULFILLED | CANCELLED
  • Automatic sweep hook inside SlaSweepScheduler -> run_periodic_sla_sweep(...)
  • Manual sweep endpoint: POST /api/promises/monitoring/sweep (District Admin / AI_SYSTEM)
  • Deduplication via (last_alert_state, last_alert_due_at) + unique civic_promise_events.dedup_key
  │
  ▼
[Role-Scoped Portals]
  • Officer Grievance Detail -> extraction, confirmation, revise deadline, fulfill
  • Citizen Tracking -> read-only confirmed commitments, deadlines & history
  • Department Supervisor Dashboard -> dept KPIs, attention queue, cancel w/ reason
  • Collector / Admin Dashboard -> district KPIs, dept breakdown, manual sweep
```

---

## 3. Technology Stack & Component Responsibilities

- **Backend:** FastAPI, SQLAlchemy 2.0, Alembic, Pydantic v2, `google-genai` (reused via `llm_client.py`), existing Python `.venv`.
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, `lucide-react`, Vitest + Testing Library.
- **Database:** SQLite (isolated local dev/demo/tests) and PostgreSQL (target staging/production via existing SQLAlchemy/Alembic config).

### New Backend Files
| File | Responsibility |
| --- | --- |
| `backend/alembic/versions/0017_civic_promise_tracker.py` | Additive schema migration (`civic_promises`, `civic_promise_events`) |
| `backend/app/schemas/promise_models.py` | Request/response schemas, `UtcDateTime` (`'Z'` serializer), Gemini structured schema (`extra="ignore"`) |
| `backend/app/services/promise_extraction_service.py` | Ext 02 sanitization, Gemini call (stateless), deterministic EN/HI/MR parser, IST→UTC resolver, grounding & authority checks |
| `backend/app/services/promise_service.py` | Confirmation, locking (`grievance` → `promise`), optimistic `version`, revise/fulfill/cancel, accountability indicators, idempotent sweep, dept/district aggregates |
| `backend/app/api/promise_routes.py` | FastAPI router mounting all 9 promise endpoints under `/api` |
| `tests/test_civic_promise_tracker.py` | 20 automated isolated SQLite + mocked-Gemini backend & migration tests |

### Minimal Shared Backend Modifications
| File | Exact Change |
| --- | --- |
| `backend/app/db/models.py` | Appended `CivicPromise` and `CivicPromiseEvent` ORM classes (coexists with Ext 05 `CitizenFollowUp`) |
| `backend/app/main.py` | Imported & mounted `promise_router` (`+2` lines) |
| `backend/app/services/input_security_service.py` | Added `"OFFICER_RESPONSE"` literal to `SecuritySource` (`+1` line) |
| `backend/app/services/notification_service.py` | Added 6 `PROMISE_*` event literals to `NotificationEventType` alongside Ext 05 literals |
| `backend/app/services/sla_service.py` | Single isolated `try/except` hook calling `run_promise_deadline_sweep(...)` inside `run_periodic_sla_sweep(...)` with `lease_fence` |

### New Frontend Files
| File | Responsibility |
| --- | --- |
| `frontend/src/types/promise.ts` | TypeScript interfaces mirroring `promise_models.py` |
| `frontend/src/services/promiseService.ts` | Typed client for all 9 endpoints via `apiRequest<T>` |
| `frontend/src/components/promises/promiseCopy.ts` | Modular `en` / `hi` / `mr` localization + `parseApiUtcDate`, `formatIstDateTime`, `toIstDatetimeLocalValue`, `istDatetimeLocalToUtcIso`, `formatSweepSummary` |
| `frontend/src/components/promises/PromiseStatusBadge.tsx` | Accessible status pills (`PENDING`, `APPROACHING_DEADLINE`, `OVERDUE`, `FULFILLED`, `CANCELLED`) |
| `frontend/src/components/promises/PromiseExtractionModal.tsx` | Self-contained extraction → edit/clarify → explicit confirm modal (dev-only sample button) |
| `frontend/src/components/promises/PromiseActionModal.tsx` | Accessible modal for revise deadline, mark fulfilled, and cancel with mandatory validation |
| `frontend/src/components/promises/PromiseListPanel.tsx` | Reusable Officer/Citizen panel with KPI counts, SLA comparison pill, 3 indicators, append-only history |
| `frontend/src/components/promises/PromiseMonitoringPanel.tsx` | Reusable Department/District monitoring panel with breakdown table, queue filters & manual sweep |
| `frontend/src/test/CivicPromiseTracker.test.tsx` | 7 targeted Vitest tests (UI, RBAC, timezone round-trips, sweep wording, HI/MR copy) |

### Minimal Portal Mounts (no redesign, no 6th portal, Human Reviewer untouched)
- `frontend/src/pages/officer/OfficerGrievanceDetailPage.tsx` — `<PromiseListPanel mode="officer" />` between `<SlaRiskCard />` and `<EscalationHistorySection />` (independent of Ext 04 `<FieldVerificationPanel />` and right-side actions).
- `frontend/src/pages/CitizenTrackingPage.tsx` — `<PromiseListPanel mode="citizen" authRole="CITIZEN" />` between `<SlaRiskCard />` and `<EscalationHistorySection />` (coexists with Ext 05 `<CitizenClarificationCard />` and Ext 04 `<CitizenEvidenceUpload />`).
- `frontend/src/pages/department/DepartmentDashboardPage.tsx` — `<PromiseMonitoringPanel scope="department" />` below Ext 05 `<SilentCitizensPanel />`.
- `frontend/src/pages/admin/AdminDashboardPage.tsx` — `<PromiseMonitoringPanel scope="district" ... />` below Ext 05 `<SilentCitizensPanel />`.

---

## 4. Database Schema & Alembic Migration Chain

### Verified Single-Head Migration Chain
```text
0001_initial_schema
  → ...
  → 0014_extension01_live_policy
  → 0015_extension04_fv            (0015_extension04_field_verification.py)
  → 0016_extension05_silent_conn   (0016_extension05_silent_connectivity.py)
  → 0017_civic_promise_tracker     (0017_civic_promise_tracker.py)  [SINGLE HEAD]
```

### Additive Tables
1. **`civic_promises`:**
   - Keys/FKs: `promise_id` (PK), `grievance_id` → `grievances`, `department_id` → `departments`, `source_status_history_id` → `status_history`, `assigned_staff_id` → `staff_accounts`.
   - Core fields: `action_text`, `source_quote`, `deadline_phrase`, `responsible_authority`, `status` (`PENDING` | `FULFILLED` | `CANCELLED`), `original_due_at` (**immutable**), `due_at`, `revision_count`, `source_method`, `reference_timestamp`, `idempotency_key` (unique), `extraction_batch_id`.
   - Audit/lifecycle: `confirmed_by`, `confirmed_at`, `fulfilled_at`, `fulfilled_by`, `completion_note`, `evidence_reference`, `cancelled_at`, `cancelled_by`, `cancellation_reason`, `first_overdue_at`, `last_alert_state`, `last_alert_due_at`, `policy_version_number`, `version` (optimistic concurrency), `created_at`, `updated_at`.
   - Indexes: `(grievance_id, status)`, `(department_id, status, due_at)`, `(status, due_at)`.
2. **`civic_promise_events` (append-only):**
   - Keys/FKs: `event_id` (PK), `promise_id` → `civic_promises`, `grievance_id` → `grievances`.
   - Fields: `event_type` (`CONFIRMED` | `DEADLINE_REVISED` | `FULFILLED` | `CANCELLED` | `ALERT_APPROACHING` | `ALERT_OVERDUE`), `previous_status`, `new_status`, `previous_due_at`, `new_due_at`, `reason`, `evidence_reference`, `actor_type`, `actor_id`, `dedup_key` (unique), `created_at`.
   - Indexes: `(promise_id, created_at)`, `(grievance_id, created_at)`.

---

## 5. API Endpoint Contracts & RBAC

| Method | Path | Allowed Roles | Key Behavior |
| --- | --- | --- | --- |
| `POST` | `/api/grievances/{id_or_ref}/promises/extract` | `OFFICER`, `SUPERVISOR` (dept-scoped) | Releases DB connection before Gemini; returns advisory `ACTIONABLE` / `VAGUE` drafts + `security_warnings` + `rejected_items` |
| `POST` | `/api/grievances/{id_or_ref}/promises/confirm` | `OFFICER`, `SUPERVISOR` (dept-scoped) | Requires `officer_confirmed=true`; supports `Idempotency-Key`; writes `CONFIRMED` events + simulated citizen notification |
| `GET` | `/api/grievances/{id_or_ref}/promises` | `CITIZEN` (owner only), `OFFICER`, `SUPERVISOR`, `HUMAN_REVIEWER` | Confirmed promises + append-only events + computed live status + 3 accountability indicators; PII-masked when `identity_hiding=true` |
| `PATCH` | `/api/promises/{promise_id}/revise-deadline` | `OFFICER`, `SUPERVISOR` (dept-scoped) | Mandatory `reason` (≥10 chars), `expected_version` (`409` stale); preserves `original_due_at` & `first_overdue_at`; clears `last_alert_state` for new window |
| `PATCH` | `/api/promises/{promise_id}/fulfill` | `OFFICER`, `SUPERVISOR` (dept-scoped) | Mandatory `completion_note`, optional `evidence_reference` (`evidence_verified=false`); parent grievance status unchanged |
| `PATCH` | `/api/promises/{promise_id}/cancel` | `SUPERVISOR` (dept-scoped or District Admin) | Soft-cancel with mandatory `reason`; `OFFICER` blocked (`403`); preserves record & missed deadlines |
| `GET` | `/api/promises/monitoring/department` | `OFFICER`, `SUPERVISOR` | Dept-scoped KPIs + overdue/approaching queue (`403` cross-dept) |
| `GET` | `/api/promises/monitoring/district` | District Admin (`require_district_admin`) | District KPIs + department-wise breakdown |
| `POST` | `/api/promises/monitoring/sweep` | District Admin, `AI_SYSTEM` | Idempotent manual sweep; counts **newly created** alerts only; `delivery_mode="SIMULATED_ONLY"` |

*Request schemas enforce `ConfigDict(extra="forbid")`. All output datetimes use `UtcDateTime` (`PlainSerializer`) ensuring explicit `'Z'` UTC ISO-8601 strings even on SQLite.*

---

## 6. Extraction, Timezones, Indicators & Safeguards

### Gemini & Deterministic Fallback
- Reuses `GeminiStructuredClient.generate_structured(...)` with `GeminiPromiseExtractionPayload` (`extra="ignore"` because Gemini rejects `additionalProperties`).
- Gemini never produces authoritative timestamps or staff IDs — Python resolves every deadline deterministically in `Asia/Kolkata` (fixed `UTC+05:30` offset, avoiding Windows `tzdata` failures).
- **Grounding checks:** Verbatim `source_quote` check (`UNGROUNDED_SOURCE_QUOTE`), action lexical overlap (`UNGROUNDED_ACTION_TEXT`), deadline-phrase presence inside quote (`DEADLINE_PHRASE_UNGROUNDED`), past-only action skip (`HISTORICAL_ACTION_SKIPPED`), real department/staff validation (`AUTHORITY_DEFAULTED_TO_GRIEVANCE_DEPT`), and Ext 02 `LLM_OUTPUT` guard.
- **Fallback:** Deterministic EN/HI/MR parser activates automatically when Gemini is unconfigured, fails, times out, returns empty/malformed output, or when privacy rules block external AI.
- **Deadline rules:**
  - `tomorrow` / `उद्या` / `कल` → `23:59:59 IST` next calendar day (stored UTC).
  - `within N days` / `दोन दिवसांत` / `दो दिन में` (digits & EN/HI/MR words) → `reference_timestamp + N days`.
  - Explicit date without time (`YYYY-MM-DD`, `DD/MM/YYYY`, `5 Jan`) → `23:59:59 IST` on that date.
  - Vague/ambiguous phrases (`soon`, `shortly`, `लवकर`, `जल्द`) → `needs_clarification=true`, `proposed_due_at=null`.

### Three Explainable Accountability Indicators
1. `overdue_within_grievance_sla` — commitment is `OVERDUE` while parent grievance remains open and within SLA.
2. `original_missed_despite_revision` — `original_due_at` was missed (via `first_overdue_at`, `ALERT_OVERDUE`, fulfilment/cancellation timestamp, or current time) despite a later deadline revision.
3. `repeated_revisions` — `revision_count >= 2` (`REPEATED_REVISION_THRESHOLD`).

### Statistics Denominators
- `fulfilment_rate_pct = fulfilled / (total_confirmed - cancelled) * 100`
- `original_deadline_compliance_pct = original_on_time / (fulfilled + overdue_open + cancelled_after_miss) * 100` *(missed original deadlines are never hidden by revisions or cancellations)*
- `current_deadline_compliance_pct = current_on_time / (fulfilled + overdue_open) * 100`

### UTC → IST Serialization Safeguard
SQLite strips timezone info on read, returning naive UTC datetimes. `UtcDateTime` appends `'Z'` on every Civic Promise API response, preventing JavaScript `new Date(...)` from misinterpreting naive UTC as local IST (which previously caused a 5h30m backward shift). Frontend helpers (`parseApiUtcDate`, `toIstDatetimeLocalValue`, `istDatetimeLocalToUtcIso`) enforce explicit IST input/display consistently across any browser timezone.

---

## 7. Integration with Existing Infrastructure

- **Extension 01 (Policy Governance):** Consults `evaluate_effective_category_policy(...)` + `CategoryMaster` + persisted grievance flags; local-only extraction if `sensitive`, `identity_hiding`, or `auto_close_blocked`. Fails closed on policy error.
- **Extension 02 (Prompt Injection):** Uses `OFFICER_RESPONSE` and `LLM_OUTPUT` sources, XML delimiter isolation (`<untrusted_officer_response authoritative="false">`), PII/secret masking, and privacy-safe `AuditEvent` logging.
- **Extension 04 (Field Verification):** Zero hard dependency. Optional `evidence_reference` string is explicitly marked `evidence_verified=false` with a disclaimer. Does not affect Ext 04 resolution gates.
- **Extension 05 (Silent Citizens):** Shares `models.py`, `notification_service.py`, and `SlaSweepScheduler` cleanly with zero interference.
- **Notifications & Scheduler:** Reuses `send_mock_notification(...)` (`[SIMULATED | PROMISE_* | TO:<ROLE> | REF:<REF>]`, `SIMULATED_ONLY` — no external SMS/email). Hooked into `run_periodic_sla_sweep(...)` under existing `SchedulerLease` + fencing token; `try/except` isolates promise errors from SLA monitoring; re-raises `SchedulerLeaseLostError`.

---

## 8. Configuration & PostgreSQL Staging Verification Checklist

**No new environment variables are required.** Reuses existing `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `AUTH_SECRET_KEY`, `GEMINI_API_KEY`, `SLA_SWEEP_ENABLED`, `SLA_SWEEP_INTERVAL_SECONDS`, `SLA_WARNING_HOURS`, and `CORS_ORIGINS`.

### Team Lead PostgreSQL Staging Checklist
1. Take a staging DB backup/snapshot before migrating.
2. Confirm Alembic single head on target branch: `alembic -c backend/alembic.ini heads` → `0017_civic_promise_tracker`.
3. Run `alembic -c backend/alembic.ini upgrade head` against staging PostgreSQL.
4. Confirm `civic_promises` and `civic_promise_events` tables and indexes exist alongside Ext 04 (`grievance_evidence`) and Ext 05 (`citizen_follow_ups`).
5. Smoke-test `POST /api/grievances/{ref}/promises/extract` → `confirm` → `GET` → `revise-deadline` (verify `409` on stale `expected_version`) → `fulfill` (verify grievance stays open).
6. Verify `SELECT ... FOR UPDATE` row locking under two concurrent `revise-deadline` requests.
7. Verify `SlaSweepScheduler` executes both SLA and promise sweeps cleanly under a PostgreSQL lease without duplicate `ALERT_OVERDUE` rows.
8. Verify rollback path (only if needed): `alembic -c backend/alembic.ini downgrade 0016_extension05_silent_conn` preserves Ext 04 and Ext 05 tables.

---

## 9. Verification Results & Evidence

### Automated & Build Results *(isolated local SQLite + mocked Gemini)*
| Suite / Check | Mode | Result |
| --- | --- | --- |
| `tests/test_civic_promise_tracker.py` | Automated / SQLite / Mocked AI | **20 passed, 0 failed, 0 skipped** (36.95s, 4 pre-existing deprecation warnings) — includes `0017` single-head upgrade/downgrade + Ext 05 coexistence, `test_09` scheduler hook/dedup/exclusions/failure isolation, and `test_10` UTC/`Z`/IST/year-boundary round-trip |
| `tests/test_extension02_prompt_injection.py` + `tests/test_extension1_live_policy.py` | Regression / SQLite / Mocked AI *(Phase 2)* | **17 passed, 0 failed, 0 skipped** (87.42s) |
| Ext 05 shared-integration check | Automated Python check | **PASS** (`COMPAT_OK heads=['0017_civic_promise_tracker'] notif_types=19`) |
| Combined FastAPI app smoke check *(Phase 3)* | Automated OpenAPI check | **PASS** (73 OpenAPI paths, all 6 routers registered) |
| `frontend/src/test/CivicPromiseTracker.test.tsx` | Automated / Vitest | **7 passed, 0 failed, 0 skipped** (761ms tests) |
| `npm --prefix frontend run typecheck` | TypeScript (`tsc -b --noEmit`) | **PASS (0 errors)** |
| `npm --prefix frontend run build` | Vite production build | **PASS (0 errors)** (`1714` modules, `8.41s`) |

### Manual Browser & Final Read-Only Backend Verification *(isolated `promise_demo_v2.db`)*
- Manual browser walkthrough verified: deterministic fallback extraction (3 commitments), explicit confirmation, deadline revision preserving `original_due_at` with accurate IST times (5h30m bug resolved), and Collector monitoring on the redesigned UI.
- Read-only SQLite inspection of `data/processed/promise_demo_v2.db` confirmed:
  - `alembic_version = ['0017_civic_promise_tracker']`, 5 promises (1 fulfilled, 4 pending incl. 1 overdue on `GRV-DEMO-WTR-102`, 1 revised).
  - `GRV-DEMO-WTR-102` overdue promise (`e55a1e22-e201-4e7b-b83f-13163cbc3f6e`) has `last_alert_state='OVERDUE'`, **1** `ALERT_OVERDUE` event (`dedup_key='OVERDUE:e55a1e22-e201-4e7b-b83f-13163cbc3f6e:2026-12-30T18:57:47.975342+00:00'`, created `01:05:25 UTC`), and **2** role-specific simulated notifications:
    1. `TO:OFFICER` (`SIMULATED_PORTAL_SINK`, `01:05:25.236159 UTC`)
    2. `TO:SUPERVISOR` (`SIMULATED_SUPERVISOR_ALERT`, `01:05:25.245843 UTC`)
  - **0** duplicate `ALERT_OVERDUE` events and **0** duplicate `PROMISE_OVERDUE` notifications.
  - `scheduler_leases` (`sla_periodic_sweep`) confirmed live automatic execution (`fencing_token=1`, `last_completed_at=2026-12-31 01:13:26 UTC`, `last_duration_ms=67`, `last_error_summary=None`).
  - Manual sweep counters (`overdue_alerts_created`, `approaching_alerts_created`) confirmed to count **newly generated alerts only**, not total overdue commitments.

---

## 10. Verified vs. Unverified & Known Limitations

| Area | Status | Notes |
| --- | --- | --- |
| Deterministic EN/HI/MR extraction, IST→UTC, RBAC, dedup, scheduler hook, UI build | **Verified** | Automated tests + isolated browser/SQLite demo |
| **Live Gemini API extraction** | **Unverified** | No API key safely configured in test/demo sessions; mocked Gemini & fallback verified |
| **PostgreSQL migration & `SELECT ... FOR UPDATE`** | **Unverified** | Isolated SQLite only; follow Section 8 staging checklist |
| Notification delivery | Simulated only | Written to `notifications` table tagged `[SIMULATED]`; no external SMS/email |
| `evidence_reference` | Unverified text ref | Always flagged `evidence_verified=false` (independent of Ext 04) |
| Collector summary notification list | Existing UI limit | `AdminDashboardPage.tsx` line 1415 renders `notifications.slice(0, 3)` (3 newest), truncating older alerts such as `TO:OFFICER` `PROMISE_OVERDUE` while preserving all rows in `/api/notifications` and DB |
| Local `.env` `CORS_ORIGINS` quirk | Pre-existing | Local workspace `.env` triggers a `pydantic-settings` JSON parse error on `cors_origins` (untouched; demo/tests bypass `.env`) |
| Frontend styling polish | Handed over | Functional layout is integrated into the redesigned dashboards; visual spacing/styling tweaks are left for the frontend teammate |
