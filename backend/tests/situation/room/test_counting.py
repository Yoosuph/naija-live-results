from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.situation.checks import Figures
from app.situation.room.counting import ResultReport, count_results

T0 = datetime(2027, 3, 6, 15, 0, tzinfo=UTC)
PU = "17/06/01/003"
RACE = 1


def figs(pdp: int, apc: int = 100) -> Figures:
    valid = pdp + apc
    return Figures(
        registered=1000,
        accredited=valid + 5,
        rejected=5,
        total_valid=valid,
        total_used=valid + 5,
        votes={"PDP": pdp, "APC": apc},
    )


def rep(
    uuid: str,
    *,
    pdp: int = 300,
    minutes: int = 0,
    supersedes: str | None = None,
    unit: str = PU,
    quarantine: str | None = None,
    rehearsal: bool = False,
) -> ResultReport:
    return ResultReport(
        uuid=uuid,
        unit_code=unit,
        lga_slug="dutse",
        ward_slug="ward-1",
        race_id=RACE,
        server_time=T0 + timedelta(minutes=minutes),
        supersedes_uuid=supersedes,
        quarantine_reason=quarantine,
        is_rehearsal=rehearsal,
        figures=figs(pdp),
    )


def counted_pdp(result, unit: str = PU) -> int | None:
    unit_result = result.get((unit, RACE))
    return None if unit_result is None else unit_result.figures.votes["PDP"]


def test_single_report_counts() -> None:
    result = count_results([rep("a")], {}, live=True)
    assert counted_pdp(result) == 300
    assert result[(PU, RACE)].state == "ok"
    assert result[(PU, RACE)].report_uuid == "a"


def test_correction_replaces_original() -> None:
    reports = [rep("a", pdp=300), rep("b", pdp=320, minutes=5, supersedes="a")]
    result = count_results(reports, {}, live=True)
    assert counted_pdp(result) == 320
    assert result[(PU, RACE)].other_uuids == ()


def test_rejected_correction_restores_previous_version() -> None:
    reports = [rep("a", pdp=300), rep("b", pdp=999, minutes=5, supersedes="a")]
    result = count_results(reports, {"b": "reject"}, live=True)
    assert counted_pdp(result) == 300


def test_rejecting_a_middle_version_does_not_revive_the_original() -> None:
    reports = [
        rep("a", pdp=300),
        rep("b", pdp=310, minutes=5, supersedes="a"),
        rep("c", pdp=320, minutes=10, supersedes="b"),
    ]
    result = count_results(reports, {"b": "reject"}, live=True)
    assert counted_pdp(result) == 320
    assert result[(PU, RACE)].state == "ok"


def test_quarantined_rejected_and_rehearsal_reports_are_not_counted() -> None:
    reports = [
        rep("q", unit="17/06/01/001", quarantine="other_day"),
        rep("r", unit="17/06/01/002"),
        rep("h", unit="17/06/01/004", rehearsal=True),
    ]
    result = count_results(reports, {"r": "reject"}, live=True)
    assert result == {}


def test_rehearsal_reports_count_on_a_rehearsal_day() -> None:
    assert counted_pdp(count_results([rep("h", rehearsal=True)], {}, live=False)) == 300


def test_released_quarantined_report_counts() -> None:
    result = count_results([rep("q", quarantine="day_closed")], {"q": "release"}, live=True)
    assert counted_pdp(result) == 300


def test_released_report_still_counts_after_verify_or_flag() -> None:
    # The desk can only verify/flag a set-aside report after releasing it (desk API enforces).
    for latest in ("verify", "flag"):
        result = count_results([rep("q", quarantine="other_day")], {"q": latest}, live=True)
        assert counted_pdp(result) == 300


def test_conflicting_heads_count_once_and_flag_conflict() -> None:
    # Two agents (say the PU agent and a supervisor by proxy) send different sheets.
    reports = [rep("agent", pdp=300), rep("proxy", pdp=450, minutes=3)]
    result = count_results(reports, {}, live=True)
    unit = result[(PU, RACE)]
    assert unit.figures.votes["PDP"] == 450  # the later one, never 750
    assert unit.state == "conflict"
    assert unit.other_uuids == ("agent",)


def test_identical_duplicate_heads_are_ok_not_conflict() -> None:
    result = count_results([rep("a"), rep("b", minutes=2)], {}, live=True)
    assert result[(PU, RACE)].state == "ok"
    assert result[(PU, RACE)].other_uuids == ("a",)


def test_verified_head_wins_over_newer_head() -> None:
    reports = [rep("old", pdp=300), rep("new", pdp=450, minutes=3)]
    result = count_results(reports, {"old": "verify"}, live=True)
    assert counted_pdp(result) == 300
    assert result[(PU, RACE)].state == "conflict"


def test_flagged_report_still_counts() -> None:
    assert counted_pdp(count_results([rep("a")], {"a": "flag"}, live=True)) == 300
