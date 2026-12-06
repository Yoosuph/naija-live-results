from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.results.engine import (
    Observation,
    UnitVotes,
    aggregate_units,
    compute_leader_and_margin,
    compute_presidential_25pct_rule,
    compute_reporting_pct,
    compute_turnout_pct,
    detect_conflicts,
    select_winning_observation,
)


def test_aggregate_units_sums_all_fields() -> None:
    units = [
        UnitVotes(
            unit_key="pu-1",
            unit_name="PU 001",
            registered_voters=500,
            accredited_voters=250,
            valid_votes=240,
            rejected_votes=10,
            units_reported=1,
            units_expected=1,
            votes={"1": 140, "2": 100},
        ),
        UnitVotes(
            unit_key="pu-2",
            unit_name="PU 002",
            registered_voters=600,
            accredited_voters=300,
            valid_votes=290,
            rejected_votes=5,
            units_reported=1,
            units_expected=2,
            votes={"1": 90, "2": 200},
        ),
    ]
    agg = aggregate_units(units, unit_key="ward-1", unit_name="Demo Ward 01")
    assert agg.registered_voters == 1100
    assert agg.accredited_voters == 550
    assert agg.valid_votes == 530
    assert agg.rejected_votes == 15
    assert agg.units_reported == 2
    assert agg.units_expected == 3
    assert agg.votes == {"1": 230, "2": 300}


def test_reporting_and_turnout_pct() -> None:
    assert compute_reporting_pct(0, 0) == 0.0
    assert compute_reporting_pct(50, 200) == 25.0
    assert compute_reporting_pct(250, 200) == 100.0

    assert compute_turnout_pct(0, 0, 0) == 0.0
    assert compute_turnout_pct(400, 390, 1000) == 40.0
    assert compute_turnout_pct(0, 390, 1000) == 39.0


def test_leader_and_margin_statuses() -> None:
    no_res = compute_leader_and_margin({}, valid_votes=0, reporting_pct=0.0)
    assert no_res.call_status == "no_results"
    assert no_res.leader_id is None

    early = compute_leader_and_margin({"A": 60, "B": 40}, valid_votes=100, reporting_pct=10.0)
    assert early.call_status == "too_early_to_call"
    assert early.leader_id == "A"
    assert early.margin_votes == 20
    assert early.margin_pct == 20.0

    leading = compute_leader_and_margin({"A": 520, "B": 480}, valid_votes=1000, reporting_pct=60.0)
    assert leading.call_status == "leading"
    assert leading.margin_pct == 4.0

    called = compute_leader_and_margin({"A": 600, "B": 400}, valid_votes=1000, reporting_pct=90.0)
    assert called.call_status == "called"

    declared = compute_leader_and_margin(
        {"A": 505, "B": 495},
        valid_votes=1000,
        reporting_pct=100.0,
        declared_by_inec=True,
    )
    assert declared.call_status == "declared"


def test_presidential_25pct_rule_satisfied() -> None:
    # 37 units: candidate A wins plurality and gets >=25% in 25 states including FCT
    states: list[UnitVotes] = []
    for i in range(36):
        slug = f"state-{i}"
        votes = {"A": 600, "B": 400} if i < 24 else {"A": 200, "B": 800}
        states.append(UnitVotes(unit_key=slug, unit_name=slug, valid_votes=1000, votes=votes))
    states.append(
        UnitVotes(unit_key="fct", unit_name="FCT", valid_votes=1000, votes={"A": 400, "B": 600})
    )

    summary = compute_presidential_25pct_rule(states, ["A", "B"])
    assert summary.leader_id == "B" or summary.leader_id == "A"
    # Total A = 24*600 + 12*200 + 400 = 14400 + 2400 + 400 = 17200
    # Total B = 24*400 + 12*800 + 600 = 9600 + 9600 + 600 = 19800
    # B has plurality AND >=25% in all 37 states (40% in first 24, 80% in rest, 60% in FCT).
    assert summary.winner_satisfies_rule is True
    assert summary.runoff_possible is False
    b_entry = next(c for c in summary.candidates if c.candidate_id == "B")
    assert b_entry.states_25pct_count == 37
    assert b_entry.fct_25pct is True
    assert b_entry.satisfies_rule is True


def test_presidential_25pct_rule_runoff_possible_when_leader_under_24_states() -> None:
    # Candidate A gets huge votes in 15 states (800 vs 200) and only 10% (100 vs 900) in 22 states
    # Total A = 15*800 + 22*100 = 14200? Wait: B = 15*200 + 22*900 = 22800.
    # Let's give A huge population states so A wins national plurality, but < 24 states >= 25%!
    states: list[UnitVotes] = []
    for i in range(15):
        states.append(
            UnitVotes(
                unit_key=f"big-{i}",
                unit_name=f"Big {i}",
                valid_votes=10000,
                votes={"A": 9000, "B": 500, "C": 500},
            )
        )
    for i in range(22):
        key = "fct" if i == 21 else f"small-{i}"
        states.append(
            UnitVotes(
                unit_key=key,
                unit_name=key,
                valid_votes=1000,
                votes={"A": 100, "B": 450, "C": 450},
            )
        )
    # National totals: A = 137,200; B = 7500 + 9900 = 17,400; C = 17,400.
    # A has plurality (137,200) but only 15 states >= 25%!
    summary = compute_presidential_25pct_rule(states, ["A", "B", "C"])
    assert summary.leader_id == "A"
    assert summary.winner_satisfies_rule is False
    assert summary.runoff_possible is True
    a_entry = next(c for c in summary.candidates if c.candidate_id == "A")
    assert a_entry.has_plurality is True
    assert a_entry.states_25pct_count == 15
    assert a_entry.satisfies_rule is False
    assert a_entry.fct_25pct is False


def test_detect_conflicts_and_merge_rule() -> None:
    now = datetime.now(UTC)
    obs_media = Observation(
        id=1,
        unit_key="lagos/ikeja/ward-1/pu-001",
        candidate_id="1",
        votes=120,
        source_id="media-liveblog",
        source_kind="media",
        source_name="Daily News Liveblog",
        source_url="https://example.com/live",
        confidence=0.75,
        status="unofficial",
        fetched_at=now,
    )
    obs_partner = Observation(
        id=2,
        unit_key="lagos/ikeja/ward-1/pu-001",
        candidate_id="1",
        votes=180,
        source_id="partner-json-feed",
        source_kind="partner",
        source_name="Civic Partner Feed",
        source_url="https://partner.example.org/feed.json",
        confidence=0.90,
        status="unofficial",
        fetched_at=now + timedelta(seconds=10),
    )

    conflicts = detect_conflicts([obs_media, obs_partner])
    assert len(conflicts) == 1
    assert conflicts[0].diff_votes == 60

    # Merge rule: highest-confidence unofficial wins when none verified
    winner = select_winning_observation([obs_media, obs_partner])
    assert winner is not None
    assert winner.source_id == "partner-json-feed"

    # Verified other beats highest-confidence unofficial
    obs_verified_media = Observation(
        id=1,
        unit_key="lagos/ikeja/ward-1/pu-001",
        candidate_id="1",
        votes=120,
        source_id="media-liveblog",
        source_kind="media",
        source_name="Daily News Liveblog",
        source_url="https://example.com/live",
        confidence=0.75,
        status="verified",
        fetched_at=now,
    )
    winner2 = select_winning_observation([obs_verified_media, obs_partner])
    assert winner2 is not None
    assert winner2.source_id == "media-liveblog"

    # Conflict resolved once a single verified observation exists
    assert detect_conflicts([obs_verified_media, obs_partner]) == []

    # Verified INEC beats verified other
    obs_verified_inec = Observation(
        id=3,
        unit_key="lagos/ikeja/ward-1/pu-001",
        candidate_id="1",
        votes=122,
        source_id="inec-irev",
        source_kind="official",
        source_name="INEC IReV",
        source_url="https://www.inecelectionresults.ng",
        confidence=0.99,
        status="verified",
        fetched_at=now - timedelta(minutes=5),
    )
    winner3 = select_winning_observation([obs_verified_media, obs_verified_inec, obs_partner])
    assert winner3 is not None
    assert winner3.source_id == "inec-irev"
