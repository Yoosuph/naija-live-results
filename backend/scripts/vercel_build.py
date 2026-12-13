"""Vercel build step for the API: migrate and seed the production database.

Runs after Vercel installs dependencies. Only production deploys touch the database, so a
preview deploy can never migrate it. Set MIGRATE_ON_BUILD=0 to skip (e.g. to run the
migration by hand first).
"""

from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import Mapping
from typing import Literal


def decide(env: Mapping[str, str]) -> Literal["migrate", "skip", "error"]:
    if env.get("VERCEL_ENV") != "production" or env.get("MIGRATE_ON_BUILD", "1") != "1":
        return "skip"
    url = env.get("DATABASE_URL", "")
    if not url.startswith(("postgres://", "postgresql://", "postgresql+psycopg://")):
        return "error"
    return "migrate"


def main() -> int:
    action = decide(os.environ)
    if action == "skip":
        print("vercel_build: not a production deploy (or MIGRATE_ON_BUILD=0); database untouched")
        return 0
    if action == "error":
        print("vercel_build: production needs a Postgres DATABASE_URL", file=sys.stderr)
        return 1
    for step in (["-m", "alembic", "upgrade", "head"], ["-m", "app.bootstrap"]):
        print(f"vercel_build: python {' '.join(step)}")
        subprocess.run([sys.executable, *step], check=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
