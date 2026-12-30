# Extension 04 — Phase 3A Integration Plan & Phase 4 Frontend API Contract

> **Branch:** `feature/pragati-field-verification` (base: `origin/develop` `5f2488e`; reference: `origin/main` `609be7a`).
> **Scope:** Exact shared-file wiring plan, deployment storage strategy, and frontend API contract for Phase 4.

---

## 1. Phase 4 Frontend API Contract

All endpoints require `Authorization: Bearer <jwt>` and return `Cache-Control: no-store`, `Pragma: no-cache`, and `X-Content-Type-Options: nosniff`.

| Method & Endpoint | Auth Role / Scope | Request | Response / Errors |
|---|---|---|---|
| `POST /api/grievances/{id_or_ref}/evidence` | `CITIZEN` (owner, `BEFORE` only), `OFFICER` (dept-pinned), `SUPERVISOR`, `HUMAN_REVIEWER` | `multipart/form-data`: `evidence_role=BEFORE\|AFTER`, `file` (PNG/JPEG/WebP/BMP, **max 5 MB**, **max 20 MP**), optional `Idempotency-Key` header | `201 EvidencePublicOut` (`400`/`403`/`413`/`415`). No `storage_key` returned. |
| `GET /api/grievances/{id_or_ref}/evidence?active_only=false` | Authorized case viewer | Query `active_only` | `200 EvidencePublicOut[]` (`403`). GPS & capture time masked when `identity_hiding` for non-reviewers. |
| `GET /api/evidence/{evidence_id}/content` | Authorized case viewer | Fetch with `Authorization: Bearer` header into Blob URL (revoke on unmount!) | `200` raw image bytes (`403`/`404`). Never pass JWT in URL query strings. |
| `POST /api/grievances/{id_or_ref}/field-verification/run` | `OFFICER` (dept-pinned), `SUPERVISOR`, `HUMAN_REVIEWER` | JSON `{ "officer_remarks": "..." }`, optional `Idempotency-Key` | `200 FieldVerificationResult` (`403`). |
| `GET /api/grievances/{id_or_ref}/field-verification?latest_only=false` | Authorized case viewer | Query `latest_only` | `200 FieldVerificationResult[]` (`403`). |
| `POST /api/grievances/{id_or_ref}/field-verification/request-evidence` | `OFFICER`, `SUPERVISOR`, `HUMAN_REVIEWER` | JSON `{ "reason": ">=5 chars", "requested_items": ["..."] }` | `200 { status, requested_items, reason, closes_grievance: false }`. |
| `POST /api/grievances/{id_or_ref}/field-verification/{verification_id}/review-decision` | `HUMAN_REVIEWER` or `DISTRICT_ADMIN` **only** | JSON `{ "decision": "APPROVED\|REASSIGNED\|INFO_REQUESTED\|REJECTED", "reason": ">=5 chars" }` | `200 ReviewApprovalRecord` (`403` officer self-approve; `409` stale `verification_id`). |
| `GET /api/grievances/{id_or_ref}/field-verification/resolution-gate` | Authorized case viewer | — | `200 ResolutionGateEvaluation` (`allowed`, `blocking_reason_code`, `approval_invalidated_by_new_evidence`). |

### Verification States & UI Badges
- `PLAUSIBLE_EVIDENCE` — Emerald/Teal advisory badge (*explicitly displays: "Advisory only — does not certify physical repair"*).
- `ADDITIONAL_EVIDENCE_REQUIRED` — Amber badge (*non-accusatory: missing metadata / unclear image / missing BEFORE photo*).
- `HUMAN_REVIEW_REQUIRED` — Rose/Amber alert badge (*routes to Human Reviewer Portal; resolution locked*).

### Portal Integration Points (Compatible With Latest `origin/main` Redesigns `ce0128e` & `609be7a`)
Use **neutral Civic Public-Service Tailwind classes** (`rounded-xl`, `border-slate-200`, `bg-white`, `dark:border-slate-800`, `dark:bg-[#111C33]`) rather than legacy `midnights-*` classes so components drop cleanly into `origin/main`!

1. **Citizen Portal (`CitizenIntakePage.tsx` / `FileUpload.tsx` — optional in Phase 4):** Replace disabled notice inside `FileUpload.tsx` only after backend mount approval; keep text-only fallback if upload skipped.
2. **Officer Portal (`OfficerGrievanceDetailPage.tsx`):** Insert `<FieldVerificationPanel />` right above the action panel / inside Section D (on `main` `609be7a`, right before the sticky action card `id="officer-remarks-textarea"`).
3. **Human Reviewer Portal (`HumanReviewDashboardPage.tsx`):** Render `<FieldVerificationReviewCard />` inside any task whose `reason_codes` includes `FIELD_EVIDENCE_REVIEW_REQUIRED`.

---

## 2. Production Storage Compatibility (Render / Vercel / Supabase)

- **Local dev/demo:** `LocalSafeEvidenceStorage` writes to `E:\HackFusion4\mastermind-ai\data\evidence_store\` (now ignored in `.gitignore`).
- **Render limitation:** Render Free/Starter filesystems are **ephemeral** — local disk evidence files are lost on restart/redeploy and cannot be shared across multiple replicas.
- **Recommended future production backend:** Implement a `SupabasePrivateStorageBackend` behind the existing `EvidenceStorageBackend` protocol using a **private Supabase Storage bucket** + short-lived signed URLs or authenticated backend proxy streaming (requiring `SUPABASE_SERVICE_ROLE_KEY` on backend only — **zero public bucket**).

---

## 3. Concurrency & Race-Condition Note for `grievance_service.py` Hook

When calling `evaluate_resolution_gate()` inside `update_grievance_status()`:
- Acquire the existing `lock_grievance_for_update(db, resolved_gid)` **FIRST** (already done on line 376 of `grievance_service.py`), **then** check the active `GrievanceEvidenceRow` IDs, latest `FieldVerificationRow`, and matching `FieldEvidenceApprovalRow` inside the **same DB transaction** — preventing a concurrent evidence upload from swapping out an approved photo mid-closure!
- On `upload_evidence()`, acquire the same canonical grievance lock before incrementing `evidence_version` and deactivating prior rows so concurrent uploads cannot collide on `UNIQUE(grievance_id, evidence_role, evidence_version)`.
