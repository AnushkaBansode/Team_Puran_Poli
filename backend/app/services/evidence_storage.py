"""Private evidence storage abstractions for Extension 04.

SECURITY & DURABILITY NOTES:
- Files are stored outside publicly served frontend directories using server-generated UUID keys.
- Client-supplied filenames are NEVER used to construct filesystem paths or object keys.
- Path traversal is blocked by validating keys and enforcing root containment.
- LocalSafeEvidenceStorage is intended for local hackathon development and demo ONLY; it is NOT
  a durable multi-replica production object store.
- SupabasePrivateStorageBackend targets a PRIVATE Supabase Storage bucket using backend-only
  service-role credentials over HTTPS (never constructs public bucket URLs).
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
from typing import Any, Protocol
from urllib.parse import quote, urlparse
from uuid import uuid4

import httpx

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


_SAFE_BUCKET_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{1,62}$")
_SAFE_OBJECT_KEY_RE = re.compile(r"^[A-Za-z0-9_-]+(?:/[A-Za-z0-9._-]+)+$")
_MIME_FOR_FORMAT: dict[str, str] = {
    "PNG": "image/png",
    "JPEG": "image/jpeg",
    "WEBP": "image/webp",
    "BMP": "image/bmp",
}


class SupabasePrivateStorageBackend:
    """Production-compatible private Supabase Storage adapter using httpx.

    SECURITY GUARANTEES:
    - Targets ONLY the authenticated private object API (`/storage/v1/object/{bucket}/{key}`).
    - NEVER generates or returns public URLs (`/storage/v1/object/public/...`).
    - Requires backend-only `service_role_key`; never logs or exposes credentials in exceptions.
    - Validates object keys strictly against traversal and enforces bounded upload/download sizes.
    """

    def __init__(
        self,
        *,
        supabase_url: str,
        bucket_name: str,
        service_role_key: str,
        max_file_bytes: int = 5 * 1024 * 1024,
        timeout_seconds: float = 15.0,
        client: httpx.Client | None = None,
    ) -> None:
        cleaned_url = (supabase_url or "").strip().rstrip("/")
        if not cleaned_url:
            raise StorageError("SUPABASE_STORAGE_CONFIG_ERROR: SUPABASE_URL is required for private evidence storage.")
        parsed = urlparse(cleaned_url)
        is_local = parsed.hostname in {"127.0.0.1", "localhost"}
        if parsed.scheme != "https" and not (parsed.scheme == "http" and is_local):
            raise StorageError(
                "SUPABASE_STORAGE_CONFIG_ERROR: SUPABASE_URL must use HTTPS (http allowed only for localhost testing)."
            )
        if not parsed.netloc:
            raise StorageError("SUPABASE_STORAGE_CONFIG_ERROR: SUPABASE_URL is invalid.")

        cleaned_bucket = (bucket_name or "").strip()
        if not cleaned_bucket or not _SAFE_BUCKET_RE.match(cleaned_bucket) or ".." in cleaned_bucket:
            raise StorageError(
                "SUPABASE_STORAGE_CONFIG_ERROR: SUPABASE_EVIDENCE_BUCKET must be a valid private bucket name."
            )

        cleaned_key = (service_role_key or "").strip()
        if not cleaned_key:
            raise StorageError(
                "SUPABASE_STORAGE_CONFIG_ERROR: SUPABASE_SERVICE_ROLE_KEY is required on the backend."
            )

        self.base_url = cleaned_url
        self.bucket_name = cleaned_bucket
        self._service_role_key = cleaned_key
        self.max_file_bytes = int(max(1024, max_file_bytes))
        self.timeout_seconds = float(max(1.0, timeout_seconds))
        self._external_client = client

    def _validate_object_key(self, storage_key: str) -> str:
        if not storage_key or "\x00" in storage_key:
            raise StorageError("Invalid storage key.")
        norm = storage_key.replace("\\", "/")
        if (
            norm.startswith("/")
            or ":" in norm
            or ".." in norm.split("/")
            or not _SAFE_OBJECT_KEY_RE.match(norm)
        ):
            raise StorageError("Unsafe storage key rejected.")
        return norm

    def _object_url(self, storage_key: str) -> str:
        safe_key = self._validate_object_key(storage_key)
        encoded_bucket = quote(self.bucket_name, safe="")
        encoded_key = quote(safe_key, safe="/")
        return f"{self.base_url}/storage/v1/object/{encoded_bucket}/{encoded_key}"

    def _auth_headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self._service_role_key}",
            "apikey": self._service_role_key,
        }
        if extra:
            headers.update(extra)
        return headers

    def _request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        try:
            if self._external_client is not None:
                return self._external_client.request(method, url, timeout=self.timeout_seconds, **kwargs)
            with httpx.Client(timeout=self.timeout_seconds) as client:
                return client.request(method, url, **kwargs)
        except httpx.TimeoutException as exc:
            raise StorageError("Private Supabase storage request timed out.") from exc
        except httpx.HTTPError as exc:
            raise StorageError(f"Private Supabase storage transport error ({type(exc).__name__}).") from exc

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

        storage_key = f"{actual_sha[:2]}/{uuid4().hex}{ext}"
        url = self._object_url(storage_key)
        headers = self._auth_headers(
            {
                "Content-Type": _MIME_FOR_FORMAT.get(fmt, "application/octet-stream"),
                "x-upsert": "false",
                "Cache-Control": "no-store",
            }
        )
        resp = self._request("POST", url, content=data, headers=headers)
        if resp.status_code not in {200, 201}:
            raise StorageError(f"Private Supabase storage upload failed (HTTP {resp.status_code}).")
        return storage_key

    def read_bytes(self, storage_key: str) -> bytes:
        url = self._object_url(storage_key)
        resp = self._request("GET", url, headers=self._auth_headers())
        if resp.status_code == 404:
            raise FileNotFoundError(f"Evidence object not found for key '{storage_key}'.")
        if resp.status_code != 200:
            raise StorageError(f"Private Supabase storage download failed (HTTP {resp.status_code}).")
        body = resp.content
        if len(body) > self.max_file_bytes:
            raise StorageError(
                f"Downloaded evidence object exceeds maximum allowed size ({self.max_file_bytes} bytes)."
            )
        return body

    def exists(self, storage_key: str) -> bool:
        try:
            url = self._object_url(storage_key)
            resp = self._request("HEAD", url, headers=self._auth_headers())
            return resp.status_code == 200
        except StorageError:
            return False

    def delete(self, storage_key: str) -> None:
        try:
            url = self._object_url(storage_key)
            self._request("DELETE", url, headers=self._auth_headers())
        except StorageError:
            pass


def build_configured_evidence_storage(
    *,
    is_production: bool = False,
    storage_dir: Path | str | None = None,
    max_file_bytes: int = 5 * 1024 * 1024,
    backend_choice: str | None = None,
    require_durable: bool | None = None,
    supabase_url: str | None = None,
    supabase_bucket: str | None = None,
    supabase_service_role_key: str | None = None,
) -> EvidenceStorageBackend:
    """Resolve evidence storage from settings/environment without silent production fallback.

    Environment variables (names only):
    - EVIDENCE_STORAGE_BACKEND: 'local' (default dev/test) | 'supabase' (private bucket)
    - EVIDENCE_STORAGE_DIR: optional local directory override when backend='local'
    - EVIDENCE_REQUIRE_DURABLE_STORAGE: 'true' refuses ephemeral local storage
    - SUPABASE_URL: HTTPS project base URL (required for 'supabase')
    - SUPABASE_SERVICE_ROLE_KEY: backend-only secret key (required for 'supabase')
    - SUPABASE_EVIDENCE_BUCKET: private bucket name (required for 'supabase')
    """
    if storage_dir is not None:
        return LocalSafeEvidenceStorage(Path(storage_dir), max_file_bytes=max_file_bytes)

    resolved_backend = (
        backend_choice if backend_choice is not None else os.getenv("EVIDENCE_STORAGE_BACKEND") or "local"
    ).strip().lower()
    resolved_durable = (
        bool(require_durable)
        if require_durable is not None
        else (os.getenv("EVIDENCE_REQUIRE_DURABLE_STORAGE") or "").strip().lower() in {"1", "true", "yes"}
    )
    if resolved_backend == "supabase":
        return SupabasePrivateStorageBackend(
            supabase_url=supabase_url if supabase_url is not None else os.getenv("SUPABASE_URL", ""),
            bucket_name=supabase_bucket if supabase_bucket is not None else os.getenv("SUPABASE_EVIDENCE_BUCKET", ""),
            service_role_key=(
                supabase_service_role_key
                if supabase_service_role_key is not None
                else os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
            ),
            max_file_bytes=max_file_bytes,
        )
    if resolved_backend != "local":
        raise StorageError(
            f"Unsupported EVIDENCE_STORAGE_BACKEND '{resolved_backend}'. Expected 'local' or 'supabase'."
        )
    if is_production and resolved_durable:
        raise StorageError(
            "EVIDENCE_DURABLE_STORAGE_REQUIRED: Refusing ephemeral local disk storage in production. "
            "Set EVIDENCE_STORAGE_BACKEND=supabase with SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and "
            "SUPABASE_EVIDENCE_BUCKET."
        )
    env_dir = (os.getenv("EVIDENCE_STORAGE_DIR") or "").strip()
    if not env_dir:
        raise StorageError("Local evidence storage directory was not provided.")
    return LocalSafeEvidenceStorage(Path(env_dir), max_file_bytes=max_file_bytes)
