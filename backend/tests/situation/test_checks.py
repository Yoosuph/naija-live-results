from __future__ import annotations

import dataclasses

import pytest
from app.situation.checks import Figures, checkin_flags, haversine_m, result_flags
from app.situation.codes import UnitRef

BASE = Figures(
    registered=500,
    accredited=300,
    rejected=5,
    total_valid=290,
    total_used=295,
    votes={"PDP": 150, "APC": 140},
)


def _with(**changes: object) -> Figures:
    return dataclasses.replace(BASE, **changes)  # type: ignore[arg-type]


def _unit(tier: str | None) -> UnitRef:
    return UnitRef(
        level="pu",
        code="17/06/01/001",
        name="Abaya Pri. Sch",
        lga_slug="dutse",
        lga_name="Dutse",
        ward_slug="abaya",
        ward_name="Abaya",
        lat=11.69861,
        lon=9.34974,
        location_tier=tier,
    )


def test_clean_sheet_has_no_flags() -> None:
    assert result_flags(BASE) == []


def test_over_voting() -> None:
    flags = result_flags(_with(total_used=310, rejected=20))
    assert "over_voting" in flags
    assert "total_mismatch" not in flags


def test_accredited_exceeds_registered_also_high_turnout() -> None:
    assert result_flags(_with(accredited=520)) == [
        "accredited_exceeds_registered",
        "high_turnout",
    ]


def test_party_sum_mismatch() -> None:
    assert result_flags(_with(votes={"PDP": 150, "APC": 130})) == ["party_sum_mismatch"]


def test_total_mismatch() -> None:
    assert result_flags(_with(rejected=9)) == ["total_mismatch"]


def test_unknown_register_skips_register_checks() -> None:
    flags = result_flags(_with(registered=0, accredited=520))
    assert "high_turnout" not in flags
    assert "accredited_exceeds_registered" not in flags


def test_high_turnout_threshold() -> None:
    assert result_flags(_with(accredited=460, total_used=295)) == ["high_turnout"]
    assert result_flags(_with(accredited=460), turnout_threshold=0.95) == []


def test_haversine() -> None:
    assert haversine_m(11.69861, 9.34974, 11.69142, 9.34625) == pytest.approx(884, abs=10)


def test_checkin_flags() -> None:
    assert checkin_flags(None, None, _unit("verified")) == ["no_gps"]
    five_km_north = 11.69861 + 0.045
    assert checkin_flags(five_km_north, 9.34974, _unit("verified")) == ["far_from_unit"]
    assert checkin_flags(five_km_north, 9.34974, _unit("ward")) == []
    assert checkin_flags(11.69861, 9.34974, _unit("verified")) == []
