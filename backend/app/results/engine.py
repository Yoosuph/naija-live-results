from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any


@dataclass(frozen=True, slots=True)
class UnitVotes:
    unit_key: str
    unit_name: str
    registered_voters: int = 0
    accredited_voters: int = 0
    valid_votes: int = 0
    rejected_votes: int = 0
    units_reported: int = 0
    units_expected: int = 0
    votes: dict[str, int] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class LeaderResult:
    leader_id: str | None
    runner_up_id: str | None
    leader_votes: int
    runner_up_votes: int
    leader_pct: float
    runner_up_pct: float
    margin_votes: int
    margin_pct: float
    is_tie: bool
    call_status: str  # no_results | too_early_to_call | leading | called | declared


@dataclass(frozen=True, slots=True)
class PresidentialRuleCandidate:
    candidate_id: str
    total_votes: int
    national_pct: float
    states_25pct_count: int
    states_25pct_slugs: list[str]
    fct_25pct: bool
    has_plurality: bool
    satisfies_rule: bool


@dataclass(frozen=True, slots=True)
class PresidentialRuleSummary:
    required_states: int
    total_states: int
    leader_id: str | None
    winner_satisfies_rule: bool
    runoff_possible: bool
    status_note: str
    candidates: list[PresidentialRuleCandidate]


@dataclass(frozen=True, slots=True)
class Observation:
    id: int | None
    unit_key: str
    candidate_id: str
    votes: int
    source_id: str
    source_kind: str  # official | media | partner | llm
    source_name: str
    source_url: str
    confidence: float
    status: str  # unofficial | verified | rejected | conflict
    fetched_at: datetime


@dataclass(frozen=True, slots=True)
class ConflictGroup:
    unit_key: str
    candidate_id: str
    min_votes: int
    max_votes: int
    diff_votes: int
    observations: list[Observation]


def aggregate_units(
    units: Sequence[UnitVotes],
    unit_key: str = "aggregate",
    unit_name: str = "Aggregate",
) -> UnitVotes:
    """Aggregate voter counts, unit counts, and candidate vote tallies across child units."""
    registered = 0
    accredited = 0
    valid = 0
    rejected = 0
    reported = 0
    expected = 0
    totals: dict[str, int] = defaultdict(int)

    for unit in units:
        registered += max(0, unit.registered_voters)
        accredited += max(0, unit.accredited_voters)
        unit_valid = unit.valid_votes if unit.valid_votes > 0 else sum(unit.votes.values())
        valid += max(0, unit_valid)
        rejected += max(0, unit.rejected_votes)
        reported += max(0, unit.units_reported)
        expected += max(0, unit.units_expected)
        for cand_id, count in unit.votes.items():
            totals[cand_id] += max(0, count)

    return UnitVotes(
        unit_key=unit_key,
        unit_name=unit_name,
        registered_voters=registered,
        accredited_voters=accredited,
        valid_votes=valid,
        rejected_votes=rejected,
        units_reported=reported,
        units_expected=expected,
        votes=dict(totals),
    )


def compute_reporting_pct(units_reported: int, units_expected: int) -> float:
    """Return percentage of expected polling units that have reported (0.0 to 100.0)."""
    if units_expected <= 0 or units_reported <= 0:
        return 0.0
    pct = (units_reported / units_expected) * 100.0
    return round(min(100.0, pct), 2)


def compute_turnout_pct(
    accredited_voters: int,
    total_votes_cast: int,
    registered_voters: int,
) -> float:
    """Return voter turnout percentage based on accredited voters (falling back to votes cast)."""
    if registered_voters <= 0:
        return 0.0
    numerator = accredited_voters if accredited_voters > 0 else total_votes_cast
    if numerator <= 0:
        return 0.0
    pct = (numerator / registered_voters) * 100.0
    return round(min(100.0, pct), 2)


def compute_leader_and_margin(
    votes: dict[str, int],
    valid_votes: int | None = None,
    reporting_pct: float = 0.0,
    declared_by_inec: bool = False,
) -> LeaderResult:
    """Compute leader, runner-up, vote/percentage margins, and call status."""
    total_valid = (
        valid_votes if (valid_votes is not None and valid_votes > 0) else sum(votes.values())
    )
    if total_valid <= 0 or not votes:
        return LeaderResult(
            leader_id=None,
            runner_up_id=None,
            leader_votes=0,
            runner_up_votes=0,
            leader_pct=0.0,
            runner_up_pct=0.0,
            margin_votes=0,
            margin_pct=0.0,
            is_tie=False,
            call_status="no_results",
        )

    ranked = sorted(votes.items(), key=lambda kv: (-kv[1], kv[0]))
    leader_id, leader_votes = ranked[0]
    if leader_votes <= 0:
        return LeaderResult(
            leader_id=None,
            runner_up_id=None,
            leader_votes=0,
            runner_up_votes=0,
            leader_pct=0.0,
            runner_up_pct=0.0,
            margin_votes=0,
            margin_pct=0.0,
            is_tie=False,
            call_status="no_results",
        )

    runner_up_id: str | None = None
    runner_up_votes = 0
    if len(ranked) > 1:
        runner_up_id, runner_up_votes = ranked[1]

    leader_pct = round((leader_votes / total_valid) * 100.0, 2)
    runner_up_pct = round((runner_up_votes / total_valid) * 100.0, 2)
    margin_votes = leader_votes - runner_up_votes
    margin_pct = round(leader_pct - runner_up_pct, 2)
    is_tie = leader_votes == runner_up_votes

    if declared_by_inec:
        call_status = "declared"
    elif reporting_pct <= 0.0:
        call_status = "no_results"
    elif reporting_pct < 15.0:
        call_status = "too_early_to_call"
    elif reporting_pct >= 85.0 and margin_pct >= 5.0 and not is_tie:
        call_status = "called"
    else:
        call_status = "leading"

    return LeaderResult(
        leader_id=leader_id,
        runner_up_id=runner_up_id,
        leader_votes=leader_votes,
        runner_up_votes=runner_up_votes,
        leader_pct=leader_pct,
        runner_up_pct=runner_up_pct,
        margin_votes=margin_votes,
        margin_pct=margin_pct,
        is_tie=is_tie,
        call_status=call_status,
    )


def compute_presidential_25pct_rule(
    state_results: Sequence[UnitVotes],
    candidate_ids: Sequence[str],
    threshold_pct: float = 25.0,
    required_states: int = 24,
    total_states: int = 37,
) -> PresidentialRuleSummary:
    """Evaluate Nigeria's Constitution s.134(2) presidential win rule.

    A candidate must win the highest total votes nationwide AND obtain at least 25% of
    valid votes cast in at least two-thirds of the 37 units (24 of 36 states + FCT).
    """
    national_totals: dict[str, int] = {cid: 0 for cid in candidate_ids}
    states_25pct: dict[str, list[str]] = {cid: [] for cid in candidate_ids}
    fct_25pct: dict[str, bool] = {cid: False for cid in candidate_ids}
    national_valid = 0

    for state in state_results:
        state_valid = state.valid_votes if state.valid_votes > 0 else sum(state.votes.values())
        national_valid += max(0, state_valid)
        for cid in candidate_ids:
            v = max(0, state.votes.get(cid, 0))
            national_totals[cid] += v
            if state_valid > 0:
                share = (v / state_valid) * 100.0
                if share >= threshold_pct:
                    states_25pct[cid].append(state.unit_key)
                    if state.unit_key == "fct":
                        fct_25pct[cid] = True

    ranked = sorted(national_totals.items(), key=lambda kv: (-kv[1], kv[0]))
    leader_id: str | None = ranked[0][0] if ranked and ranked[0][1] > 0 else None
    leader_votes = ranked[0][1] if ranked else 0
    is_plurality_tie = len(ranked) > 1 and ranked[1][1] == leader_votes and leader_votes > 0

    candidates_summary: list[PresidentialRuleCandidate] = []
    winner_satisfies = False

    for cid, total_v in ranked:
        nat_pct = round((total_v / national_valid) * 100.0, 2) if national_valid > 0 else 0.0
        qualifying = sorted(states_25pct[cid])
        has_plurality = cid == leader_id and not is_plurality_tie
        satisfies = has_plurality and len(qualifying) >= required_states
        if satisfies:
            winner_satisfies = True
        candidates_summary.append(
            PresidentialRuleCandidate(
                candidate_id=cid,
                total_votes=total_v,
                national_pct=nat_pct,
                states_25pct_count=len(qualifying),
                states_25pct_slugs=qualifying,
                fct_25pct=fct_25pct[cid],
                has_plurality=has_plurality,
                satisfies_rule=satisfies,
            )
        )

    runoff_possible = national_valid > 0 and not winner_satisfies
    if national_valid == 0:
        status_note = "Awaiting state results"
    elif winner_satisfies:
        status_note = (
            f"Candidate satisfies plurality and ≥{threshold_pct:.0f}% in "
            f"≥{required_states} of {total_states} units"
        )
    else:
        status_note = (
            f"Runoff possible: no candidate yet holds both plurality and "
            f"≥{threshold_pct:.0f}% in {required_states} of {total_states} units"
        )

    return PresidentialRuleSummary(
        required_states=required_states,
        total_states=total_states,
        leader_id=leader_id,
        winner_satisfies_rule=winner_satisfies,
        runoff_possible=runoff_possible,
        status_note=status_note,
        candidates=candidates_summary,
    )


EXCLUDED_OBSERVATION_STATUSES = frozenset(
    {"rejected", "quarantined", "retracted", "superseded"}
)
VALID_CONFLICT_CRITERIA = ("official", "confidence", "recent")


def _utc_dt(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def parse_conflict_rule(conflict_rule: str | None = None) -> list[str]:
    """Parse a comma-separated conflict resolution rule into ordered criteria."""
    raw = (conflict_rule or "official,confidence,recent").strip()
    criteria = [part.strip().lower() for part in raw.split(",") if part.strip()]
    parsed = [c for c in criteria if c in VALID_CONFLICT_CRITERIA]
    return parsed or list(VALID_CONFLICT_CRITERIA)


def detect_conflicts(
    observations: Sequence[Observation],
    abs_tolerance: int = 5,
    rel_tolerance: float = 0.02,
) -> list[ConflictGroup]:
    """Detect conflicts when multiple sources report differing votes beyond tolerance.

    Rejected, quarantined, retracted, and superseded observations are ignored.
    If a group has an admin override or a single verified value, it is treated as resolved.
    """
    grouped: dict[tuple[str, str], list[Observation]] = defaultdict(list)
    for obs in observations:
        if obs.status in EXCLUDED_OBSERVATION_STATUSES:
            continue
        grouped[(obs.unit_key, obs.candidate_id)].append(obs)

    conflicts: list[ConflictGroup] = []
    for (unit_key, cand_id), items in sorted(grouped.items()):
        if any(item.source_kind == "admin" or item.source_id == "admin-override" for item in items):
            continue
        verified_items = [item for item in items if item.status == "verified"]
        if len(verified_items) == 1:
            # Admin verified a single authoritative record for this unit+candidate
            continue

        check_items = verified_items if len(verified_items) > 1 else items
        distinct_sources = {item.source_id for item in check_items}
        if len(distinct_sources) < 2:
            continue

        votes_list = [item.votes for item in check_items]
        min_v = min(votes_list)
        max_v = max(votes_list)
        diff = max_v - min_v
        allowed = max(abs_tolerance, int(round(max_v * rel_tolerance)))
        if diff > allowed:
            conflicts.append(
                ConflictGroup(
                    unit_key=unit_key,
                    candidate_id=cand_id,
                    min_votes=min_v,
                    max_votes=max_v,
                    diff_votes=diff,
                    observations=sorted(
                        check_items,
                        key=lambda o: (o.confidence, _utc_dt(o.fetched_at)),
                        reverse=True,
                    ),
                )
            )
    return conflicts


def _observation_priority(
    obs: Observation,
    criteria: Sequence[str] = VALID_CONFLICT_CRITERIA,
) -> tuple[Any, ...]:
    is_admin = obs.source_kind == "admin" or obs.source_id == "admin-override"
    is_official = obs.source_kind == "official" or obs.source_id == "inec-irev"
    if is_admin:
        tier = 4
    elif obs.status == "verified" and is_official:
        tier = 3
    elif obs.status == "verified":
        tier = 2
    else:
        tier = 1

    rule_values: list[Any] = []
    for criterion in criteria:
        if criterion == "official":
            rule_values.append(1 if is_official else 0)
        elif criterion == "confidence":
            rule_values.append(float(obs.confidence))
        elif criterion == "recent":
            rule_values.append(_utc_dt(obs.fetched_at))

    # Lowest datapoint id breaks exact ties
    tie_id = -(obs.id if obs.id is not None else 10**18)
    return (tier, *rule_values, tie_id)


def select_winning_observation(
    observations: Sequence[Observation],
    conflict_rule: str | None = None,
) -> Observation | None:
    """Apply merge & conflict resolution rule.

    Priority:
      1. Admin override (source_kind='admin' / source_id='admin-override')
      2. Verified INEC > Verified other
      3. Configurable criteria (default 'official,confidence,recent')
      4. Lowest datapoint id

    Observations with status in ('rejected', 'quarantined', 'retracted', 'superseded') never win.
    """
    active = [obs for obs in observations if obs.status not in EXCLUDED_OBSERVATION_STATUSES]
    if not active:
        return None
    criteria = parse_conflict_rule(conflict_rule)
    return max(active, key=lambda obs: _observation_priority(obs, criteria))


@dataclass(frozen=True, slots=True)
class DistrictOutcome:
    """Summary outcome of one legislative or executive seat for tallying."""

    seat_key: str
    leader_party: str | None
    call_status: str  # no_results | too_early_to_call | leading | called | declared
    is_tie: bool = False


@dataclass(frozen=True, slots=True)
class SeatCountEntry:
    party: str
    won: int
    leading: int
    total: int


@dataclass(frozen=True, slots=True)
class SeatTallySummary:
    total_seats: int
    majority_threshold: int | None
    won_total: int
    leading_total: int
    uncalled_total: int
    majority_party: str | None
    parties: list[SeatCountEntry]


def compute_majority_threshold(total_seats: int) -> int | None:
    """Return strict majority threshold (floor(N/2) + 1) when total_seats > 0."""
    if total_seats <= 0:
        return None
    return (total_seats // 2) + 1


def compute_seat_tally(
    outcomes: Sequence[DistrictOutcome],
    *,
    total_seats: int | None = None,
    include_majority: bool = True,
) -> SeatTallySummary:
    """Aggregate seats won (called/declared) and leading per party, plus majority line."""
    resolved_total = total_seats if total_seats is not None else len(outcomes)
    majority_threshold = compute_majority_threshold(resolved_total) if include_majority else None

    won_counts: dict[str, int] = defaultdict(int)
    leading_counts: dict[str, int] = defaultdict(int)
    won_total = 0
    leading_total = 0
    uncalled_total = 0

    for item in outcomes:
        if not item.leader_party or item.call_status == "no_results" or item.is_tie:
            uncalled_total += 1
            continue
        if item.call_status in ("called", "declared"):
            won_counts[item.leader_party] += 1
            won_total += 1
        elif item.call_status == "too_early_to_call":
            # Too early to call (<15% reporting): counted as uncalled rather than leading
            uncalled_total += 1
        else:
            leading_counts[item.leader_party] += 1
            leading_total += 1

    # Account for any unseeded/unassigned seats if resolved_total > len(outcomes)
    if resolved_total > len(outcomes):
        uncalled_total += resolved_total - len(outcomes)

    all_parties = set(won_counts.keys()) | set(leading_counts.keys())
    entries = [
        SeatCountEntry(
            party=p,
            won=won_counts[p],
            leading=leading_counts[p],
            total=won_counts[p] + leading_counts[p],
        )
        for p in all_parties
    ]
    entries.sort(key=lambda e: (-e.won, -e.total, e.party))

    majority_party: str | None = None
    if majority_threshold is not None and entries:
        top = entries[0]
        if top.won >= majority_threshold:
            majority_party = top.party

    return SeatTallySummary(
        total_seats=resolved_total,
        majority_threshold=majority_threshold,
        won_total=won_total,
        leading_total=leading_total,
        uncalled_total=uncalled_total,
        majority_party=majority_party,
        parties=entries,
    )
