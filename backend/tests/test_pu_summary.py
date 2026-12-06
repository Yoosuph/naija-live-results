"""The LGA dot summary must match the PU page/panel exactly."""

from __future__ import annotations

from pathlib import Path

from app.models import PollingUnit, Race, ResultRow, Ward
from app.results.service import (
    LAZY_DEMO_NOTICE,
    build_polling_unit_summary,
    get_or_generate_polling_unit_result,
)
from fastapi.testclient import TestClient
from sqlmodel import Session, select


def _pct(page: dict) -> dict[str, float]:
    unit = page["polling_unit"]
    valid = unit["valid_votes"]
    return {p: round(v / valid * 100.0, 2) for p, v in unit["votes_by_party"].items() if valid}


def _check(session: Session, race: Race, tmp: Path, state: str, lga: str, code: str) -> dict:
    summary = build_polling_unit_summary(
        session, race=race, state_slug=state, lga_slug=lga, pus_dir=tmp
    )
    unit = next(u for u in summary["units"] if u["code"] == code)
    page = get_or_generate_polling_unit_result(
        session, race=race, state_slug=state, lga_slug=lga, pu_code=code, pus_dir=tmp
    )
    assert page is not None
    pu = page["polling_unit"]
    assert unit["has_result"] == pu["has_result"]
    assert unit["status"] == pu["status"]
    assert unit["valid_votes"] == pu["valid_votes"]
    assert unit["is_generated_demo"] == page["is_generated_demo"]
    assert unit["source_name"] == pu["source_name"]
    pcts = _pct(page)
    for item in unit["party_pcts"]:
        assert item["pct"] == pcts[item["party"]]
    if unit["has_result"]:
        assert unit["leader_party"] == pu["leader_party"]
    else:
        assert unit["party_pcts"] == [] and unit["leader_party"] is None
    return unit


def test_summary_matches_pu_page_in_all_four_cases(db_session: Session, tmp_path: Path) -> None:
    race = db_session.exec(select(Race)).one()

    # 1. seeded, reported
    reported = _check(db_session, race, tmp_path, "lagos", "ikeja", "PU 002")
    assert reported["has_result"] and not reported["is_generated_demo"]

    # 2. seeded, unreported
    row = db_session.exec(
        select(ResultRow).where(ResultRow.level == "pu", ResultRow.pu_code == "PU 001")
    ).first()
    assert row is not None
    row.units_reported = 0
    row.valid_votes = 0
    row.votes_json = {}
    db_session.add(row)
    db_session.commit()
    unreported = _check(db_session, race, tmp_path, row.state_slug, row.lga_slug, "PU 001")
    assert unreported["has_result"] is False

    # 3. unseeded, in a reported ward -> generated demo result
    w = db_session.exec(select(Ward).where(Ward.state_slug == "fct")).one()
    db_session.add(
        PollingUnit(
            ward_id=w.id or 0,
            state_slug="fct",
            lga_slug="abuja-municipal",
            ward_slug=w.slug,
            code="37/06/01/950",
            inec_code="37/06/01/950",
            name="Generated Unit",
            registered_voters=640,
        )
    )
    # 4. unseeded, in a ward with nothing reported
    empty_ward = Ward(
        lga_id=w.lga_id,
        state_slug="fct",
        lga_slug="abuja-municipal",
        slug="empty-ward",
        name="Empty Ward",
        inec_code="37/06/02",
        registered_voters=500,
        units_expected=1,
    )
    db_session.add(empty_ward)
    db_session.flush()
    db_session.add(
        PollingUnit(
            ward_id=empty_ward.id or 0,
            state_slug="fct",
            lga_slug="abuja-municipal",
            ward_slug="empty-ward",
            code="37/06/02/001",
            inec_code="37/06/02/001",
            name="Quiet Unit",
            registered_voters=500,
        )
    )
    db_session.add(
        ResultRow(
            race_id=race.id or 0,
            level="ward",
            state_slug="fct",
            lga_slug="abuja-municipal",
            ward_slug="empty-ward",
            unit_name="Empty Ward",
            units_reported=0,
            units_expected=1,
            votes_json={},
            status="unofficial",
        )
    )
    db_session.commit()

    generated = _check(db_session, race, tmp_path, "fct", "abuja-municipal", "37/06/01/950")
    assert generated["has_result"] and generated["is_generated_demo"]
    assert generated["source_name"] == LAZY_DEMO_NOTICE
    assert generated["status"] == "unofficial"

    quiet = _check(db_session, race, tmp_path, "fct", "abuja-municipal", "37/06/02/001")
    assert quiet["has_result"] is False and quiet["is_generated_demo"] is False


def test_summary_endpoint(client: TestClient, db_session: Session) -> None:
    race = db_session.exec(select(Race)).one()
    r = client.get(f"/api/results/polling-units/summary?race_id={race.id}&state=lagos&lga=ikeja")
    assert r.status_code == 200
    body = r.json()
    assert body["count"] == len(body["units"]) >= 1
    assert {"code", "status", "party_pcts", "valid_votes", "has_result"} <= set(body["units"][0])
