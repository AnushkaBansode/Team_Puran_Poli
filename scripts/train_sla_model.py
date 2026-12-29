"""Train and evaluate Scikit-learn SLA breach predictors on completed synthetic history."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core.config import DEFAULT_RAW_DIR, settings  # noqa: E402
from app.db.models import HistoricalGrievance  # noqa: E402
from app.db.session import build_engine  # noqa: E402
from app.schemas.data_models import HistoricalGrievanceCsvRow  # noqa: E402
from app.services.sla_service import train_and_evaluate_sla_models  # noqa: E402


def train_sla_model_from_csv(
    *,
    csv_path: str | Path | None = None,
    output_path: str | Path | None = None,
    random_state: int = 42,
) -> dict:
    """Train SLA breach model directly from the validated historical CSV without database writes."""
    target_csv = Path(csv_path) if csv_path is not None else (DEFAULT_RAW_DIR / "mock_grievance_history.csv")
    if not target_csv.exists():
        raise FileNotFoundError(f"Historical grievance CSV not found: {target_csv}")
    with target_csv.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        rows = [
            HistoricalGrievance(**HistoricalGrievanceCsvRow.model_validate(raw_row).model_dump())
            for raw_row in reader
        ]
    rows.sort(key=lambda item: item.grievance_id)
    return train_and_evaluate_sla_models(
        rows,
        model_output_path=output_path or settings.sla_model_path,
        random_state=random_state,
    )


def train_sla_model_from_db(
    *,
    database_url: str | None = None,
    output_path: str | Path | None = None,
    random_state: int = 42,
) -> dict:
    engine = build_engine(database_url)
    try:
        with Session(engine) as session:
            rows = list(
                session.scalars(
                    select(HistoricalGrievance).order_by(HistoricalGrievance.grievance_id.asc())
                ).all()
            )
    finally:
        engine.dispose()
    return train_and_evaluate_sla_models(
        rows,
        model_output_path=output_path or settings.sla_model_path,
        random_state=random_state,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Train SLA breach model on synthetic historical records.")
    parser.add_argument("--database-url", default=None, help="Optional database URL override.")
    parser.add_argument(
        "--csv-path",
        default=None,
        help="Optional historical CSV path (trains directly from CSV without database access).",
    )
    parser.add_argument("--output-path", default=settings.sla_model_path, help="Model joblib output path.")
    parser.add_argument("--random-state", type=int, default=42)
    args = parser.parse_args()

    if args.csv_path is not None:
        report = train_sla_model_from_csv(
            csv_path=args.csv_path,
            output_path=args.output_path,
            random_state=args.random_state,
        )
    else:
        report = train_sla_model_from_db(
            database_url=args.database_url,
            output_path=args.output_path,
            random_state=args.random_state,
        )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
