"""Demo fill level, seed versioning and simulator fairness."""

from __future__ import annotations

import asyncio
import json

import pytest
from app import bootstrap
from app.db import get_engine
from app.ingest.adapters.demo_simulator import DemoSimulatorAdapter
from app.ingest.base import FetchContext
from app.models import Election, Race, ResultRow
from app.seed import SEED_VERSION, demo_fill, get_seed_version, set_seed_version
from sqlmodel import Session, col, select

# States with demo "verified" status before the fill change. Must never change.
VERIFIED_STATES = {
    "abia", "anambra", "bauchi", "ekiti", "enugu", "fct", "jigawa",
    "kano", "kwara", "lagos", "ogun", "ondo", "oyo",
}  # fmt: skip


def _pres_rows(s: Session, level: str) -> list[ResultRow]:
    race = s.exec(
        select(Race).join(Election).where(Race.office == "presidential", Election.slug == "2027")
    ).one()
    return list(
        s.exec(select(ResultRow).where(ResultRow.race_id == race.id, ResultRow.level == level))
    )


@pytest.fixture()
def seeded(db_session: Session, monkeypatch) -> None:
    monkeypatch.setenv("SEED_PROFILE", "lite")
    stats = bootstrap.ensure_demo_seed()
    assert stats.get("skipped") is None


def test_demo_fill_curve() -> None:
    assert demo_fill(0.0) >= 0.35
    assert demo_fill(1.0) <= 0.97
    assert demo_fill(0.3) < demo_fill(0.6) < demo_fill(0.9)


def test_seed_is_well_filled_and_verified_set_unchanged(seeded) -> None:
    with Session(get_engine()) as s:
        nat = _pres_rows(s, "national")[0]
        pct = nat.units_reported / nat.units_expected
        assert 0.70 <= pct <= 0.88, pct
        states = _pres_rows(s, "state")
        assert len(states) == 37
        for r in states:
            frac = r.units_reported / r.units_expected
            assert 0.30 <= frac <= 0.98, (r.state_slug, frac)
        verified = {r.state_slug for r in states if r.status == "verified"}
        assert verified == VERIFIED_STATES
        wards = _pres_rows(s, "ward")
        assert sum(1 for w in wards if w.units_reported > 0) / len(wards) > 0.75


def test_reseed_only_on_version_change(seeded) -> None:
    with Session(get_engine()) as s:
        assert get_seed_version(s) == SEED_VERSION
    assert bootstrap.ensure_demo_seed() == {"skipped": 1}
    with Session(get_engine()) as s:
        set_seed_version(s, "older")
    again = bootstrap.ensure_demo_seed()
    assert again.get("skipped") is None
    with Session(get_engine()) as s:
        assert get_seed_version(s) == SEED_VERSION


def test_simulator_picks_unreported_rows_beyond_first_200(seeded) -> None:
    with Session(get_engine()) as s:
        race = s.exec(
            select(Race)
            .join(Election)
            .where(Race.office == "presidential", Election.slug == "2027")
        ).one()
        pu_rows = list(
            s.exec(
                select(ResultRow)
                .where(ResultRow.race_id == race.id, ResultRow.level == "pu")
                .order_by(col(ResultRow.id))
            )
        )
        first_200 = {r.pu_code for r in pu_rows[:200]}
        unreported = {
            r.pu_code for r in pu_rows if r.units_reported == 0 and r.status != "verified"
        }
        verified = {r.pu_code for r in pu_rows if r.status == "verified"}
        assert len(unreported - first_200) > 0
        adapter = DemoSimulatorAdapter(batch_size=40, seed=1)
        picked: set[str] = set()
        for _ in range(3):
            docs = asyncio.run(adapter.fetch(FetchContext(demo_mode=True, session=s)))
            for d in docs:
                picked |= {i["pu"] for i in json.loads(d.content)["items"]}
        assert picked <= unreported
        assert picked - first_200
        assert not picked & verified
