# Extension 04 — `origin/main` Integration Guide & Team-Lead Handoff

- **PR Branch:** `feature/pragati-field-verification` → **Target:** `develop` (`5f2488e`)
- **Latest Committed HEAD:** `8229936` (**5 commits** ahead of `origin/develop`)
  - `8229936` Finalize Extension 04 anti-spoofing safeguards and historical review consistency
  - `e4060de` Complete Extension 04 portal integration private evidence storage and verification safeguards
  - `fdb2fa1` Integrate Extension 04 with application APIs authorization and resolution workflow
  - `43d283e` Implement Extension 04 evidence persistence APIs and verification guards
  - `efcf764` Implement Extension 04 field verification backend foundation
- **Reference `origin/main` checked:** `9a37148` (33 commits ahead of `develop`)
- **Unrelated analytics files (`tests/analytics_local/`):** untouched and excluded from this PR.
- **No `main` commits are merged into this branch** so the PR to `develop` contains only Extension 04 changes.

---

## 1. Historical Review Isolation & Safeguards (Committed in `8229936`)

### Historical Review Snapshot Pinning
- **`linked_review_id` API exposure & persistence:** Exposed existing `linked_review_id` columns on `FieldVerificationResult` and `ReviewApprovalRecord` (`backend/app/schemas/field_verification_models.py`, `backend/app/services/field_verification_orm.py`) with zero schema migration. `_sync_linked_human_review()` in `backend/app/services/field_verification_wiring.py` also persists `approval_row.linked_review_id` when unset so new approvals are doubly linked.
- **Exact BEFORE/AFTER evidence version pinning:** `FieldVerificationReviewCard` accepts `reviewId` and `isHistorical`, fetches full verification history (`latestOnly = !reviewId`), and pins each card to its own verification snapshot via `linked_review_id` (displaying that snapshot's exact `before_evidence_version`, `after_evidence_version`, protected photographs, forensic findings, and recorded decision — never bleeding a newer review's decision or replacement photo onto an older card).
- **Current vs. historical badges:** `HumanReviewDashboardPage` computes `latestReviewIdByGrievance` across all loaded `tasks` (independent of search/status filters) and labels multi-review cases with **`Current Review`** vs. **`Previous Review · Read-Only`**.
- **Read-only historical decisions:** Superseded cards render in neutral slate styling, suppress `onGateChange`, disable the notes textarea, omit Approve / Request Additional Evidence / Reject buttons, and never fall back to displaying a newer verification snapshot if no snapshot is linked. All legitimate historical review rows, evidence versions, and audit records are preserved intact.

### Core Safeguards to Preserve During Integration
- **Backend resolution and closure guards:** Direct `RESOLVED` and `CLOSED` API calls are enforced server-side inside `grievance_service.py` and reject non-compliant grievances (e.g. `409 FIELD_VERIFICATION_REJECTED`, `EVIDENCE_UPDATED_REVERIFICATION_REQUIRED`, `ADDITIONAL_EVIDENCE_REQUESTED_BY_REVIEWER`, `FIELD_VERIFICATION_REVIEW_REQUIRED`). AI findings never independently resolve or close a grievance.
- **Frontend fail-safe resolution gate:** Both `OfficerGrievanceDetailPage` (`RESOLVED`/`CLOSED` select options and `Mark Resolved`) and `HumanReviewDashboardPage` (`Resolve Approved Case` / `Close Approved Case` post-approval buttons) disable resolution/closure when the authoritative field evidence gate is blocked or still loading, clearly separating **Routing Review** approval from **Field Evidence** approval.
- **Reviewer decision locking & rejection persistence:** Repeat decisions on the same verification snapshot return `409 DECISION_ALREADY_RECORDED`. Re-running verification on an unchanged rejected evidence pair preserves `PRIOR_REJECTION_STILL_ACTIVE`, avoids re-enqueueing duplicate `PENDING` reviews, and blocks approving the rerun with `409 EVIDENCE_PAIR_PREVIOUSLY_REJECTED`.
- **Additional evidence request ownership:** `INFO_REQUESTED` captures `evidence_target` (`OFFICER_AFTER` | `CITIZEN_BEFORE` | `BOTH`). `OFFICER_AFTER` keeps the grievance `IN_PROGRESS` for officer replacement evidence rather than misleadingly switching to `WAITING_FOR_CITIZEN`.
- **Replacement evidence invalidation & fresh verification:** Uploading a new BEFORE or AFTER version preserves prior versions immutably, invalidates prior verification/approval/rejection state for the old pair, and requires fresh verification (and review when flagged) before resolution.
- **Cropped-copy anti-spoofing & RBAC alignment:** Anti-aliased Pillow `Image.Resampling.LANCZOS` thumbnail resizing in `image_forensics.py` detects high-frequency offset crops without lowering `CROP_NCC_THRESHOLD` (`0.85`). Production `_enforce_evidence_access()` requires non-empty `department_id` on `OFFICER` accounts (`OFFICER_DEPARTMENT_SCOPE_REQUIRED`), matching `origin/main` while preserving district-admin `SUPERVISOR` access.

---

## 2. Five Confirmed Content Conflicts When Merging `develop` → `main`

Keep `origin/main`'s redesigned portal JSX intact in all four frontend files and mount Extension 04 as targeted components/hooks **without** dropping any safeguards from Section 1:

| File | Conflict Cause | Recommended Minimal Resolution |
| --- | --- | --- |
| `backend/app/main.py` | `main` mounts `recurrence_router` (E06); E04 mounts `field_verification_router` + `dependency_overrides` | Keep **all four routers** (`api_router`, `intake_router`, `recurrence_router`, `field_verification_router`) and E04 `dependency_overrides.update(build_fv_dependency_overrides(...))`. Zero route overlap. |
| `frontend/src/pages/CitizenIntakePage.tsx` | `main` civic redesign (`rounded-2xl border bg-white dark:bg-[#111C33]`); still renders disabled `<FileUpload />` on Stage 1 | Keep `main`'s redesigned JSX; mount `<CitizenEvidenceUpload mode="deferred" />` on Stage 1, call `uploadPendingEvidence()` after `confirmAndSubmitDraft()`, and mount `<CitizenEvidenceUpload mode="track" />` on the receipt view. |
| `frontend/src/pages/CitizenTrackingPage.tsx` | `main` civic redesign | Keep `main`'s redesigned JSX; mount `<CitizenEvidenceUpload mode="track" grievanceIdOrRef={...} />` directly above `<SlaRiskCard />`. |
| `frontend/src/pages/officer/OfficerGrievanceDetailPage.tsx` | `main` teal civic redesign (`#officer-remarks-textarea`, `isResolveLockedByPolicy`, `markResolvedBtn`) | Keep `main`'s redesigned JSX; mount `<FieldVerificationPanel />` above `<SlaRiskCard />`, store `fvGate` state, and enforce `isResolveLocked = isResolveLockedByPolicy \|\| (fvGate !== null && !fvGate.allowed)` on `RESOLVED`/`CLOSED` options and `markResolvedBtn` (preserving replacement-evidence invalidation and fresh-verification prompts). |
| `frontend/src/pages/human-review/HumanReviewDashboardPage.tsx` | `main` governance redesign (`1,099` changed lines) + E04 review-gate, per-task error, and historical review isolation updates | Keep `main`'s redesigned layout/table; port these targeted pieces onto it: (1) `latestReviewIdByGrievance` / `reviewCountByGrievance` calculation across all `tasks` with **`Current Review`** vs. **`Previous Review · Read-Only`** badges; (2) `<FieldVerificationReviewCard reviewId={task.review_id} isHistorical={isHistoricalReview} />` with `useRef`-guarded `onGateChange` suppressed on historical cards; (3) `blockedByEvidenceGate` disabling `resolvePostApprovalBtn`/`closePostApprovalBtn` + amber `evidenceBlockedResolveNote` (and read-only lock when `isHistoricalReview`); (4) `Routing Review:` & `Classification Confidence:` labels; (5) per-task `errorByReview`/`feedbackByReview` with dismiss `×`; (6) readable `formatVerificationReasonCode()` badges with raw code `title`. |

---

## 3. Four Auto-Merged Overlapping Files (Semantic Verification)

1. **`backend/app/db/models.py`** — Low risk. `main` adds `StaffAccount`; E04 adds disjoint `GrievanceEvidence`, `FieldVerification`, `FieldEvidenceApproval`.
2. **`backend/requirements.txt`** — Zero conflict. Both change `psycopg>=3.2.0` → `psycopg[binary]>=3.2.0`; E04 adds `pillow==12.3.0`.
3. **`backend/app/services/grievance_service.py`** — Aligned.
   - E04's `_enforce_evidence_access()` enforces `OFFICER_DEPARTMENT_SCOPE_REQUIRED` in production for `OFFICER` without `department_id`, matching `origin/main` verbatim (while keeping district-admin `SUPERVISOR` with `department_id=None` authorized).
   - Both `main`'s manual `HUMAN_REVIEW` transition and E04's `ExistingHumanReviewBridge` check `pending_review is None` before creating a `HumanReview` row, avoiding duplicate pending queue entries.
4. **`frontend/src/test/PortalsRedesign.test.tsx`** — **Update 1 assertion after merge:** `origin/main` still asserts `/document & image attachment storage is not yet enabled/i` on `/citizen/register-grievance`; update it to match the live `CitizenEvidenceUpload` widget.

---

## 4. Verification Summary: Automated vs. Manually Verified

### Automated Tests Passed (Local Isolated SQLite / jsdom)
- **Backend Extension 04 targeted suites:**
  - `tests/test_extension04_final_guards.py`, `tests/test_extension04_app_integration.py`, `tests/test_extension04_phase3_integration.py`, `tests/test_extension04_phase4_backend.py`: **`18 passed`** after the historical review fix (covering `linked_review_id` exposure/linking, stale snapshot `409`, `FIELD_VERIFICATION_REJECTED` on `RESOLVED`/`CLOSED`, `OFFICER_DEPARTMENT_SCOPE_REQUIRED`, and anti-aliased LANCZOS crop detection with unchanged `0.85` threshold).
  - Earlier full Extension 04 backend run prior to the final historical-review test addition passed all `test_extension04_*` suites.
- **Frontend tests & build:**
  - `vitest run src/test/FieldVerification.test.tsx src/test/PortalsRedesign.test.tsx`: **`12 passed (12)`** (8/8 `FieldVerification.test.tsx` including historical vs. current review card isolation; 4/4 `PortalsRedesign.test.tsx`).
  - `npm run typecheck` (`tsc -b --noEmit`): **0 errors**.
  - `npm run build` (`tsc -b && vite build`): **PASSED** (`1681` modules, `dist/assets/index-B8gtJ-n9.js`).

### Manually Verified Demonstrations (Isolated Local Demo, `127.0.0.1:8014` / `127.0.0.1:5174`)
- Local demo accounts are provisioned solely inside the isolated local launcher (`E:\HackFusion4\extension04-demo\setup_and_run_demo.py`); **plaintext demo credentials are intentionally omitted from repository documentation.**
- Confirmed working manually:
  - **Exact duplicate detection** (`GRV-DEMO-REUSE`, `GRV-REAL-GPS` replacement AFTER v2 matching `GRV-REAL-REPAIR`).
  - **Cropped image reuse detection** (`GRV-REAL-CROP`: actual 75% offset crop caught via LANCZOS NCC `~0.95 >= 0.85`).
  - **GPS mismatch detection** (`GRV-REAL-GPS` AFTER v1 carrying synthetic Pune EXIF ~370.20 km outside Nanded district envelope).
  - **Historical review isolation** (`GRV-REAL-GPS` renders two separate review cards pinned to their own verification IDs, AFTER v1 vs. v2 photos, findings, and recorded decisions).
  - **Read-only historical decisions** (older `INFO_REQUESTED` card displays read-only with decision controls removed; rejection keeps grievance `IN_PROGRESS` and blocks resolution).
- **Important disclosure on `GRV-REAL-REPAIR`:** The existing Wikimedia Commons demo photos `01_BEFORE_damaged_road.jpg` (Bengaluru, `CC BY-SA 4.0`, `Gangaasoonu`) and `02_AFTER_repaired_road.jpg` (Kolkata, `CC BY 3.0`, `Biswarup Ganguly`) depict **different physical locations**. Do **not** present them as a genuine verified same-site repair. All demo EXIF GPS/timestamps are synthetic metadata, and local AI evaluations come from the explicitly labelled **`MockVisionClient`** (`ai_assessment_status="MOCKED"`), not live Gemini.

### Not Yet Performed / Unverified
- Post-merge tests against `origin/main` (`9a37148`) after resolving the 5 content conflicts.
- Live PostgreSQL migration execution (`upgrade`/`downgrade`) and live multi-replica concurrency checks.
- Live Gemini multimodal API comparison (`GEMINI_API_KEY` intentionally disabled in local testing).
- Durable private object storage (e.g., private Supabase Storage bucket) upload/retrieval tests.
- End-to-end manual walkthrough using a genuine same-site BEFORE/AFTER repair photo pair.

---

## 5. Remaining Integration Requirements

1. **Coordinated Alembic migration:**
   - `origin/develop` head: `0010_cache_ratelimit_indexes`
   - `origin/main` head: `0011_staff_accounts` (`down_revision = "0010_cache_ratelimit_indexes"`)
   - `origin/codex/extension-07-clean` head: `0011_extension07_reopen_escalation` (`down_revision = "0010_cache_ratelimit_indexes"`) — **colliding `0011` head**
   - Extension 04 intentionally ships **no** migration file yet. After confirming merge order, keep `0011_staff_accounts`, re-parent E07 if needed, and add one single additive E04 migration (`0012_field_verification` or `0013_field_verification`) creating `grievance_evidence`, `field_verifications`, and `field_evidence_approvals`. Verify `alembic heads` returns exactly one head before migrating any shared PostgreSQL DB.
2. **Extension 01 authoritative policy provider:** Mount the active provider onto `app.state.evidence_policy_provider` implementing `resolve_evidence_policy(grievance_id=..., category_id=..., taluka=...)`. Without it, `resolve_policy_from_db()` falls back conservatively to the DB `CategoryMaster` row without silently bypassing required evidence checks.
3. **Private durable evidence storage:** Configure `EVIDENCE_STORAGE_BACKEND=supabase` (private bucket) and `EVIDENCE_REQUIRE_DURABLE_STORAGE=true` in production. `LocalSafeEvidenceStorage` is strictly for local/demo isolation.
4. **Compatibility with latest `main` portal designs:** Resolve the 5 confirmed conflicts (Section 2), update the single `PortalsRedesign.test.tsx` assertion (Section 3), and re-run E04 + E06 + frontend suites on the integrated branch.
5. **Live Gemini verification:** Supply `GEMINI_API_KEY` in a controlled environment and validate `GeminiVisionAdapter` response parsing, timeout handling, and sensitive-case privacy blocking (`build_production_fv_service()` never instantiates `MockVisionClient`).
6. **Valid same-site repair-to-resolution demo:** Replace the separate-location Wikimedia sample pair with genuine same-site BEFORE/AFTER photographs when presenting a verified physical repair end to end.
