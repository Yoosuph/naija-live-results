"""Totals over counted units, and the governorship 25%-in-two-thirds-of-LGAs tracker."""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field

from app.situation.codes import ward_code_of
from app.situation.room.counting import CountedUnit

RULE_SHARE = 0.25  # Constitution s.179(2)(b): 25% of votes cast in two-thirds of LGAs.


@dataclass(frozen=True)
class Totals:
    pus_reported: int
    pus_expected: int
    registered: int = 0
    accredited: int = 0
    rejected: int = 0
    total_valid: int = 0
    total_used: int = 0
    votes: dict[str, int] = field(default_factory=dict)

    @property
    def reported_share(self) -> float | None:
        return None if self.pus_expected == 0 else self.pus_reported / self.pus_expected

    @property
    def turnout(self) -> float | None:
        """Accredited / registered over the units that reported (not the whole state)."""
        return None if self.registered == 0 else self.accredited / self.registered

    @property
    def leader(self) -> str | None:
        ranked = sorted(self.votes.items(), key=lambda kv: kv[1], reverse=True)
        if not ranked or ranked[0][1] == 0:
            return None
        if len(ranked) > 1 and ranked[1][1] == ranked[0][1]:
            return "tie"
        return ranked[0][0]

    def share(self, party: str) -> float | None:
        if self.total_valid == 0:
            return None
        return self.votes.get(party, 0) / self.total_valid


def totals(units: Iterable[CountedUnit], *, pus_expected: int) -> Totals:
    reported = registered = accredited = rejected = total_valid = total_used = 0
    votes: dict[str, int] = defaultdict(int)
    for unit in units:
        f = unit.figures
        reported += 1
        registered += f.registered
        accredited += f.accredited
        rejected += f.rejected
        total_valid += f.total_valid
        total_used += f.total_used
        for party, count in f.votes.items():
            votes[party] += count
    return Totals(
        pus_reported=reported,
        pus_expected=pus_expected,
        registered=registered,
        accredited=accredited,
        rejected=rejected,
        total_valid=total_valid,
        total_used=total_used,
        votes=dict(votes),
    )


def _grouped(
    units: Iterable[CountedUnit], expected: Mapping[str, int], key_of
) -> dict[str, Totals]:
    groups: dict[str, list[CountedUnit]] = defaultdict(list)
    for unit in units:
        groups[key_of(unit)].append(unit)
    keys = list(expected) + [k for k in groups if k not in expected]
    return {k: totals(groups.get(k, []), pus_expected=expected.get(k, 0)) for k in keys}


def by_lga(units: Iterable[CountedUnit], expected_by_lga: Mapping[str, int]) -> dict[str, Totals]:
    """Keyed by LGA slug; every LGA in `expected_by_lga` appears, reported or not."""
    return _grouped(units, expected_by_lga, lambda u: u.lga_slug)


def by_ward(units: Iterable[CountedUnit], expected_by_ward: Mapping[str, int]) -> dict[str, Totals]:
    """Keyed by ward code (17/LL/WW): ward slugs repeat across LGAs."""
    return _grouped(units, expected_by_ward, lambda u: ward_code_of(u.unit_code))


@dataclass(frozen=True)
class LgaRuleRow:
    lga_slug: str
    share: float | None
    met: bool | None
    provisional: bool


@dataclass(frozen=True)
class LgaRule:
    rows: list[LgaRuleRow]
    met_count: int
    provisional_met_count: int
    needed: int
    total_lgas: int


def lga_rule(
    lga_totals: Mapping[str, Totals],
    party: str,
    *,
    lgas: Sequence[str],
    provisional_below: float = 0.5,
) -> LgaRule:
    """LGAs where `party` has at least 25% of total valid votes on our counted figures.

    An LGA counts as provisional while less than `provisional_below` of its PUs have reported,
    so the tracker never looks confident on thin coverage.
    """
    rows: list[LgaRuleRow] = []
    for slug in lgas:
        t = lga_totals.get(slug)
        share = t.share(party) if t is not None else None
        met = None if share is None else share >= RULE_SHARE
        reported = t.reported_share if t is not None else None
        provisional = share is not None and (reported is None or reported < provisional_below)
        rows.append(LgaRuleRow(lga_slug=slug, share=share, met=met, provisional=provisional))
    return LgaRule(
        rows=rows,
        met_count=sum(1 for r in rows if r.met and not r.provisional),
        provisional_met_count=sum(1 for r in rows if r.met and r.provisional),
        needed=math.ceil(2 * len(lgas) / 3),
        total_lgas=len(lgas),
    )
