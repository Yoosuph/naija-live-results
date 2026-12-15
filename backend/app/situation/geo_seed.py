"""Load real Jigawa geography (LGAs, wards, polling units, federal and state constituencies).

Geography only: no votes, no registered-voter figures. Safe to run on every start.
Rows that already exist (e.g. from the old demo seed) are updated in place, and any
Jigawa demo numbers are purged so the situation room never shows invented figures.
"""

from __future__ import annotations

import csv
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from sqlalchemy import delete, insert, update
from sqlmodel import Session, col, select

from app.config import APP_DATA_DIR, BACKEND_DIR
from app.models import (
    LGA,
    Constituency,
    ConstituencyMember,
    DataPoint,
    PollingUnit,
    Race,
    ResultRow,
    State,
    Ward,
)
from app.situation.codes import STATE_SLUG

PUS_DIR = BACKEND_DIR.parent / "frontend" / "public" / "geo" / "pus" / STATE_SLUG
FEDERAL_OFFICES = ("senate", "house_of_reps")


def _load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _load_pus(lga_slug: str) -> list[dict[str, Any]]:
    payload = _load_json(PUS_DIR / f"{lga_slug}.json")
    fields: list[str] = payload["fields"]
    return [dict(zip(fields, row, strict=True)) for row in payload["rows"]]


def _purge_numbers(session: Session) -> int:
    purged = session.execute(delete(ResultRow).where(ResultRow.state_slug == STATE_SLUG)).rowcount
    session.execute(delete(DataPoint).where(DataPoint.state_slug == STATE_SLUG))
    for model in (LGA, Ward, PollingUnit):
        session.execute(
            update(model).where(model.state_slug == STATE_SLUG).values(registered_voters=0)
        )
    return int(purged or 0)


def _seed_constituencies(
    session: Session, filename: str, offices: tuple[str, ...], default_note: str | None
) -> dict[str, int]:
    """Upsert one delimitation file's constituencies and their LGA- or ward-level members.

    Seats of these offices that the file no longer lists are removed unless a race uses them.
    Each row's `source_label` becomes the seat's mapping note unless `default_note` is given.
    """
    rows_by_key: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    with (APP_DATA_DIR / filename).open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["state_slug"] == STATE_SLUG and row["office"] in offices:
                rows_by_key[(row["office"], row["constituency_slug"])].append(row)

    units_by_lga = dict(
        session.exec(select(LGA.slug, LGA.units_expected).where(LGA.state_slug == STATE_SLUG)).all()
    )
    units_by_ward = {
        (lga, ward): n
        for lga, ward, n in session.exec(
            select(Ward.lga_slug, Ward.slug, Ward.units_expected).where(
                Ward.state_slug == STATE_SLUG
            )
        ).all()
    }
    counts: Counter[str] = Counter()
    for (office, slug), rows in sorted(rows_by_key.items()):
        const = session.exec(
            select(Constituency).where(
                Constituency.office == office,
                Constituency.state_slug == STATE_SLUG,
                Constituency.slug == slug,
            )
        ).first()
        if const is None:
            const = Constituency(slug=slug, office=office, state_slug=STATE_SLUG, name="")
        members = sorted({(r["lga_slug"], r["ward_slug"] or None) for r in rows}, key=str)
        const.name = rows[0]["constituency_name"]
        const.code = rows[0]["code"]
        const.is_demo_mapping = False
        const.mapping_note = default_note or rows[0]["source_label"]
        const.registered_voters = 0
        const.units_expected = sum(
            units_by_ward.get((lga, ward), 0) if ward else units_by_lga.get(lga, 0)
            for lga, ward in members
        )
        session.add(const)
        session.flush()
        session.execute(
            delete(ConstituencyMember).where(ConstituencyMember.constituency_id == const.id)
        )
        session.add_all(
            ConstituencyMember(
                constituency_id=const.id or 0,
                office=office,
                state_slug=STATE_SLUG,
                lga_slug=lga,
                ward_slug=ward,
            )
            for lga, ward in members
        )
        counts[office] += 1

    listed = {key for key in rows_by_key}
    used = set(session.exec(select(Race.constituency_id).where(Race.constituency_id != None)).all())  # noqa: E711
    for stale in session.exec(
        select(Constituency).where(
            Constituency.state_slug == STATE_SLUG, col(Constituency.office).in_(offices)
        )
    ).all():
        if (stale.office, stale.slug) not in listed and stale.id not in used:
            session.execute(
                delete(ConstituencyMember).where(ConstituencyMember.constituency_id == stale.id)
            )
            session.delete(stale)
    session.flush()
    return dict(counts)


def _refresh_constituency_races(session: Session) -> None:
    """Races copy a seat's name and unit count when created; keep them in step with the seat."""
    for race, const in session.exec(
        select(Race, Constituency).where(
            Race.constituency_id == Constituency.id, Constituency.state_slug == STATE_SLUG
        )
    ).all():
        if race.units_expected != const.units_expected or race.district_name != const.name:
            race.units_expected = const.units_expected
            race.district_name = const.name
            session.add(race)


def seed_jigawa(session: Session, *, only_lgas: set[str] | None = None) -> dict[str, int]:
    """Upsert Jigawa geography. `only_lgas` limits LGAs loaded (tests use it for speed)."""
    admin = _load_json(APP_DATA_DIR / "admin-units.json")[STATE_SLUG]
    wards_by_lga: dict[str, list[dict[str, Any]]] = _load_json(APP_DATA_DIR / "inec-wards.json")[
        STATE_SLUG
    ]

    state = session.get(State, STATE_SLUG)
    if state is None:
        state = State(slug=STATE_SLUG, name=admin["name"], iso=admin["iso"])
        session.add(state)
        session.flush()

    existing_lgas = {
        lga.slug: lga for lga in session.exec(select(LGA).where(LGA.state_slug == STATE_SLUG)).all()
    }
    for lga_info in admin["lgas"]:
        lga_slug = lga_info["slug"]
        if only_lgas is not None and lga_slug not in only_lgas:
            continue
        ward_infos = wards_by_lga[lga_slug]
        lga_code = "/".join(ward_infos[0]["code"].split("/")[:2])
        lga = existing_lgas.get(lga_slug) or LGA(
            state_slug=STATE_SLUG, slug=lga_slug, name=lga_info["name"]
        )
        lga.name = lga_info["name"]
        lga.inec_code = lga_code
        lga.wards_count = len(ward_infos)
        session.add(lga)
        session.flush()

        existing_wards = {
            w.slug: w for w in session.exec(select(Ward).where(Ward.lga_id == lga.id)).all()
        }
        ward_by_code: dict[str, Ward] = {}
        for info in ward_infos:
            ward = existing_wards.get(info["slug"]) or Ward(
                lga_id=lga.id or 0,
                state_slug=STATE_SLUG,
                lga_slug=lga_slug,
                slug=info["slug"],
                name=info["name"],
            )
            ward.name = info["name"]
            ward.inec_code = info["code"]
            session.add(ward)
            ward_by_code[info["code"]] = ward
        session.flush()

        existing_pus = {
            pu.code: pu
            for pu in session.exec(
                select(PollingUnit).where(
                    PollingUnit.state_slug == STATE_SLUG, PollingUnit.lga_slug == lga_slug
                )
            ).all()
        }
        new_rows: list[dict[str, Any]] = []
        pu_count_by_ward: Counter[str] = Counter()
        for pu in _load_pus(lga_slug):
            ward = ward_by_code[f"{lga_code}/{pu['ward_code']}"]
            pu_count_by_ward[ward.inec_code or ""] += 1
            values = {
                "name": pu["name"],
                "inec_code": pu["code"],
                "lat": pu["lat"],
                "lon": pu["lon"],
                "location_tier": pu["tier"],
            }
            current = existing_pus.get(pu["code"])
            if current is not None:
                for key, value in values.items():
                    setattr(current, key, value)
                current.ward_id = ward.id or 0
                current.ward_slug = ward.slug
                session.add(current)
            else:
                new_rows.append(
                    {
                        "ward_id": ward.id or 0,
                        "state_slug": STATE_SLUG,
                        "lga_slug": lga_slug,
                        "ward_slug": ward.slug,
                        "code": pu["code"],
                        "registered_voters": 0,
                        **values,
                    }
                )
        for start in range(0, len(new_rows), 2000):
            session.execute(insert(PollingUnit), new_rows[start : start + 2000])
        for code, ward in ward_by_code.items():
            ward.units_expected = pu_count_by_ward[code]
            session.add(ward)
        lga.units_expected = sum(pu_count_by_ward.values())
        session.add(lga)
        session.flush()

    purged = _purge_numbers(session)

    lgas = session.exec(select(LGA).where(LGA.state_slug == STATE_SLUG)).all()
    state.registered_voters = 0
    state.lgas_count = len(lgas)
    state.units_expected = sum(lga.units_expected for lga in lgas)
    session.add(state)
    session.flush()

    federal = _seed_constituencies(
        session,
        "delimitation-federal.csv",
        FEDERAL_OFFICES,
        "INEC federal delimitation (LGA level)",
    )
    assembly = _seed_constituencies(
        session, "delimitation-state-assembly.csv", ("state_assembly",), None
    )
    _refresh_constituency_races(session)
    session.commit()

    wards_total = len(session.exec(select(Ward.id).where(Ward.state_slug == STATE_SLUG)).all())
    return {
        "lgas": len(lgas),
        "wards": wards_total,
        "pus": state.units_expected,
        "senate": federal.get("senate", 0),
        "house_of_reps": federal.get("house_of_reps", 0),
        "state_assembly": assembly.get("state_assembly", 0),
        "purged_result_rows": purged,
    }
