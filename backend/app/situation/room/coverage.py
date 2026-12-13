"""Polling-unit coverage and silence, computed on read (Vercel Hobby has no cron).

`now` is always passed in; day-relative times are taken in Africa/Lagos (WAT).
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

WAT = ZoneInfo("Africa/Lagos")

Stage = Literal["none", "checked_in", "opened", "closed", "result_in"]
Severity = Literal["critical", "high", "medium", "low"]

STAGE_KEYS: tuple[Stage, ...] = ("none", "checked_in", "opened", "closed", "result_in")
_STAGE_OF_REPORT: dict[str, Stage] = {
    "checkin": "checked_in",
    "opening": "opened",
    "close": "closed",
    "result": "result_in",
}
_SEVERITY_RANK = {"critical": 4, "high": 3, "medium": 2, "low": 1}


@dataclass(frozen=True)
class UnitEvent:
    """One counted report at a unit (set-aside and rejected reports are left out by the caller)."""

    unit_code: str
    report_type: str
    server_time: datetime
    severity: str | None
    incident_open: bool


@dataclass(frozen=True)
class UnitCoverage:
    unit_code: str
    stage: Stage
    silent: bool
    incident: Severity | None
    last_report_at: datetime | None


def unit_coverage(
    unit_code: str,
    events: Sequence[UnitEvent],
    *,
    day_date: date,
    now: datetime,
    checkin_by: time,
    result_after_close: timedelta,
) -> UnitCoverage:
    stage: Stage = "none"
    first_close: datetime | None = None
    incident: Severity | None = None
    for e in events:
        reached = _STAGE_OF_REPORT.get(e.report_type)
        if reached is not None and STAGE_KEYS.index(reached) > STAGE_KEYS.index(stage):
            stage = reached
        if e.report_type == "close" and (first_close is None or e.server_time < first_close):
            first_close = e.server_time
        if e.report_type == "incident" and e.incident_open and e.severity in _SEVERITY_RANK:
            if incident is None or _SEVERITY_RANK[e.severity] > _SEVERITY_RANK[incident]:
                incident = e.severity  # type: ignore[assignment]

    checkin_deadline = datetime.combine(day_date, checkin_by, tzinfo=WAT)
    silent = (stage == "none" and now >= checkin_deadline) or (
        stage == "closed" and first_close is not None and now >= first_close + result_after_close
    )
    return UnitCoverage(
        unit_code=unit_code,
        stage=stage,
        silent=silent,
        incident=incident,
        last_report_at=max((e.server_time for e in events), default=None),
    )


def coverage_counts(units: Iterable[UnitCoverage]) -> dict[str, int]:
    counts = dict.fromkeys((*STAGE_KEYS, "silent", "incident"), 0)
    for u in units:
        counts[u.stage] += 1
        counts["silent"] += u.silent
        counts["incident"] += u.incident is not None
    return counts


def map_status(u: UnitCoverage) -> str:
    """One colour per unit: serious incident, then silence, then how far the day got."""
    if u.incident in ("critical", "high"):
        return "incident"
    if u.silent:
        return "silent"
    return u.stage
