"""Private local evidence storage abstraction for Extension 04.

SECURITY & DURABILITY NOTES:
- Files are stored outside publicly served frontend directories using server-generated UUID keys.
- Client-supplied filenames are NEVER used to construct filesystem paths.
- Path traversal is blocked by resolving paths and enforcing `is_relative_to(root_dir)`.
- Local filesystem storage is intended for local hackathon development and demo ONLY; it is NOT
  a durable multi-replica production object store (a future Supabase/S3 adapter implements the
  same EvidenceStorageBackend protocol).
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
from typing import Protocol
from uuid import uuid4

_SAFE_EXT_MAP: dict[str, str] = {
    "PNG": ".png",
    "JPEG": ".jpg",
    "WEBP": ".webp",
    "BMP": ".bmp",
}
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_WINDOWS_RESERVED_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)


class StorageError(RuntimeError):
    """Raised when private evidence storage rejects an unsafe or failed I/O operation."""


class EvidenceStorageBackend(Protocol):
    """Pluggable interface for private evidence blob persistence."""

    def save_bytes(
        self,
        *,
        data: bytes,
        image_format: str,
        expected_sha256: str | None = None,
    ) -> str:
        """Persist raw validated image bytes and return an opaque server-generated storage key."""
        ...

    def read_bytes(self, storage_key: str) -> bytes:
        """Retrieve raw bytes for a previously stored opaque key."""
        ...

    def exists(self, storage_key: str) -> bool:
        """Return True if the opaque storage key exists."""
        ...

    def delete(self, storage_key: str) -> None:
        """Delete an unreferenced/rolled-back object safely (never raises if absent)."""
        ...


def sanitize_display_filename(raw_filename: str | None, *, fallback: str = "evidence") -> str:
    """Produce a safe display-only filename stripped of paths, control chars, and traversal."""
    if not raw_filename:
        return fallback
    # Strip both POSIX and Windows directory separators before sanitizing.
    base = raw_filename.replace("\\", "/").split("/")[-1]
    base = base.replace("\x00", "").strip()
    if not base or base in {".", ".."}:
        return fallback
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._")
    if not cleaned:
        return fallback
    stem = cleaned.split(".")[0].upper()
    if stem in _WINDOWS_RESERVED_NAMES:
        cleaned = f"file_{cleaned}"
    return cleaned[:100]


def contains_path_traversal_hint(raw_filename: str | None) -> bool:
    """Detect whether a client filename attempted directory traversal or absolute paths."""
    if not raw_filename:
        return False
    norm = raw_filename.replace("\\", "/")
    if "\x00" in raw_filename:
        return True
    if norm.startswith("/") or (len(norm) >= 2 and norm[1] == ":" and norm[0].isalpha()):
        return True
    parts = [p for p in norm.split("/") if p]
    return ".." in parts


class LocalSafeEvidenceStorage:
    """Local private directory storage backend for CPU-only development & hackathon demo.

    WARNING: Not durable across ephemeral container restarts or multiple backend replicas.
    """

    def __init__(
        self,
        root_dir: Path | str,
        *,
        max_file_bytes: int = 5 * 1024 * 1024,
    ) -> None:
        resolved = Path(root_dir).expanduser().resolve()
        # Refuse to initialize directly inside a public frontend dist/public directory.
        lower_parts = {p.lower() for p in resolved.parts}
        if "public" in lower_parts and "frontend" in lower_parts:
            raise StorageError("Evidence storage root must never reside inside frontend/public.")
        if "dist" in lower_parts and "frontend" in lower_parts:
            raise StorageError("Evidence storage root must never reside inside frontend/dist.")
        self.root_dir = resolved
        self.max_file_bytes = int(max(1024, max_file_bytes))
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_key_path(self, storage_key: str) -> Path:
        if not storage_key or "\x00" in storage_key:
            raise StorageError("Invalid storage key.")
        norm = storage_key.replace("\\", "/")
        if norm.startswith("/") or ".." in norm.split("/") or ":" in norm:
            raise StorageError("Unsafe storage key rejected.")
        candidate = (self.root_dir / norm).resolve()
        try:
            is_inside = candidate.is_relative_to(self.root_dir)
        except AttributeError:  # pragma: no cover
            is_inside = str(candidate).startswith(str(self.root_dir) + os.sep)
        if not is_inside or candidate == self.root_dir:
            raise StorageError("Resolved storage path escapes configured root directory.")
        return candidate

    def save_bytes(
        self,
        *,
        data: bytes,
        image_format: str,
        expected_sha256: str | None = None,
    ) -> str:
        if not data:
            raise StorageError("Cannot store empty evidence payload.")
        if len(data) > self.max_file_bytes:
            raise StorageError(f"Evidence file exceeds maximum allowed size ({self.max_file_bytes} bytes).")

        fmt = image_format.strip().upper()
        ext = _SAFE_EXT_MAP.get(fmt)
        if ext is None:
            raise StorageError(f"Unsupported image format for storage: {fmt or 'unknown'}.")

        actual_sha = hashlib.sha256(data).hexdigest()
        if expected_sha256 and actual_sha != expected_sha256.lower():
            raise StorageError("Evidence payload integrity check failed (SHA-256 mismatch).")

        # Two-character hash bucket avoids dumping all files into one huge directory.
        storage_key = f"{actual_sha[:2]}/{uuid4().hex}{ext}"
        target = self._resolve_key_path(storage_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target.with_suffix(target.suffix + ".tmp")
        try:
            with open(tmp_path, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, target)
        except Exception as exc:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
            raise StorageError(f"Failed to persist evidence file safely ({type(exc).__name__}).") from exc
        return storage_key

    def read_bytes(self, storage_key: str) -> bytes:
        target = self._resolve_key_path(storage_key)
        if not target.is_file():
            raise FileNotFoundError(f"Evidence object not found for key '{storage_key}'.")
        return target.read_bytes()

    def exists(self, storage_key: str) -> bool:
        try:
            target = self._resolve_key_path(storage_key)
        except StorageError:
            return False
        return target.is_file()

    def delete(self, storage_key: str) -> None:
        try:
            target = self._resolve_key_path(storage_key)
            if target.is_file():
                target.unlink()
        except (StorageError, OSError):
            pass
