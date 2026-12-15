"""Which result reports count. Pure functions; the rule is the spec's anti-goal guard.

Counting rule:

1. A report is dropped when it is set aside (``quarantine_reason``) and not released by the
   desk, when its latest review is ``reject``, or when the day is live and it is a rehearsal
   report.
2. Among the rest, a report is a *head* unless a remaining report descends from it through
   ``supersedes_uuid`` (walking through dropped versions). So a rejected correction gives the
   version it replaced back, and rejecting a middle version does not revive the original.
3. Heads are grouped by (unit, race). One head counts. With several heads, the most recent
   head whose latest review is ``verify`` counts, else the most recent head. The unit is
   ``conflict`` when another head's figures differ, ``ok`` otherwise. Heads are never summed.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol

from app.situation.checks import Figures


@dataclass(frozen=True)
class ResultReport:
    uuid: str
    unit_code: str
    lga_slug: str
    ward_slug: str | None
    race_id: int
    server_time: datetime
    supersedes_uuid: str | None
    quarantine_reason: str | None
    is_rehearsal: bool
    figures: Figures


@dataclass(frozen=True)
class CountedUnit:
    unit_code: str
    lga_slug: str
    ward_slug: str | None
    race_id: int
    report_uuid: str
    figures: Figures
    state: Literal["ok", "conflict"]
    other_uuids: tuple[str, ...]


class Countable(Protocol):
    @property
    def uuid(self) -> str: ...
    @property
    def quarantine_reason(self) -> str | None: ...
    @property
    def is_rehearsal(self) -> bool: ...


def is_eligible(report: Countable, review: Mapping[str, str], *, live: bool) -> bool:
    """Step 1 of the rule; applies to any report (results, incidents, check-ins)."""
    latest = review.get(report.uuid)
    if latest == "reject":
        return False
    # A set-aside report counts once released; the desk can verify or flag it only after
    # releasing it, so those later decisions keep it counted.
    if report.quarantine_reason is not None and latest not in ("release", "verify", "flag"):
        return False
    return not (live and report.is_rehearsal)


def count_results(
    reports: Sequence[ResultReport], review: Mapping[str, str], *, live: bool
) -> dict[tuple[str, int], CountedUnit]:
    by_uuid = {r.uuid: r for r in reports}
    remaining = [r for r in reports if is_eligible(r, review, live=live)]

    superseded: set[str] = set()
    for report in remaining:
        parent = report.supersedes_uuid
        seen: set[str] = set()
        while parent is not None and parent not in seen:
            seen.add(parent)
            superseded.add(parent)
            ancestor = by_uuid.get(parent)
            parent = ancestor.supersedes_uuid if ancestor is not None else None

    heads: dict[tuple[str, int], list[ResultReport]] = defaultdict(list)
    for report in remaining:
        if report.uuid not in superseded:
            heads[(report.unit_code, report.race_id)].append(report)

    counted: dict[tuple[str, int], CountedUnit] = {}
    for key, group in heads.items():
        newest_first = sorted(group, key=lambda r: (r.server_time, r.uuid), reverse=True)
        verified = [r for r in newest_first if review.get(r.uuid) == "verify"]
        chosen = verified[0] if verified else newest_first[0]
        others = [r for r in newest_first if r.uuid != chosen.uuid]
        conflict = any(r.figures != chosen.figures for r in others)
        counted[key] = CountedUnit(
            unit_code=chosen.unit_code,
            lga_slug=chosen.lga_slug,
            ward_slug=chosen.ward_slug,
            race_id=chosen.race_id,
            report_uuid=chosen.uuid,
            figures=chosen.figures,
            state="conflict" if conflict else "ok",
            other_uuids=tuple(r.uuid for r in others),
        )
    return counted
