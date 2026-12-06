from __future__ import annotations

import argparse
import getpass
import sys

from sqlmodel import Session

from app.auth import VALID_ROLES, create_admin_user
from app.brand import get_brand
from app.db import get_engine, init_db


def main(argv: list[str] | None = None) -> int:
    brand = get_brand()
    parser = argparse.ArgumentParser(description=f"{brand.product_name} admin user management")
    subparsers = parser.add_subparsers(dest="command", required=True)

    create_cmd = subparsers.add_parser("create-user", help="Create or update an admin user")
    create_cmd.add_argument("--username", required=True, help="Username (3-64 chars)")
    create_cmd.add_argument("--password", default=None, help="Password (min 8 chars)")
    create_cmd.add_argument(
        "--role",
        default="admin",
        choices=list(VALID_ROLES),
        help="Role: viewer, reviewer, or admin",
    )
    create_cmd.add_argument(
        "--update-password",
        action="store_true",
        help="Update password/role if the user already exists",
    )

    args = parser.parse_args(argv)
    if args.command == "create-user":
        password = args.password
        if not password:
            password = getpass.getpass("Password: ")
            confirm = getpass.getpass("Confirm password: ")
            if password != confirm:
                print("Error: passwords do not match.", file=sys.stderr)
                return 1

        init_db()
        engine = get_engine()
        with Session(engine) as session:
            try:
                user = create_admin_user(
                    session,
                    username=args.username,
                    password=password,
                    role=args.role,
                    update_if_exists=args.update_password,
                )
            except ValueError as exc:
                print(f"Error: {exc}", file=sys.stderr)
                return 1
        print(f"Admin user ready: username={user.username} role={user.role} id={user.id}")
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
