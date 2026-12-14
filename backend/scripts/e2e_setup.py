"""Prepare an isolated SQLite database and fixture records for Playwright E2E tests."""

from __future__ import annotations

import json
import os
import secrets
import sys
from pathlib import Path

from sqlmodel import Session

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth import create_admin_user  # noqa: E402
from app.bootstrap import run_migrations  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import dispose_engines, get_engine  # noqa: E402
from app.seed import seed_database  # noqa: E402
from app.situation.agent_auth import hash_pin  # noqa: E402
from app.situation.codes import resolve_unit  # noqa: E402
from app.situation.geo_seed import seed_jigawa  # noqa: E402

E2E_AGENT_PHONE = "+2348030000099"
E2E_AGENT_UNIT = "17/06/01/003"
E2E_ROOM_AGENT_PHONE = "+2348030000098"
E2E_ROOM_AGENT_UNIT = "17/06/01/001"  # Abaya Pri. Sch, verified coordinates


def _remove_sqlite_file_if_exists(database_url: str) -> None:
    if not database_url.startswith("sqlite:///") or ":memory:" in database_url:
        return
    db_path = Path(database_url.removeprefix("sqlite:///"))
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(f"{db_path}{suffix}")
        if candidate.exists():
            candidate.unlink()


def _prepare_situation_room(admin_user: str, admin_pass: str, agent_pin: str) -> dict[str, str]:
    """Jigawa geography, a live governorship day (via the real admin API) and one PU agent."""
    from app.main import app
    from app.models import Agent
    from fastapi.testclient import TestClient

    engine = get_engine()
    with Session(engine) as session:
        counts = seed_jigawa(session)
        session.commit()
    print(f"Jigawa seeded: {counts}")

    client = TestClient(app)
    login = client.post("/api/auth/login", json={"username": admin_user, "password": admin_pass})
    login.raise_for_status()
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    for method, path, body in (
        (
            "post",
            "/api/admin/election-days",
            {"slug": "e2e-gov", "name": "E2E Governorship", "date": "2027-03-06"},
        ),
        (
            "post",
            "/api/admin/election-days/e2e-gov/races",
            {
                "office": "governorship",
                "name": "Jigawa Governorship",
                "candidates": [
                    {"party": "PDP", "name": "PDP Candidate"},
                    {"party": "APC", "name": "APC Candidate"},
                ],
            },
        ),
        ("patch", "/api/admin/election-days/e2e-gov", {"status": "live"}),
    ):
        res = getattr(client, method)(path, json=body, headers=headers)
        if res.status_code >= 400:
            raise RuntimeError(f"{method.upper()} {path} failed: {res.status_code} {res.text}")

    with Session(engine) as session:
        # Two agents: the offline spec binds the first to a browser; the room spec signs the
        # second in from the test runner, at its own unit so the first one's incident does not
        # colour it.
        for full_name, phone, code in (
            ("E2E Agent", E2E_AGENT_PHONE, E2E_AGENT_UNIT),
            ("E2E Room Agent", E2E_ROOM_AGENT_PHONE, E2E_ROOM_AGENT_UNIT),
        ):
            assigned = resolve_unit(session, code)
            if assigned is None:
                raise RuntimeError(f"Polling unit {code} missing after seed_jigawa")
            session.add(
                Agent(
                    full_name=full_name,
                    phone=phone,
                    pin_hash=hash_pin(agent_pin),
                    role="pu",
                    assignment_code=code,
                    lga_slug=assigned.lga_slug,
                    ward_slug=assigned.ward_slug,
                )
            )
        session.commit()
    return {
        "agentPhone": E2E_AGENT_PHONE,
        "agentPin": agent_pin,
        "agentUnit": E2E_AGENT_UNIT,
        "roomAgentPhone": E2E_ROOM_AGENT_PHONE,
    }


def main() -> int:
    admin_user = os.environ.get("E2E_ADMIN_USERNAME", "").strip()
    admin_pass = os.environ.get("E2E_ADMIN_PASSWORD", "")
    if not admin_user or not admin_pass:
        raise RuntimeError("E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD must be set in environment")
    agent_pin = os.environ.get("E2E_AGENT_PIN", "").strip()
    if len(agent_pin) != 6 or not agent_pin.isdigit():
        raise RuntimeError("E2E_AGENT_PIN must be set to 6 digits")

    get_settings.cache_clear()
    settings = get_settings()
    _remove_sqlite_file_if_exists(settings.resolved_database_url)
    dispose_engines()

    run_migrations()

    engine = get_engine()
    with Session(engine) as session:
        seed_database(session, profile="lite", reset=True)
        create_admin_user(
            session,
            username=admin_user,
            password=admin_pass,
            role="admin",
            update_if_exists=True,
        )
        # Room staff with random per-run passwords, handed to the specs through the fixture file.
        fixture: dict[str, str | int] = {}
        for role in ("desk", "principal"):
            password = secrets.token_hex(12)
            create_admin_user(
                session,
                username=f"e2e-{role}",
                password=password,
                role=role,
                update_if_exists=True,
            )
            fixture[f"{role}Username"] = f"e2e-{role}"
            fixture[f"{role}Password"] = password

    fixture.update(_prepare_situation_room(admin_user, admin_pass, agent_pin))

    fixture_path = os.environ.get("E2E_FIXTURE_FILE", "").strip()
    if fixture_path:
        out_path = Path(fixture_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(fixture, indent=2), encoding="utf-8")

    dispose_engines()
    print(f"E2E database ready: agent unit {E2E_AGENT_UNIT}, desk and principal users")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
