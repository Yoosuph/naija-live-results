from __future__ import annotations

import pytest
from app.models import (
    LGA,
    Constituency,
    ConstituencyMember,
    Election,
    PollingUnit,
    Race,
    ResultRow,
    State,
    Ward,
)
from app.situation.ballot import constituencies_covering
from app.situation.codes import level_of, resolve_unit, ward_code_of
from app.situation.geo_seed import seed_jigawa
from sqlalchemy import func
from sqlmodel import Session, select


def _count(session: Session, model, *where) -> int:
    return session.exec(select(func.count()).select_from(model).where(*where)).one()


def test_codes() -> None:
    assert level_of("17/06") == "lga"
    assert level_of("17/06/01") == "ward"
    assert level_of("17/06/01/003") == "pu"
    with pytest.raises(ValueError):
        level_of("24/01/01/001")
    assert ward_code_of("17/06/01/003") == "17/06/01"


def test_full_seed_counts(db_session: Session) -> None:
    stats = seed_jigawa(db_session)
    assert {k: stats[k] for k in ("lgas", "wards", "pus", "senate", "house_of_reps")} == {
        "lgas": 27,
        "wards": 287,
        "pus": 4522,
        "senate": 3,
        "house_of_reps": 11,
    }
    state = db_session.get(State, "jigawa")
    assert state is not None and state.units_expected == 4522
    assert _count(db_session, ResultRow, ResultRow.state_slug == "jigawa") == 0
    assert (
        _count(
            db_session,
            PollingUnit,
            PollingUnit.state_slug == "jigawa",
            PollingUnit.registered_voters != 0,
        )
        == 0
    )
    assert (
        _count(
            db_session,
            Constituency,
            Constituency.state_slug == "jigawa",
            Constituency.is_demo_mapping == True,  # noqa: E712
        )
        == 0
    )


def test_seed_is_idempotent(db_session: Session) -> None:
    seed_jigawa(db_session, only_lgas={"dutse"})
    first = (
        _count(db_session, LGA, LGA.state_slug == "jigawa"),
        _count(db_session, Ward, Ward.state_slug == "jigawa"),
        _count(db_session, PollingUnit, PollingUnit.state_slug == "jigawa"),
        _count(db_session, Constituency, Constituency.state_slug == "jigawa"),
    )
    seed_jigawa(db_session, only_lgas={"dutse"})
    second = (
        _count(db_session, LGA, LGA.state_slug == "jigawa"),
        _count(db_session, Ward, Ward.state_slug == "jigawa"),
        _count(db_session, PollingUnit, PollingUnit.state_slug == "jigawa"),
        _count(db_session, Constituency, Constituency.state_slug == "jigawa"),
    )
    assert first == second
    assert first[2] > 0


def test_seed_purges_existing_demo_numbers(db_session: Session) -> None:
    db_session.add(State(slug="jigawa", name="Jigawa", iso="NG-JI", registered_voters=999))
    db_session.flush()
    race_id = db_session.exec(select(ResultRow.race_id)).first()
    db_session.add(
        ResultRow(race_id=race_id, level="state", state_slug="jigawa", unit_name="Jigawa")
    )
    db_session.commit()
    lagos_rows_before = _count(db_session, ResultRow, ResultRow.state_slug == "lagos")
    assert lagos_rows_before > 0

    stats = seed_jigawa(db_session, only_lgas={"dutse"})

    state = db_session.get(State, "jigawa")
    assert state is not None and state.registered_voters == 0
    assert _count(db_session, ResultRow, ResultRow.state_slug == "jigawa") == 0
    assert stats["purged_result_rows"] == 1
    assert _count(db_session, ResultRow, ResultRow.state_slug == "lagos") == lagos_rows_before


def test_resolve_unit(jigawa_session: Session) -> None:
    pu = resolve_unit(jigawa_session, "17/06/01/003")
    assert pu is not None
    assert pu.level == "pu"
    assert pu.name == "Dagwaje Pri. School"
    assert pu.lga_slug == "dutse"
    assert pu.lat == 11.91604
    assert pu.ward_slug is not None

    lga = resolve_unit(jigawa_session, "17/06")
    assert lga is not None
    assert lga.level == "lga"
    assert lga.name == "Dutse"
    assert lga.ward_slug is None

    ward = resolve_unit(jigawa_session, "17/06/01")
    assert ward is not None and ward.level == "ward" and ward.lga_slug == "dutse"

    assert resolve_unit(jigawa_session, "17/99/01/001") is None


def test_bootstrap_main_seeds_jigawa_not_demo(
    db_session: Session, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from app import bootstrap

    monkeypatch.delenv("SEED_DEMO_IF_EMPTY", raising=False)
    monkeypatch.setattr(bootstrap, "run_migrations", lambda: None)

    def _no_demo() -> dict[str, int]:
        raise AssertionError("demo seed must not run by default")

    monkeypatch.setattr(bootstrap, "ensure_demo_seed", _no_demo)
    caplog.set_level("INFO")

    bootstrap.main()

    db_session.expire_all()
    assert _count(db_session, PollingUnit, PollingUnit.state_slug == "jigawa") == 4522
    # The base test fixture contains demo elections, so the go-live warning must fire.
    assert "Demo elections present" in caplog.text


def _assembly_members(session: Session) -> list[ConstituencyMember]:
    return list(
        session.exec(
            select(ConstituencyMember).where(
                ConstituencyMember.state_slug == "jigawa",
                ConstituencyMember.office == "state_assembly",
            )
        ).all()
    )


def test_every_polling_unit_is_in_exactly_one_state_assembly_seat(db_session: Session) -> None:
    stats = seed_jigawa(db_session)
    assert stats["state_assembly"] == 30
    seats = db_session.exec(
        select(Constituency).where(
            Constituency.state_slug == "jigawa", Constituency.office == "state_assembly"
        )
    ).all()
    assert len(seats) == 30
    assert all("(Demo)" not in s.name and not s.is_demo_mapping for s in seats)
    assert sum(s.units_expected for s in seats) == 4522

    members = _assembly_members(db_session)
    units = db_session.exec(
        select(PollingUnit.code, PollingUnit.lga_slug, PollingUnit.ward_slug).where(
            PollingUnit.state_slug == "jigawa"
        )
    ).all()
    uncovered_or_double = [
        code
        for code, lga, ward in units
        if len(constituencies_covering(members, lga_slug=lga, ward_slug=ward)) != 1
    ]
    assert uncovered_or_double == []


def test_split_lgas_use_ward_membership_and_say_they_need_confirming(db_session: Session) -> None:
    seed_jigawa(db_session)
    by_slug = {
        s.slug: s
        for s in db_session.exec(
            select(Constituency).where(
                Constituency.state_slug == "jigawa", Constituency.office == "state_assembly"
            )
        ).all()
    }
    members = _assembly_members(db_session)
    kanya = by_slug["kanya"]
    assert ("babura", "kanya") in {
        (m.lga_slug, m.ward_slug) for m in members if m.constituency_id == kanya.id
    }
    for slug in ("babura", "kanya", "gwaram", "fagam", "kafin-hausa", "balangu"):
        assert "confirm" in (by_slug[slug].mapping_note or "")
    assert "confirm" not in (by_slug["dutse"].mapping_note or "")


def test_seed_removes_unused_demo_assembly_seats(db_session: Session) -> None:
    seed_jigawa(db_session, only_lgas={"dutse"})
    demo = Constituency(
        slug="babura-i", office="state_assembly", state_slug="jigawa", name="Babura I (Demo)"
    )
    db_session.add(demo)
    db_session.flush()
    db_session.add(
        ConstituencyMember(
            constituency_id=demo.id or 0,
            office="state_assembly",
            state_slug="jigawa",
            lga_slug="babura",
            ward_slug=None,
        )
    )
    db_session.commit()
    seed_jigawa(db_session, only_lgas={"dutse"})
    assert (
        db_session.exec(select(Constituency).where(Constituency.slug == "babura-i")).first() is None
    )
    assert not [m for m in _assembly_members(db_session) if m.constituency_id == demo.id]


def test_seed_refreshes_races_bound_to_a_constituency(db_session: Session) -> None:
    seed_jigawa(db_session)
    seat = db_session.exec(
        select(Constituency).where(
            Constituency.office == "state_assembly", Constituency.slug == "fagam"
        )
    ).one()
    election = Election(
        slug="t-sha",
        name="t",
        date="2027-02-06",
        type="state_assembly",
        cycle=2027,
        status="upcoming",
        is_demo=False,
        state_slug="jigawa",
    )
    db_session.add(election)
    db_session.flush()
    race = Race(
        election_id=election.id or 0,
        slug="state_assembly-fagam",
        office="state_assembly",
        name="Fagam",
        scope="state_constituency",
        state_slug="jigawa",
        district_name="Old name",
        district_slug="fagam",
        constituency_id=seat.id,
        status="not_started",
        units_expected=1,
    )
    db_session.add(race)
    db_session.commit()
    seed_jigawa(db_session)
    db_session.refresh(race)
    assert race.units_expected == seat.units_expected > 1
    assert race.district_name == "Fagam State Constituency"
