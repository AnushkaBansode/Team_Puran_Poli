# Extension 04 — Phase 2: Independent Backend Foundation & Image Verification Engine

> **Branch:** `feature/pragati-field-verification` (based on `origin/develop` `5f2488e`).
> **Scope:** Independent backend foundation, private local storage, CPU-only forensic engine, mocked multimodal interface, isolated SQLite repository, and local tests. Shared ORM models, Alembic migrations, `routes.py`, `grievance_service.py`, `llm_client.py`, and frontend portals were **not** modified in this phase.

---

## Modules Created

| File | Responsibility |
|---|---|
| `backend/app/schemas/field_verification_models.py` | Pydantic schemas (`EvidenceRecord`, `EvidencePublicOut`, `FieldVerificationResult`, `GrievancePolicySnapshot`, `ReviewApprovalRecord`, `ResolutionGateEvaluation`, `GeminiVisualComparisonResult`) |
| `backend/app/services/evidence_storage.py` | `EvidenceStorageBackend` protocol + `LocalSafeEvidenceStorage` (UUID keys, traversal guard, atomic write, max-size check, rejects `frontend/public` & `frontend/dist`) |
| `backend/app/services/image_forensics.py` | Magic-byte validation, decompression-bomb guard, pure-Python EXIF parser, SHA-256 (on raw bytes prior to transforms), 64-bit dHash/pHash (`scipy.fft.dct`), 5-region sub-crop hashes + bidirectional multi-scale sliding-window NCC, blur/brightness quality metrics, Pillow adapter auto-activation |
| `backend/app/services/field_verification_repository.py` | `EvidenceRepository` protocol + `InMemoryEvidenceRepository` + isolated `SqliteEvidenceRepository` |
| `backend/app/services/field_verification_gemini.py` | `FieldVerificationVisionClient` protocol + `MockVisionClient` + `GeminiVisionAdapter` (wraps existing `GeminiStructuredClient` without editing `llm_client.py`, uses `extra="ignore"`, treats complaint & embedded image text as untrusted data) |
| `backend/app/services/field_verification_service.py` | `FieldVerificationService` orchestration, privacy-redacted cross-case reuse matching, idempotency, review-approval version pinning, and `evaluate_resolution_gate()` contract |
| `tests/test_extension04_field_verification.py` | Isolated local test suite covering all 20 scenarios using synthetic PNG/EXIF/JPEG fixtures on `E:` drive |

---

## Storage & Dependency Notes

- **Local storage warning:** `LocalSafeEvidenceStorage` is for local hackathon dev/demo only. It is **not** durable across ephemeral container restarts or multi-replica deployments. Add `data/evidence_store/` to `.gitignore` when Phase 3 is approved.
- **Pillow (`pillow>=11.0.0,<13.0.0`):** Currently **not installed** in `.venv` (awaiting explicit approval).
  - Without Pillow: full pixel decoding works for 8-bit PNG and uncompressed BMP; JPEG/WebP support magic-byte validation, dimensions, SHA-256, and EXIF extraction (`pixels_decoded=False` reported transparently).
  - With Pillow: `_decode_with_pillow()` activates automatically for full JPEG, PNG, WebP, and BMP decoding + EXIF orientation transpose.

---

## Heuristic Thresholds & Honest Limitations

- `SHA-256`: detects byte-identical reuse regardless of filename.
- `dHash` / `pHash`: Hamming `<= 8/64` flags `NEAR_DUPLICATE_HASH` (resized/recompressed/minor edits). Weak against heavy cropping.
- `Sub-crop dHash` (`<= 6/64`) + `Multi-scale NCC` (`>= 0.85`, texture std guard `>= 12.0`): catches many cropped copies (55%–75% scales). Extreme rotation, perspective warp, occlusion, or tiny (<25% area) crops can escape detection.
- `EXIF metadata`: treated as **supporting evidence only**. Missing timestamp/GPS or blurry/dark images produce `ADDITIONAL_EVIDENCE_REQUIRED` — never accusations of fraud.
- `Advisory invariant`: `PLAUSIBLE_EVIDENCE` never certifies that a physical repair occurred.

---

## Phase 3 Integration Checklist (Awaiting Team Approval)

1. Approve & install `pillow>=11.0.0,<13.0.0` in `.venv` + `backend/requirements.txt` (using `E:\HackFusion4\cache\pip`).
2. Approve Alembic migration revision/parent (note: `develop` head is `0010_cache_ratelimit_indexes`; `main` already has `0011_staff_accounts`).
3. Register `GrievanceEvidence`, `FieldVerification`, and `FieldEvidenceApproval` ORM models in `backend/app/db/models.py`.
4. Mount dedicated `field_verification_routes.py` in `backend/app/main.py` and add `.gitignore` entry for `data/evidence_store/`.
5. Wire `evaluate_resolution_gate()` into `grievance_service.update_grievance_status()` (~15 lines) and auto-create `HumanReview` (`FIELD_EVIDENCE_REVIEW_REQUIRED`) when outcome is `HUMAN_REVIEW_REQUIRED`.
6. Build Officer & Human Reviewer portal panels (`FieldVerificationPanel.tsx`, `FieldVerificationReviewCard.tsx`).
