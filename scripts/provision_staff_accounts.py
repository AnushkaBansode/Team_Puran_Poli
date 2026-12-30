"""Operator CLI for provisioning persistent individual MASTERmind AI staff accounts.

Reuses `provision_staff_account()` and PBKDF2-SHA256 hashing without hardcoding
passwords in source code or exposing secrets in audit logs.
"""

from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path

from sqlalchemy.orm import sessionmaker

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.security import StaffTier, provision_staff_account  # noqa: E402
from app.db.session import build_engine  # noqa: E402
from app.schemas.api_models import validate_password_strength_rules  # noqa: E402
from app.services.audit_service import write_audit_event  # noqa: E402


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Provision an individual staff account in staff_accounts."
    )
    parser.add_argument("--username", required=True, help="Unique staff login username.")
    parser.add_argument("--full-name", required=True, help="Display full name.")
    parser.add_argument(
        "--tier",
        required=True,
        choices=["DEPARTMENT_OFFICER", "DEPARTMENT_SUPERVISOR", "HUMAN_REVIEWER", "DISTRICT_ADMIN"],
        help="Authorized staff portal tier.",
    )
    parser.add_argument(
        "--department-id",
        default=None,
        help="Required for DEPARTMENT_OFFICER and DEPARTMENT_SUPERVISOR; omit for HUMAN_REVIEWER and DISTRICT_ADMIN.",
    )
    parser.add_argument(
        "--password-stdin",
        action="store_true",
        help="Read the staff password cleanly via standard input / prompt without echo.",
    )
    return parser.parse_args()


def main() -> int:
    args = _parse_args()
    raw_password = sys.stdin.readline().rstrip("\r\n") if args.password_stdin and not sys.stdin.isatty() else getpass.getpass("Staff password: ")
    validate_password_strength_rules(raw_password)

    engine = build_engine()
    SessionFactory = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    try:
        with SessionFactory() as db:
            tier: StaffTier = args.tier
            account = provision_staff_account(
                db,
                username=args.username,
                full_name=args.full_name,
                staff_tier=tier,
                department_id=args.department_id,
                password=raw_password,
                provisioned_by="cli_operator",
            )
            write_audit_event(
                db,
                actor_type="SUPERVISOR",
                actor_id="cli_operator",
                action="STAFF_ACCOUNT_PROVISIONED",
                entity_type="staff_account",
                entity_id=account.staff_id,
                reasoning_summary=(
                    f"CLI provisioned staff '{account.username}' "
                    f"(tier={account.staff_tier}, role={account.role}, dept={account.department_id or 'district-wide'})."
                ),
                policy_rule="CLI_STAFF_PROVISIONING",
                result="ALLOWED",
            )
            db.commit()
            print(
                f"Provisioned staff_id={account.staff_id} username={account.username} "
                f"role={account.role} tier={account.staff_tier} department_id={account.department_id}"
            )
        return 0
    finally:
        engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
