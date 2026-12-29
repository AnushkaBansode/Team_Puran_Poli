"""Isolated local tests for Extension 04 — Field Verification and Anti-Spoofing (Phase 2).

Zero shared Supabase connections, zero live Gemini calls, zero background schedulers, zero
notifications. All temporary images, SQLite DBs, and storage live on E: drive (pytest basetemp).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import struct
import zlib

import numpy as np
import pytest

from app.schemas.field_verification_models import (
    ActorRef,
    GeminiVisualComparisonResult,
    GrievancePolicySnapshot,
)
from app.services.evidence_storage import LocalSafeEvidenceStorage, StorageError, sanitize_display_filename
from app.services.field_verification_gemini import MockVisionClient
from app.services.field_verification_repository import SqliteEvidenceRepository
from app.services.field_verification_service import (
    EvidenceAccessError,
    FieldVerificationService,
    to_public_evidence,
)
from app.services.image_forensics import (
    ImageValidationError,
    _resize_bilinear,
    validate_and_decode_image,
)


# ---------------------------------------------------------------------------
# Pure-Python synthetic PNG / TIFF-EXIF image builders (no Pillow required)
# ---------------------------------------------------------------------------


def _png_chunk(ctype: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)


def _deg_to_rational_dms(deg: float) -> tuple[tuple[int, int], tuple[int, int], tuple[int, int]]:
    abs_deg = abs(deg)
    d = int(abs_deg)
    m_float = (abs_deg - d) * 60.0
    m = int(m_float)
    s_int = int(round((m_float - m) * 60.0 * 100))
    return ((d, 1), (m, 1), (s_int, 100))


def _build_tiff_exif(
    *,
    captured_at: str | None = None,
    gps: tuple[float, float] | None = None,
    camera: str | None = None,
) -> bytes:
    """Build a valid little-endian TIFF/EXIF block for testing DateTimeOriginal & GPS parsing."""
    # Single-pass layout: header(8) | IFD0 | ExifIFD | GPSIFD | data_area
    ifd0_tags = []
    if camera:
        ifd0_tags.append(("make", 0x010F, 2, camera.encode("ascii") + b"\x00"))
    if captured_at:
        ifd0_tags.append(("exif_ptr", 0x8769, 4, None))
    if gps:
        ifd0_tags.append(("gps_ptr", 0x8825, 4, None))

    ifd0_size = 2 + len(ifd0_tags) * 12 + 4
    exif_off = 8 + ifd0_size
    exif_size = (2 + 1 * 12 + 4) if captured_at else 0
    gps_off = exif_off + exif_size
    gps_size = (2 + 4 * 12 + 4) if gps else 0
    data_off = gps_off + gps_size

    buf = bytearray()
    data_area = bytearray()

    def alloc(b: bytes) -> int:
        off = data_off + len(data_area)
        data_area.extend(b)
        return off

    # IFD0
    buf.extend(b"II" + struct.pack("<HI", 42, 8))
    buf.extend(struct.pack("<H", len(ifd0_tags)))
    for kind, tag, typ, val in ifd0_tags:
        if kind == "make":
            assert val is not None
            if len(val) <= 4:
                buf.extend(struct.pack("<HHI", tag, typ, len(val)) + val.ljust(4, b"\x00"))
            else:
                buf.extend(struct.pack("<HHII", tag, typ, len(val), alloc(val)))
        elif kind == "exif_ptr":
            buf.extend(struct.pack("<HHII", tag, typ, 1, exif_off))
        elif kind == "gps_ptr":
            buf.extend(struct.pack("<HHII", tag, typ, 1, gps_off))
    buf.extend(struct.pack("<I", 0))

    if captured_at:
        dt_b = captured_at.encode("ascii") + b"\x00"
        buf.extend(struct.pack("<H", 1))
        buf.extend(struct.pack("<HHII", 0x9003, 2, len(dt_b), alloc(dt_b)))
        buf.extend(struct.pack("<I", 0))

    if gps:
        lat, lon = gps
        lat_ref = (b"N\x00" if lat >= 0 else b"S\x00").ljust(4, b"\x00")
        lon_ref = (b"E\x00" if lon >= 0 else b"W\x00").ljust(4, b"\x00")
        lat_dms = b"".join(struct.pack("<II", n, d) for n, d in _deg_to_rational_dms(lat))
        lon_dms = b"".join(struct.pack("<II", n, d) for n, d in _deg_to_rational_dms(lon))
        buf.extend(struct.pack("<H", 4))
        buf.extend(struct.pack("<HHI", 0x0001, 2, 2) + lat_ref)
        buf.extend(struct.pack("<HHII", 0x0002, 5, 3, alloc(lat_dms)))
        buf.extend(struct.pack("<HHI", 0x0003, 2, 2) + lon_ref)
        buf.extend(struct.pack("<HHII", 0x0004, 5, 3, alloc(lon_dms)))
        buf.extend(struct.pack("<I", 0))

    buf.extend(data_area)
    return bytes(buf)


def _encode_png_rgb(rgb: np.ndarray, *, exif_tiff: bytes | None = None, compress_level: int = 6) -> bytes:
    """Encode an HxWx3 uint8 array as a valid 8-bit RGB PNG with optional eXIf chunk."""
    h, w, c = rgb.shape
    assert c == 3 and rgb.dtype == np.uint8
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        raw.extend(rgb[y].tobytes())
    idat = zlib.compress(bytes(raw), level=compress_level)
    out = bytearray(b"\x89PNG\r\n\x1a\n")
    out.extend(_png_chunk(b"IHDR", ihdr))
    if exif_tiff:
        out.extend(_png_chunk(b"eXIf", exif_tiff))
    out.extend(_png_chunk(b"IDAT", idat))
    out.extend(_png_chunk(b"IEND", b""))
    return bytes(out)


def _make_textured_scene(seed: int, h: int = 260, w: int = 340, *, repaired: bool = False) -> np.ndarray:
    """Generate a deterministic high-detail synthetic civic scene (road/patch texture)."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    base = (
        95.0
        + 45.0 * np.sin(xx / 18.0 + seed * 0.7) * np.cos(yy / 15.0 + seed * 0.3)
        + 28.0 * np.sin((xx + yy) / 9.0)
        + rng.normal(0, 14.0, (h, w))
    )
    # Add distinctive dark/light landmark blocks so crops & unrelated scenes differ sharply.
    base[int(h * 0.15) : int(h * 0.35), int(w * 0.10) : int(w * 0.28)] += 65.0
    base[int(h * 0.55) : int(h * 0.80), int(w * 0.62) : int(w * 0.88)] -= 55.0
    if repaired:
        # Clear central repair patch change (e.g., filled pothole / paved patch)
        base[int(h * 0.35) : int(h * 0.72), int(w * 0.28) : int(w * 0.60)] = 155.0 + rng.normal(0, 10.0, (int(h * 0.72) - int(h * 0.35), int(w * 0.60) - int(w * 0.28)))
    gray = np.clip(base, 0, 255).astype(np.uint8)
    rgb = np.stack([gray, gray, gray], axis=-1)
    return rgb


def _make_service(tmp_path: Path, *, vision_client=None, max_file_bytes: int = 5 * 1024 * 1024):
    repo = SqliteEvidenceRepository(tmp_path / "e04_test.db")
    storage = LocalSafeEvidenceStorage(tmp_path / "evidence_store", max_file_bytes=max_file_bytes)
    service = FieldVerificationService(
        repository=repo,
        storage=storage,
        vision_client=vision_client,
        max_file_bytes=max_file_bytes,
    )
    return service, repo, storage


def _base_policy(
    *,
    dept: str = "D001",
    submitted_at: datetime | None = None,
    evidence_mode: str = "before_after",
    sensitive: bool = False,
    identity_hiding: bool = False,
) -> GrievancePolicySnapshot:
    return GrievancePolicySnapshot(
        policy_version="V3",
        category_id="C001",
        department_id=dept,
        evidence_mode=evidence_mode,  # type: ignore[arg-type]
        sensitive=sensitive,
        identity_hiding=identity_hiding,
        auto_resolution_allowed=not sensitive,
        broad_location_taluka="Nanded",
        broad_location_locality="Taroda Naka",
        submitted_at=submitted_at or datetime(2026, 12, 28, 8, 0, tzinfo=timezone.utc),
    )


OFFICER = ActorRef(actor_type="OFFICER", actor_id="off_d001", department_id="D001")
OTHER_DEPT_OFFICER = ActorRef(actor_type="OFFICER", actor_id="off_d002", department_id="D002")
REVIEWER = ActorRef(actor_type="HUMAN_REVIEWER", actor_id="rev_01")
CITIZEN = ActorRef(actor_type="CITIZEN", actor_id="cit_01")
AI_ACTOR = ActorRef(actor_type="AI_SYSTEM", actor_id="system")


# ---------------------------------------------------------------------------
# Tests covering all 20 required Phase 2 scenarios
# ---------------------------------------------------------------------------


def test_01_valid_image_acceptance_and_public_redaction(tmp_path: Path):
    svc, _repo, storage = _make_service(tmp_path)
    policy = _base_policy()
    exif = _build_tiff_exif(captured_at="2026:12:28 10:00:00", gps=(19.1538, 77.3020), camera="TestPhone X1")
    png = _encode_png_rgb(_make_textured_scene(1), exif_tiff=exif)

    rec, replay = svc.upload_evidence(
        grievance_id="g1",
        public_reference="GRV-001",
        evidence_role="BEFORE",
        raw_bytes=png,
        original_filename="before_pothole.png",
        actor=OFFICER,
        policy=policy,
        now=datetime(2026, 12, 28, 10, 5, tzinfo=timezone.utc),
    )
    assert replay is False
    assert rec.image_format == "PNG"
    assert rec.exif.has_gps is True and rec.exif.has_timestamp is True
    assert storage.read_bytes(rec.storage_key) == png  # Original bytes preserved identically

    pub = to_public_evidence(rec, actor=OFFICER)
    assert "storage_key" not in pub.model_dump()
    assert pub.content_endpoint == f"/api/evidence/{rec.evidence_id}/content"


def test_02_invalid_and_corrupted_image_rejection(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    policy = _base_policy()
    for bad_name, bad_bytes in (
        ("evil.png", b"<svg onload=alert(1)></svg>"),
        ("fake.jpg", b"<html><body>not an image</body></html>"),
        ("broken.png", b"\x89PNG\r\n\x1a\n" + b"corruptdata12345"),
        ("empty.png", b""),
    ):
        with pytest.raises(ImageValidationError):
            svc.upload_evidence(
                grievance_id="g-bad",
                public_reference="GRV-BAD",
                evidence_role="AFTER",
                raw_bytes=bad_bytes,
                original_filename=bad_name,
                actor=OFFICER,
                policy=policy,
            )


def test_03_oversized_image_rejection(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path, max_file_bytes=4096)
    png = _encode_png_rgb(_make_textured_scene(2, h=260, w=340))
    assert len(png) > 4096
    with pytest.raises(ImageValidationError) as exc:
        svc.upload_evidence(
            grievance_id="g-big",
            public_reference="GRV-BIG",
            evidence_role="AFTER",
            raw_bytes=png,
            original_filename="big.png",
            actor=OFFICER,
            policy=_base_policy(),
        )
    assert exc.value.code == "IMAGE_TOO_LARGE"


def test_04_and_05_exact_duplicate_different_filenames_and_redaction(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    exif_a = _build_tiff_exif(captured_at="2026:12:28 09:00:00", gps=(19.1538, 77.3020))
    png = _encode_png_rgb(_make_textured_scene(10), exif_tiff=exif_a)

    # Ticket 1 in D002 (other department)
    svc.upload_evidence(
        grievance_id="g-d002",
        public_reference="GRV-D002-SECRET",
        evidence_role="AFTER",
        raw_bytes=png,
        original_filename="original_name.png",
        actor=OTHER_DEPT_OFFICER,
        policy=_base_policy(dept="D002"),
        now=datetime(2026, 12, 28, 9, 10, tzinfo=timezone.utc),
    )

    # Ticket 2 in D001 reuses exact same bytes under a different filename
    svc.upload_evidence(
        grievance_id="g-d001",
        public_reference="GRV-D001",
        evidence_role="BEFORE",
        raw_bytes=_encode_png_rgb(_make_textured_scene(99), exif_tiff=exif_a),
        original_filename="b.png",
        actor=OFFICER,
        policy=_base_policy(dept="D001"),
        now=datetime(2026, 12, 28, 9, 20, tzinfo=timezone.utc),
    )
    svc.upload_evidence(
        grievance_id="g-d001",
        public_reference="GRV-D001",
        evidence_role="AFTER",
        raw_bytes=png,
        original_filename="completely_different_name.png",
        actor=OFFICER,
        policy=_base_policy(dept="D001"),
        now=datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-d001",
        public_reference="GRV-D001",
        complaint_text="Pothole repaired",
        category_label="C001",
        officer_remarks="Fixed",
        actor=OFFICER,
        policy=_base_policy(dept="D001"),
    )
    assert res.outcome == "HUMAN_REVIEW_REQUIRED"
    assert res.human_review_required is True
    assert any(m.match_kind == "EXACT_SHA256" for m in res.similarity_matches)
    # Cross-department ticket reference must be redacted for D001 officer!
    exact_match = next(m for m in res.similarity_matches if m.match_kind == "EXACT_SHA256")
    assert exact_match.is_redacted is True
    assert "GRV-D002-SECRET" not in exact_match.matched_grievance_ref


def test_06_resized_copy_detected_as_near_duplicate(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    exif = _build_tiff_exif(captured_at="2026:12:28 11:00:00", gps=(19.1538, 77.3020))
    orig = _make_textured_scene(21, h=300, w=400)
    resized_gray = np.clip(np.round(_resize_bilinear(orig[:, :, 0].astype(np.float32), 240, 320)), 0, 255).astype(np.uint8)
    resized_rgb = np.stack([resized_gray] * 3, axis=-1)

    svc.upload_evidence(
        grievance_id="g-orig",
        public_reference="GRV-ORIG",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(orig, exif_tiff=exif),
        original_filename="orig.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-res",
        public_reference="GRV-RES",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(resized_rgb, exif_tiff=exif),
        original_filename="resized.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-res",
        public_reference="GRV-RES",
        complaint_text="Road issue",
        category_label="C001",
        officer_remarks="Done",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.outcome == "HUMAN_REVIEW_REQUIRED"
    assert any(m.match_kind == "NEAR_DUPLICATE_HASH" for m in res.similarity_matches)


def test_07_recompressed_or_slightly_modified_copy_detected(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    exif = _build_tiff_exif(captured_at="2026:12:28 11:00:00", gps=(19.1538, 77.3020))
    orig = _make_textured_scene(22, h=280, w=360)
    rng = np.random.default_rng(123)
    # Simulate lossy recompression / brightness shift
    mod = np.clip(orig.astype(np.float32) * 0.96 + 8.0 + rng.normal(0, 3.0, orig.shape), 0, 255).astype(np.uint8)

    svc.upload_evidence(
        grievance_id="g-c1",
        public_reference="GRV-C1",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(orig, exif_tiff=exif, compress_level=1),
        original_filename="c1.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-c2",
        public_reference="GRV-C2",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(mod, exif_tiff=exif, compress_level=9),
        original_filename="c2.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-c2",
        public_reference="GRV-C2",
        complaint_text="Drain repair",
        category_label="C008",
        officer_remarks="Cleaned",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.outcome == "HUMAN_REVIEW_REQUIRED"
    assert any(m.match_kind == "NEAR_DUPLICATE_HASH" for m in res.similarity_matches)


def test_08_cropped_copy_detected_via_region_or_ncc(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    exif = _build_tiff_exif(captured_at="2026:12:28 11:00:00", gps=(19.1538, 77.3020))
    orig = _make_textured_scene(33, h=320, w=420)
    # 65% interior crop (shifted from center to exercise sliding-window NCC)
    cropped = orig[40:248, 60:333, :].copy()

    svc.upload_evidence(
        grievance_id="g-full",
        public_reference="GRV-FULL",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(orig, exif_tiff=exif),
        original_filename="full.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-crop",
        public_reference="GRV-CROP",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(cropped, exif_tiff=exif),
        original_filename="crop.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-crop",
        public_reference="GRV-CROP",
        complaint_text="Pothole",
        category_label="C001",
        officer_remarks="Patched",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.outcome == "HUMAN_REVIEW_REQUIRED"
    assert any(
        m.match_kind in ("POTENTIAL_CROP_SUBHASH", "POTENTIAL_CROP_NCC", "NEAR_DUPLICATE_HASH")
        for m in res.similarity_matches
    )


def test_09_unrelated_photographs_do_not_false_positive_and_allow_plausible(tmp_path: Path):
    mock_ai = MockVisionClient(
        result=GeminiVisualComparisonResult(
            same_issue_or_location=True,
            change_consistent_with_repair=True,
            relevant_to_complaint=True,
            image_clarity_sufficient=True,
            observed_changes="Road pothole surface now appears leveled and patched.",
            advisory_confidence=0.86,
        )
    )
    svc, _repo, _storage = _make_service(tmp_path, vision_client=mock_ai)
    exif_b = _build_tiff_exif(captured_at="2026:12:28 08:30:00", gps=(19.1538, 77.3020))
    exif_a = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1541, 77.3023))

    # Unrelated prior ticket in repository
    svc.upload_evidence(
        grievance_id="g-other",
        public_reference="GRV-OTHER",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(777), exif_tiff=exif_a),
        original_filename="other.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    # Current plausible repair
    svc.upload_evidence(
        grievance_id="g-ok",
        public_reference="GRV-OK",
        evidence_role="BEFORE",
        raw_bytes=_encode_png_rgb(_make_textured_scene(404, repaired=False), exif_tiff=exif_b),
        original_filename="before.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-ok",
        public_reference="GRV-OK",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(404, repaired=True), exif_tiff=exif_a),
        original_filename="after.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-ok",
        public_reference="GRV-OK",
        complaint_text="Deep pothole near Taroda Naka.",
        category_label="C001",
        officer_remarks="Patched and rolled.",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.similarity_matches == []
    assert res.outcome == "PLAUSIBLE_EVIDENCE"
    assert res.ai_assessment_status == "MOCKED"
    assert "cannot independently prove" in res.advisory_disclaimer.lower()


def test_10_and_11_missing_timestamp_and_missing_gps_request_more_evidence_not_fraud(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    svc.upload_evidence(
        grievance_id="g-noexif",
        public_reference="GRV-NOEXIF",
        evidence_role="BEFORE",
        raw_bytes=_encode_png_rgb(_make_textured_scene(50, repaired=False)),
        original_filename="before.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-noexif",
        public_reference="GRV-NOEXIF",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(50, repaired=True)),
        original_filename="after.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-noexif",
        public_reference="GRV-NOEXIF",
        complaint_text="Drain blocked",
        category_label="C008",
        officer_remarks="Cleared",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.outcome == "ADDITIONAL_EVIDENCE_REQUIRED"
    assert res.human_review_required is False
    assert "AFTER_CAPTURE_TIMESTAMP_MISSING" in res.missing_evidence
    assert "AFTER_GPS_MISSING" in res.missing_evidence
    assert res.suspicious == []


def test_12_conflicting_gps_and_timestamp_require_human_review(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    # Before photo in Nanded, After photo in Mumbai (~550 km away) AND captured 2 days BEFORE complaint!
    exif_b = _build_tiff_exif(captured_at="2026:12:28 09:00:00", gps=(19.1538, 77.3020))
    exif_a = _build_tiff_exif(captured_at="2026:12:25 09:00:00", gps=(19.0760, 72.8777))
    svc.upload_evidence(
        grievance_id="g-conf",
        public_reference="GRV-CONF",
        evidence_role="BEFORE",
        raw_bytes=_encode_png_rgb(_make_textured_scene(60, repaired=False), exif_tiff=exif_b),
        original_filename="before.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-conf",
        public_reference="GRV-CONF",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(60, repaired=True), exif_tiff=exif_a),
        original_filename="after.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-conf",
        public_reference="GRV-CONF",
        complaint_text="Broken pipe",
        category_label="C003",
        officer_remarks="Repaired",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.outcome == "HUMAN_REVIEW_REQUIRED"
    codes = {f.code for f in res.suspicious}
    assert "CAPTURED_BEFORE_COMPLAINT" in codes
    assert "GPS_MISMATCH_BEFORE_AFTER" in codes
    assert "GPS_OUTSIDE_DISTRICT_ENVELOPE" in codes
    assert res.distance_km_before_after is not None and res.distance_km_before_after > 400.0


def test_13_low_quality_dark_blurry_small_image_requests_more_evidence(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    dark_blurry = np.full((180, 200, 3), 12, dtype=np.uint8)
    exif = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    svc.upload_evidence(
        grievance_id="g-low",
        public_reference="GRV-LOW",
        evidence_role="BEFORE",
        raw_bytes=_encode_png_rgb(_make_textured_scene(70), exif_tiff=exif),
        original_filename="before.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-low",
        public_reference="GRV-LOW",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(dark_blurry, exif_tiff=exif),
        original_filename="dark.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-low",
        public_reference="GRV-LOW",
        complaint_text="Streetlight",
        category_label="C009",
        officer_remarks="Fixed",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res.outcome == "ADDITIONAL_EVIDENCE_REQUIRED"
    assert any(f.code == "AFTER_IMAGE_QUALITY_LOW" for f in res.uncertain)


def test_14_missing_before_evidence_handled_gracefully(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    exif = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    svc.upload_evidence(
        grievance_id="g-nobef",
        public_reference="GRV-NOBEF",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(80), exif_tiff=exif),
        original_filename="after_only.png",
        actor=OFFICER,
        policy=_base_policy(evidence_mode="before_after"),
    )
    res, _ = svc.run_field_verification(
        grievance_id="g-nobef",
        public_reference="GRV-NOBEF",
        complaint_text="Garbage dumping",
        category_label="C007",
        officer_remarks="Cleared",
        actor=OFFICER,
        policy=_base_policy(evidence_mode="before_after"),
    )
    assert res.outcome == "ADDITIONAL_EVIDENCE_REQUIRED"
    assert "BEFORE_PHOTO_MISSING" in res.missing_evidence


def test_15_legitimate_upload_and_verify_retries_idempotent(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    png = _encode_png_rgb(_make_textured_scene(88))
    r1, rep1 = svc.upload_evidence(
        grievance_id="g-idem",
        public_reference="GRV-IDEM",
        evidence_role="AFTER",
        raw_bytes=png,
        original_filename="retry.png",
        actor=OFFICER,
        policy=_base_policy(),
        idempotency_key="retry-key-1",
    )
    r2, rep2 = svc.upload_evidence(
        grievance_id="g-idem",
        public_reference="GRV-IDEM",
        evidence_role="AFTER",
        raw_bytes=png,
        original_filename="retry.png",
        actor=OFFICER,
        policy=_base_policy(),
        idempotency_key="retry-key-1",
    )
    assert rep1 is False and rep2 is True
    assert r1.evidence_id == r2.evidence_id

    v1, vrep1 = svc.run_field_verification(
        grievance_id="g-idem",
        public_reference="GRV-IDEM",
        complaint_text="Leak",
        category_label="C003",
        officer_remarks="Done",
        actor=OFFICER,
        policy=_base_policy(),
        idempotency_key="v-key-1",
    )
    v2, vrep2 = svc.run_field_verification(
        grievance_id="g-idem",
        public_reference="GRV-IDEM",
        complaint_text="Leak",
        category_label="C003",
        officer_remarks="Done",
        actor=OFFICER,
        policy=_base_policy(),
        idempotency_key="v-key-1",
    )
    assert vrep1 is False and vrep2 is True
    assert v1.verification_id == v2.verification_id


def test_16_unsafe_filenames_and_path_traversal_blocked(tmp_path: Path):
    svc, _repo, storage = _make_service(tmp_path)
    png = _encode_png_rgb(_make_textured_scene(91))
    for bad in ("../../etc/passwd.png", "..\\..\\windows\\cmd.png", "/etc/evil.png", "C:\\temp\\x.png", "a\x00b.png"):
        with pytest.raises(ValueError):
            svc.upload_evidence(
                grievance_id="g-trav",
                public_reference="GRV-TRAV",
                evidence_role="AFTER",
                raw_bytes=png,
                original_filename=bad,
                actor=OFFICER,
                policy=_base_policy(),
            )
    with pytest.raises(StorageError):
        storage.read_bytes("../../secret.txt")
    assert sanitize_display_filename("CON.png") == "file_CON.png"


def test_17_and_18_mocked_ai_failure_and_sensitive_privacy_block(tmp_path: Path):
    failing_ai = MockVisionClient(raise_exc=RuntimeError("Simulated Gemini timeout"))
    svc, _repo, _storage = _make_service(tmp_path, vision_client=failing_ai)
    exif = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    svc.upload_evidence(
        grievance_id="g-fail",
        public_reference="GRV-FAIL",
        evidence_role="BEFORE",
        raw_bytes=_encode_png_rgb(_make_textured_scene(111, repaired=False), exif_tiff=exif),
        original_filename="b.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    svc.upload_evidence(
        grievance_id="g-fail",
        public_reference="GRV-FAIL",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(111, repaired=True), exif_tiff=exif),
        original_filename="a.png",
        actor=OFFICER,
        policy=_base_policy(),
    )
    res_fail, _ = svc.run_field_verification(
        grievance_id="g-fail",
        public_reference="GRV-FAIL",
        complaint_text="Water pipe",
        category_label="C003",
        officer_remarks="Repaired",
        actor=OFFICER,
        policy=_base_policy(),
    )
    assert res_fail.ai_assessment_status == "FAILED_FALLBACK"
    assert any(f.code == "AI_VISION_FAILED" for f in res_fail.uncertain)

    # Sensitive case must NEVER invoke external vision client
    sens_policy = _base_policy(sensitive=True, identity_hiding=True)
    res_sens, _ = svc.run_field_verification(
        grievance_id="g-fail",
        public_reference="GRV-FAIL",
        complaint_text="Confidential concern",
        category_label="C017",
        officer_remarks="Reviewed",
        actor=REVIEWER,
        policy=sens_policy,
    )
    assert res_sens.ai_assessment_status == "BLOCKED_PRIVACY"
    assert res_sens.outcome == "HUMAN_REVIEW_REQUIRED"
    assert len(failing_ai.calls) == 1  # Not called a second time for sensitive case!


def test_19_evidence_version_approval_invalidation_and_gate(tmp_path: Path):
    svc, repo, _storage = _make_service(tmp_path)
    exif_b = _build_tiff_exif(captured_at="2026:12:28 08:30:00", gps=(19.1538, 77.3020))
    exif_a = _build_tiff_exif(captured_at="2026:12:28 14:00:00", gps=(19.1538, 77.3020))
    policy = _base_policy(evidence_mode="before_after")

    # Identical BEFORE/AFTER forces HUMAN_REVIEW_REQUIRED
    same_png = _encode_png_rgb(_make_textured_scene(222), exif_tiff=exif_b)
    svc.upload_evidence(
        grievance_id="g-ver",
        public_reference="GRV-VER",
        evidence_role="BEFORE",
        raw_bytes=same_png,
        original_filename="b.png",
        actor=OFFICER,
        policy=policy,
    )
    svc.upload_evidence(
        grievance_id="g-ver",
        public_reference="GRV-VER",
        evidence_role="AFTER",
        raw_bytes=same_png,
        original_filename="a1.png",
        actor=OFFICER,
        policy=policy,
    )
    v1, _ = svc.run_field_verification(
        grievance_id="g-ver",
        public_reference="GRV-VER",
        complaint_text="Pothole",
        category_label="C001",
        officer_remarks="Fixed",
        actor=OFFICER,
        policy=policy,
    )
    assert v1.outcome == "HUMAN_REVIEW_REQUIRED"
    # Gate blocks OFFICER & AI_SYSTEM before human approval
    assert svc.evaluate_resolution_gate(grievance_id="g-ver", policy=policy, actor=OFFICER).allowed is False
    assert svc.evaluate_resolution_gate(grievance_id="g-ver", policy=policy, actor=AI_ACTOR).allowed is False

    # Reviewer approves v1 -> gate opens
    svc.record_review_approval(
        grievance_id="g-ver",
        verification_id=v1.verification_id,
        decision="APPROVED",
        reason="Confirmed visually on site.",
        actor=REVIEWER,
        policy=policy,
    )
    assert svc.evaluate_resolution_gate(grievance_id="g-ver", policy=policy, actor=OFFICER).allowed is True

    # Replacing AFTER evidence (v2) INVALIDATES prior approval and preserves v1 history!
    svc.upload_evidence(
        grievance_id="g-ver",
        public_reference="GRV-VER",
        evidence_role="AFTER",
        raw_bytes=_encode_png_rgb(_make_textured_scene(222, repaired=True), exif_tiff=exif_a),
        original_filename="a2.png",
        actor=OFFICER,
        policy=policy,
    )
    gate_after_replace = svc.evaluate_resolution_gate(grievance_id="g-ver", policy=policy, actor=OFFICER)
    assert gate_after_replace.allowed is False
    assert gate_after_replace.approval_invalidated_by_new_evidence is True
    assert len(repo.list_evidence_for_grievance("g-ver", role="AFTER", active_only=False)) == 2


def test_20_rbac_cross_dept_and_citizen_after_blocked_plus_jpeg_header(tmp_path: Path):
    svc, _repo, _storage = _make_service(tmp_path)
    policy = _base_policy(dept="D001")
    png = _encode_png_rgb(_make_textured_scene(303))

    with pytest.raises(EvidenceAccessError):
        svc.upload_evidence(
            grievance_id="g-rbac",
            public_reference="GRV-RBAC",
            evidence_role="AFTER",
            raw_bytes=png,
            original_filename="a.png",
            actor=CITIZEN,
            policy=policy,
        )
    with pytest.raises(EvidenceAccessError):
        svc.upload_evidence(
            grievance_id="g-rbac",
            public_reference="GRV-RBAC",
            evidence_role="AFTER",
            raw_bytes=png,
            original_filename="a.png",
            actor=OTHER_DEPT_OFFICER,
            policy=policy,
        )

    # Verify pure-Python JPEG header + EXIF parser (SOF0 640x480) works even without Pillow pixels
    exif_tiff = _build_tiff_exif(captured_at="2026:12:28 15:30:00", gps=(19.1538, 77.3020))
    app1_payload = b"Exif\x00\x00" + exif_tiff
    app1 = b"\xff\xe1" + struct.pack(">H", len(app1_payload) + 2) + app1_payload
    sof0_payload = struct.pack(">BHHB", 8, 480, 640, 3) + b"\x01\x11\x00\x02\x11\x00\x03\x11\x00"
    sof0 = b"\xff\xc0" + struct.pack(">H", len(sof0_payload) + 2) + sof0_payload
    fake_jpeg = b"\xff\xd8" + app1 + sof0 + b"\xff\xda\x00\x08\x03\x01\x00\x02\x00\x03\x00\x00\xff\xd9"
    decoded = validate_and_decode_image(fake_jpeg)
    assert decoded.image_format == "JPEG"
    assert (decoded.width, decoded.height) == (640, 480)
    assert decoded.exif.has_gps is True and decoded.exif.has_timestamp is True
    assert decoded.gray is None  # Transparently awaits Pillow for JPEG pixel decoding
