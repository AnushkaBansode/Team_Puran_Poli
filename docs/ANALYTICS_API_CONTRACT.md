# Analytics API Contract — MASTERmind AI (Phase 2B Implemented, Unmounted)

> **Status:** **IMPLEMENTED / UNMOUNTED** in [analytics_routes.py](../backend/app/api/analytics_routes.py).
> Do **not** register in `backend/app/main.py` until the team approves the authoritative district-administrator role mapping and integration plan.
>
> **Core modules:** [analytics_models.py](../backend/app/schemas/analytics_models.py) · [analytics_service.py](../backend/app/services/analytics_service.py) · [analytics_routes.py](../backend/app/api/analytics_routes.py)

---

## 1. Implemented Endpoints (Unmounted Router)

Prefix: `/api/analytics` (router tag: `Analytics (Unmounted)`).

Security headers applied to all responses:
- `Cache-Control: no-store`
- `Pragma: no-cache`
- `X-Content-Type-Options: nosniff`

### 1.1 `GET /api/analytics/summary`
Returns strictly read-only, aggregate-only grievance analytics (`AnalyticsSummaryOut`) computed in `Asia/Kolkata` (IST).

### 1.2 `GET /api/analytics/export-bundle`
Returns sanitized aggregate export tables (`AnalyticsExportBundleOut`) using the **exact same** authorization, validation, privacy suppression, and `compute_analytics_summary` pipeline as `/api/analytics/summary` (zero duplicated calculation logic).

- Sections: `summary`, `departments`, `statuses`, `talukas`, `localities`, `categories`, `monthly_trends`, `sla_performance`.
- CSV serialization guidance (Phase 3): preserve `metadata_notes` (source, timezone, date semantics, privacy notices, rounding note) and neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).

---

## 2. Authorization & Fail-Closed Integration Design

`analytics_routes.py` uses three injectable FastAPI dependencies so it stays decoupled from `app.core.config` and `app.db.session` until mount time:

| Dependency | Unmounted Default (Fail-Closed) | Approved Mount-Time Wiring |
|---|---|---|
| `get_analytics_actor` | Always raises `401 Unauthorized` (`AUTHENTICATION_REQUIRED`) | Override with adapter calling `app.core.security.get_current_actor` returning `AnalyticsActorContext` |
| `get_analytics_db` | Always raises `503 Service Unavailable` (`ANALYTICS_DB_UNAVAILABLE`) | Override with `app.db.session.get_db` |
| `get_analytics_policy` | `AnalyticsAuthPolicy(district_wide_roles=frozenset(), department_scoped_roles=frozenset({"OFFICER"}), min_group_size=5)` | Explicitly configure approved `district_wide_roles` after team RBAC confirmation |

### Default Role Behavior
- **`district_wide_roles` is EMPTY by default.** Neither `SUPERVISOR` nor any other role is assumed equivalent to district administrator.
- **`OFFICER`** is department-scoped only and **must** carry a valid non-empty `department_id` (not `"UNASSIGNED"`). Missing, blank, or `"UNASSIGNED"` department scope returns **`403 Forbidden`** (`ANALYTICS_DEPARTMENT_SCOPE_REQUIRED`) in **all** environments.
- Cross-department filter attempts (e.g., `?department_id=D002` or `?department_id=UNASSIGNED` when scoped to `D001`) return **`403 Forbidden`**.
- **`HUMAN_REVIEWER`**, **`CITIZEN`**, **`AI_SYSTEM`**, and unknown roles are **denied (`403 Forbidden`) by default**.
- `AnalyticsAuthPolicy` rejects `min_group_size < 5` with `ValueError`.

---

## 3. Caller Query Parameters (`AnalyticsFilterParams`)

| Parameter | Type | Default | Validation |
|---|---|---|---|
| `dataset` | `"live" \| "synthetic_history"` | `"live"` | Strictly separates live citizen data from `SYNTHETIC_DEMO` archive. |
| `date_from` | `YYYY-MM-DD` (optional) | `null` | Inclusive start date in `Asia/Kolkata`. |
| `date_to` | `YYYY-MM-DD` (optional) | `null` | Inclusive end date in `Asia/Kolkata`. Must satisfy `date_from <= date_to`. `date.max` handled safely. |
| `department_id` | `string` (optional) | `null` | Exact ID (e.g. `D001`) or `UNASSIGNED` (live only). Must match caller scope if enforced. |
| `category_id` | `string` (optional) | `null` | Exact ID (e.g. `C001`) or `UNRESOLVED` (live only). |
| `taluka` | `string` (optional) | `null` | Case-insensitive exact match against non-masked effective taluka label (anti-oracle). |
| `locality` | `string` (optional) | `null` | Case-insensitive exact match against non-masked effective locality label (anti-oracle). |
| `status` | `string` (optional) | `null` | Validated strictly against selected dataset's canonical status enum. |

**Strict parameter rejection:** `_reject_unexpected_query_params` checks **all** incoming query keys against the 8 parameters above. Any attempt to pass `min_group_size`, `enforced_department_id`, or any unknown key is explicitly rejected with **`422 Unprocessable Entity`** (never silently ignored).

### HTTP Error Responses
| Status | Condition |
|---|---|
| `401 Unauthorized` | Auth dependency unconfigured or missing/invalid/expired bearer token (once mounted). |
| `403 Forbidden` | Unapproved role, missing/invalid officer department scope, or cross-department filter attempt. |
| `422 Unprocessable Entity` | Unknown/server-controlled query param (`min_group_size`, etc.), `date_from > date_to`, invalid `status`, invalid `dataset`, or malformed date. |
| `500 Internal Server Error` | Sanitized generic error (`ANALYTICS_QUERY_FAILED` / `ANALYTICS_CONFIGURATION_ERROR`) — never leaks stack traces, DB URIs, or exception strings. |
| `503 Service Unavailable` | DB dependency unconfigured. |

---

## 4. Date-Filter Semantics & Status Reconciliation

- **Monthly trends (`monthly_trends`):** **Event-date semantics** in `Asia/Kolkata`:
  - `submissions`: created/submitted in `[date_from, date_to]`.
  - `resolutions`: resolved/closed grievances with `resolved_at`/`resolution_date` in `[date_from, date_to]` (includes pre-range submissions resolved in range; excludes resolutions after `date_to`).
  - `net_change = submissions - resolutions`.
- **All other metrics** (`status_summary`, `department_stats`, `taluka_distribution`, `locality_distribution`, `category_distribution`, `sla_performance`): **submission cohort** submitted within `[date_from, date_to]` (IST).
- **Status grouping:**
  - `live`: `pending = SUBMITTED, TRIAGED, ASSIGNED, IN_PROGRESS, WAITING_FOR_CITIZEN, HUMAN_REVIEW`; `resolved = RESOLVED, CLOSED`; `other = any non-canonical status`.
  - `synthetic_history`: `pending = Submitted, In Progress`; `resolved = Resolved, Closed`; `other = any non-canonical status`.

---

## 5. Privacy Controls & Residual Risk

1. **Zero PII / free-text projection:** Excluded fields listed in `EXCLUDED_PII_FIELDS`; citizen IDs, references, session IDs, and descriptions never leave the DB.
2. **Server-controlled small-group suppression (`min_group_size >= 5`):** Primary suppression hides small taluka/locality cells (`<5`), complementary suppression hides the smallest unsuppressed peer when exactly one cell is primary-suppressed, and narrow queries with sensitive/masked rows suppress summary/department/category/trend/SLA counts (including resolution-only narrow slices).
3. **Filter-option protection & anti-oracle:** Rare (`<5`) and `identity_hiding=True` locations are omitted from `filter_options`; raw masked locations never match filter queries.
4. **Residual cross-query differencing risk:** Single-table and complementary suppression do **not** provide mathematical differential privacy. Overlapping date ranges or repeated multi-filter intersections can still enable indirect inference; production mitigations include strict role restriction, analytics query audit logging, and rate limiting.

---

## 6. Safe Local Testing Approach (Pre-Existing `CORS_ORIGINS` Issue)

During Phase 2A inspection, importing `app.core.config.Settings` / `app.db.session` raised `pydantic_settings.exceptions.SettingsError` for `cors_origins` when the root `.env` uses a comma-separated or empty value format (`list[str]` lacks `NoDecode` in `backend/app/core/config.py`).

**Safe testing approach without modifying shared files or `.env`:**
- Mount `app.api.analytics_routes.router` on a standalone `FastAPI()` instance in tests (see [test_analytics_api.py](../tests/test_analytics_api.py)).
- Override `get_analytics_actor`, `get_analytics_db` (ephemeral SQLite engine created directly via SQLAlchemy `create_engine`), and `get_analytics_policy`.
- Keep pytest cache and temp dirs on `E:` drive:
  ```powershell
  .\.venv\Scripts\python.exe -m pytest tests/test_analytics_module.py tests/test_analytics_api.py -v --basetemp=E:\HackFusion4\mastermind-ai\.pytest_cache\analytics_tmp -o cache_dir=E:\HackFusion4\mastermind-ai\.pytest_cache
  ```

---

## 7. Remaining Integration Blockers (Before Mounting in `main.py`)

1. **Authoritative District Admin role confirmation:** Team must approve exact role(s) for `AnalyticsAuthPolicy.district_wide_roles` (and confirm whether `SUPERVISOR` is district-wide or scoped, and whether `HUMAN_REVIEWER` stays excluded).
2. **Alignment with `origin/feature/anushka-core` (`cc36c8c`):** Wire `get_analytics_actor` to `get_current_actor` and confirm whether `urgency_distribution` should be added for `DepartmentAnalyticsPage.tsx` parity (excluded from Phase 2B scope).
3. **Pre-existing `CORS_ORIGINS` config bug:** Resolve `NoDecode` / env parsing in `backend/app/core/config.py` (or standardize `.env` JSON format) before full `app.main` integration testing.
4. **Operational hardening on mount:** Consider rate limiting and read-audit logging on `/api/analytics/*` to mitigate cross-query differencing.
