"""Production bootstrap: run migrations, load Jigawa geography, ensure the bootstrap admin.

Used by the Render start command (see render.yaml). Safe to run on every start:
- `alembic upgrade head` is idempotent.
- `seed_jigawa` (real geography only, no numbers) upserts and purges Jigawa demo figures.
- The old national demo seed runs only when SEED_DEMO_IF_EMPTY=1 (default 0).
- The bootstrap admin is created (or its password updated) from env vars
  ADMIN_BOOTSTRAP_USERNAME / ADMIN_BOOTSTRAP_PASSWORD. Values are never logged.
"""

from __future__ import annotations

import logging
import os
import subprocess
import sys
from pathlib import Path

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.auth import create_admin_user
from app.db import get_engine, init_db
from app.models import Constituency, Election, PollingUnit, ResultRow, State, Ward
from app.seed import SEED_VERSION, get_seed_version, seed_database
from app.situation.geo_seed import seed_jigawa

log = logging.getLogger("bootstrap")

MIN_FULL_PU_COUNT = 170_000
BACKEND_DIR = Path(__file__).resolve().parent.parent


def run_migrations() -> None:
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND_DIR, check=True
    )


def ensure_demo_seed() -> dict[str, int]:
    """Seed when empty; reseed if incomplete, legacy wards, or missing constituencies."""
    init_db()
    with Session(get_engine()) as session:
        has_states = session.exec(select(State)).first() is not None
        has_results = session.exec(select(ResultRow)).first() is not None
        has_constituencies = session.exec(select(Constituency)).first() is not None
        has_legacy_wards = (
            session.exec(select(Ward).where(col(Ward.slug).startswith("demo-ward-"))).first()
            is not None
        )
        pu_count = session.exec(select(func.count()).select_from(PollingUnit)).one()
        # Older deploys seeded only a few units per ward; the directory now has every INEC unit.
        has_partial_pus = has_states and pu_count < MIN_FULL_PU_COUNT
        if (
            (has_states and (not has_results or not has_constituencies))
            or has_legacy_wards
            or has_partial_pus
            or (has_states and get_seed_version(session) != SEED_VERSION)
        ):
            return seed_database(session, reset=True)
        return seed_database(session, reset=False)


def ensure_bootstrap_admin() -> bool:
    username = os.environ.get("ADMIN_BOOTSTRAP_USERNAME", "").strip()
    password = os.environ.get("ADMIN_BOOTSTRAP_PASSWORD", "")
    if not username or not password:
        return False
    with Session(get_engine()) as session:
        create_admin_user(
            session, username=username, password=password, role="admin", update_if_exists=True
        )
    return True


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    run_migrations()
    if os.environ.get("SEED_DEMO_IF_EMPTY", "0") == "1":
        stats = ensure_demo_seed()
        log.info("demo seed: %s", "skipped (already seeded)" if stats.get("skipped") else "created")
    init_db()
    with Session(get_engine()) as session:
        log.info("jigawa geography: %s", seed_jigawa(session))
        if session.exec(select(Election).where(Election.is_demo == True)).first():  # noqa: E712
            log.warning("Demo elections present — remove before go-live")
    log.info("bootstrap admin ensured: %s", ensure_bootstrap_admin())


if __name__ == "__main__":
    main()
