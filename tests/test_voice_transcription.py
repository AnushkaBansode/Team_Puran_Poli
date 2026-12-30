import base64
import secrets
import sys
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.intake_routes import get_intake_llm_client, get_intake_settings  # noqa: E402
from app.core.config import Settings  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.session import build_engine  # noqa: E402
from app.main import create_application  # noqa: E402
from app.services.llm_client import (  # noqa: E402
    GeminiInvocationError,
    GeminiStructuredClient,
    GeminiTranscriptionSchema,
    classify_gemini_error,
)


class _FakeModels:
    def __init__(self, handler):
        self._handler = handler

    def generate_content(self, *, model, contents, config):
        return self._handler(model=model, contents=contents, config=config)


class _FakeGenAiClient:
    def __init__(self, handler):
        self.models = _FakeModels(handler)


@pytest.fixture()
def voice_transcribe_app(tmp_path: Path):
    db_path = tmp_path / "voice_stt_test.db"
    engine = build_engine(f"sqlite:///{db_path.as_posix()}")
    Base.metadata.create_all(bind=engine)
    key_b64 = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    test_settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=f"sqlite:///{db_path.as_posix()}",
        auth_secret_key="voice-stt-test-secret",
        checkpoint_encryption_key=key_b64,
        gemini_api_key="test-gemini-key",
        gemini_max_retries=0,
        voice_max_audio_bytes=16_384,
        voice_rate_limit_requests=25,
        voice_rate_limit_window_seconds=60,
        rate_limit_backend="memory",
        sla_sweep_enabled=False,
    )

    state: dict[str, object] = {
        "mode": "ok",
        "transcript": "Water supply is disrupted near Station Road.",
        "detected_language": "en",
        "confidence": 0.94,
        "calls": [],
    }

    def _fake_handler(*, model, contents, config):
        calls: list[dict[str, object]] = state["calls"]  # type: ignore[assignment]
        calls.append({"model": model, "contents": contents, "config": config})
        mode = state["mode"]
        if mode == "timeout":
            raise TimeoutError("Upstream Gemini audio request timed out")
        if mode == "rate_limit":
            err = RuntimeError("429 RESOURCE_EXHAUSTED: quota exceeded")
            err.code = 429  # type: ignore[attr-defined]
            raise err
        if mode == "provider_error":
            raise RuntimeError("Upstream 502 error")
        if mode == "malformed":
            return SimpleNamespace(parsed=None, text="not valid json")
        return SimpleNamespace(
            parsed=GeminiTranscriptionSchema(
                transcript=str(state["transcript"]),
                detected_language=str(state["detected_language"]),
                confidence=float(state["confidence"]),  # type: ignore[arg-type]
            ),
            text="",
        )

    fake_llm = GeminiStructuredClient(
        app_settings=test_settings,
        client_factory=lambda _api_key, _timeout_ms: _FakeGenAiClient(_fake_handler),
    )

    app = create_application(test_settings, db_engine=engine)
    app.dependency_overrides[get_intake_llm_client] = lambda: fake_llm
    app.dependency_overrides[get_intake_settings] = lambda: test_settings

    try:
        with TestClient(app) as client:
            yield client, state, test_settings, app
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def _citizen_headers(settings_obj: Settings, actor_id: str = "cit-voice-1") -> dict[str, str]:
    tok = create_access_token(
        actor_type="CITIZEN",
        actor_id=actor_id,
        session_id=f"sess-{actor_id}",
        auth_secret=settings_obj.auth_secret_key,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_transcription_schema_excludes_additional_properties_for_gemini():
    schema = GeminiTranscriptionSchema.model_json_schema()
    assert "additionalProperties" not in schema

    normalized_mr = GeminiTranscriptionSchema(
        transcript="  पाणी पुरवठा बंद आहे  ",
        detected_language="mr-IN",
        confidence=0.9,
    )
    assert normalized_mr.transcript == "पाणी पुरवठा बंद आहे"
    assert normalized_mr.detected_language == "mr"

    normalized_hi = GeminiTranscriptionSchema(
        transcript="सड़क खराब है",
        detected_language="Hindi",
        confidence=0.88,
    )
    assert normalized_hi.detected_language == "hi"


@pytest.mark.parametrize(
    ("lang_hint", "mock_lang", "expected_bcp47", "sample_text", "filename", "mime_type"),
    [
        (
            "mr",
            "mr-IN",
            "mr-IN",
            "आमच्या परिसरात तीन दिवसांपासून पाणीपुरवठा बंद आहे.",
            "recorded-voice.webm",
            "audio/webm;codecs=opus",
        ),
        (
            "hi",
            "hi-IN",
            "hi-IN",
            "स्टेशन रोड पर नाली जाम होने से पानी भर गया है।",
            "hindi-clip.m4a",
            "audio/x-m4a",
        ),
        (
            "en",
            "en-IN",
            "en-IN",
            "Streetlights near Shivaji Nagar have stopped working.",
            "english-clip.wav",
            "audio/wav",
        ),
    ],
)
def test_transcribe_endpoint_supports_marathi_hindi_and_english_audio(
    voice_transcribe_app,
    lang_hint: str,
    mock_lang: str,
    expected_bcp47: str,
    sample_text: str,
    filename: str,
    mime_type: str,
):
    client, state, test_settings, _app = voice_transcribe_app
    state["mode"] = "ok"
    state["transcript"] = sample_text
    state["detected_language"] = mock_lang
    hdr = _citizen_headers(test_settings)

    res = client.post(
        "/api/intake/voice/transcribe",
        headers=hdr,
        files={"audio_file": (filename, b"WEBM_OR_WAV_AUDIO_BYTES", mime_type)},
        data={"language_hint": lang_hint},
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["transcript"] == sample_text
    assert payload["detected_language"] == lang_hint
    assert payload["language_bcp47"] == expected_bcp47
    assert payload["provider"] == "gemini"


def test_transcribe_endpoint_validation_rbac_and_failure_modes(voice_transcribe_app):
    client, state, test_settings, app = voice_transcribe_app
    cit_hdr = _citizen_headers(test_settings)

    # Unauthenticated and staff actors cannot access citizen transcription endpoint
    unauth = client.post(
        "/api/intake/voice/transcribe",
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert unauth.status_code in (401, 403)

    officer_tok = create_access_token(
        actor_type="OFFICER",
        actor_id="off-1",
        department_id="D001",
        auth_secret=test_settings.auth_secret_key,
    )
    staff_denied = client.post(
        "/api/intake/voice/transcribe",
        headers={"Authorization": f"Bearer {officer_tok}"},
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert staff_denied.status_code == 403

    # Unsupported file type -> 415
    bad_type = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("notes.txt", b"plain text", "text/plain")},
    )
    assert bad_type.status_code == 415

    # Browser octet-stream with .mp3 extension is inferred and accepted cleanly
    mp3_fallback = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("complaint.mp3", b"ID3-MP3-BYTES", "application/octet-stream")},
        data={"language_hint": "en"},
    )
    assert mp3_fallback.status_code == 200

    # Empty audio -> 400
    empty_res = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("empty.webm", b"", "audio/webm")},
    )
    assert empty_res.status_code == 400

    # Oversized audio (> 16 KB limit in fixture) -> 413
    too_large = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("huge.webm", b"A" * 20_000, "audio/webm")},
    )
    assert too_large.status_code == 413

    # Sensitive hint -> 503 with 0 Gemini calls
    calls: list[dict[str, object]] = state["calls"]  # type: ignore[assignment]
    before_calls = len(calls)
    sensitive = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("priv.webm", b"WEBM", "audio/webm")},
        data={"sensitive_hint": "true"},
    )
    assert sensitive.status_code == 503
    assert len(calls) == before_calls

    # Timeout -> 504
    state["mode"] = "timeout"
    timed_out = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert timed_out.status_code == 504

    # Provider rate limit (429) -> 429
    state["mode"] = "rate_limit"
    rate_limited = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert rate_limited.status_code == 429

    # Provider generic failure & malformed JSON -> 503 without fabricating transcript
    state["mode"] = "provider_error"
    provider_err = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert provider_err.status_code == 503
    assert "unavailable" in provider_err.json()["detail"].lower()

    state["mode"] = "malformed"
    malformed = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert malformed.status_code == 503

    # Missing Gemini API key -> 503
    no_key_settings = test_settings.model_copy(update={"gemini_api_key": ""})
    no_key_llm = GeminiStructuredClient(app_settings=no_key_settings)
    app.dependency_overrides[get_intake_llm_client] = lambda: no_key_llm
    app.dependency_overrides[get_intake_settings] = lambda: no_key_settings
    missing_key = client.post(
        "/api/intake/voice/transcribe",
        headers=cit_hdr,
        files={"audio_file": ("voice.webm", b"WEBM", "audio/webm")},
    )
    assert missing_key.status_code == 503


@pytest.mark.parametrize(
    ("code", "payload", "expected_category", "expected_status"),
    [
        (
            400,
            {
                "error": {
                    "code": 400,
                    "message": "API key not valid. Please pass a valid API key. AIzaSecretLeakExample123456",
                    "status": "INVALID_ARGUMENT",
                    "details": [{"reason": "API_KEY_INVALID"}],
                }
            },
            "authentication",
            "INVALID_ARGUMENT",
        ),
        (
            403,
            {
                "error": {
                    "code": 403,
                    "message": "Your API key was reported as leaked. Please use another API key.",
                    "status": "PERMISSION_DENIED",
                }
            },
            "permission",
            "PERMISSION_DENIED",
        ),
        (
            404,
            {
                "error": {
                    "code": 404,
                    "message": "models/gemini-3.5-flash is not found for API version v1beta.",
                    "status": "NOT_FOUND",
                }
            },
            "invalid_model",
            "NOT_FOUND",
        ),
        (
            429,
            {
                "error": {
                    "code": 429,
                    "message": "Resource has been exhausted (e.g. check quota).",
                    "status": "RESOURCE_EXHAUSTED",
                }
            },
            "quota",
            "RESOURCE_EXHAUSTED",
        ),
        (
            400,
            {
                "error": {
                    "code": 400,
                    "message": "Unable to process input image/audio stream with Bearer secretTok999",
                    "status": "INVALID_ARGUMENT",
                }
            },
            "invalid_request",
            "INVALID_ARGUMENT",
        ),
        (
            418,
            {
                "error": {
                    "code": 418,
                    "message": "Unrecognized client error",
                    "status": "FAILED_PRECONDITION",
                }
            },
            "other_client_error",
            "FAILED_PRECONDITION",
        ),
    ],
)
def test_gemini_client_error_classification_and_redaction(
    code: int,
    payload: dict[str, object],
    expected_category: str,
    expected_status: str,
):
    from google.genai.errors import ClientError

    err = ClientError(code, payload)
    diag = classify_gemini_error(err, model_name="gemini-3.5-flash")
    assert diag["category"] == expected_category
    assert diag["http_status"] == code
    assert diag["provider_code"] == expected_status
    assert diag["model"] == "gemini-3.5-flash"
    assert "AIzaSecretLeakExample123456" not in diag["provider_message"]
    assert "secretTok999" not in diag["provider_message"]


def test_transcribe_audio_logs_safe_structured_client_error_diagnostics(caplog: pytest.LogCaptureFixture):
    from google.genai.errors import ClientError

    secret_key = "AIzaTestSuperSecretKey999999"
    cfg = Settings(
        _env_file=None,
        gemini_api_key=secret_key,
        gemini_model="gemini-3.5-flash",
        gemini_max_retries=0,
    )

    def _fail_client_error(*, model, contents, config):
        raise ClientError(
            403,
            {
                "error": {
                    "code": 403,
                    "status": "PERMISSION_DENIED",
                    "message": f"Access denied for api_key={secret_key} Bearer rawTok123",
                }
            },
        )

    client = GeminiStructuredClient(
        app_settings=cfg,
        client_factory=lambda _k, _t: _FakeGenAiClient(_fail_client_error),
    )

    with caplog.at_level("WARNING", logger="app.services.llm_client"):
        with pytest.raises(GeminiInvocationError):
            client.transcribe_audio(
                audio_bytes=b"SENSITIVE_AUDIO_PAYLOAD_BYTES",
                mime_type="audio/webm",
                language_hint="mr",
            )

    assert len(caplog.records) == 1
    rec = caplog.records[0]
    msg = rec.getMessage()
    assert "ClientError" in msg
    assert "category=permission" in msg
    assert "http_status=403" in msg
    assert "provider_code=PERMISSION_DENIED" in msg
    assert "model=gemini-3.5-flash" in msg
    assert secret_key not in msg
    assert "rawTok123" not in msg
    assert "SENSITIVE_AUDIO_PAYLOAD_BYTES" not in msg
    assert getattr(rec, "gemini_error", {}).get("category") == "permission"
