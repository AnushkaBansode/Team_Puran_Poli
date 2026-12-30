# MASTERmind AI — Grievance Intelligence & Analytics Module Handover

**Branch:** `feature/pragati-analytics` (independent contribution — **not yet wired into production routes**)
**Latest merged base:** `origin/develop` (`5f2488e`, includes PR #6 / `7dee1d8`)
**Status:** Ready for Pull Request review as an isolated, self-contained module.

> **Important:** Production integration (`backend/app/main.py`, `backend/app/core/middleware.py`, `frontend/src/pages/admin/AdminAnalyticsPage.tsx`) has intentionally **not** been performed. All analytics endpoints remain unmounted and fail closed until the team lead approves role permissions and integration.

---

## 1. Module Purpose & Completed Functionality
Read-only, privacy-protected aggregate grievance analytics for district administration, supporting all eight required capabilities without modifying grievance records or workflows:
1. **Department-wise statistics:** Totals, status-group breakdown, overdue/at-risk counts, human-review counts, and zero-case/unassigned departments preserved.
2. **Taluka & locality distribution:** Aggregates `broad_location_taluka` and `broad_location_locality` with identity masking and `<5` + complementary suppression.
3. **Pending vs. resolved reconciliation:** Preserves canonical statuses plus explicit `other` bucket for non-canonical values.
4. **Category distribution:** Ranked categories, subcategories, and `UNRESOLVED` classification handling.
5. **Monthly trends:** Event-date IST (`Asia/Kolkata`) submissions (`created_at`/`submission_date`) and resolutions (`resolved_at`/`resolution_date`), including cross-month resolutions.
6. **SLA performance:** Strictly separates **Confirmed Overdue** (open past deadline), **Resolved Past SLA** (completed late), **Predicted At-Risk** (eligible non-overdue open only), missing deadlines/baselines, and historical archive outcomes (**Predicted At-Risk: N/A**). Displays model/fallback/seeded/unknown provenance badges.
7. **Combined interactive filters:** 8 server-side filters (`dataset`, `date_from`, `date_to`, `department_id`, `category_id`, `taluka`, `locality`, `status`) with unsaved-changes hint, validation, and reset.
8. **Aggregate CSV exports:** 9 choices (`all` + 8 sections), RFC-4180, formula-injection neutralization (`'`), UTF-8 BOM for Devanagari, blank suppressed/null cells (never coerced to `0`), and zero citizen PII/descriptions.

Also included: English / Hindi / Marathi UI (`analyticsCopy.ts`), Light & Dark themes, responsive `320px`–`1440px` layouts, collapsible mobile filters, dark-mode-safe scrollbars, loading/empty/401/403/offline/partial-data states.

---

## 2. Architecture & Data Flow
- **Intended production flow:**
  `AdminAnalyticsPage.tsx` → `<AnalyticsDashboardPanel />` → `analyticsService.ts` (`apiClient.ts`) → `GET /api/analytics/{summary,export-bundle}` → `analytics_service.py` (SQL-side filters + privacy suppression) → PostgreSQL/SQLite (`get_db`).
- **Currently tested flow (Phase 5B isolated):**
  `frontend/analytics-connected.html` (`analyticsConnectedMain.tsx`) → `http://127.0.0.1:8001/api/analytics/*` → `tests/analytics_local/run_phase5b_server.py` (test-only `dependency_overrides`) → local SQLite (`.pytest_cache/phase5b_testing/analytics_phase5b.db`).

---

## 3. Analytics-Owned Files
### Backend & API Contract
- `backend/app/schemas/analytics_models.py` — Pydantic request/response schemas and `MIN_PRIVACY_GROUP_SIZE = 5`.
- `backend/app/services/analytics_service.py` — Read-only SQL aggregations, IST event-date trends, latest-prediction tie-breaking, SLA provenance, privacy masking, and export-bundle builder.
- `backend/app/api/analytics_routes.py` — Unmounted FastAPI router with fail-closed `get_analytics_actor`, `get_analytics_db`, and `get_analytics_policy` placeholders.
- `docs/ANALYTICS_API_CONTRACT.md` — Detailed endpoint/schema contract.

### Frontend (production-reusable)
- `frontend/src/types/analytics.ts` — Exact TypeScript mirrors of backend schemas (+ optional dev-only `AnalyticsPreviewModeConfig`).
- `frontend/src/services/analyticsService.ts` — Read-only API client reusing `apiClient.ts` (zero static fallback).
- `frontend/src/utils/analyticsCsv.ts` — Formula-safe RFC-4180 CSV serializer + UTF-8 BOM downloader.
- `frontend/src/i18n/analyticsCopy.ts` — Isolated `en`/`hi`/`mr` dictionary (display-only; preserves canonical IDs/codes).
- `frontend/src/components/analytics/` — Reusable `AnalyticsDashboardPanel` and subcomponents (`FilterBar`, `KpiRow`, `MonthlyTrendChart`, `StatusBreakdown`, `DepartmentBreakdown`, `LocationDistribution`, `CategoryDistribution`, `PrivacyAndSlaNotice`, `ExportMenu`, `StateViews`).

### Dev-Only Preview & Isolated Testing (excluded from `frontend/dist/`)
- `frontend/analytics-preview.html`, `frontend/src/dev/analyticsPreviewMain.tsx`, `frontend/src/dev/analyticsPreviewFixtures.ts` — Static synthetic UI preview (`PREVIEW_STATIC_*` provenance).
- `frontend/analytics-connected.html`, `frontend/src/dev/analyticsConnectedMain.tsx` — Isolated local SQLite connected test UI.
- `tests/test_analytics_module.py` (12 tests), `tests/test_analytics_api.py` (23 tests), `frontend/src/test/AnalyticsDashboardPanel.test.tsx` (13 tests).
- `tests/analytics_local/{setup_phase5b_db.py,run_phase5b_server.py,verify_phase5b_api.py}` + `docs/PHASE5B_LOCAL_TESTING.md`.

---

## 4. API Endpoints & Parameters
Both endpoints accept the same 8 query parameters (`min_group_size` or unknown params → HTTP `422`):
- `GET /api/analytics/summary`
- `GET /api/analytics/export-bundle`

Parameters: `dataset` (`live` | `synthetic_history`), `date_from` (`YYYY-MM-DD`), `date_to` (`YYYY-MM-DD`), `department_id`, `category_id`, `taluka`, `locality`, `status`.
Headers emitted: `Cache-Control: no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`.
Errors: `401` (unauthenticated), `403` (unauthorized role / missing or invalid department scope), `422` (invalid date range or forbidden query param), `503` (DB dependency unconfigured).

---

## 5. Running Standalone Preview & Connected Local Stack
Run from the repository root with the project virtual environment and frontend dependencies already installed. Use separate PowerShell terminals for the long-running servers.

**Terminal 1 — Seed and start the isolated backend:**
```powershell
.\.venv\Scripts\python.exe tests\analytics_local\setup_phase5b_db.py
.\.venv\Scripts\python.exe tests\analytics_local\run_phase5b_server.py
```
Wait until the local server is ready at `127.0.0.1:8001`.

**Terminal 2 — Verify the running API, then start Vite (from repository root):**
```powershell
.\.venv\Scripts\python.exe tests\analytics_local\verify_phase5b_api.py
Set-Location frontend
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```
Both datasets are synthetic: 800 mock historical records and 30 seeded operational test records. The Live label in the connected harness does not indicate actual citizen data.

- **Static preview (synthetic fixtures):** `http://127.0.0.1:5173/analytics-preview.html`
- **Connected local SQLite UI:** `http://127.0.0.1:5173/analytics-connected.html`
- **DB location:** `.pytest_cache/phase5b_testing/analytics_phase5b.db` (gitignored, zero Supabase contact, `SLA_SWEEP_ENABLED=false`).

---

## 6. Proposed Future Integration Steps (Team Lead Execution)
No production code has been modified. To integrate cleanly:
1. **`backend/app/main.py`:** Include `analytics_routes.router`, wiring `get_analytics_db` → `app.db.session.get_db`, `get_analytics_actor` → `app.core.security.get_current_actor`, and `get_analytics_policy` → approved `AnalyticsAuthPolicy`.
2. **`backend/app/core/middleware.py`:** Apply existing `rate_limit_service.py` buckets to `/api/analytics/summary` and stricter limits to `/api/analytics/export-bundle` (mitigates DoS and repeated cross-query differencing).
3. **`frontend/src/pages/admin/AdminAnalyticsPage.tsx`:** Replace client-side `limit=100` aggregations with `<AnalyticsDashboardPanel />` using the actual authenticated role and existing sign-in handler (pass the appropriate props, never hardcode a role) rather than a fixed-role component `` (omit `previewConfig`; keep existing `<Breadcrumbs />` and `STAFF_AUTH_REQUIRED_EVENT`).
4. **Optional `backend/app/core/config.py`:** Add `NoDecode` to `cors_origins: list[str]` to avoid `SettingsError` with comma-separated root `.env` values.
5. **Do not ship** `X-Phase5B-Test-Actor`, `analytics-preview.html`, `analytics-connected.html`, or `tests/analytics_local/` in production authentication paths.

### Compatibility & Overlap Notes
- **Alembic `5f2488e` (`7dee1d8`):** Revision IDs shortened to `<=32` chars (`0008_concurrency_versioning`, `0010_cache_ratelimit_indexes`). Zero column/table impact on `analytics_service.py`; `ix_grievances_dept_status_created_at` directly helps analytics queries.
- **Deployment (`frontend/vercel.json`, `docs/DEMO_AND_DEPLOYMENT.md`):** Vercel SPA rewrite `/(.*)` → `/index.html` and Render Native Python (`--workers 1`, Session Pooler `:5432`, `SLA_SWEEP_ENABLED=true`) require no changes for our module. Remember to verify `CORS_ORIGINS` matches the exact Vercel URL.
- **Existing portals & Karuna (`c353236`):** Anushka's `AdminAnalyticsPage.tsx` and Karuna's `adminAnalytics.ts` / `AdminCharts.tsx` both aggregate client-side over capped lists. Embed `<AnalyticsDashboardPanel />` once in `/admin/analytics` rather than adding a competing route; keep `DepartmentAnalyticsPage.tsx` untouched until overlap with Karuna's PR is resolved. Retain unique teammate features (Karuna's `buildOfficerWorkload` & `AdminInsightsPage`, Anushka's `urgency` chart and raw history table if desired).
- **Yash (`39d005c`):** `Incident` clustering preserves individual `Grievance` rows. Yash's 2-entry `_LOCALITY_ALIASES` (`vazirabad` → `wazirabad`) is duplicate-matching-only; analytics preserves original spellings until a shared alias registry is approved.

---

## 7. Required Role & Permission Decisions
`backend/app/core/security.py` defines `ActorRole = Literal["CITIZEN", "OFFICER", "SUPERVISOR", "HUMAN_REVIEWER", "AI_SYSTEM"]` (no `DISTRICT_ADMIN` role exists today):
- **Proposed policy (pending approval):**
  - `SUPERVISOR` without `department_id`: district-wide analytics (if approved as District Admin).
  - `SUPERVISOR` with `department_id`: own department only *(requires small policy check if supervisors may be dept-pinned)*.
  - `OFFICER`: own department only (`403` when missing/invalid `department_id`).
  - `HUMAN_REVIEWER`, `CITIZEN`, `AI_SYSTEM`, unknown roles: denied (`403`).
  - Unauthenticated: denied (`401`).
- **Current default in `analytics_routes.py`:** Fail-closed (`district_wide_roles=frozenset()`, `department_scoped_roles=frozenset({"OFFICER"})`).

---

## 8. Privacy, Security & PostgreSQL Status
- **Enforced:** Aggregate-only responses, server-controlled `min_group_size >= 5` (`422` on caller override), `<5` & complementary suppression, `Protected (Identity Masked)` aggregation, rare/masked locations omitted from filter options, CSV formula-injection neutralization (`'`), zero hardcoded credentials or production DB URLs.
- **Residual risk:** Single-table cell suppression cannot guarantee complete anonymity against overlapping multi-query differencing. Pair with rate limiting and audit logging in production.
- **PostgreSQL status:** SQLAlchemy queries are intended to be portable, but PostgreSQL compatibility has not been established. **Live PostgreSQL / Supabase execution has NOT yet been verified** (tested on isolated SQLite only).

---

## 9. Verification Results (Phase 6 working tree based on `9d20681`)
| Check | Result |
|---|---|
| `pytest tests/test_analytics_module.py tests/test_analytics_api.py` | **Exit `0` — `35 passed in 19.98s`** |
| `python tests/analytics_local/verify_phase5b_api.py` | **Exit `0` — `ALL PASS`** (`30` seeded operational test records, `800` synthetic historical records, `401`/`403`/`200` auth matrix, `0` PII sentinel leaks) |
| `npx vitest run src/test/AnalyticsDashboardPanel.test.tsx` | **Exit `0` — `13 passed (13) in 5.90s`** |
| `npm run typecheck` | **Exit `0`** |
| `npm run build` | **Exit `0`** (`dist/assets/index-CHl07x1K.js` `985.36 kB`, `index-B4LTUTci.css` `173.99 kB`) |
| Production bundle isolation (`Select-String dist/assets/*.js`) | **`False`** (zero preview/test-actor strings in `dist/`) |
| Full frontend suite *(earlier Phase 5B result on `4da745f`; not rerun in Phase 6)* | `41 passed, 8 failed` (`IntakeIntegration.test.tsx`: 2, `NandedTransformation.test.tsx`: 5 — untouched by commit `325826a`; 1 analytics parallel timeout addressed with `{ timeout: 10000 }`; full-suite stability not reverified) |

---

## 10. Known Limitations & Demo Walkthrough
- **Limitations:** Display-only `hi`/`mr` department/category maps await official government review; `Vazirabad`/`Wazirabad` kept separate; `config.py` `cors_origins` needs `NoDecode` (use process-local JSON override until fixed); live PostgreSQL not yet tested; production router unmounted by design.
- **Demo walkthrough (5 min):**
  1. Follow the two-terminal instructions in Section 5 and open `http://127.0.0.1:5173/analytics-connected.html`.
  2. As `DISTRICT_ADMIN_TEST`, inspect Live (30 synthetic operational test rows, `Kinwat <5`, `Protected=5`, `16` zero-case depts).
  3. Filter `D001` (`30 → 9`), `D009` (empty state), then `Reset` (`30`).
  4. Switch dataset to `Synthetic Archive (Demo)` (`800` rows, `Resolved Past SLA = 324`, `Predicted At-Risk = N/A`).
  5. Switch `Test Actor` to `OFFICER · D001` (scoped `9`), `SUPERVISOR` (`403`), and `Unauthenticated` (`401`).
  6. Switch language (`EN` / `हिंदी` / `मराठी`), toggle Light/Dark, and export a Complete Report CSV.
