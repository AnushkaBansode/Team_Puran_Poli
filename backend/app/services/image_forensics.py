"""CPU-only image validation, EXIF extraction, quality checks & anti-spoofing forensics.

Decoder strategy:
- Uses `PillowImageDecoder` automatically when Pillow (`pillow>=11.0.0,<13.0.0`) is installed
  (supports full JPEG, PNG, WebP, BMP pixel decoding + EXIF transpose + bomb guard).
- Falls back cleanly to `StdlibImageDecoder` (zero extra deps: `struct` + `zlib` + `numpy` +
  `scipy`) for real PNG (8-bit RGB/RGBA/Grayscale) and uncompressed BMP (24/32-bit) pixel
  decoding, plus JPEG/WebP magic-byte & header/SOF dimension validation and full pure-Python
  EXIF TIFF IFD parsing (GPS coordinates, capture timestamps, orientation, camera hint).

Honest limitations:
- Without Pillow installed, JPEG/WebP *pixel* arrays cannot be decoded locally (EXIF + SHA-256 +
  dimensions still work; visual similarity/quality reports `pixels_decoded=False` explicitly).
- Whole-image dHash/pHash catch resized/recompressed copies, NOT heavy crops.
- Region-based 5-crop sub-hashes + multi-scale sliding-window NCC improve cropped-copy detection,
  but extreme rotation, perspective warps, heavy occlusion, or tiny (<25% area) crops can still
  escape detection; flat/uniform textures are guarded by variance thresholds to curb false alarms.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import io
import math
import struct
from typing import Any, Literal
import zlib

import numpy as np
from scipy.fft import dct

from app.schemas.field_verification_models import (
    ExifMetadata,
    ImageFingerprints,
    ImageFormatName,
    ImageQualityMetrics,
)

# Configurable safety bounds & heuristic thresholds
MAX_IMAGE_BYTES_DEFAULT = 5 * 1024 * 1024  # 5 MB
MAX_IMAGE_PIXELS_DEFAULT = 20_000_000  # 20 MP anti-decompression-bomb limit
MAX_IMAGE_DIMENSION_DEFAULT = 8000
MIN_QUALITY_WIDTH = 320
MIN_QUALITY_HEIGHT = 240
BLUR_LAPLACIAN_THRESHOLD = 35.0
DARK_BRIGHTNESS_THRESHOLD = 40.0
OVEREXPOSED_BRIGHTNESS_THRESHOLD = 220.0
EXTREME_PIXEL_RATIO_THRESHOLD = 0.65

# Similarity thresholds (explained & tested)
NEAR_DUP_HAMMING_STRONG = 8  # out of 64 bits
NEAR_DUP_HAMMING_POSSIBLE = 12
SUBCROP_HAMMING_STRONG = 6
CROP_NCC_THRESHOLD = 0.85
MIN_TEXTURE_STD_FOR_NCC = 12.0  # suppress flat wall/sky false positives

# Nanded district rough geographic envelope (safety sanity check, NOT precise polygon geofencing)
NANDED_BBOX = {
    "lat_min": 18.20,
    "lat_max": 20.15,
    "lon_min": 76.75,
    "lon_max": 78.45,
}

# Approximate Nanded taluka centroids (for broad reference comparison when exact pin unavailable)
NANDED_TALUKA_CENTROIDS: dict[str, tuple[float, float]] = {
    "nanded": (19.1538, 77.3020),
    "ardhapur": (19.2950, 77.3810),
    "mudkhed": (19.1667, 77.5167),
    "bhokar": (19.2167, 77.6667),
    "biloli": (18.7833, 77.7333),
    "degloor": (18.5500, 77.5833),
    "kandhar": (18.8833, 77.2000),
    "loha": (18.9667, 77.1167),
    "naigaon": (18.8500, 77.4500),
    "hadgaon": (19.4950, 77.6730),
    "kinwat": (19.6333, 78.2000),
    "mahur": (19.8333, 77.9167),
    "dharmabad": (18.9000, 77.8500),
    "umri": (19.0480, 77.6900),
    "himayatnagar": (19.4167, 77.9167),
    "mukhed": (18.7000, 77.3667),
}

_FORMAT_TO_MIME: dict[ImageFormatName, str] = {
    "PNG": "image/png",
    "JPEG": "image/jpeg",
    "WEBP": "image/webp",
    "BMP": "image/bmp",
}


class ImageValidationError(ValueError):
    """Raised when uploaded bytes fail security, format, size, or corruption checks."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class DecodedImageResult:
    """Result of validating, decoding, and analyzing an image payload."""

    image_format: ImageFormatName
    mime_type: str
    width: int
    height: int
    gray: np.ndarray | None  # float32 [0..255] oriented grayscale image when pixels decoded
    exif: ExifMetadata
    decoder_used: str


def is_pillow_available() -> bool:
    """Return True when Pillow is installed and importable."""
    try:
        import PIL.Image  # noqa: F401

        return True
    except Exception:
        return False


def detect_magic_format(data: bytes) -> ImageFormatName | None:
    """Inspect magic bytes to identify supported raster image formats (never trusts extension)."""
    if len(data) < 12:
        return None
    stripped_head = data[:64].lstrip().lower()
    if stripped_head.startswith((b"<svg", b"<?xml", b"<!doctype html", b"<html", b"<script")):
        return None
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG"
    if data[:3] == b"\xff\xd8\xff":
        return "JPEG"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    if data[:2] == b"BM":
        return "BMP"
    return None


def _check_dimension_bounds(
    width: int,
    height: int,
    *,
    max_pixels: int,
    max_dimension: int,
) -> None:
    if width <= 0 or height <= 0:
        raise ImageValidationError("INVALID_DIMENSIONS", "Image dimensions must be positive.")
    if width > max_dimension or height > max_dimension:
        raise ImageValidationError(
            "IMAGE_DIMENSION_EXCEEDED",
            f"Image dimensions ({width}x{height}) exceed max allowed ({max_dimension}px).",
        )
    if width * height > max_pixels:
        raise ImageValidationError(
            "IMAGE_PIXEL_LIMIT_EXCEEDED",
            f"Image pixel count ({width * height}) exceeds decompression limit ({max_pixels}).",
        )


def _parse_exif_datetime(raw: str | None) -> datetime | None:
    if not raw:
        return None
    cleaned = str(raw).strip().replace("\x00", "")
    for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y:%m:%d %H:%M:%S%z"):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
        except ValueError:
            continue
    return None


def _dms_to_decimal(dms: Any, ref: str | None) -> float | None:
    try:
        vals = list(dms)
        if len(vals) != 3:
            return None
        deg, mins, secs = (float(v) for v in vals)
        if not all(math.isfinite(x) for x in (deg, mins, secs)):
            return None
        dec = deg + (mins / 60.0) + (secs / 3600.0)
        if ref and str(ref).strip().upper().startswith(("S", "W")):
            dec = -dec
        return round(dec, 6)
    except Exception:
        return None


def _read_tiff_value(buf: bytes, endian: str, typ: int, count: int, val_offset_bytes: bytes) -> Any:
    type_sizes = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8}
    unit_size = type_sizes.get(typ)
    if unit_size is None or count <= 0 or count > 256:
        return None
    total = unit_size * count
    if total <= 4:
        raw = val_offset_bytes[:total]
    else:
        offset = struct.unpack(endian + "I", val_offset_bytes)[0]
        if offset < 0 or offset + total > len(buf):
            return None
        raw = buf[offset : offset + total]

    if typ == 2:  # ASCII
        return raw.split(b"\x00", 1)[0].decode("ascii", errors="ignore").strip()
    if typ == 3:  # SHORT
        return struct.unpack(endian + f"{count}H", raw)
    if typ == 4:  # LONG
        return struct.unpack(endian + f"{count}I", raw)
    if typ == 5:  # RATIONAL
        out = []
        for i in range(count):
            num, den = struct.unpack(endian + "II", raw[i * 8 : (i + 1) * 8])
            if den == 0:
                return None
            out.append(num / den)
        return tuple(out)
    if typ == 10:  # SRATIONAL
        out = []
        for i in range(count):
            num, den = struct.unpack(endian + "ii", raw[i * 8 : (i + 1) * 8])
            if den == 0:
                return None
            out.append(num / den)
        return tuple(out)
    return None


def _parse_tiff_ifd(buf: bytes, endian: str, ifd_offset: int) -> dict[int, tuple[int, int, Any]]:
    tags: dict[int, tuple[int, int, Any]] = {}
    if ifd_offset < 0 or ifd_offset + 2 > len(buf):
        return tags
    entry_count = struct.unpack(endian + "H", buf[ifd_offset : ifd_offset + 2])[0]
    if entry_count > 512:
        return tags
    pos = ifd_offset + 2
    for _ in range(entry_count):
        if pos + 12 > len(buf):
            break
        tag, typ, count = struct.unpack(endian + "HHI", buf[pos : pos + 8])
        val_bytes = buf[pos + 8 : pos + 12]
        val = _read_tiff_value(buf, endian, typ, count, val_bytes)
        tags[tag] = (typ, count, val)
        pos += 12
    return tags


def parse_exif_from_tiff_bytes(tiff_bytes: bytes) -> ExifMetadata:
    """Pure-Python EXIF TIFF parser extracting only sanitized time, GPS, orientation & camera hint."""
    meta = ExifMetadata()
    if len(tiff_bytes) < 8:
        return meta
    byte_order = tiff_bytes[:2]
    if byte_order == b"II":
        endian = "<"
    elif byte_order == b"MM":
        endian = ">"
    else:
        meta.parse_warnings.append("Invalid EXIF TIFF byte order.")
        return meta
    magic = struct.unpack(endian + "H", tiff_bytes[2:4])[0]
    if magic != 42:
        meta.parse_warnings.append("Invalid EXIF TIFF magic.")
        return meta
    ifd0_offset = struct.unpack(endian + "I", tiff_bytes[4:8])[0]
    ifd0 = _parse_tiff_ifd(tiff_bytes, endian, ifd0_offset)
    if not ifd0:
        return meta
    meta.has_exif = True

    if 0x0112 in ifd0 and isinstance(ifd0[0x0112][2], tuple):
        meta.orientation = int(ifd0[0x0112][2][0])

    make = str(ifd0[0x010F][2]).strip() if 0x010F in ifd0 and ifd0[0x010F][2] else ""
    model = str(ifd0[0x0110][2]).strip() if 0x0110 in ifd0 and ifd0[0x0110][2] else ""
    camera = " ".join(part for part in (make, model) if part).strip()
    if camera:
        meta.camera_hint = camera[:80]

    exif_sub_offset = ifd0.get(0x8769, (0, 0, None))[2]
    exif_ifd: dict[int, tuple[int, int, Any]] = {}
    if isinstance(exif_sub_offset, tuple) and exif_sub_offset:
        exif_ifd = _parse_tiff_ifd(tiff_bytes, endian, int(exif_sub_offset[0]))

    for tag, src_dict, label in (
        (0x9003, exif_ifd, "DateTimeOriginal"),
        (0x9004, exif_ifd, "DateTimeDigitized"),
        (0x0132, ifd0, "DateTime"),
    ):
        raw_val = src_dict.get(tag, (0, 0, None))[2]
        if isinstance(raw_val, str) and raw_val.strip():
            parsed_dt = _parse_exif_datetime(raw_val)
            if parsed_dt is not None:
                meta.captured_at = parsed_dt
                meta.has_timestamp = True
                meta.timestamp_source = label
                break
            meta.parse_warnings.append(f"Unparseable {label} value.")

    gps_sub_offset = ifd0.get(0x8825, (0, 0, None))[2]
    if isinstance(gps_sub_offset, tuple) and gps_sub_offset:
        gps_ifd = _parse_tiff_ifd(tiff_bytes, endian, int(gps_sub_offset[0]))
        lat_ref = gps_ifd.get(0x0001, (0, 0, None))[2]
        lat_dms = gps_ifd.get(0x0002, (0, 0, None))[2]
        lon_ref = gps_ifd.get(0x0003, (0, 0, None))[2]
        lon_dms = gps_ifd.get(0x0004, (0, 0, None))[2]
        lat = _dms_to_decimal(lat_dms, str(lat_ref) if lat_ref else None)
        lon = _dms_to_decimal(lon_dms, str(lon_ref) if lon_ref else None)
        if lat is not None and lon is not None and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
            meta.gps_lat = lat
            meta.gps_lon = lon
            meta.has_gps = True
        elif lat_dms or lon_dms:
            meta.parse_warnings.append("Incomplete or invalid EXIF GPS coordinates.")
    return meta


def _extract_jpeg_info(data: bytes) -> tuple[int, int, ExifMetadata]:
    """Parse JPEG APP1 EXIF segment and SOF dimensions without full pixel decoding."""
    exif = ExifMetadata()
    width = 0
    height = 0
    pos = 2
    n = len(data)
    while pos + 4 <= n:
        if data[pos] != 0xFF:
            pos += 1
            continue
        while pos < n and data[pos] == 0xFF:
            pos += 1
        if pos >= n:
            break
        marker = data[pos]
        pos += 1
        if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
            continue
        if marker == 0xDA:  # Start of scan
            break
        if pos + 2 > n:
            break
        seg_len = struct.unpack(">H", data[pos : pos + 2])[0]
        if seg_len < 2 or pos + seg_len > n:
            raise ImageValidationError("CORRUPTED_IMAGE", "Malformed JPEG segment length.")
        seg_data = data[pos + 2 : pos + seg_len]
        if marker == 0xE1 and seg_data.startswith(b"Exif\x00\x00"):
            exif = parse_exif_from_tiff_bytes(seg_data[6:])
        elif marker in (0xC0, 0xC1, 0xC2, 0xC3) and len(seg_data) >= 5:
            height, width = struct.unpack(">HH", seg_data[1:5])
        pos += seg_len
    if width <= 0 or height <= 0:
        raise ImageValidationError("CORRUPTED_IMAGE", "JPEG missing valid frame dimensions.")
    return width, height, exif


def _extract_webp_dimensions(data: bytes) -> tuple[int, int]:
    """Read WebP container dimensions (VP8/VP8L/VP8X) safely."""
    if len(data) < 30:
        raise ImageValidationError("CORRUPTED_IMAGE", "Truncated WebP file.")
    chunk_type = data[12:16]
    if chunk_type == b"VP8X" and len(data) >= 30:
        w = 1 + int.from_bytes(data[24:27], "little")
        h = 1 + int.from_bytes(data[27:30], "little")
        return w, h
    if chunk_type == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
        bits = struct.unpack("<I", data[21:25])[0]
        w = (bits & 0x3FFF) + 1
        h = ((bits >> 14) & 0x3FFF) + 1
        return w, h
    if chunk_type == b"VP8 " and len(data) >= 30:
        w = struct.unpack("<H", data[26:28])[0] & 0x3FFF
        h = struct.unpack("<H", data[28:30])[0] & 0x3FFF
        return w, h
    raise ImageValidationError("CORRUPTED_IMAGE", "Unsupported or malformed WebP header.")


def _paeth_predictor(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> np.ndarray:
    p = a.astype(np.int32) + b.astype(np.int32) - c.astype(np.int32)
    pa = np.abs(p - a)
    pb = np.abs(p - b)
    pc = np.abs(p - c)
    return np.where((pa <= pb) & (pa <= pc), a, np.where(pb <= pc, b, c)).astype(np.uint8)


def _decode_png_stdlib(
    data: bytes,
    *,
    max_pixels: int,
    max_dimension: int,
) -> tuple[int, int, np.ndarray | None, ExifMetadata]:
    """Decode PNG 8-bit non-interlaced RGB/RGBA/Grayscale/Gray+Alpha pixels using stdlib + numpy."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ImageValidationError("CORRUPTED_IMAGE", "Invalid PNG signature.")
    pos = 8
    n = len(data)
    width = height = bit_depth = color_type = interlace = 0
    saw_ihdr = False
    saw_iend = False
    idat_parts: list[bytes] = []
    exif = ExifMetadata()

    while pos + 8 <= n:
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        pos += 8
        if pos + length + 4 > n:
            raise ImageValidationError("CORRUPTED_IMAGE", "Truncated PNG chunk.")
        cdata = data[pos : pos + length]
        pos += length + 4  # skip CRC for speed; zlib validates stream integrity

        if ctype == b"IHDR":
            if length != 13:
                raise ImageValidationError("CORRUPTED_IMAGE", "Invalid PNG IHDR chunk.")
            width, height, bit_depth, color_type, compression, filter_method, interlace = struct.unpack(
                ">IIBBBBB", cdata
            )
            if compression != 0 or filter_method != 0:
                raise ImageValidationError("CORRUPTED_IMAGE", "Unsupported PNG compression/filter.")
            _check_dimension_bounds(width, height, max_pixels=max_pixels, max_dimension=max_dimension)
            saw_ihdr = True
        elif ctype == b"eXIf":
            exif = parse_exif_from_tiff_bytes(cdata)
        elif ctype == b"IDAT":
            idat_parts.append(cdata)
        elif ctype == b"IEND":
            saw_iend = True
            break

    if not saw_ihdr or not saw_iend or not idat_parts:
        raise ImageValidationError("CORRUPTED_IMAGE", "Incomplete PNG structure.")

    channels_map = {0: 1, 2: 3, 4: 2, 6: 4}
    channels = channels_map.get(color_type)
    if bit_depth != 8 or interlace != 0 or channels is None:
        return width, height, None, exif

    expected_raw = height * (1 + width * channels)
    decompressor = zlib.decompressobj()
    try:
        raw = decompressor.decompress(b"".join(idat_parts), expected_raw + 1)
    except zlib.error as exc:
        raise ImageValidationError("CORRUPTED_IMAGE", "Corrupted PNG pixel stream.") from exc
    if len(raw) != expected_raw or decompressor.unconsumed_tail:
        raise ImageValidationError("CORRUPTED_IMAGE", "PNG pixel payload size mismatch or bomb detected.")

    stride = width * channels
    buf = np.frombuffer(raw, dtype=np.uint8).reshape((height, stride + 1))
    out = np.zeros((height, stride), dtype=np.uint8)
    for y in range(height):
        flt = int(buf[y, 0])
        row = buf[y, 1:].astype(np.uint16)
        prior = out[y - 1] if y > 0 else np.zeros(stride, dtype=np.uint16)
        if flt == 0:
            recon = row.astype(np.uint8)
        elif flt == 1:
            recon = np.zeros(stride, dtype=np.uint8)
            for i in range(stride):
                left = int(recon[i - channels]) if i >= channels else 0
                recon[i] = (int(row[i]) + left) & 0xFF
        elif flt == 2:
            recon = ((row + prior) & 0xFF).astype(np.uint8)
        elif flt == 3:
            recon = np.zeros(stride, dtype=np.uint8)
            for i in range(stride):
                left = int(recon[i - channels]) if i >= channels else 0
                up = int(prior[i])
                recon[i] = (int(row[i]) + ((left + up) >> 1)) & 0xFF
        elif flt == 4:
            recon = np.zeros(stride, dtype=np.uint8)
            for i in range(stride):
                a = int(recon[i - channels]) if i >= channels else 0
                b = int(prior[i])
                c = int(prior[i - channels]) if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                recon[i] = (int(row[i]) + pr) & 0xFF
        else:
            raise ImageValidationError("CORRUPTED_IMAGE", f"Unsupported PNG row filter {flt}.")
        out[y] = recon

    img = out.reshape((height, width, channels)).astype(np.float32)
    if channels >= 3:
        gray = 0.299 * img[:, :, 0] + 0.587 * img[:, :, 1] + 0.114 * img[:, :, 2]
    else:
        gray = img[:, :, 0]
    return width, height, _apply_orientation(gray, exif.orientation), exif


def _decode_bmp_stdlib(
    data: bytes,
    *,
    max_pixels: int,
    max_dimension: int,
) -> tuple[int, int, np.ndarray | None, ExifMetadata]:
    """Decode uncompressed 24/32-bit BMP pixels using stdlib + numpy."""
    if len(data) < 54 or data[:2] != b"BM":
        raise ImageValidationError("CORRUPTED_IMAGE", "Truncated or invalid BMP header.")
    pixel_offset = struct.unpack("<I", data[10:14])[0]
    dib_size = struct.unpack("<I", data[14:18])[0]
    if dib_size < 40:
        raise ImageValidationError("CORRUPTED_IMAGE", "Unsupported BMP DIB header.")
    width, raw_height = struct.unpack("<ii", data[18:26])
    height = abs(raw_height)
    top_down = raw_height < 0
    bpp = struct.unpack("<H", data[28:30])[0]
    compression = struct.unpack("<I", data[30:34])[0]
    _check_dimension_bounds(width, height, max_pixels=max_pixels, max_dimension=max_dimension)
    if compression != 0 or bpp not in (24, 32):
        return width, height, None, ExifMetadata()
    bytes_per_px = bpp // 8
    row_stride = ((width * bytes_per_px + 3) // 4) * 4
    required = pixel_offset + row_stride * height
    if required > len(data):
        raise ImageValidationError("CORRUPTED_IMAGE", "Truncated BMP pixel payload.")
    raw = np.frombuffer(data[pixel_offset:required], dtype=np.uint8).reshape((height, row_stride))
    pixels = raw[:, : width * bytes_per_px].reshape((height, width, bytes_per_px)).astype(np.float32)
    if not top_down:
        pixels = pixels[::-1, :, :]
    # BMP stores BGR(A)
    gray = 0.114 * pixels[:, :, 0] + 0.587 * pixels[:, :, 1] + 0.299 * pixels[:, :, 2]
    return width, height, gray, ExifMetadata()


def _apply_orientation(gray: np.ndarray, orientation: int | None) -> np.ndarray:
    """Normalize analysis image orientation according to EXIF tag (original bytes stay untouched)."""
    if orientation == 2:
        return np.fliplr(gray)
    if orientation == 3:
        return np.rot90(gray, 2)
    if orientation == 4:
        return np.flipud(gray)
    if orientation == 5:
        return np.fliplr(np.rot90(gray, 3))
    if orientation == 6:
        return np.rot90(gray, 3)
    if orientation == 7:
        return np.fliplr(np.rot90(gray, 1))
    if orientation == 8:
        return np.rot90(gray, 1)
    return gray


def _decode_with_pillow(
    data: bytes,
    magic_fmt: ImageFormatName,
    *,
    max_pixels: int,
    max_dimension: int,
) -> DecodedImageResult:
    """Full raster decoder used automatically when Pillow is installed."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    Image.MAX_IMAGE_PIXELS = max_pixels
    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt_raw = (img.format or magic_fmt).upper()
            if fmt_raw not in _FORMAT_TO_MIME:
                raise ImageValidationError("UNSUPPORTED_FORMAT", f"Unsupported image format: {fmt_raw}.")
            width, height = img.size
            _check_dimension_bounds(width, height, max_pixels=max_pixels, max_dimension=max_dimension)
            img.verify()

        with Image.open(io.BytesIO(data)) as img:
            raw_exif = img.info.get("exif")
            exif = ExifMetadata()
            if isinstance(raw_exif, (bytes, bytearray)) and raw_exif:
                exif = parse_exif_from_tiff_bytes(
                    bytes(raw_exif[6:]) if raw_exif.startswith(b"Exif\x00\x00") else bytes(raw_exif)
                )
            else:
                try:
                    pi_exif = img.getexif()
                    if pi_exif:
                        exif_bytes = pi_exif.tobytes()
                        exif = parse_exif_from_tiff_bytes(
                            exif_bytes[6:] if exif_bytes.startswith(b"Exif\x00\x00") else exif_bytes
                        )
                except Exception:
                    pass
            oriented = ImageOps.exif_transpose(img).convert("L")
            gray = np.asarray(oriented, dtype=np.float32)
            out_h, out_w = gray.shape[:2]
            return DecodedImageResult(
                image_format=fmt_raw,  # type: ignore[arg-type]
                mime_type=_FORMAT_TO_MIME[fmt_raw],  # type: ignore[index]
                width=int(out_w),
                height=int(out_h),
                gray=gray,
                exif=exif,
                decoder_used="pillow",
            )
    except ImageValidationError:
        raise
    except Image.DecompressionBombError as exc:
        raise ImageValidationError("IMAGE_PIXEL_LIMIT_EXCEEDED", "Decompression bomb limit exceeded.") from exc
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise ImageValidationError("CORRUPTED_IMAGE", f"Malformed or unreadable image ({type(exc).__name__}).") from exc


def validate_and_decode_image(
    data: bytes,
    *,
    max_file_bytes: int = MAX_IMAGE_BYTES_DEFAULT,
    max_pixels: int = MAX_IMAGE_PIXELS_DEFAULT,
    max_dimension: int = MAX_IMAGE_DIMENSION_DEFAULT,
) -> DecodedImageResult:
    """Validate actual image bytes (never trusting extension/MIME) and decode safely."""
    if not data:
        raise ImageValidationError("EMPTY_IMAGE", "Uploaded image payload is empty.")
    if len(data) > max_file_bytes:
        raise ImageValidationError(
            "IMAGE_TOO_LARGE",
            f"Uploaded image ({len(data)} bytes) exceeds max allowed size ({max_file_bytes} bytes).",
        )
    magic_fmt = detect_magic_format(data)
    if magic_fmt is None:
        raise ImageValidationError(
            "UNSUPPORTED_FORMAT",
            "File signature is not a supported raster image (PNG, JPEG, WebP, or BMP).",
        )

    if is_pillow_available():
        return _decode_with_pillow(
            data,
            magic_fmt,
            max_pixels=max_pixels,
            max_dimension=max_dimension,
        )

    # Zero-dependency stdlib/numpy fallback decoder
    if magic_fmt == "PNG":
        w, h, gray, exif = _decode_png_stdlib(data, max_pixels=max_pixels, max_dimension=max_dimension)
        return DecodedImageResult(
            image_format="PNG",
            mime_type="image/png",
            width=w,
            height=h,
            gray=gray,
            exif=exif,
            decoder_used="stdlib_png",
        )
    if magic_fmt == "BMP":
        w, h, gray, exif = _decode_bmp_stdlib(data, max_pixels=max_pixels, max_dimension=max_dimension)
        return DecodedImageResult(
            image_format="BMP",
            mime_type="image/bmp",
            width=w,
            height=h,
            gray=gray,
            exif=exif,
            decoder_used="stdlib_bmp",
        )
    if magic_fmt == "JPEG":
        w, h, exif = _extract_jpeg_info(data)
        _check_dimension_bounds(w, h, max_pixels=max_pixels, max_dimension=max_dimension)
        return DecodedImageResult(
            image_format="JPEG",
            mime_type="image/jpeg",
            width=w,
            height=h,
            gray=None,  # Full JPEG pixel decoding requires Pillow approval
            exif=exif,
            decoder_used="stdlib_jpeg_header_only",
        )
    w, h = _extract_webp_dimensions(data)
    _check_dimension_bounds(w, h, max_pixels=max_pixels, max_dimension=max_dimension)
    return DecodedImageResult(
        image_format="WEBP",
        mime_type="image/webp",
        width=w,
        height=h,
        gray=None,  # Full WebP pixel decoding requires Pillow approval
        exif=ExifMetadata(),
        decoder_used="stdlib_webp_header_only",
    )


def _resize_bilinear(gray: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    """Fast CPU-only area/bilinear grayscale resize using pure numpy."""
    in_h, in_w = gray.shape
    if in_h == out_h and in_w == out_w:
        return gray.astype(np.float32, copy=True)
    y_coords = np.linspace(0, max(0, in_h - 1), out_h)
    x_coords = np.linspace(0, max(0, in_w - 1), out_w)
    y0 = np.floor(y_coords).astype(np.int32)
    x0 = np.floor(x_coords).astype(np.int32)
    y1 = np.minimum(y0 + 1, in_h - 1)
    x1 = np.minimum(x0 + 1, in_w - 1)
    wy = (y_coords - y0)[:, None]
    wx = (x_coords - x0)[None, :]
    top = gray[y0][:, x0] * (1.0 - wx) + gray[y0][:, x1] * wx
    bot = gray[y1][:, x0] * (1.0 - wx) + gray[y1][:, x1] * wx
    return (top * (1.0 - wy) + bot * wy).astype(np.float32)


def _bits_to_hex(bits: np.ndarray) -> str:
    flat = bits.astype(np.uint8).ravel()
    val = 0
    for b in flat:
        val = (val << 1) | int(b)
    return f"{val:016x}"


def compute_dhash(gray: np.ndarray) -> str:
    """64-bit horizontal difference hash (9x8 grayscale comparison)."""
    small = _resize_bilinear(gray, 8, 9)
    return _bits_to_hex(small[:, 1:] > small[:, :-1])


def compute_phash(gray: np.ndarray) -> str:
    """64-bit DCT perceptual hash using scipy.fft.dct (32x32 -> top-left 8x8 excluding DC)."""
    small = _resize_bilinear(gray, 32, 32)
    coeffs = dct(dct(small, axis=0, norm="ortho"), axis=1, norm="ortho")
    low = coeffs[:8, :8].copy()
    flat_ac = low.ravel()[1:]
    median = float(np.median(flat_ac))
    return _bits_to_hex(low > median)


def hamming_distance_hex(hash_a: str | None, hash_b: str | None) -> int | None:
    if not hash_a or not hash_b or len(hash_a) != len(hash_b):
        return None
    try:
        return (int(hash_a, 16) ^ int(hash_b, 16)).bit_count()
    except ValueError:
        return None


def _extract_subcrops(gray: np.ndarray) -> dict[str, np.ndarray]:
    """5 overlapping sub-regions (4 quadrants + center 65%) for crop-aware hashing."""
    h, w = gray.shape
    ch = max(16, int(h * 0.65))
    cw = max(16, int(w * 0.65))
    y_mid = (h - ch) // 2
    x_mid = (w - cw) // 2
    return {
        "top_left": gray[:ch, :cw],
        "top_right": gray[:ch, w - cw :],
        "bottom_left": gray[h - ch :, :cw],
        "bottom_right": gray[h - ch :, w - cw :],
        "center": gray[y_mid : y_mid + ch, x_mid : x_mid + cw],
    }


def _resize_antialiased(gray: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    """Anti-aliased grayscale resize using Pillow LANCZOS when installed; falls back to bilinear."""
    in_h, in_w = gray.shape
    if in_h == out_h and in_w == out_w:
        return gray.astype(np.float32, copy=True)
    if is_pillow_available():
        from PIL import Image

        arr_u8 = np.clip(np.round(gray), 0, 255).astype(np.uint8)
        resized = Image.fromarray(arr_u8, mode="L").resize(
            (out_w, out_h), Image.Resampling.LANCZOS
        )
        return np.asarray(resized, dtype=np.float32)
    return _resize_bilinear(gray, out_h, out_w)


def encode_thumbnail(gray: np.ndarray, size: int = 48) -> tuple[str, int, int]:
    """Compact grayscale thumbnail serialized as base64 uint8 for fast crop NCC comparison."""
    small = np.clip(np.round(_resize_antialiased(gray, size, size)), 0, 255).astype(np.uint8)
    return base64.b64encode(small.tobytes()).decode("ascii"), size, size


def decode_thumbnail(b64: str | None, width: int, height: int) -> np.ndarray | None:
    if not b64 or width <= 0 or height <= 0:
        return None
    try:
        raw = base64.b64decode(b64.encode("ascii"))
        if len(raw) != width * height:
            return None
        return np.frombuffer(raw, dtype=np.uint8).reshape((height, width)).astype(np.float32)
    except Exception:
        return None


def compute_image_fingerprints(raw_bytes: bytes, decoded: DecodedImageResult) -> ImageFingerprints:
    """Compute SHA-256 on ORIGINAL raw bytes first, then perceptual & sub-crop fingerprints."""
    sha256_hash = hashlib.sha256(raw_bytes).hexdigest()
    if decoded.gray is None or decoded.gray.size == 0:
        return ImageFingerprints(sha256_hash=sha256_hash)

    gray = decoded.gray
    subcrops = _extract_subcrops(gray)
    thumb_b64, tw, th = encode_thumbnail(gray, size=48)
    return ImageFingerprints(
        sha256_hash=sha256_hash,
        dhash_64=compute_dhash(gray),
        phash_64=compute_phash(gray),
        subcrop_dhashes={k: compute_dhash(v) for k, v in subcrops.items()},
        subcrop_phashes={k: compute_phash(v) for k, v in subcrops.items()},
        thumbnail_gray_b64=thumb_b64,
        thumbnail_width=tw,
        thumbnail_height=th,
    )


def _ncc_patch_in_image(patch: np.ndarray, image: np.ndarray) -> float:
    """Maximum zero-mean normalized cross-correlation (NCC) of patch sliding over image."""
    ph, pw = patch.shape
    ih, iw = image.shape
    if ph > ih or pw > iw or ph < 8 or pw < 8:
        return 0.0
    p_std = float(np.std(patch))
    if p_std < MIN_TEXTURE_STD_FOR_NCC:
        return 0.0
    p_norm = (patch - float(np.mean(patch))) / (p_std * patch.size)

    # Vectorized sliding window on compact 48x48 thumbnails (step=1 avoids skipping odd crop offsets).
    best = 0.0
    step = 1
    for y in range(0, ih - ph + 1, step):
        for x in range(0, iw - pw + 1, step):
            win = image[y : y + ph, x : x + pw]
            w_std = float(np.std(win))
            if w_std < MIN_TEXTURE_STD_FOR_NCC:
                continue
            score = float(np.sum(p_norm * (win - float(np.mean(win)))) / w_std)
            if score > best:
                best = score
    return round(max(-1.0, min(1.0, best)), 4)


def detect_cropped_copy_ncc(
    fp_a: ImageFingerprints,
    fp_b: ImageFingerprints,
) -> tuple[float, str | None]:
    """Bidirectional multi-scale thumbnail NCC comparing whether either image is a crop of the other.

    Checks template scales (55%, 65%, 75%) extracted from the center & four quadrants.
    Returns (best_ncc, matched_region_label).
    """
    ta = decode_thumbnail(fp_a.thumbnail_gray_b64, fp_a.thumbnail_width, fp_a.thumbnail_height)
    tb = decode_thumbnail(fp_b.thumbnail_gray_b64, fp_b.thumbnail_width, fp_b.thumbnail_height)
    if ta is None or tb is None:
        return 0.0, None
    if float(np.std(ta)) < MIN_TEXTURE_STD_FOR_NCC or float(np.std(tb)) < MIN_TEXTURE_STD_FOR_NCC:
        return 0.0, None

    best_score = 0.0
    best_region: str | None = None

    # Candidate A as a cropped copy inside B (and vice versa).
    for direction, candidate, reference in (("A_in_B", ta, tb), ("B_in_A", tb, ta)):
        for scale in (0.55, 0.65, 0.75):
            sh = max(12, int(reference.shape[0] * scale))
            sw = max(12, int(reference.shape[1] * scale))
            resized_cand = _resize_antialiased(candidate, sh, sw)
            score = _ncc_patch_in_image(resized_cand, reference)
            if score > best_score:
                best_score = score
                best_region = f"{direction}@{int(scale * 100)}%"
    return best_score, best_region


def compute_thumbnail_similarity(fp_a: ImageFingerprints, fp_b: ImageFingerprints) -> float | None:
    """Whole-image normalized correlation in [0, 1] for before-vs-after change estimation."""
    ta = decode_thumbnail(fp_a.thumbnail_gray_b64, fp_a.thumbnail_width, fp_a.thumbnail_height)
    tb = decode_thumbnail(fp_b.thumbnail_gray_b64, fp_b.thumbnail_width, fp_b.thumbnail_height)
    if ta is None or tb is None or ta.shape != tb.shape:
        return None
    sa, sb = float(np.std(ta)), float(np.std(tb))
    if sa < 1e-4 or sb < 1e-4:
        return 1.0 if float(np.mean(np.abs(ta - tb))) < 3.0 else 0.0
    corr = float(np.mean((ta - float(np.mean(ta))) * (tb - float(np.mean(tb)))) / (sa * sb))
    return round(max(0.0, min(1.0, (corr + 1.0) / 2.0)), 4)


def assess_image_quality(decoded: DecodedImageResult) -> ImageQualityMetrics:
    """Compute measurable resolution, blur, brightness & contrast indicators."""
    issues: list[str] = []
    w, h = decoded.width, decoded.height
    is_too_small = w < MIN_QUALITY_WIDTH or h < MIN_QUALITY_HEIGHT
    if is_too_small:
        issues.append(f"Low resolution ({w}x{h}px; recommended at least {MIN_QUALITY_WIDTH}x{MIN_QUALITY_HEIGHT}px).")

    if decoded.gray is None or decoded.gray.size == 0:
        issues.append(
            f"Pixel-level clarity/blur analysis unavailable for {decoded.image_format} without Pillow decoder."
        )
        return ImageQualityMetrics(
            width=w,
            height=h,
            pixel_count=w * h,
            pixels_decoded=False,
            is_too_small=is_too_small,
            quality_issues=issues,
        )

    gray = decoded.gray
    # Downscale very large images slightly for fast deterministic sharpness estimation.
    work = _resize_bilinear(gray, min(512, h), min(512, w)) if max(h, w) > 512 else gray
    brightness_mean = float(np.mean(work))
    texture_var = float(np.var(work))
    dark_ratio = float(np.mean(work < 25.0))
    bright_ratio = float(np.mean(work > 240.0))

    if work.shape[0] >= 3 and work.shape[1] >= 3:
        laplacian = (
            -4.0 * work[1:-1, 1:-1]
            + work[:-2, 1:-1]
            + work[2:, 1:-1]
            + work[1:-1, :-2]
            + work[1:-1, 2:]
        )
        blur_score = float(np.var(laplacian))
    else:
        blur_score = 0.0

    is_blurry = blur_score < BLUR_LAPLACIAN_THRESHOLD
    is_too_dark = brightness_mean < DARK_BRIGHTNESS_THRESHOLD or dark_ratio > EXTREME_PIXEL_RATIO_THRESHOLD
    is_overexposed = (
        brightness_mean > OVEREXPOSED_BRIGHTNESS_THRESHOLD or bright_ratio > EXTREME_PIXEL_RATIO_THRESHOLD
    )

    if is_blurry:
        issues.append(f"Image appears blurry or lacks edge detail (sharpness={blur_score:.1f}).")
    if is_too_dark:
        issues.append(f"Image appears too dark / poorly lit (mean brightness={brightness_mean:.1f}/255).")
    if is_overexposed:
        issues.append(f"Image appears overexposed / washed out (mean brightness={brightness_mean:.1f}/255).")

    return ImageQualityMetrics(
        width=w,
        height=h,
        pixel_count=w * h,
        pixels_decoded=True,
        blur_score=round(blur_score, 2),
        brightness_mean=round(brightness_mean, 2),
        dark_pixel_ratio=round(dark_ratio, 4),
        bright_pixel_ratio=round(bright_ratio, 4),
        texture_variance=round(texture_var, 2),
        is_too_small=is_too_small,
        is_blurry=is_blurry,
        is_too_dark=is_too_dark,
        is_overexposed=is_overexposed,
        quality_issues=issues,
    )


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometers between two WGS84 coordinates."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return round(2.0 * r * math.asin(min(1.0, math.sqrt(a))), 3)


def is_within_nanded_envelope(lat: float, lon: float) -> bool:
    """Coarse bounding-box sanity check for Nanded district (NOT a legal border check)."""
    return (
        NANDED_BBOX["lat_min"] <= lat <= NANDED_BBOX["lat_max"]
        and NANDED_BBOX["lon_min"] <= lon <= NANDED_BBOX["lon_max"]
    )


def lookup_taluka_centroid(taluka: str | None) -> tuple[float, float] | None:
    if not taluka:
        return None
    norm = taluka.strip().lower()
    if norm in NANDED_TALUKA_CENTROIDS:
        return NANDED_TALUKA_CENTROIDS[norm]
    for key, coords in NANDED_TALUKA_CENTROIDS.items():
        if key in norm:
            return coords
    return None


def prepare_image_for_gemini(
    raw_bytes: bytes,
    *,
    mime_type: str,
    max_edge: int = 1024,
) -> tuple[bytes, str]:
    """Resize and strip EXIF metadata from an image copy before optional external Gemini analysis.

    PRIVACY NOTICE: Metadata stripping alone is NOT sufficient anonymization (faces, license
    plates, ID cards, or location signs remain visible in pixels). Sensitive / identity-hiding
    grievances must NEVER be sent to external AI services.
    """
    if not is_pillow_available():
        return raw_bytes, mime_type
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS_DEFAULT
    with Image.open(io.BytesIO(raw_bytes)) as img:
        transposed = ImageOps.exif_transpose(img)
        if transposed.mode not in ("RGB", "L"):
            transposed = transposed.convert("RGB")
        if max(transposed.size) > max_edge:
            transposed.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        # Save fresh JPEG without EXIF/ICC/comment chunks to reduce payload size & drop EXIF tags.
        rgb_out = transposed.convert("RGB") if transposed.mode != "RGB" else transposed
        rgb_out.save(buf, format="JPEG", quality=82, optimize=True)
        return buf.getvalue(), "image/jpeg"
