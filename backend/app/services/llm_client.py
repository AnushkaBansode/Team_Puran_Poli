from __future__ import annotations

import hashlib
import logging
import re
import threading
import time
from typing import Any, Callable, TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.core.config import Settings, settings

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)


def _normalize_transcribed_language(raw: Any) -> str:
    text = str(raw or "").strip().lower()
    if text in {"mr", "mr-in", "marathi", "mar"} or text.startswith("mr-") or "marathi" in text:
        return "mr"
    if text in {"hi", "hi-in", "hindi", "hin"} or text.startswith("hi-") or "hindi" in text:
        return "hi"
    return "en"


class GeminiTranscriptionSchema(BaseModel):
    """Structured response for audio speech-to-text transcription.

    Uses extra="ignore" because Google Gemini's response_schema rejects
    JSON Schema additionalProperties/additional_properties fields.
    """

    model_config = ConfigDict(extra="ignore")

    transcript: str = Field(min_length=1, max_length=5000)
    detected_language: str = "en"
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)

    @field_validator("transcript", mode="before")
    @classmethod
    def _clean_transcript(cls, value: Any) -> str:
        return str(value or "").strip()

    @field_validator("detected_language", mode="before")
    @classmethod
    def _clean_detected_language(cls, value: Any) -> str:
        return _normalize_transcribed_language(value)


class GeminiUnavailableError(RuntimeError):
    """Raised when Gemini credentials are unavailable or external processing is disallowed."""


class GeminiInvocationError(RuntimeError):
    """Raised when the Gemini API call fails due to timeout, network, or provider error."""


class GeminiTimeoutError(GeminiInvocationError):
    """Raised when the Gemini API call exceeds the configured request timeout."""


class GeminiRateLimitError(GeminiInvocationError):
    """Raised when the Gemini API rejects a request due to quota or rate limits."""


class GeminiMalformedResponseError(ValueError):
    """Raised when the Gemini API returns empty, unparseable, or schema-invalid output."""


_GEMINI_CLIENT_LOCK = threading.Lock()
_GEMINI_CLIENT_CACHE: dict[tuple[bytes, int], Any] = {}
_AI_TELEMETRY_LOCK = threading.Lock()
_AI_TELEMETRY: dict[str, Any] = {
    "gemini_requests": 0,
    "gemini_successes": 0,
    "gemini_failures": 0,
    "gemini_timeouts": 0,
    "gemini_retries": 0,
    "gemini_blocked_privacy": 0,
    "last_error_type": None,
    "fallbacks": {
        "classification": 0,
        "rag": 0,
        "sla": 0,
    },
}


def record_ai_fallback(component: str) -> None:
    """Increment deterministic fallback activation counter for observability."""
    with _AI_TELEMETRY_LOCK:
        fallbacks = _AI_TELEMETRY["fallbacks"]
        if component in fallbacks:
            fallbacks[component] += 1


def get_ai_telemetry_snapshot(*, reset: bool = False) -> dict[str, Any]:
    """Return non-secret AI service and deterministic fallback telemetry counters."""
    with _AI_TELEMETRY_LOCK:
        snap = {
            "gemini_requests": int(_AI_TELEMETRY["gemini_requests"]),
            "gemini_successes": int(_AI_TELEMETRY["gemini_successes"]),
            "gemini_failures": int(_AI_TELEMETRY["gemini_failures"]),
            "gemini_timeouts": int(_AI_TELEMETRY["gemini_timeouts"]),
            "gemini_retries": int(_AI_TELEMETRY["gemini_retries"]),
            "gemini_blocked_privacy": int(_AI_TELEMETRY["gemini_blocked_privacy"]),
            "last_error_type": _AI_TELEMETRY["last_error_type"],
            "fallbacks": dict(_AI_TELEMETRY["fallbacks"]),
        }
        if reset:
            _AI_TELEMETRY["gemini_requests"] = 0
            _AI_TELEMETRY["gemini_successes"] = 0
            _AI_TELEMETRY["gemini_failures"] = 0
            _AI_TELEMETRY["gemini_timeouts"] = 0
            _AI_TELEMETRY["gemini_retries"] = 0
            _AI_TELEMETRY["gemini_blocked_privacy"] = 0
            _AI_TELEMETRY["last_error_type"] = None
            _AI_TELEMETRY["fallbacks"] = {"classification": 0, "rag": 0, "sla": 0}
        return snap


def _is_timeout_exception(exc: Exception) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return "timeout" in name or "timed out" in msg or "deadline" in msg or isinstance(exc, TimeoutError)


def _is_rate_limit_exception(exc: Exception) -> bool:
    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if status_code == 429:
        return True
    msg = str(exc).lower()
    return "resource_exhausted" in msg or "429" in msg or "rate limit" in msg or "quota" in msg


_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"AIza[0-9A-Za-z\-_]{10,}"), "[REDACTED_API_KEY]"),
    (re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE), "Bearer [REDACTED]"),
    (
        re.compile(
            r"\b(api[_-]?key|x-goog-api-key|key|token|authorization|secret)\b\s*[:=]\s*[^\s&\"',;]+",
            re.IGNORECASE,
        ),
        r"\1=[REDACTED]",
    ),
    (
        re.compile(r"postgres(?:ql)?(?:\+psycopg)?://[^\s]+|https?://[^\s:@]+:[^\s@]+@", re.IGNORECASE),
        "[REDACTED_URI]",
    ),
)


def _sanitize_provider_message(raw: Any, *, max_length: int = 240) -> str:
    """Strip credentials, tokens, or URIs from provider error messages before logging."""
    text = " ".join(str(raw or "").split())
    if not text:
        return "No provider error message returned."
    for pattern, replacement in _SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    if len(text) > max_length:
        return text[: max_length - 3] + "..."
    return text


def _extract_provider_details(exc: Exception) -> tuple[int | None, str | None, str, str]:
    raw_code = getattr(exc, "code", None)
    if not isinstance(raw_code, int):
        raw_code = getattr(exc, "status_code", None)
    http_status = raw_code if isinstance(raw_code, int) else None

    provider_code = getattr(exc, "status", None)
    details = getattr(exc, "details", None)
    reason_tokens: list[str] = []
    if isinstance(details, dict):
        err_obj = details.get("error") if isinstance(details.get("error"), dict) else details
        if not provider_code and isinstance(err_obj.get("status"), str):
            provider_code = err_obj.get("status")
        if http_status is None and isinstance(err_obj.get("code"), int):
            http_status = err_obj.get("code")
        for item in err_obj.get("details") or []:
            if isinstance(item, dict) and isinstance(item.get("reason"), str):
                reason_tokens.append(item["reason"])

    raw_message = getattr(exc, "message", None) or str(exc)
    safe_message = _sanitize_provider_message(raw_message)
    combined = f"{provider_code or ''} {' '.join(reason_tokens)} {safe_message}".lower()
    return (
        http_status,
        str(provider_code).strip() if provider_code else None,
        safe_message,
        combined,
    )


def classify_gemini_error(exc: Exception, *, model_name: str = "") -> dict[str, Any]:
    """Return safe, structured non-secret diagnostics for Gemini API exceptions."""
    http_status, provider_code, safe_message, combined = _extract_provider_details(exc)

    if _is_timeout_exception(exc):
        category = "timeout"
    elif _is_rate_limit_exception(exc):
        category = "quota"
    elif (
        http_status == 401
        or "unauthenticated" in combined
        or "api_key_invalid" in combined
        or "api key not valid" in combined
        or "invalid api key" in combined
    ):
        category = "authentication"
    elif (
        http_status == 403
        or "permission_denied" in combined
        or "permission denied" in combined
        or "not enabled" in combined
        or "access denied" in combined
        or "reported as leaked" in combined
    ):
        category = "permission"
    elif (
        http_status == 404
        or "not_found" in combined
        or (
            "model" in combined
            and any(w in combined for w in ("not found", "not supported", "unknown", "does not exist", "deprecated"))
        )
    ):
        category = "invalid_model"
    elif http_status == 400 or "invalid_argument" in combined or "invalid argument" in combined:
        category = "invalid_request"
    elif (isinstance(http_status, int) and 400 <= http_status < 500) or "clienterror" in type(exc).__name__.lower():
        category = "other_client_error"
    else:
        category = "provider_error"

    return {
        "category": category,
        "http_status": http_status,
        "provider_code": provider_code,
        "provider_message": safe_message,
        "model": str(model_name or "").strip() or "unknown",
    }


def _is_non_retryable_client_error(exc: Exception) -> bool:
    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(status_code, int) and 400 <= status_code < 500 and status_code != 429:
        return True
    return False


def clear_gemini_client_cache() -> None:
    """Clear process-cached Gemini API clients (for isolated testing)."""
    with _GEMINI_CLIENT_LOCK:
        _GEMINI_CLIENT_CACHE.clear()


class GeminiStructuredClient:
    """Controlled wrapper around google-genai for Pydantic-validated structured JSON outputs."""

    def __init__(
        self,
        app_settings: Settings = settings,
        *,
        client_factory: Callable[[str, int], Any] | None = None,
    ) -> None:
        self._settings = app_settings
        self._client_factory = client_factory
        self._instance_lock = threading.Lock()
        self._factory_client_cache: dict[tuple[bytes, int], Any] = {}

    def is_configured(self) -> bool:
        """Return True only when a non-empty Gemini API key is configured."""
        return bool(self._settings.gemini_api_key.strip())

    def _build_client(self) -> Any:
        api_key = self._settings.gemini_api_key.strip()
        if not api_key:
            raise GeminiUnavailableError("GEMINI_API_KEY is not configured.")
        timeout_ms = max(1000, int(self._settings.gemini_timeout_seconds * 1000))
        cache_key = (hashlib.sha256(api_key.encode("utf-8")).digest(), timeout_ms)

        if self._client_factory is not None:
            with self._instance_lock:
                cached = self._factory_client_cache.get(cache_key)
                if cached is not None:
                    return cached
                try:
                    client = self._client_factory(api_key, timeout_ms)
                except GeminiUnavailableError:
                    raise
                except Exception as exc:
                    logger.warning("Gemini custom client initialization failed (%s).", type(exc).__name__)
                    raise GeminiInvocationError(
                        f"Gemini client initialization failed: {type(exc).__name__}"
                    ) from exc
                self._factory_client_cache[cache_key] = client
                return client

        with _GEMINI_CLIENT_LOCK:
            cached = _GEMINI_CLIENT_CACHE.get(cache_key)
            if cached is not None:
                return cached
            try:
                client = genai.Client(
                    api_key=api_key,
                    http_options=types.HttpOptions(timeout=timeout_ms),
                )
            except GeminiUnavailableError:
                raise
            except Exception as exc:
                logger.warning("Gemini client initialization failed (%s).", type(exc).__name__)
                raise GeminiInvocationError(
                    f"Gemini client initialization failed: {type(exc).__name__}"
                ) from exc
            _GEMINI_CLIENT_CACHE[cache_key] = client
            return client

    def generate_structured(
        self,
        *,
        system_instruction: str,
        prompt: str,
        response_schema: type[T],
        allow_external: bool = True,
        temperature: float = 0.0,
    ) -> T:
        """Invoke Gemini to produce a Pydantic-validated JSON object.

        Never logs API keys or raw user text, and refuses external calls if allow_external is False.
        """
        if not allow_external:
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_blocked_privacy"] += 1
            raise GeminiUnavailableError(
                "External Gemini processing is disabled for sensitive or identity-hiding input."
            )

        client = self._build_client()
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=temperature,
            response_mime_type="application/json",
            response_schema=response_schema,
        )

        max_retries = max(0, int(getattr(self._settings, "gemini_max_retries", 1)))
        response: Any = None
        last_exc: Exception | None = None
        for attempt in range(max_retries + 1):
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_requests"] += 1
                if attempt > 0:
                    _AI_TELEMETRY["gemini_retries"] += 1
            try:
                response = client.models.generate_content(
                    model=self._settings.gemini_model,
                    contents=prompt,
                    config=config,
                )
                break
            except GeminiUnavailableError:
                raise
            except Exception as exc:
                last_exc = exc
                is_to = _is_timeout_exception(exc)
                with _AI_TELEMETRY_LOCK:
                    _AI_TELEMETRY["gemini_failures"] += 1
                    if is_to:
                        _AI_TELEMETRY["gemini_timeouts"] += 1
                    _AI_TELEMETRY["last_error_type"] = type(exc).__name__
                if attempt < max_retries:
                    time.sleep(min(0.25, 0.02 * (2**attempt)))
                    continue
                logger.warning("Gemini API call failed (%s); switching to fallback.", type(exc).__name__)
                raise GeminiInvocationError(f"Gemini request failed: {type(exc).__name__}") from exc

        parsed = getattr(response, "parsed", None)
        if parsed is not None:
            try:
                validated = response_schema.model_validate(parsed)
                with _AI_TELEMETRY_LOCK:
                    _AI_TELEMETRY["gemini_successes"] += 1
                return validated
            except ValidationError as exc:
                with _AI_TELEMETRY_LOCK:
                    _AI_TELEMETRY["gemini_failures"] += 1
                    _AI_TELEMETRY["last_error_type"] = type(exc).__name__
                raise GeminiMalformedResponseError("Gemini parsed payload failed schema validation.") from exc

        raw_text = (getattr(response, "text", None) or "").strip()
        if not raw_text:
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_failures"] += 1
                _AI_TELEMETRY["last_error_type"] = "EmptyResponse"
            raise GeminiMalformedResponseError("Gemini returned an empty response.")

        try:
            validated = response_schema.model_validate_json(raw_text)
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_successes"] += 1
            return validated
        except ValidationError as exc:
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_failures"] += 1
                _AI_TELEMETRY["last_error_type"] = type(exc).__name__
            raise GeminiMalformedResponseError("Gemini JSON response failed schema validation.") from exc

    def transcribe_audio(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str,
        language_hint: str = "en",
        allow_external: bool = True,
    ) -> GeminiTranscriptionSchema:
        """Transcribe multilingual speech (Marathi, Hindi, English) via Gemini audio input.

        Never persists or logs raw audio bytes, and blocks external upload when allow_external=False.
        """
        if not allow_external:
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_blocked_privacy"] += 1
            raise GeminiUnavailableError(
                "External audio transcription is blocked for sensitive or identity-hiding complaints."
            )
        if not audio_bytes:
            raise ValueError("Audio payload cannot be empty.")

        client = self._build_client()
        audio_part = types.Part.from_bytes(data=audio_bytes, mime_type=mime_type)
        bcp47_map = {"mr": "mr-IN (Marathi)", "hi": "hi-IN (Hindi)", "en": "en-IN (English)"}
        hint_label = bcp47_map.get(language_hint, "en-IN (English)")
        instruction = (
            "You are a faithful multilingual speech-to-text transcriber supporting Marathi (mr-IN), "
            "Hindi (hi-IN), English (en-IN), and code-mixed civic grievance speech. "
            "Transcribe verbatim only what was spoken. Use Devanagari script for Marathi or Hindi speech "
            "and standard script for English or code-mixed words. Never invent locations, dates, names, "
            "phone numbers, or details not heard in the audio. Set detected_language to 'mr', 'hi', or 'en'. "
            "Return JSON matching GeminiTranscriptionSchema."
        )
        prompt = (
            f"Transcribe the attached citizen grievance audio accurately. "
            f"Preferred language hint: {hint_label}."
        )
        audio_timeout_seconds = (
            max(float(self._settings.gemini_timeout_seconds), 30.0)
            if float(self._settings.gemini_timeout_seconds) >= 10.0
            else float(self._settings.gemini_timeout_seconds)
        )
        audio_timeout_ms = max(1000, int(audio_timeout_seconds * 1000))
        config = types.GenerateContentConfig(
            system_instruction=instruction,
            temperature=0.0,
            response_mime_type="application/json",
            response_schema=GeminiTranscriptionSchema,
            http_options=types.HttpOptions(timeout=audio_timeout_ms),
        )

        max_retries = max(0, int(getattr(self._settings, "gemini_max_retries", 1)))
        response: Any = None
        for attempt in range(max_retries + 1):
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_requests"] += 1
                if attempt > 0:
                    _AI_TELEMETRY["gemini_retries"] += 1
            try:
                response = client.models.generate_content(
                    model=self._settings.gemini_model,
                    contents=[audio_part, prompt],
                    config=config,
                )
                break
            except GeminiUnavailableError:
                raise
            except Exception as exc:
                is_to = _is_timeout_exception(exc)
                is_rl = _is_rate_limit_exception(exc)
                non_retryable = _is_non_retryable_client_error(exc)
                with _AI_TELEMETRY_LOCK:
                    _AI_TELEMETRY["gemini_failures"] += 1
                    if is_to:
                        _AI_TELEMETRY["gemini_timeouts"] += 1
                    _AI_TELEMETRY["last_error_type"] = type(exc).__name__
                if attempt < max_retries and not non_retryable:
                    time.sleep(min(0.25, 0.02 * (2**attempt)))
                    continue
                diag = classify_gemini_error(exc, model_name=self._settings.gemini_model)
                logger.warning(
                    "Gemini audio STT call failed (%s); category=%s http_status=%s provider_code=%s model=%s message=%s fallback required.",
                    type(exc).__name__,
                    diag["category"],
                    diag["http_status"],
                    diag["provider_code"] or "unknown",
                    diag["model"],
                    diag["provider_message"],
                    extra={"gemini_error": diag},
                )
                if is_rl:
                    raise GeminiRateLimitError(
                        f"Gemini audio transcription rate limited: {type(exc).__name__}"
                    ) from exc
                if is_to:
                    raise GeminiTimeoutError(
                        f"Gemini audio transcription timed out: {type(exc).__name__}"
                    ) from exc
                raise GeminiInvocationError(f"Gemini audio transcription failed: {type(exc).__name__}") from exc

        parsed = getattr(response, "parsed", None)
        if parsed is not None:
            try:
                validated = GeminiTranscriptionSchema.model_validate(parsed)
                with _AI_TELEMETRY_LOCK:
                    _AI_TELEMETRY["gemini_successes"] += 1
                return validated
            except ValidationError as exc:
                with _AI_TELEMETRY_LOCK:
                    _AI_TELEMETRY["gemini_failures"] += 1
                    _AI_TELEMETRY["last_error_type"] = type(exc).__name__
                raise GeminiMalformedResponseError("Gemini transcription payload failed validation.") from exc

        raw_text = (getattr(response, "text", None) or "").strip()
        if not raw_text:
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_failures"] += 1
                _AI_TELEMETRY["last_error_type"] = "EmptyResponse"
            raise GeminiMalformedResponseError("Gemini returned an empty transcription.")

        try:
            validated = GeminiTranscriptionSchema.model_validate_json(raw_text)
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_successes"] += 1
            return validated
        except ValidationError as exc:
            with _AI_TELEMETRY_LOCK:
                _AI_TELEMETRY["gemini_failures"] += 1
                _AI_TELEMETRY["last_error_type"] = type(exc).__name__
            raise GeminiMalformedResponseError("Gemini transcription JSON failed validation.") from exc
