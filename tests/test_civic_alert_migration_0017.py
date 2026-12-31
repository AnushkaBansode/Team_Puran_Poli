"""Isolated Alembic migration 0017 verification for Zero-Complaint Civic Alerts."""

from __future__ import annotations

from pathlib import Path
import sys

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
from sqlalchemy import create_engine, inspect as sa_inspect


PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import settings as live_settings  # noqa: E402


def test_alembic_migration_0017_chains_from_0016_and_upgrades_downgrades(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "migration_0017.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr(live_settings, "database_url", db_url)
    monkeypatch.setattr(live_settings, "migration_database_url", "")

    alembic_cfg = Config(str(PROJECT_ROOT / "backend" / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(PROJECT_ROOT / "backend" / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    script = ScriptDirectory.from_config(alembic_cfg)
    assert script.get_heads() == ["0017_civic_alerts"]
    rev17 = script.get_revision("0017_civic_alerts")
    assert rev17 is not None and rev17.down_revision == "0016_extension05_silent_conn"

    command.upgrade(alembic_cfg, "0016_extension05_silent_conn")
    engine = create_engine(db_url)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            """
            INSERT INTO grievances (
                grievance_id, public_reference, citizen_session_id, language,
                original_text, normalised_text, broad_location_taluka, broad_location_locality,
                urgency, status, confidence, sensitive, identity_hiding,
                policy_decision, policy_reason_codes_json, citizen_confirmed_at, created_at, version
            ) VALUES (
                'pre-0017-grv', 'GRV-2026-PRE17', 'cit-pre', 'en',
                'Existing drainage grievance', 'Existing drainage grievance', 'Nanded', 'Taroda Naka',
                'medium', 'ASSIGNED', 0.9, 0, 0,
                'AUTO_ELIGIBLE', '[]', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z', 1
            )
            """
        )

    command.upgrade(alembic_cfg, "head")
    insp = sa_inspect(engine)
    for table in (
        "civic_alerts",
        "civic_alert_public_updates",
        "civic_alert_affected_citizens",
        "citizen_locality_subscriptions",
    ):
        assert insp.has_table(table)

    unique_names = {u["name"] for u in insp.get_unique_constraints("civic_alerts")}
    assert "uq_civic_alerts_incident_id" in unique_names
    affected_uniques = {u["name"] for u in insp.get_unique_constraints("civic_alert_affected_citizens")}
    assert "uq_civic_alert_affected_citizen" in affected_uniques
    sub_uniques = {u["name"] for u in insp.get_unique_constraints("citizen_locality_subscriptions")}
    assert "uq_citizen_locality_subscription" in sub_uniques

    with engine.connect() as conn:
        preserved = conn.exec_driver_sql(
            "SELECT public_reference FROM grievances WHERE grievance_id='pre-0017-grv'"
        ).fetchone()
        assert preserved == ("GRV-2026-PRE17",)

    command.downgrade(alembic_cfg, "0016_extension05_silent_conn")
    insp_down = sa_inspect(engine)
    for table in (
        "civic_alerts",
        "civic_alert_public_updates",
        "civic_alert_affected_citizens",
        "citizen_locality_subscriptions",
    ):
        assert not insp_down.has_table(table)

    command.upgrade(alembic_cfg, "head")
    assert sa_inspect(engine).has_table("civic_alerts")
