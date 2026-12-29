"""Injectable clock and admin/dev-only simulated clock controller (Extension 07).

Invariants:
- Never modifies OS/system time or silently mutates production timestamps.
- In production (APP_ENV=production), simulated clock advancement is disabled
  unless explicitly used via injectable `now` parameter in isolated unit tests.
- All simulated clock advances are recorded in memory with thread safety and
  reset cleanly between demonstrations or tests.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import threading

from fastapi import HTTPException, status

from app.core.config import Settings, settings

_CLOCK_LOCK = threading.Lock()
_SIMULATED_OFFSET_SECONDS: float = 0.0
_SIMULATED_MODE_ACTIVE: bool = False
_SIMULATED_BASE_TIME: datetime | None = None


def get_current_time(now_override: datetime | None = None) -> datetime:
    """Return current UTC time, or simulated time when simulation mode is active."""
    if now_override is not None:
        return (
            now_override.replace(tzinfo=timezone.utc)
            if now_override.tzinfo is None
            else now_override.astimezone(timezone.utc)
        )
    with _CLOCK_LOCK:
        if _SIMULATED_MODE_ACTIVE:
            base = _SIMULATED_BASE_TIME or datetime.now(timezone.utc)
            return base + timedelta(seconds=_SIMULATED_OFFSET_SECONDS)
    return datetime.now(timezone.utc)


def is_simulated_clock_active() -> bool:
    with _CLOCK_LOCK:
        return _SIMULATED_MODE_ACTIVE


def get_simulated_clock_status() -> dict[str, object]:
    with _CLOCK_LOCK:
        real_now = datetime.now(timezone.utc)
        sim_now = (
            (_SIMULATED_BASE_TIME or real_now) + timedelta(seconds=_SIMULATED_OFFSET_SECONDS)
            if _SIMULATED_MODE_ACTIVE
            else real_now
        )
        return {
            "simulation_active": _SIMULATED_MODE_ACTIVE,
            "offset_seconds": _SIMULATED_OFFSET_SECONDS,
            "simulated_now": sim_now.isoformat(),
            "real_now": real_now.isoformat(),
        }


def advance_simulated_clock(
    *,
    hours: float = 0.0,
    days: float = 0.0,
    minutes: float = 0.0,
    app_settings: Settings = settings,
) -> dict[str, object]:
    """Advance the simulated clock forward (blocked in production)."""
    if app_settings.is_production():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SIMULATED_CLOCK_DISABLED: Simulated clock controls are disabled in production mode.",
        )
    delta_seconds = (days * 86400.0) + (hours * 3600.0) + (minutes * 60.0)
    if delta_seconds <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Simulated clock advancement must be greater than 0 seconds.",
        )
    global _SIMULATED_OFFSET_SECONDS, _SIMULATED_MODE_ACTIVE, _SIMULATED_BASE_TIME
    with _CLOCK_LOCK:
        if not _SIMULATED_MODE_ACTIVE:
            _SIMULATED_BASE_TIME = datetime.now(timezone.utc)
            _SIMULATED_OFFSET_SECONDS = 0.0
            _SIMULATED_MODE_ACTIVE = True
        _SIMULATED_OFFSET_SECONDS += delta_seconds
    return get_simulated_clock_status()


def reset_simulated_clock() -> dict[str, object]:
    """Reset simulated clock back to real UTC time."""
    global _SIMULATED_OFFSET_SECONDS, _SIMULATED_MODE_ACTIVE, _SIMULATED_BASE_TIME
    with _CLOCK_LOCK:
        _SIMULATED_OFFSET_SECONDS = 0.0
        _SIMULATED_MODE_ACTIVE = False
        _SIMULATED_BASE_TIME = None
    return get_simulated_clock_status()
