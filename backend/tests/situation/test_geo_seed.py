from __future__ import annotations

import pytest
from app.models import LGA, Constituency, PollingUnit, ResultRow, State, Ward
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
