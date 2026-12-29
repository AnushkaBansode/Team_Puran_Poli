"""Extension 04 core orchestration service — Field Verification and Anti-Spoofing.

Independent of shared routes, ORM models, and Alembic migrations for Phase 2.
All forensic rules are deterministic, explainable, and non-accusatory:
- Missing timestamps, missing GPS, or unclear images request MORE evidence — they never prove fraud.
- AI findings alone never certify or close a grievance.
- Doubtful / reused / cropped / conflicting evidence sets HUMAN_REVIEW_REQUIRED.
- Sensitive / identity-hiding cases never transmit images to external AI services.
- Cross-department / sensitive reused-image matches redact unrelated case references.
- Approvals are pinned to an exact verification_id & evidence_version pair; uploading new
  evidence invalidates prior approvals for resolution gating while preserving full history.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from app.schemas.field_verification_models import (
    ActorRef,
    EvidencePublicOut,
    EvidenceRecord,
    EvidenceRole,
    FieldVerificationResult,
    GrievancePolicySnapshot,
    ResolutionGateEvaluation,
    ReviewApprovalRecord,
    SimilarityMatch,
    VerificationFinding,
    VerificationOutcome,
)
from app.services.evidence_storage import (
    EvidenceStorageBackend,
    contains_path_traversal_hint,
    sanitize_display_filename,
)
from app.services.field_verification_gemini import (
    FieldVerificationVisionClient,
    VisionUnavailableError,
)
from app.services.field_verification_repository import EvidenceRepository
from app.services.image_forensics import (
    CROP_NCC_THRESHOLD,
    MAX_IMAGE_BYTES_DEFAULT,
    MAX_IMAGE_DIMENSION_DEFAULT,
    MAX_IMAGE_PIXELS_DEFAULT,
    NEAR_DUP_HAMMING_POSSIBLE,
    NEAR_DUP_HAMMING_STRONG,
    SUBCROP_HAMMING_STRONG,
    assess_image_quality,
    compute_image_fingerprints,
    compute_thumbnail_similarity,
    detect_cropped_copy_ncc,
    hamming_distance_hex,
    haversine_km,
    is_within_nanded_envelope,
    lookup_taluka_centroid,
    validate_and_decode_image,
)

# Configurable metadata comparison tolerances
MAX_BEFORE_AFTER_GPS_KM = 2.0
MAX_TALUKA_CENTROID_GPS_KM = 35.0  # broad rural taluka envelope
MAX_CAPTURE_CLOCK_SKEW_MINUTES = 60
BEFORE_AFTER_IDENTICAL_CORR_THRESHOLD = 0.985


class EvidenceAccessError(PermissionError):
    """Raised when an actor attempts an unauthorized upload or evidence read."""


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _enforce_evidence_access(
    actor: ActorRef,
    policy: GrievancePolicySnapshot,
    *,
    action: str,
    evidence_role: EvidenceRole | None = None,
) -> None:
    """Hierarchical-RBAC-compatible access guard (works on both develop and main)."""
    role = actor.actor_type.upper()
    if role == "AI_SYSTEM":
        raise EvidenceAccessError("AI_SYSTEM cannot directly upload or approve field evidence.")
    if role == "CITIZEN":
        if action == "upload" and evidence_role == "BEFORE":
            return
        if action == "read":
            return
        raise EvidenceAccessError("Citizens may only upload BEFORE complaint evidence.")
    if role == "HUMAN_REVIEWER" or actor.is_district_admin:
        return
    if role in {"OFFICER", "SUPERVISOR"}:
        if actor.department_id and policy.department_id and actor.department_id != policy.department_id:
            raise EvidenceAccessError(
                "CROSS_DEPARTMENT_ACCESS_FORBIDDEN: Staff may only access evidence in their department."
            )
        return
    raise EvidenceAccessError(f"Role '{actor.actor_type}' is not authorized for evidence {action}.")


def to_public_evidence(
    record: EvidenceRecord,
    *,
    actor: ActorRef,
    content_endpoint_prefix: str = "/api/evidence",
) -> EvidencePublicOut:
    """Convert internal EvidenceRecord to safe public API output (hides storage_key)."""
    mask_meta = bool(record.identity_hiding and not actor.is_privileged_reviewer)
    return EvidencePublicOut(
        evidence_id=record.evidence_id,
        grievance_id=record.grievance_id,
        public_reference=record.public_reference,
        evidence_role=record.evidence_role,
        evidence_version=record.evidence_version,
        is_active=record.is_active,
        uploaded_by_actor_type=record.uploaded_by_actor_type,
        uploaded_at=record.uploaded_at,
        mime_type=record.mime_type,
        image_format=record.image_format,
        file_size_bytes=record.file_size_bytes,
        width=record.quality.width,
        height=record.quality.height,
        sha256_prefix=record.sha256_hash[:12],
        has_capture_timestamp=record.exif.has_timestamp,
        captured_at=None if mask_meta else record.exif.captured_at,
        has_gps=record.exif.has_gps,
        gps_lat=None if mask_meta else record.exif.gps_lat,
        gps_lon=None if mask_meta else record.exif.gps_lon,
        quality_issues=list(record.quality.quality_issues),
        metadata_masked=mask_meta,
        content_endpoint=f"{content_endpoint_prefix}/{record.evidence_id}/content",
    )


def _format_matched_reference(
    candidate: EvidenceRecord,
    *,
    actor: ActorRef,
    current_grievance_id: str,
) -> tuple[str, bool]:
    """Redact unrelated/cross-department/sensitive public references to prevent oracle leaks."""
    if candidate.grievance_id == current_grievance_id:
        return candidate.public_reference, False
    if actor.is_privileged_reviewer:
        return candidate.public_reference, False
    if candidate.sensitive or candidate.identity_hiding:
        return "Restricted (Protected Case)", True
    if actor.department_id and candidate.uploaded_by_department_id and actor.department_id != candidate.uploaded_by_department_id:
        return "Restricted (Other Department)", True
    if not actor.department_id:
        return "Restricted (Prior Case)", True
    return candidate.public_reference, False


class FieldVerificationService:
    """Self-contained Extension 04 backend service (repository + storage + optional vision client)."""

    def __init__(
        self,
        *,
        repository: EvidenceRepository,
        storage: EvidenceStorageBackend,
        vision_client: FieldVerificationVisionClient | None = None,
        max_file_bytes: int = MAX_IMAGE_BYTES_DEFAULT,
        max_pixels: int = MAX_IMAGE_PIXELS_DEFAULT,
        max_dimension: int = MAX_IMAGE_DIMENSION_DEFAULT,
    ) -> None:
        self.repository = repository
        self.storage = storage
        self.vision_client = vision_client
        self.max_file_bytes = max_file_bytes
        self.max_pixels = max_pixels
        self.max_dimension = max_dimension

    def upload_evidence(
        self,
        *,
        grievance_id: str,
        public_reference: str,
        evidence_role: EvidenceRole,
        raw_bytes: bytes,
        original_filename: str | None,
        actor: ActorRef,
        policy: GrievancePolicySnapshot,
        idempotency_key: str | None = None,
        now: datetime | None = None,
    ) -> tuple[EvidenceRecord, bool]:
        """Validate, hash (before transforms), store privately, and version an evidence image.

        Returns (record, was_idempotent_replay).
        """
        _enforce_evidence_access(actor, policy, action="upload", evidence_role=evidence_role)
        clean_idem = (idempotency_key or "").strip() or None
        if clean_idem:
            existing = self.repository.get_evidence_by_idempotency(grievance_id, clean_idem)
            if existing is not None:
                return existing, True

        if contains_path_traversal_hint(original_filename):
            # Reject explicit traversal/absolute path attempts early rather than silently accepting.
            raise ValueError("UNSAFE_FILENAME: Filename contains disallowed path traversal or drive components.")

        decoded = validate_and_decode_image(
            raw_bytes,
            max_file_bytes=self.max_file_bytes,
            max_pixels=self.max_pixels,
            max_dimension=self.max_dimension,
        )
        # Preserve original bytes intact; compute SHA-256 BEFORE any analysis orientation transforms.
        fingerprints = compute_image_fingerprints(raw_bytes, decoded)
        quality = assess_image_quality(decoded)

        storage_key = self.storage.save_bytes(
            data=raw_bytes,
            image_format=decoded.image_format,
            expected_sha256=fingerprints.sha256_hash,
        )

        existing_role = self.repository.list_evidence_for_grievance(grievance_id, role=evidence_role)
        next_version = (max(e.evidence_version for e in existing_role) + 1) if existing_role else 1

        record = EvidenceRecord(
            evidence_id=str(uuid4()),
            grievance_id=grievance_id,
            public_reference=public_reference,
            evidence_role=evidence_role,
            evidence_version=next_version,
            is_active=True,
            uploaded_by_actor_type=actor.actor_type,
            uploaded_by_actor_id=actor.actor_id,
            uploaded_by_department_id=actor.department_id or policy.department_id,
            uploaded_at=_ensure_utc(now) or _utcnow(),
            idempotency_key=clean_idem,
            original_filename_sanitized=sanitize_display_filename(original_filename),
            mime_type=decoded.mime_type,
            image_format=decoded.image_format,
            file_size_bytes=len(raw_bytes),
            storage_key=storage_key,
            sha256_hash=fingerprints.sha256_hash,
            fingerprints=fingerprints,
            quality=quality,
            exif=decoded.exif,
            sensitive=policy.sensitive,
            identity_hiding=policy.identity_hiding,
            decoder_used=decoded.decoder_used,
        )
        try:
            self.repository.save_evidence(record, deactivate_previous_role=True)
        except Exception:
            self.storage.delete(storage_key)
            raise
        return record, False

    def _find_reuse_and_similarity_matches(
        self,
        *,
        after_rec: EvidenceRecord,
        before_rec: EvidenceRecord | None,
        actor: ActorRef,
    ) -> list[SimilarityMatch]:
        matches: list[SimilarityMatch] = []
        all_candidates = self.repository.list_all_evidence_for_matching()

        for cand in all_candidates:
            if cand.evidence_id == after_rec.evidence_id:
                continue
            # Ignore older superseded retry uploads of the same grievance+role+same hash if flagged identical?
            # Still flag BEFORE vs AFTER identical on the same grievance!
            same_grv = cand.grievance_id == after_rec.grievance_id
            if same_grv and cand.evidence_role == after_rec.evidence_role:
                # Officer replacing same role with exact same file is noted as non-fresh re-upload only if diff version.
                continue

            ref_label, redacted = _format_matched_reference(
                cand, actor=actor, current_grievance_id=after_rec.grievance_id
            )

            # 1. Exact SHA-256 reuse
            if cand.sha256_hash == after_rec.sha256_hash:
                is_ba_identical = same_grv and cand.evidence_role == "BEFORE"
                matches.append(
                    SimilarityMatch(
                        match_kind="BEFORE_AFTER_IDENTICAL" if is_ba_identical else "EXACT_SHA256",
                        matched_evidence_id=None if redacted else cand.evidence_id,
                        matched_grievance_ref=ref_label,
                        matched_role=None if redacted else cand.evidence_role,
                        same_grievance=same_grv,
                        is_redacted=redacted,
                        similarity_score=1.0,
                        hamming_distance=0,
                        explanation=(
                            "AFTER photo is byte-for-byte identical to the BEFORE photo."
                            if is_ba_identical
                            else f"AFTER photo is byte-for-byte identical (SHA-256 match) to existing evidence ({ref_label})."
                        ),
                    )
                )
                continue

            # 2. Whole-image near-duplicate (resized / recompressed / minor edits)
            d_dist = hamming_distance_hex(after_rec.fingerprints.dhash_64, cand.fingerprints.dhash_64)
            p_dist = hamming_distance_hex(after_rec.fingerprints.phash_64, cand.fingerprints.phash_64)
            valid_dists = [x for x in (d_dist, p_dist) if x is not None]
            best_dist = min(valid_dists) if valid_dists else None

            if best_dist is not None and best_dist <= NEAR_DUP_HAMMING_POSSIBLE:
                # On the same BEFORE/AFTER pair, moderate similarity can just be the same fixed street/scene;
                # only flag BEFORE_AFTER_UNCHANGED if BOTH hashes are very close AND thumbnail correlation >= threshold.
                if same_grv and cand.evidence_role == "BEFORE":
                    thumb_corr = compute_thumbnail_similarity(after_rec.fingerprints, cand.fingerprints)
                    if best_dist <= 4 and (thumb_corr is None or thumb_corr >= BEFORE_AFTER_IDENTICAL_CORR_THRESHOLD):
                        matches.append(
                            SimilarityMatch(
                                match_kind="BEFORE_AFTER_UNCHANGED",
                                matched_evidence_id=cand.evidence_id,
                                matched_grievance_ref=ref_label,
                                matched_role="BEFORE",
                                same_grievance=True,
                                is_redacted=False,
                                similarity_score=round(1.0 - best_dist / 64.0, 4),
                                hamming_distance=best_dist,
                                explanation=(
                                    f"AFTER photo appears nearly identical to BEFORE photo (hash distance={best_dist}/64"
                                    + (f", correlation={thumb_corr:.2f}" if thumb_corr is not None else "")
                                    + "); minimal visible change detected."
                                ),
                            )
                        )
                    continue

                if best_dist <= NEAR_DUP_HAMMING_STRONG:
                    matches.append(
                        SimilarityMatch(
                            match_kind="NEAR_DUPLICATE_HASH",
                            matched_evidence_id=None if redacted else cand.evidence_id,
                            matched_grievance_ref=ref_label,
                            matched_role=None if redacted else cand.evidence_role,
                            same_grievance=same_grv,
                            is_redacted=redacted,
                            similarity_score=round(1.0 - best_dist / 64.0, 4),
                            hamming_distance=best_dist,
                            explanation=(
                                f"Potential resized, recompressed, or slightly edited copy of existing evidence "
                                f"({ref_label}; min perceptual Hamming distance={best_dist}/64)."
                            ),
                        )
                    )
                    continue

            # 3. Cropped-copy detection (cross-grievance only; same-case scene overlap is expected)
            if not same_grv:
                # 3a. Overlapping sub-crop hash check
                best_sub_dist = 64
                best_sub_region: str | None = None
                for reg_a, hash_a in after_rec.fingerprints.subcrop_dhashes.items():
                    dist_full = hamming_distance_hex(hash_a, cand.fingerprints.dhash_64)
                    if dist_full is not None and dist_full < best_sub_dist:
                        best_sub_dist = dist_full
                        best_sub_region = f"after.{reg_a}~cand.full"
                for reg_c, hash_c in cand.fingerprints.subcrop_dhashes.items():
                    dist_full = hamming_distance_hex(after_rec.fingerprints.dhash_64, hash_c)
                    if dist_full is not None and dist_full < best_sub_dist:
                        best_sub_dist = dist_full
                        best_sub_region = f"after.full~cand.{reg_c}"

                if best_sub_dist <= SUBCROP_HAMMING_STRONG:
                    matches.append(
                        SimilarityMatch(
                            match_kind="POTENTIAL_CROP_SUBHASH",
                            matched_evidence_id=None if redacted else cand.evidence_id,
                            matched_grievance_ref=ref_label,
                            matched_role=None if redacted else cand.evidence_role,
                            same_grievance=False,
                            is_redacted=redacted,
                            similarity_score=round(1.0 - best_sub_dist / 64.0, 4),
                            hamming_distance=best_sub_dist,
                            matched_region=best_sub_region,
                            explanation=(
                                f"Potential cropped copy matching region '{best_sub_region}' of existing evidence "
                                f"({ref_label}; sub-hash distance={best_sub_dist}/64). Requires human confirmation."
                            ),
                        )
                    )
                    continue

                # 3b. Multi-scale sliding-window NCC crop check (texture-variance guarded)
                ncc_score, ncc_region = detect_cropped_copy_ncc(after_rec.fingerprints, cand.fingerprints)
                if ncc_score >= CROP_NCC_THRESHOLD:
                    matches.append(
                        SimilarityMatch(
                            match_kind="POTENTIAL_CROP_NCC",
                            matched_evidence_id=None if redacted else cand.evidence_id,
                            matched_grievance_ref=ref_label,
                            matched_role=None if redacted else cand.evidence_role,
                            same_grievance=False,
                            is_redacted=redacted,
                            similarity_score=round(max(0.0, min(1.0, ncc_score)), 4),
                            ncc_score=ncc_score,
                            matched_region=ncc_region,
                            explanation=(
                                f"Potential cropped/zoomed copy detected via multi-scale region correlation "
                                f"(NCC={ncc_score:.2f} at {ncc_region}) against existing evidence ({ref_label}). "
                                "Automated crop matching is advisory and requires human review."
                            ),
                        )
                    )

        return matches

    def run_field_verification(
        self,
        *,
        grievance_id: str,
        public_reference: str,
        complaint_text: str,
        category_label: str,
        officer_remarks: str,
        actor: ActorRef,
        policy: GrievancePolicySnapshot,
        idempotency_key: str | None = None,
        now: datetime | None = None,
    ) -> tuple[FieldVerificationResult, bool]:
        """Run deterministic forensic checks + optional vision comparison.

        Returns (result, was_idempotent_replay).
        """
        _enforce_evidence_access(actor, policy, action="verify")
        clean_idem = (idempotency_key or "").strip() or None
        if clean_idem:
            existing = self.repository.get_verification_by_idempotency(grievance_id, clean_idem)
            if existing is not None:
                return existing, True

        eval_time = _ensure_utc(now) or _utcnow()
        active_before_list = self.repository.list_evidence_for_grievance(
            grievance_id, role="BEFORE", active_only=True
        )
        active_after_list = self.repository.list_evidence_for_grievance(
            grievance_id, role="AFTER", active_only=True
        )
        before_rec = active_before_list[-1] if active_before_list else None
        after_rec = active_after_list[-1] if active_after_list else None

        matched: list[VerificationFinding] = []
        changed: list[VerificationFinding] = []
        suspicious: list[VerificationFinding] = []
        uncertain: list[VerificationFinding] = []
        missing: list[str] = []
        reasons: list[str] = []
        similarity_matches: list[SimilarityMatch] = []
        dist_ba: float | None = None
        dist_ref: float | None = None
        ai_status: Any = "NOT_INVOKED"

        if after_rec is None:
            missing.append("AFTER_PHOTO_MISSING")
            uncertain.append(
                VerificationFinding(
                    code="MISSING_AFTER_PHOTO",
                    category="MISSING_EVIDENCE",
                    severity="WARNING",
                    summary="No officer AFTER repair photograph has been uploaded yet.",
                )
            )
            reasons.append("Repair photo evidence is missing; cannot assess reported repair.")
            result = FieldVerificationResult(
                verification_id=str(uuid4()),
                grievance_id=grievance_id,
                public_reference=public_reference,
                policy_version=policy.policy_version,
                evidence_mode=policy.evidence_mode,
                before_evidence_id=before_rec.evidence_id if before_rec else None,
                before_evidence_version=before_rec.evidence_version if before_rec else None,
                after_evidence_id=None,
                after_evidence_version=None,
                idempotency_key=clean_idem,
                outcome="ADDITIONAL_EVIDENCE_REQUIRED",
                human_review_required=False,
                additional_evidence_required=True,
                ai_assessment_status="NOT_INVOKED",
                matched=matched,
                appeared_changed=changed,
                suspicious=suspicious,
                uncertain=uncertain,
                missing_evidence=missing,
                supporting_reasons=reasons,
                recommended_next_action="Upload a clear AFTER repair photograph and re-run verification.",
                created_by_actor_id=actor.actor_id,
                created_at=eval_time,
            )
            return self.repository.save_verification(result), False

        if before_rec is None:
            missing.append("BEFORE_PHOTO_MISSING")
            uncertain.append(
                VerificationFinding(
                    code="MISSING_BEFORE_PHOTO",
                    category="MISSING_EVIDENCE",
                    severity="UNCERTAIN",
                    summary=(
                        "No BEFORE complaint photograph is available for side-by-side comparison. "
                        "This indicates incomplete evidence, not misconduct."
                    ),
                )
            )

        # 1. Exact, near-duplicate, and crop reuse detection
        similarity_matches = self._find_reuse_and_similarity_matches(
            after_rec=after_rec, before_rec=before_rec, actor=actor
        )
        for m in similarity_matches:
            suspicious.append(
                VerificationFinding(
                    code=m.match_kind,
                    category="SUSPICIOUS",
                    severity="SUSPICIOUS",
                    summary=m.explanation,
                    details={
                        "matched_grievance_ref": m.matched_grievance_ref,
                        "similarity_score": m.similarity_score,
                        "hamming_distance": m.hamming_distance,
                        "ncc_score": m.ncc_score,
                        "matched_region": m.matched_region,
                        "is_redacted": m.is_redacted,
                    },
                )
            )

        # 2. Image quality checks (uncertainty/more-evidence ONLY, never fraud accusation)
        for label, rec in (("BEFORE", before_rec), ("AFTER", after_rec)):
            if rec is None:
                continue
            if not rec.quality.pixels_decoded:
                uncertain.append(
                    VerificationFinding(
                        code=f"{label}_PIXELS_NOT_DECODED",
                        category="UNCERTAIN",
                        severity="UNCERTAIN",
                        summary=(
                            f"{label} image ({rec.image_format}) header & SHA-256 verified, "
                            "but pixel-level similarity/clarity checks await Pillow decoder approval."
                        ),
                    )
                )
            elif rec.quality.quality_issues:
                for q_msg in rec.quality.quality_issues:
                    uncertain.append(
                        VerificationFinding(
                            code=f"{label}_IMAGE_QUALITY_LOW",
                            category="UNCERTAIN",
                            severity="WARNING",
                            summary=f"{label} photo quality indicator: {q_msg} Requesting clearer evidence does not imply cheating.",
                        )
                    )
            else:
                matched.append(
                    VerificationFinding(
                        code=f"{label}_IMAGE_QUALITY_OK",
                        category="MATCHED",
                        severity="INFO",
                        summary=f"{label} photo clarity and resolution ({rec.quality.width}x{rec.quality.height}px) are sufficient for review.",
                    )
                )

        # 3. Local before vs after change indicator
        if before_rec is not None and before_rec.quality.pixels_decoded and after_rec.quality.pixels_decoded:
            corr = compute_thumbnail_similarity(before_rec.fingerprints, after_rec.fingerprints)
            if corr is not None:
                changed.append(
                    VerificationFinding(
                        code="LOCAL_PIXEL_CHANGE_ESTIMATE",
                        category="CHANGED",
                        severity="INFO",
                        summary=(
                            f"Local visual correlation between BEFORE and AFTER thumbnails is {corr:.2f} "
                            "(pixel correlation alone cannot prove repair quality or that the same defect was fixed)."
                        ),
                        details={"thumbnail_correlation": corr},
                    )
                )

        # 4. EXIF Timestamp checks (capture time vs upload time)
        submitted_at = _ensure_utc(policy.submitted_at)
        if not after_rec.exif.has_timestamp or after_rec.exif.captured_at is None:
            missing.append("AFTER_CAPTURE_TIMESTAMP_MISSING")
            uncertain.append(
                VerificationFinding(
                    code="MISSING_CAPTURE_TIMESTAMP",
                    category="UNCERTAIN",
                    severity="UNCERTAIN",
                    summary=(
                        "EXIF capture timestamp is missing from AFTER photo (common when images are forwarded "
                        "via messaging apps). Upload timestamp is recorded separately; missing metadata does not prove cheating."
                    ),
                    details={"uploaded_at": after_rec.uploaded_at.isoformat()},
                )
            )
        else:
            cap = _ensure_utc(after_rec.exif.captured_at)
            assert cap is not None
            if submitted_at and cap < (submitted_at - timedelta(minutes=MAX_CAPTURE_CLOCK_SKEW_MINUTES)):
                suspicious.append(
                    VerificationFinding(
                        code="CAPTURED_BEFORE_COMPLAINT",
                        category="SUSPICIOUS",
                        severity="SUSPICIOUS",
                        summary=(
                            f"AFTER photo EXIF capture time ({cap.isoformat()}) predates complaint submission "
                            f"({submitted_at.isoformat()}) by more than {MAX_CAPTURE_CLOCK_SKEW_MINUTES} minutes. "
                            "Metadata can also reflect incorrect device clock settings; human review recommended."
                        ),
                        details={
                            "captured_at": cap.isoformat(),
                            "submitted_at": submitted_at.isoformat(),
                            "uploaded_at": after_rec.uploaded_at.isoformat(),
                        },
                    )
                )
            elif cap > (after_rec.uploaded_at + timedelta(minutes=MAX_CAPTURE_CLOCK_SKEW_MINUTES)):
                suspicious.append(
                    VerificationFinding(
                        code="CAPTURE_TIME_IN_FUTURE",
                        category="SUSPICIOUS",
                        severity="WARNING",
                        summary=(
                            f"AFTER photo EXIF capture time ({cap.isoformat()}) is later than upload time "
                            f"({after_rec.uploaded_at.isoformat()}), indicating possible clock skew or edited metadata."
                        ),
                    )
                )
            else:
                matched.append(
                    VerificationFinding(
                        code="TIMESTAMP_CONSISTENT",
                        category="MATCHED",
                        severity="INFO",
                        summary=(
                            f"AFTER photo EXIF capture time ({cap.isoformat()}) is chronologically consistent "
                            f"with submission/upload (source={after_rec.exif.timestamp_source}; metadata is supporting evidence only)."
                        ),
                    )
                )

        # 5. EXIF GPS checks (supporting evidence only)
        if not after_rec.exif.has_gps or after_rec.exif.gps_lat is None or after_rec.exif.gps_lon is None:
            missing.append("AFTER_GPS_MISSING")
            uncertain.append(
                VerificationFinding(
                    code="MISSING_GPS_METADATA",
                    category="UNCERTAIN",
                    severity="UNCERTAIN",
                    summary=(
                        "EXIF GPS coordinates are absent from AFTER photo. Missing GPS is common and is a reason "
                        "to request corroborating evidence, not proof of spoofing."
                    ),
                )
            )
        else:
            alat, alon = after_rec.exif.gps_lat, after_rec.exif.gps_lon
            if not is_within_nanded_envelope(alat, alon):
                suspicious.append(
                    VerificationFinding(
                        code="GPS_OUTSIDE_DISTRICT_ENVELOPE",
                        category="SUSPICIOUS",
                        severity="SUSPICIOUS",
                        summary=(
                            "AFTER photo GPS coordinates fall outside the coarse Nanded district bounding box "
                            "(requires human verification; coordinates may be spoofed or device GPS inaccurate)."
                        ),
                    )
                )
            else:
                matched.append(
                    VerificationFinding(
                        code="GPS_WITHIN_DISTRICT_ENVELOPE",
                        category="MATCHED",
                        severity="INFO",
                        summary="AFTER photo GPS coordinates fall within the coarse Nanded district envelope.",
                    )
                )

            if before_rec and before_rec.exif.has_gps and before_rec.exif.gps_lat is not None and before_rec.exif.gps_lon is not None:
                dist_ba = haversine_km(before_rec.exif.gps_lat, before_rec.exif.gps_lon, alat, alon)
                if dist_ba > MAX_BEFORE_AFTER_GPS_KM:
                    suspicious.append(
                        VerificationFinding(
                            code="GPS_MISMATCH_BEFORE_AFTER",
                            category="SUSPICIOUS",
                            severity="SUSPICIOUS",
                            summary=(
                                f"AFTER photo GPS is approximately {dist_ba:.2f} km away from the BEFORE photo GPS "
                                f"(threshold={MAX_BEFORE_AFTER_GPS_KM:.1f} km)."
                            ),
                            details={"distance_km": dist_ba},
                        )
                    )
                else:
                    matched.append(
                        VerificationFinding(
                            code="GPS_MATCH_BEFORE_AFTER",
                            category="MATCHED",
                            severity="INFO",
                            summary=f"AFTER photo GPS is within {dist_ba:.2f} km of the BEFORE photo GPS.",
                            details={"distance_km": dist_ba},
                        )
                    )

            ref_coords = (
                (policy.reference_lat, policy.reference_lon)
                if (policy.reference_lat is not None and policy.reference_lon is not None)
                else lookup_taluka_centroid(policy.broad_location_taluka)
            )
            if ref_coords is not None:
                dist_ref = haversine_km(ref_coords[0], ref_coords[1], alat, alon)
                max_ref = 3.0 if policy.reference_lat is not None else MAX_TALUKA_CENTROID_GPS_KM
                if dist_ref > max_ref:
                    suspicious.append(
                        VerificationFinding(
                            code="GPS_MISMATCH_COMPLAINT_LOCATION",
                            category="SUSPICIOUS",
                            severity="SUSPICIOUS",
                            summary=(
                                f"AFTER photo GPS is {dist_ref:.2f} km from the reference complaint location "
                                f"(threshold={max_ref:.1f} km)."
                            ),
                            details={"distance_km": dist_ref},
                        )
                    )
                else:
                    matched.append(
                        VerificationFinding(
                            code="GPS_MATCH_COMPLAINT_AREA",
                            category="MATCHED",
                            severity="INFO",
                            summary=f"AFTER photo GPS is consistent with complaint area ({dist_ref:.2f} km from reference).",
                            details={"distance_km": dist_ref},
                        )
                    )

        # 6. Optional multimodal vision comparison (blocked strictly for sensitive / identity-hiding)
        if self.vision_client is not None:
            allow_external = not (policy.sensitive or policy.identity_hiding)
            if not allow_external:
                ai_status = "BLOCKED_PRIVACY"
                uncertain.append(
                    VerificationFinding(
                        code="AI_VISION_BLOCKED_SENSITIVE",
                        category="UNCERTAIN",
                        severity="INFO",
                        summary="External AI visual analysis was skipped to protect sensitive / identity-hidden grievance data.",
                    )
                )
            else:
                try:
                    before_bytes = self.storage.read_bytes(before_rec.storage_key) if before_rec else None
                    after_bytes = self.storage.read_bytes(after_rec.storage_key)
                    ai_res = self.vision_client.compare_evidence_images(
                        complaint_text=complaint_text,
                        category_label=category_label,
                        officer_remarks=officer_remarks,
                        before_bytes=before_bytes,
                        before_mime=before_rec.mime_type if before_rec else None,
                        after_bytes=after_bytes,
                        after_mime=after_rec.mime_type,
                        allow_external=True,
                    )
                    ai_status = "MOCKED" if getattr(self.vision_client, "is_mock", False) else "COMPLETED"
                    if ai_res.observed_changes:
                        changed.append(
                            VerificationFinding(
                                code="AI_OBSERVED_CHANGES",
                                category="CHANGED",
                                severity="INFO",
                                summary=ai_res.observed_changes,
                                details={"advisory_confidence": ai_res.advisory_confidence},
                            )
                        )
                    if ai_res.prompt_injection_detected:
                        suspicious.append(
                            VerificationFinding(
                                code="PROMPT_INJECTION_IN_EVIDENCE",
                                category="SUSPICIOUS",
                                severity="SUSPICIOUS",
                                summary=(
                                    "Embedded instruction-like text was detected in complaint or photo content; "
                                    "treated strictly as untrusted data and flagged for human review."
                                ),
                            )
                        )
                    if ai_res.same_issue_or_location is False or ai_res.relevant_to_complaint is False:
                        suspicious.append(
                            VerificationFinding(
                                code="AI_VISUAL_MISMATCH",
                                category="SUSPICIOUS",
                                severity="SUSPICIOUS",
                                summary="Advisory visual comparison indicates AFTER photo may not match the reported complaint or BEFORE scene.",
                            )
                        )
                    elif ai_res.same_issue_or_location is True and ai_res.change_consistent_with_repair is True:
                        matched.append(
                            VerificationFinding(
                                code="AI_REPAIR_CONSISTENT_ADVISORY",
                                category="MATCHED",
                                severity="INFO",
                                summary="Advisory visual comparison appears consistent with the reported repair (does not certify physical completion).",
                                details={"advisory_confidence": ai_res.advisory_confidence},
                            )
                        )
                    elif ai_res.change_consistent_with_repair is False:
                        suspicious.append(
                            VerificationFinding(
                                code="AI_NO_REPAIR_CHANGE_VISIBLE",
                                category="SUSPICIOUS",
                                severity="SUSPICIOUS",
                                summary="Advisory visual comparison did not observe changes consistent with the reported repair.",
                            )
                        )
                    if ai_res.image_clarity_sufficient is False:
                        uncertain.append(
                            VerificationFinding(
                                code="AI_IMAGE_UNCLEAR",
                                category="UNCERTAIN",
                                severity="WARNING",
                                summary="Visual clarity appears insufficient to assess repair confidently. Please provide a clearer photo.",
                            )
                        )
                    for note in ai_res.suspicious_observations:
                        suspicious.append(
                            VerificationFinding(
                                code="AI_SUSPICIOUS_OBSERVATION",
                                category="SUSPICIOUS",
                                severity="SUSPICIOUS",
                                summary=note,
                            )
                        )
                    for note in ai_res.uncertainties:
                        uncertain.append(
                            VerificationFinding(
                                code="AI_UNCERTAINTY",
                                category="UNCERTAIN",
                                severity="UNCERTAIN",
                                summary=note,
                            )
                        )
                except VisionUnavailableError as exc:
                    ai_status = "UNAVAILABLE_FALLBACK"
                    uncertain.append(
                        VerificationFinding(
                            code="AI_VISION_UNAVAILABLE",
                            category="UNCERTAIN",
                            severity="UNCERTAIN",
                            summary=f"Multimodal AI comparison unavailable ({exc}); deterministic local checks still applied.",
                        )
                    )
                except Exception as exc:
                    ai_status = "FAILED_FALLBACK"
                    uncertain.append(
                        VerificationFinding(
                            code="AI_VISION_FAILED",
                            category="UNCERTAIN",
                            severity="WARNING",
                            summary=(
                                f"Multimodal AI comparison failed safely ({type(exc).__name__}); "
                                "no visual repair claim was fabricated. Deterministic checks remain active."
                            ),
                        )
                    )

        # 7. Deterministic outcome decision (AI can escalate, NEVER clear deterministic flags)
        has_suspicious = len(suspicious) > 0
        has_quality_or_missing_issue = bool(
            (before_rec is None and policy.evidence_mode == "before_after")
            or any(
                f.code.endswith(("QUALITY_LOW", "IMAGE_UNCLEAR", "PIXELS_NOT_DECODED"))
                for f in uncertain
            )
            or "AFTER_CAPTURE_TIMESTAMP_MISSING" in missing
            or "AFTER_GPS_MISSING" in missing
        )

        if has_suspicious:
            outcome: VerificationOutcome = "HUMAN_REVIEW_REQUIRED"
            human_review_required = True
            additional_required = False
            reasons.append("One or more suspicious reuse, crop, visual mismatch, or metadata conflicts require human review.")
            next_action = (
                "Route to Human Reviewer Portal with both photos, metadata summary, and forensic findings. "
                "Do not close this grievance until an authorized reviewer records a decision."
            )
        elif policy.sensitive or policy.identity_hiding or not policy.auto_resolution_allowed or policy.require_review:
            outcome = "HUMAN_REVIEW_REQUIRED"
            human_review_required = True
            additional_required = has_quality_or_missing_issue
            reasons.append("Active grievance policy requires human review regardless of visual evidence.")
            next_action = "Route to authorized Human Reviewer under active policy protection."
        elif has_quality_or_missing_issue:
            outcome = "ADDITIONAL_EVIDENCE_REQUIRED"
            human_review_required = False
            additional_required = True
            reasons.append("Evidence is incomplete, unclear, or missing supporting metadata (not proof of misconduct).")
            next_action = "Request a clearer photo and/or missing BEFORE photo and capture metadata before closure."
        else:
            outcome = "PLAUSIBLE_EVIDENCE"
            human_review_required = False
            additional_required = False
            reasons.append(
                "No reuse, crop, or metadata conflicts detected. AI/forensic findings remain advisory and do not certify repair."
            )
            next_action = (
                "Proceed with officer verification note and standard workflow safeguards. "
                "AI assessment alone cannot close the grievance."
            )

        result = FieldVerificationResult(
            verification_id=str(uuid4()),
            grievance_id=grievance_id,
            public_reference=public_reference,
            policy_version=policy.policy_version,
            evidence_mode=policy.evidence_mode,
            before_evidence_id=before_rec.evidence_id if before_rec else None,
            before_evidence_version=before_rec.evidence_version if before_rec else None,
            after_evidence_id=after_rec.evidence_id,
            after_evidence_version=after_rec.evidence_version,
            idempotency_key=clean_idem,
            outcome=outcome,
            human_review_required=human_review_required,
            additional_evidence_required=additional_required,
            ai_assessment_status=ai_status,
            matched=matched,
            appeared_changed=changed,
            suspicious=suspicious,
            uncertain=uncertain,
            missing_evidence=missing,
            supporting_reasons=reasons,
            similarity_matches=similarity_matches,
            distance_km_before_after=dist_ba,
            distance_km_from_reference=dist_ref,
            recommended_next_action=next_action,
            created_by_actor_id=actor.actor_id,
            created_at=eval_time,
        )
        return self.repository.save_verification(result), False

    def record_review_approval(
        self,
        *,
        grievance_id: str,
        verification_id: str,
        decision: str,
        reason: str,
        actor: ActorRef,
        policy: GrievancePolicySnapshot,
        now: datetime | None = None,
    ) -> ReviewApprovalRecord:
        """Pin a human-reviewer decision to the exact verification_id & evidence versions."""
        if not actor.is_privileged_reviewer:
            raise EvidenceAccessError("Only HUMAN_REVIEWER or District Admin may approve field evidence.")
        latest = self.repository.get_latest_verification(grievance_id)
        if latest is None or latest.verification_id != verification_id:
            raise ValueError(
                "STALE_VERIFICATION: Approval must target the current latest verification record for this grievance."
            )
        approval = ReviewApprovalRecord(
            approval_id=str(uuid4()),
            grievance_id=grievance_id,
            verification_id=latest.verification_id,
            before_evidence_id=latest.before_evidence_id,
            before_evidence_version=latest.before_evidence_version,
            after_evidence_id=latest.after_evidence_id,
            after_evidence_version=latest.after_evidence_version,
            reviewer_actor_id=actor.actor_id,
            decision=decision,  # type: ignore[arg-type]
            reason=reason.strip(),
            decided_at=_ensure_utc(now) or _utcnow(),
        )
        return self.repository.save_review_approval(approval)

    def evaluate_resolution_gate(
        self,
        *,
        grievance_id: str,
        policy: GrievancePolicySnapshot,
        actor: ActorRef,
    ) -> ResolutionGateEvaluation:
        """Pure contract for Phase 3 integration into `grievance_service.update_grievance_status()`.

        Guarantees:
        - `AI_SYSTEM` can NEVER resolve/close based on field verification alone.
        - Mandatory `before_after` evidence cannot be bypassed.
        - Replacing evidence invalidates earlier approvals pinned to prior versions.
        - Doubtful evidence (`HUMAN_REVIEW_REQUIRED`) blocks closure until matching approval exists.
        """
        if actor.actor_type.upper() == "AI_SYSTEM":
            return ResolutionGateEvaluation(
                allowed=False,
                blocking_reason_code="AI_CANNOT_CERTIFY_REPAIR",
                message="AI field-verification findings alone cannot resolve or close a grievance.",
                requires_human_review=True,
            )

        active_before = self.repository.list_evidence_for_grievance(grievance_id, role="BEFORE", active_only=True)
        active_after = self.repository.list_evidence_for_grievance(grievance_id, role="AFTER", active_only=True)
        cur_before = active_before[-1] if active_before else None
        cur_after = active_after[-1] if active_after else None
        cur_versions = {
            "before_version": cur_before.evidence_version if cur_before else None,
            "after_version": cur_after.evidence_version if cur_after else None,
        }

        if policy.evidence_mode == "before_after" and (cur_before is None or cur_after is None):
            return ResolutionGateEvaluation(
                allowed=False,
                blocking_reason_code="MANDATORY_BEFORE_AFTER_EVIDENCE_MISSING",
                message="Active policy requires both BEFORE and AFTER photographs before resolving.",
                active_evidence_versions=cur_versions,
            )

        latest = self.repository.get_latest_verification(grievance_id)
        if latest is None:
            if policy.evidence_mode == "before_after":
                return ResolutionGateEvaluation(
                    allowed=False,
                    blocking_reason_code="FIELD_VERIFICATION_NOT_RUN",
                    message="Field verification must be run on the submitted BEFORE/AFTER photos before resolving.",
                    active_evidence_versions=cur_versions,
                )
            return ResolutionGateEvaluation(
                allowed=True,
                message="No field verification required under active evidence_mode.",
                active_evidence_versions=cur_versions,
            )

        # Evidence replacement invalidates previous verification & approvals.
        evidence_changed = (
            latest.before_evidence_id != (cur_before.evidence_id if cur_before else None)
            or latest.after_evidence_id != (cur_after.evidence_id if cur_after else None)
        )
        if evidence_changed:
            return ResolutionGateEvaluation(
                allowed=False,
                blocking_reason_code="EVIDENCE_UPDATED_REVERIFICATION_REQUIRED",
                message="Evidence was replaced after the last verification; earlier approvals are invalidated and re-verification is required.",
                approval_invalidated_by_new_evidence=True,
                active_verification_id=latest.verification_id,
                active_evidence_versions=cur_versions,
            )

        if latest.outcome == "ADDITIONAL_EVIDENCE_REQUIRED":
            return ResolutionGateEvaluation(
                allowed=False,
                blocking_reason_code="ADDITIONAL_EVIDENCE_REQUIRED",
                message="Verification requested additional/clearer evidence before resolution.",
                active_verification_id=latest.verification_id,
                active_evidence_versions=cur_versions,
            )

        if latest.outcome == "HUMAN_REVIEW_REQUIRED":
            approvals = self.repository.list_review_approvals_for_grievance(grievance_id)
            matching_approval = next(
                (
                    a
                    for a in reversed(approvals)
                    if a.verification_id == latest.verification_id
                    and a.before_evidence_id == latest.before_evidence_id
                    and a.after_evidence_id == latest.after_evidence_id
                    and a.decision == "APPROVED"
                ),
                None,
            )
            if matching_approval is None:
                return ResolutionGateEvaluation(
                    allowed=False,
                    blocking_reason_code="FIELD_VERIFICATION_REVIEW_REQUIRED",
                    message="Doubtful field evidence requires authorized Human Reviewer approval for the current evidence version before resolving.",
                    requires_human_review=True,
                    active_verification_id=latest.verification_id,
                    active_evidence_versions=cur_versions,
                )

        return ResolutionGateEvaluation(
            allowed=True,
            message="Field evidence checks satisfied (advisory only; does not independently certify physical repair).",
            active_verification_id=latest.verification_id,
            active_evidence_versions=cur_versions,
        )
