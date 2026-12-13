"""Prepare an isolated SQLite database and fixture records for Playwright E2E tests."""

from __future__ import annotations

import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlmodel import Session, select

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth import create_admin_user  # noqa: E402
from app.bootstrap import run_migrations  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import dispose_engines, get_engine  # noqa: E402
from app.models import Candidate, DataPoint, Race, ResultRow  # noqa: E402
from app.results.service import apply_datapoints_for_unit  # noqa: E402
from app.seed import seed_database  # noqa: E402
from app.situation.agent_auth import hash_pin  # noqa: E402
from app.situation.codes import resolve_unit  # noqa: E402
from app.situation.geo_seed import seed_jigawa  # noqa: E402

E2E_AGENT_PHONE = "+2348030000099"
E2E_AGENT_UNIT = "17/06/01/003"


def _remove_sqlite_file_if_exists(database_url: str) -> None:
    if not database_url.startswith("sqlite:///") or ":memory:" in database_url:
        return
    db_path = Path(database_url.removeprefix("sqlite:///"))
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(f"{db_path}{suffix}")
        if candidate.exists():
            candidate.unlink()


def _prepare_pending_unofficial_fixture(session: Session) -> dict[str, str | int]:
    """Ensure a deterministic Lagos/Ikeja PU has one Unofficial DataPoint that verifies cleanly."""
    pres_race = session.exec(
        select(Race).where(Race.office == "presidential", Race.scope == "national")
    ).first()
    if pres_race is None or pres_race.id is None:
        raise RuntimeError("Presidential race missing after lite seed")

    candidates = list(
        session.exec(
            select(Candidate)
            .where(Candidate.race_id == pres_race.id)
            .order_by(Candidate.sort_order)
        ).all()
    )
    if not candidates:
        raise RuntimeError("Presidential candidates missing after lite seed")

    pu_rows = list(
        session.exec(
            select(ResultRow)
            .where(
                ResultRow.race_id == pres_race.id,
                ResultRow.level == "pu",
                ResultRow.state_slug == "lagos",
                ResultRow.lga_slug == "ikeja",
                ResultRow.units_reported > 0,
            )
            .order_by(ResultRow.ward_slug, ResultRow.pu_code)
        ).all()
    )
    if not pu_rows:
        raise RuntimeError("No reported Lagos/Ikeja PU rows found in lite seed")

    # Prefer a PU that is not currently in conflict so verifying 1 datapoint turns the PU Verified.
    target_row = next((r for r in pu_rows if r.status != "conflict"), pu_rows[0])
    assert target_row.ward_slug and target_row.pu_code

    existing_dps = list(
        session.exec(
            select(DataPoint).where(
                DataPoint.race_id == pres_race.id,
                DataPoint.level == "pu",
                DataPoint.state_slug == "lagos",
                DataPoint.lga_slug == "ikeja",
                DataPoint.ward_slug == target_row.ward_slug,
                DataPoint.pu_code == target_row.pu_code,
            )
        ).all()
    )
    existing_by_cand = {dp.candidate_id: dp for dp in existing_dps}

    now = datetime.now(UTC)
    target_dp: DataPoint | None = None
    for idx, cand in enumerate(candidates):
        if cand.id is None:
            continue
        dp = existing_by_cand.get(cand.id)
        votes = int((target_row.votes_json or {}).get(str(cand.id), 100))
        ckey = (
            f"{pres_race.id}:pu:lagos:ikeja:{target_row.ward_slug}:{target_row.pu_code}:{cand.id}"
        )
        if dp is None:
            dp = DataPoint(
                race_id=pres_race.id,
                level="pu",
                state_slug="lagos",
                lga_slug="ikeja",
                ward_slug=target_row.ward_slug,
                pu_code=target_row.pu_code,
                candidate_id=cand.id,
                votes=votes,
                registered_voters=target_row.registered_voters,
                accredited_voters=target_row.accredited_voters,
                valid_votes=target_row.valid_votes,
                rejected_votes=target_row.rejected_votes,
                source_id="inec-irev",
                source_kind="official",
                source_name="INEC IReV Portal (Demo)",
                source_url="https://www.inecelectionresults.ng",
                fetched_at=now,
                confidence=0.99,
                status="verified",
                verified_by="seed-inec-check",
                verified_at=now,
                conflict_key=ckey,
            )

        if idx == 0:
            dp.status = "unofficial"
            dp.source_id = "partner-json-feed"
            dp.source_kind = "partner"
            dp.source_name = "Civic Partner JSON Feed (Demo)"
            dp.source_url = "https://example-partner.org/api/v1/results.json"
            dp.fetched_at = now + timedelta(minutes=5)
            dp.confidence = 0.87
            dp.verified_by = None
            dp.verified_at = None
            dp.notes = "E2E pending unofficial update awaiting verification"
            target_dp = dp
        else:
            dp.status = "verified"
            dp.source_id = "inec-irev"
            dp.source_kind = "official"
            dp.source_name = "INEC IReV Portal (Demo)"
            dp.source_url = "https://www.inecelectionresults.ng"
            dp.confidence = 0.99
            dp.verified_by = "seed-inec-check"
            dp.verified_at = now

        session.add(dp)

    session.flush()
    assert target_dp is not None and target_dp.id is not None

    apply_datapoints_for_unit(
        session,
        race_id=pres_race.id,
        level="pu",
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug=target_row.ward_slug,
        pu_code=target_row.pu_code,
    )
    session.commit()

    return {
        "raceId": pres_race.id,
        "stateSlug": "lagos",
        "lgaSlug": "ikeja",
        "wardSlug": target_row.ward_slug,
        "puCode": target_row.pu_code,
        "datapointId": target_dp.id,
    }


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
        unit = resolve_unit(session, E2E_AGENT_UNIT)
        if unit is None:
            raise RuntimeError(f"Polling unit {E2E_AGENT_UNIT} missing after seed_jigawa")
        session.add(
            Agent(
                full_name="E2E Agent",
                phone=E2E_AGENT_PHONE,
                pin_hash=hash_pin(agent_pin),
                role="pu",
                assignment_code=E2E_AGENT_UNIT,
                lga_slug=unit.lga_slug,
                ward_slug=unit.ward_slug,
            )
        )
        session.commit()
    return {"agentPhone": E2E_AGENT_PHONE, "agentPin": agent_pin}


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
        fixture: dict[str, str | int] = dict(_prepare_pending_unofficial_fixture(session))

    fixture.update(_prepare_situation_room(admin_user, admin_pass, agent_pin))

    fixture_path = os.environ.get("E2E_FIXTURE_FILE", "").strip()
    if fixture_path:
        out_path = Path(fixture_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(fixture, indent=2), encoding="utf-8")

    dispose_engines()
    print(
        f"E2E database ready: ward={fixture['wardSlug']} "
        f"pu={fixture['puCode']} dp=#{fixture['datapointId']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
