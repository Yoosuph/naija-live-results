from __future__ import annotations

import pytest
from app.situation.checks import Figures
from app.situation.room.aggregate import by_lga, by_ward, lga_rule, totals
from app.situation.room.counting import CountedUnit

LGAS = [f"lga-{i:02d}" for i in range(1, 28)]


def unit(
    code: str, pdp: int, apc: int, *, lga: str = "lga-01", registered: int = 1000
) -> CountedUnit:
    valid = pdp + apc
    return CountedUnit(
        unit_code=code,
        lga_slug=lga,
        ward_slug="w",
        race_id=1,
        report_uuid=f"r-{code}",
        figures=Figures(
            registered=registered,
            accredited=valid + 10,
            rejected=10,
            total_valid=valid,
            total_used=valid + 10,
            votes={"PDP": pdp, "APC": apc},
        ),
        state="ok",
        other_uuids=(),
    )


def test_totals_sum_counted_units_and_report_share() -> None:
    t = totals([unit("17/01/01/001", 100, 50), unit("17/01/01/002", 30, 70)], pus_expected=8)
    assert (t.pus_reported, t.pus_expected) == (2, 8)
    assert t.reported_share == 0.25
    assert t.votes == {"PDP": 130, "APC": 120}
    assert t.total_valid == 250
    assert t.share("PDP") == pytest.approx(0.52)


def test_no_reports_gives_none_not_zero() -> None:
    t = totals([], pus_expected=4522)
    assert t.reported_share == 0.0
    assert t.leader is None
    assert t.turnout is None
    assert t.share("PDP") is None
    assert totals([], pus_expected=0).reported_share is None


def test_leader_and_tie() -> None:
    assert totals([unit("a", 10, 5)], pus_expected=1).leader == "PDP"
    assert totals([unit("a", 5, 5)], pus_expected=1).leader == "tie"
    assert totals([unit("a", 0, 0)], pus_expected=1).leader is None


def test_turnout_uses_reporting_units_only() -> None:
    t = totals([unit("a", 100, 90, registered=400)], pus_expected=4522)
    assert t.turnout == pytest.approx(200 / 400)


def test_by_lga_and_by_ward_include_units_without_reports() -> None:
    lgas = by_lga([unit("17/01/01/001", 10, 5)], {"lga-01": 3, "lga-02": 4})
    assert lgas["lga-01"].pus_reported == 1
    assert (lgas["lga-02"].pus_reported, lgas["lga-02"].pus_expected) == (0, 4)
    wards = by_ward([unit("17/01/01/001", 10, 5)], {"17/01/01": 2, "17/01/02": 5})
    assert wards["17/01/01"].votes == {"PDP": 10, "APC": 5}
    assert wards["17/01/02"].leader is None


def _rule_input(shares: dict[str, tuple[int, int]], reported: int = 10, expected: int = 10):
    """shares: lga -> (pdp, apc) votes in one unit; every LGA has `expected` PUs."""
    return {
        lga: totals(
            [unit(f"{lga}-pu", pdp, apc, lga=lga)] * reported if (pdp + apc) else [],
            pus_expected=expected,
        )
        for lga, (pdp, apc) in shares.items()
    }


def test_lga_rule_counts_lgas_at_or_above_25_percent_of_valid_votes() -> None:
    rule = lga_rule(_rule_input({"lga-01": (2500, 7500), "lga-02": (2499, 7501)}), "PDP", lgas=LGAS)
    rows = {r.lga_slug: r for r in rule.rows}
    assert rows["lga-01"].met is True
    assert rows["lga-02"].met is False
    assert rows["lga-03"].share is None and rows["lga-03"].met is None
    assert rule.met_count == 1


def test_lga_rule_marks_low_coverage_lgas_provisional() -> None:
    lga_totals = _rule_input({"lga-01": (50, 50)}, reported=2, expected=10)
    rule = lga_rule(lga_totals, "PDP", lgas=LGAS, provisional_below=0.5)
    row = next(r for r in rule.rows if r.lga_slug == "lga-01")
    assert row.met is True and row.provisional is True
    assert (rule.met_count, rule.provisional_met_count) == (0, 1)


def test_lga_rule_needs_18_of_27() -> None:
    rule = lga_rule({}, "PDP", lgas=LGAS)
    assert (rule.needed, rule.total_lgas, rule.met_count) == (18, 27, 0)
    assert len(rule.rows) == 27
