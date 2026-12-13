from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta

from app.situation.room.coverage import (
    STAGE_KEYS,
    UnitEvent,
    coverage_counts,
    map_status,
    unit_coverage,
)

DAY = date(2027, 3, 6)
PU = "17/06/01/003"


def at(hh: int, mm: int = 0) -> datetime:
    """A UTC time on election day (WAT is UTC+1)."""
    return datetime(2027, 3, 6, hh, mm, tzinfo=UTC)


def ev(kind: str, when: datetime, severity: str | None = None, open_: bool = True) -> UnitEvent:
    return UnitEvent(
        unit_code=PU,
        report_type=kind,
        server_time=when,
        severity=severity,
        incident_open=open_ if kind == "incident" else False,
    )


def cov(events, now: datetime):
    return unit_coverage(
        PU,
        events,
        day_date=DAY,
        now=now,
        checkin_by=time(9, 0),
        result_after_close=timedelta(minutes=120),
    )


def test_stage_is_furthest_reached() -> None:
    events = [ev("checkin", at(6)), ev("opening", at(7)), ev("accreditation", at(9))]
    u = cov(events, at(10))
    assert u.stage == "opened"
    assert u.last_report_at == at(9)
    assert cov([ev("checkin", at(6)), ev("result", at(16))], at(17)).stage == "result_in"
    assert cov([], at(6)).stage == "none"


def test_silent_when_no_checkin_by_0900_wat() -> None:
    assert cov([], at(7, 59)).silent is False  # 08:59 WAT
    assert cov([], at(8, 0)).silent is True  # 09:00 WAT
    assert cov([ev("checkin", at(6))], at(12)).silent is False


def test_silent_when_no_result_two_hours_after_close() -> None:
    events = [ev("checkin", at(6)), ev("close", at(13))]
    assert cov(events, at(14, 59)).silent is False
    assert cov(events, at(15, 0)).silent is True
    assert cov([*events, ev("result", at(15, 30))], at(16)).silent is False


def test_resolved_incident_does_not_mark_unit() -> None:
    events = [ev("checkin", at(6)), ev("incident", at(8), "critical", open_=False)]
    assert cov(events, at(9)).incident is None
    events.append(ev("incident", at(8, 30), "medium"))
    events.append(ev("incident", at(8, 40), "high"))
    assert cov(events, at(9)).incident == "high"


def test_map_status_precedence() -> None:
    critical = cov([ev("checkin", at(6)), ev("incident", at(7), "critical")], at(12))
    assert map_status(critical) == "incident"
    medium = cov([ev("incident", at(7), "medium")], at(12))  # no check-in: silent
    assert map_status(medium) == "silent"
    assert map_status(cov([ev("checkin", at(6))], at(12))) == "checked_in"


def test_counts_cover_all_4522_units_including_none() -> None:
    units = [
        unit_coverage(
            f"17/01/01/{i:03d}",
            [],
            day_date=DAY,
            now=at(6),
            checkin_by=time(9, 0),
            result_after_close=timedelta(minutes=120),
        )
        for i in range(4522)
    ]
    counts = coverage_counts(units)
    assert sum(counts[k] for k in STAGE_KEYS) == 4522
    assert counts["none"] == 4522
    assert (counts["silent"], counts["incident"]) == (0, 0)
