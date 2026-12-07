from __future__ import annotations

import hashlib
import json
import random
import re
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.config import BACKEND_DIR, get_settings
from app.delimitation import (
    ASSEMBLY_COUNT_NOTE,
    DEMO_MAPPING_NOTE,
    FCT_NO_ASSEMBLY_NOTE,
    FEDERAL_MAPPING_NOTE,
    load_constituency_counts,
)
from app.models import (
    LGA,
    AuditLog,
    Candidate,
    Constituency,
    ConstituencyMember,
    DataPoint,
    Election,
    PollingUnit,
    Race,
    ResultRow,
    State,
    Ward,
)
from app.parties import get_party_meta
from app.results.engine import (
    DistrictOutcome,
    Observation,
    UnitVotes,
    aggregate_units,
    compute_leader_and_margin,
    compute_presidential_25pct_rule,
    compute_reporting_pct,
    compute_seat_tally,
    compute_turnout_pct,
    detect_conflicts,
    select_winning_observation,
)

WAT_OFFSET = timedelta(hours=1)


def format_wat(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    wat = dt.astimezone(UTC) + WAT_OFFSET
    return wat.strftime("%Y-%m-%d %H:%M:%S WAT")


def format_wat_time(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    wat = dt.astimezone(UTC) + WAT_OFFSET
    return wat.strftime("%H:%M:%S WAT")


def _row_to_unit_votes(row: ResultRow) -> UnitVotes:
    return UnitVotes(
        unit_key=row.pu_code or row.ward_slug or row.lga_slug or row.state_slug or "national",
        unit_name=row.unit_name,
        registered_voters=row.registered_voters,
        accredited_voters=row.accredited_voters,
        valid_votes=row.valid_votes,
        rejected_votes=row.rejected_votes,
        units_reported=row.units_reported,
        units_expected=row.units_expected,
        votes={str(k): int(v) for k, v in (row.votes_json or {}).items()},
    )


def _derive_branch_status(rows: list[ResultRow]) -> tuple[str, str | None, str | None, str | None]:
    if not rows:
        return ("no_results", None, None, None)
    reported = [r for r in rows if r.units_reported > 0 or r.valid_votes > 0]
    if not reported:
        return ("no_results", None, None, None)
    statuses = {r.status for r in reported}
    if "conflict" in statuses:
        status = "conflict"
    elif "unofficial" in statuses:
        status = "unofficial"
    else:
        status = "verified"
    # Pick representative source (prefer official/verified, else highest confidence)
    rep = max(
        reported,
        key=lambda r: (
            2
            if r.status == "verified" and r.source_id == "inec-irev"
            else 1
            if r.status == "verified"
            else 0,
            r.confidence,
        ),
    )
    return (status, rep.source_id, rep.source_name, rep.source_url)


def _upsert_result_row(
    session: Session,
    *,
    race_id: int,
    level: str,
    state_slug: str | None,
    lga_slug: str | None,
    ward_slug: str | None,
    pu_code: str | None,
    unit_name: str,
    agg: UnitVotes,
    status: str,
    source_id: str | None,
    source_name: str | None,
    source_url: str | None,
    confidence: float = 1.0,
) -> ResultRow:
    stmt = select(ResultRow).where(
        ResultRow.race_id == race_id,
        ResultRow.level == level,
        ResultRow.state_slug == state_slug,
        ResultRow.lga_slug == lga_slug,
        ResultRow.ward_slug == ward_slug,
        ResultRow.pu_code == pu_code,
    )
    existing = session.exec(stmt).first()
    now = datetime.now(UTC)
    if existing is None:
        existing = ResultRow(
            race_id=race_id,
            level=level,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            pu_code=pu_code,
            unit_name=unit_name,
        )
    existing.unit_name = unit_name
    existing.registered_voters = agg.registered_voters
    existing.accredited_voters = agg.accredited_voters
    existing.valid_votes = agg.valid_votes
    existing.rejected_votes = agg.rejected_votes
    existing.units_reported = agg.units_reported
    existing.units_expected = agg.units_expected
    existing.votes_json = dict(agg.votes)
    existing.status = status
    existing.source_id = source_id
    existing.source_name = source_name
    existing.source_url = source_url
    existing.confidence = confidence
    existing.updated_at = now
    session.add(existing)
    return existing


def apply_datapoints_for_unit(
    session: Session,
    *,
    race_id: int,
    level: str,
    state_slug: str,
    lga_slug: str | None = None,
    ward_slug: str | None = None,
    pu_code: str | None = None,
) -> None:
    """Resolve DataPoints for a single unit using merge rule + conflict detection,
    update its ResultRow, and propagate rollups upward.
    """
    settings = get_settings()
    auto_publish = settings.AUTO_PUBLISH
    conflict_rule = settings.CONFLICT_RULE

    stmt = select(DataPoint).where(
        DataPoint.race_id == race_id,
        DataPoint.level == level,
        DataPoint.state_slug == state_slug,
        DataPoint.lga_slug == lga_slug,
        DataPoint.ward_slug == ward_slug,
        DataPoint.pu_code == pu_code,
        DataPoint.status != "quarantined",
    )
    dps = list(session.exec(stmt).all())
    if not dps:
        return

    dp_by_id = {dp.id: dp for dp in dps if dp.id is not None}
    unit_key = f"{state_slug}/{lga_slug or ''}/{ward_slug or ''}/{pu_code or ''}"
    observations_by_cand: dict[str, list[Observation]] = defaultdict(list)
    all_obs: list[Observation] = []
    for dp in dps:
        obs = Observation(
            id=dp.id,
            unit_key=unit_key,
            candidate_id=str(dp.candidate_id),
            votes=dp.votes,
            source_id=dp.source_id,
            source_kind=dp.source_kind,
            source_name=dp.source_name,
            source_url=dp.source_url,
            confidence=dp.confidence,
            status=dp.status,
            fetched_at=dp.fetched_at,
        )
        observations_by_cand[str(dp.candidate_id)].append(obs)
        all_obs.append(obs)

    conflicts = detect_conflicts(all_obs)
    if auto_publish:
        now = datetime.now(UTC)
        for group in conflicts:
            winner_obs = select_winning_observation(
                group.observations, conflict_rule=conflict_rule
            )
            if winner_obs is None or winner_obs.id is None:
                continue
            winner_dp = dp_by_id.get(winner_obs.id)
            if winner_dp is None:
                continue

            competing_before: list[dict[str, Any]] = []
            superseded_after: list[dict[str, Any]] = []
            for obs in group.observations:
                if obs.id is None:
                    continue
                competing_dp = dp_by_id.get(obs.id)
                if competing_dp is None:
                    continue
                competing_before.append(
                    {
                        "id": competing_dp.id,
                        "source_id": competing_dp.source_id,
                        "source_kind": competing_dp.source_kind,
                        "votes": competing_dp.votes,
                        "confidence": competing_dp.confidence,
                        "fetched_at": competing_dp.fetched_at.isoformat(),
                        "status": competing_dp.status,
                    }
                )
                if competing_dp.id == winner_dp.id:
                    if competing_dp.status == "conflict":
                        competing_dp.status = "unofficial"
                        session.add(competing_dp)
                elif competing_dp.status in ("unofficial", "conflict"):
                    competing_dp.status = "superseded"
                    note_msg = (
                        f"Superseded by #{winner_dp.id} ({winner_dp.source_id}) "
                        f"under rule {conflict_rule}"
                    )
                    competing_dp.notes = (
                        f"{competing_dp.notes}; {note_msg}" if competing_dp.notes else note_msg
                    )
                    session.add(competing_dp)
                    superseded_after.append(
                        {
                            "id": competing_dp.id,
                            "source_id": competing_dp.source_id,
                            "source_kind": competing_dp.source_kind,
                            "votes": competing_dp.votes,
                            "status": "superseded",
                        }
                    )

            if superseded_after:
                # Refresh observations_by_cand entry so winner/superseded status is current
                observations_by_cand[group.candidate_id] = [
                    Observation(
                        id=d.id,
                        unit_key=unit_key,
                        candidate_id=str(d.candidate_id),
                        votes=d.votes,
                        source_id=d.source_id,
                        source_kind=d.source_kind,
                        source_name=d.source_name,
                        source_url=d.source_url,
                        confidence=d.confidence,
                        status=d.status,
                        fetched_at=d.fetched_at,
                    )
                    for d in dps
                    if str(d.candidate_id) == group.candidate_id
                ]
                session.add(
                    AuditLog(
                        action="conflict_auto_resolved",
                        datapoint_id=winner_dp.id,
                        actor="system",
                        actor_role="system",
                        before_json={
                            "conflict_key": winner_dp.conflict_key,
                            "rule": conflict_rule,
                            "competing": competing_before,
                        },
                        after_json={
                            "rule": conflict_rule,
                            "winner": {
                                "id": winner_dp.id,
                                "source_id": winner_dp.source_id,
                                "source_kind": winner_dp.source_kind,
                                "votes": winner_dp.votes,
                                "confidence": winner_dp.confidence,
                                "status": winner_dp.status,
                            },
                            "superseded": superseded_after,
                        },
                        details=(
                            f"Auto-resolved conflict on {unit_key} cand={group.candidate_id} "
                            f"using rule '{conflict_rule}': winner #{winner_dp.id} "
                            f"({winner_dp.source_id}={winner_dp.votes}) over "
                            + ", ".join(
                                f"#{s['id']} ({s['source_id']}={s['votes']})"
                                for s in superseded_after
                            )
                        ),
                        created_at=now,
                    )
                )
    else:
        conflict_cands = {c.candidate_id for c in conflicts}
        # Update conflict status on conflicting unverified datapoints
        for dp in dps:
            if dp.status in ("unofficial", "conflict") and str(dp.candidate_id) in conflict_cands:
                dp.status = "conflict"
                session.add(dp)
            elif dp.status == "conflict" and str(dp.candidate_id) not in conflict_cands:
                dp.status = "unofficial"
                session.add(dp)

    winning_votes: dict[str, int] = {}
    winners: list[Observation] = []
    for cand_key, obs_list in observations_by_cand.items():
        win = select_winning_observation(obs_list, conflict_rule=conflict_rule)
        if win is not None:
            winning_votes[cand_key] = win.votes
            winners.append(win)

    # Fetch existing row or unit metadata for registered_voters & unit_name
    existing_row = session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race_id,
            ResultRow.level == level,
            ResultRow.state_slug == state_slug,
            ResultRow.lga_slug == lga_slug,
            ResultRow.ward_slug == ward_slug,
            ResultRow.pu_code == pu_code,
        )
    ).first()

    if not winners:
        if existing_row is not None:
            existing_row.valid_votes = 0
            existing_row.accredited_voters = 0
            existing_row.rejected_votes = 0
            existing_row.units_reported = 0
            existing_row.votes_json = {}
            existing_row.status = "no_results"
            existing_row.source_id = None
            existing_row.source_name = None
            existing_row.source_url = None
            existing_row.confidence = 0.0
            existing_row.updated_at = datetime.now(UTC)
            session.add(existing_row)
            session.flush()
            recompute_rollups_for_branch(
                session,
                race_id=race_id,
                state_slug=state_slug,
                lga_slug=lga_slug,
                ward_slug=ward_slug if level == "pu" else None,
            )
        return

    primary = select_winning_observation(winners, conflict_rule=conflict_rule) or winners[0]

    unit_name = (
        existing_row.unit_name if existing_row else (pu_code or ward_slug or lga_slug or state_slug)
    )
    reg_voters = existing_row.registered_voters if existing_row else 0
    units_expected = existing_row.units_expected if existing_row else (1 if level == "pu" else 0)
    if level == "pu" and pu_code and ward_slug and lga_slug:
        pu_obj = session.exec(
            select(PollingUnit).where(
                PollingUnit.state_slug == state_slug,
                PollingUnit.lga_slug == lga_slug,
                PollingUnit.ward_slug == ward_slug,
                PollingUnit.code == pu_code,
            )
        ).first()
        if pu_obj:
            unit_name = pu_obj.name
            reg_voters = pu_obj.registered_voters
            units_expected = 1

    # Take registered/accredited/rejected from matching winning datapoints if provided
    winning_dps = [dp for dp in dps if dp.id in {w.id for w in winners}]
    for dp in winning_dps:
        if dp.registered_voters is not None and dp.registered_voters > 0:
            reg_voters = dp.registered_voters

    valid_total = sum(winning_votes.values())
    accredited = max(
        [dp.accredited_voters for dp in winning_dps if dp.accredited_voters is not None]
        or [existing_row.accredited_voters if existing_row else valid_total]
    )
    rejected = max(
        [dp.rejected_votes for dp in winning_dps if dp.rejected_votes is not None]
        or [existing_row.rejected_votes if existing_row else 0]
    )

    if not auto_publish and conflicts:
        row_status = "conflict"
    elif all(w.status == "verified" for w in winners):
        row_status = "verified"
    else:
        row_status = "unofficial"

    agg = UnitVotes(
        unit_key=pu_code or ward_slug or lga_slug or state_slug,
        unit_name=unit_name,
        registered_voters=reg_voters,
        accredited_voters=max(accredited, valid_total),
        valid_votes=valid_total,
        rejected_votes=rejected,
        units_reported=1 if level == "pu" else (existing_row.units_reported if existing_row else 1),
        units_expected=max(units_expected, 1),
        votes=winning_votes,
    )
    _upsert_result_row(
        session,
        race_id=race_id,
        level=level,
        state_slug=state_slug,
        lga_slug=lga_slug,
        ward_slug=ward_slug,
        pu_code=pu_code,
        unit_name=unit_name,
        agg=agg,
        status=row_status,
        source_id=primary.source_id,
        source_name=primary.source_name,
        source_url=primary.source_url,
        confidence=primary.confidence,
    )
    session.flush()

    recompute_rollups_for_branch(
        session,
        race_id=race_id,
        state_slug=state_slug,
        lga_slug=lga_slug,
        ward_slug=ward_slug if level == "pu" else None,
    )


def recompute_rollups_for_branch(
    session: Session,
    *,
    race_id: int,
    state_slug: str,
    lga_slug: str | None = None,
    ward_slug: str | None = None,
) -> None:
    """Recompute ward -> LGA -> state -> national ResultRows for an affected branch."""
    if ward_slug and lga_slug:
        pu_rows = list(
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race_id,
                    ResultRow.level == "pu",
                    ResultRow.state_slug == state_slug,
                    ResultRow.lga_slug == lga_slug,
                    ResultRow.ward_slug == ward_slug,
                )
            ).all()
        )
        ward_obj = session.exec(
            select(Ward).where(
                Ward.state_slug == state_slug,
                Ward.lga_slug == lga_slug,
                Ward.slug == ward_slug,
            )
        ).first()
        ward_name = ward_obj.name if ward_obj else ward_slug
        agg_ward = aggregate_units(
            [_row_to_unit_votes(r) for r in pu_rows],
            unit_key=ward_slug,
            unit_name=ward_name,
        )
        if ward_obj and agg_ward.units_expected == 0:
            agg_ward = UnitVotes(
                **{
                    **agg_ward.__dict__,
                    "registered_voters": ward_obj.registered_voters,
                    "units_expected": ward_obj.units_expected,
                }
            )
        st, sid, sname, surl = _derive_branch_status(pu_rows)
        _upsert_result_row(
            session,
            race_id=race_id,
            level="ward",
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            pu_code=None,
            unit_name=ward_name,
            agg=agg_ward,
            status=st,
            source_id=sid,
            source_name=sname,
            source_url=surl,
        )
        session.flush()

    if lga_slug:
        ward_rows = list(
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race_id,
                    ResultRow.level == "ward",
                    ResultRow.state_slug == state_slug,
                    ResultRow.lga_slug == lga_slug,
                )
            ).all()
        )
        lga_obj = session.exec(
            select(LGA).where(LGA.state_slug == state_slug, LGA.slug == lga_slug)
        ).first()
        lga_name = lga_obj.name if lga_obj else lga_slug
        agg_lga = aggregate_units(
            [_row_to_unit_votes(r) for r in ward_rows],
            unit_key=lga_slug,
            unit_name=lga_name,
        )
        st, sid, sname, surl = _derive_branch_status(ward_rows)
        _upsert_result_row(
            session,
            race_id=race_id,
            level="lga",
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=None,
            pu_code=None,
            unit_name=lga_name,
            agg=agg_lga,
            status=st,
            source_id=sid,
            source_name=sname,
            source_url=surl,
        )
        session.flush()

    lga_rows = list(
        session.exec(
            select(ResultRow).where(
                ResultRow.race_id == race_id,
                ResultRow.level == "lga",
                ResultRow.state_slug == state_slug,
            )
        ).all()
    )
    state_obj = session.exec(select(State).where(State.slug == state_slug)).first()
    state_name = state_obj.name if state_obj else state_slug
    agg_state = aggregate_units(
        [_row_to_unit_votes(r) for r in lga_rows],
        unit_key=state_slug,
        unit_name=state_name,
    )
    st, sid, sname, surl = _derive_branch_status(lga_rows)
    _upsert_result_row(
        session,
        race_id=race_id,
        level="state",
        state_slug=state_slug,
        lga_slug=None,
        ward_slug=None,
        pu_code=None,
        unit_name=state_name,
        agg=agg_state,
        status=st,
        source_id=sid,
        source_name=sname,
        source_url=surl,
    )
    session.flush()

    state_rows = list(
        session.exec(
            select(ResultRow).where(ResultRow.race_id == race_id, ResultRow.level == "state")
        ).all()
    )
    race = session.get(Race, race_id)
    nat_name = "Nigeria" if (race and race.scope == "national") else state_name
    agg_nat = aggregate_units(
        [_row_to_unit_votes(r) for r in state_rows],
        unit_key="national",
        unit_name=nat_name,
    )
    st_nat, sid_nat, sname_nat, surl_nat = _derive_branch_status(state_rows)
    _upsert_result_row(
        session,
        race_id=race_id,
        level="national",
        state_slug=None,
        lga_slug=None,
        ward_slug=None,
        pu_code=None,
        unit_name=nat_name,
        agg=agg_nat,
        status=st_nat,
        source_id=sid_nat,
        source_name=sname_nat,
        source_url=surl_nat,
    )

    if race is not None:
        race.units_expected = agg_nat.units_expected
        race.units_reported = agg_nat.units_reported
        race.last_updated = datetime.now(UTC)
        session.add(race)
    session.flush()


def resolve_race(session: Session, race_param: str | int | None) -> Race | None:
    if race_param is not None and str(race_param).strip():
        raw = str(race_param).strip()
        if raw.isdigit():
            race = session.get(Race, int(raw))
            if race:
                return race
        race = session.exec(
            select(Race).join(Election).where(Race.slug == raw).order_by(Election.cycle.desc())
        ).first()
        if race:
            return race
    # Default: 2027 presidential race, or first live presidential race
    stmt = (
        select(Race)
        .join(Election)
        .where(Race.office == "presidential")
        .order_by(Election.cycle.desc())
    )
    return session.exec(stmt).first() or session.exec(select(Race)).first()


def _serialize_unit_row(
    row: ResultRow,
    candidates_by_id: dict[str, Candidate],
    *,
    declared_by_inec: bool = False,
    iso: str | None = None,
    slug: str | None = None,
    inec_code: str | None = None,
) -> dict[str, Any]:
    votes = {str(k): int(v) for k, v in (row.votes_json or {}).items()}
    reporting_pct = compute_reporting_pct(row.units_reported, row.units_expected)
    total_cast = row.valid_votes + row.rejected_votes
    turnout_pct = compute_turnout_pct(row.accredited_voters, total_cast, row.registered_voters)
    leader = compute_leader_and_margin(
        votes,
        valid_votes=row.valid_votes,
        reporting_pct=reporting_pct,
        declared_by_inec=declared_by_inec and row.status == "verified",
    )
    leader_cand = candidates_by_id.get(leader.leader_id) if leader.leader_id else None
    votes_by_party: dict[str, int] = {}
    for cid_str, count in votes.items():
        cand = candidates_by_id.get(cid_str)
        if cand:
            votes_by_party[cand.party] = votes_by_party.get(cand.party, 0) + count

    return {
        "slug": slug or row.pu_code or row.ward_slug or row.lga_slug or row.state_slug,
        "name": row.unit_name,
        "iso": iso,
        "inec_code": inec_code or row.pu_code,
        "state_slug": row.state_slug,
        "lga_slug": row.lga_slug,
        "ward_slug": row.ward_slug,
        "pu_code": row.pu_code,
        "registered_voters": row.registered_voters,
        "accredited_voters": row.accredited_voters,
        "valid_votes": row.valid_votes,
        "rejected_votes": row.rejected_votes,
        "total_votes_cast": total_cast,
        "units_reported": row.units_reported,
        "units_expected": row.units_expected,
        "reporting_pct": reporting_pct,
        "turnout_pct": turnout_pct,
        "status": row.status,
        "source_id": row.source_id,
        "source_name": row.source_name,
        "source_url": row.source_url,
        "confidence": row.confidence,
        "leader_candidate_id": int(leader.leader_id) if leader.leader_id else None,
        "leader_name": leader_cand.name if leader_cand else None,
        "leader_party": leader_cand.party if leader_cand else None,
        "leader_color": get_party_meta(leader_cand.party).color if leader_cand else "#8C8C8C",
        "leader_tint": get_party_meta(leader_cand.party).tint if leader_cand else "#E5E5E5",
        "leader_votes": leader.leader_votes,
        "leader_pct": leader.leader_pct,
        "runner_up_party": (
            candidates_by_id[leader.runner_up_id].party
            if leader.runner_up_id and leader.runner_up_id in candidates_by_id
            else None
        ),
        "margin_votes": leader.margin_votes,
        "margin_pct": leader.margin_pct,
        "is_tie": leader.is_tie,
        "call_status": leader.call_status,
        "votes_by_candidate": votes,
        "votes_by_party": votes_by_party,
        "updated_at": row.updated_at.isoformat(),
        "updated_at_wat": format_wat(row.updated_at),
    }


def _collect_sources(
    session: Session,
    race_id: int,
    state_slug: str | None = None,
    lga_slug: str | None = None,
    ward_slug: str | None = None,
) -> list[dict[str, Any]]:
    stmt = (
        select(
            DataPoint.source_id,
            DataPoint.source_kind,
            DataPoint.source_name,
            DataPoint.source_url,
            DataPoint.status,
            func.count(),
            func.max(DataPoint.fetched_at),
        )
        .where(
            DataPoint.race_id == race_id,
            col(DataPoint.status).notin_(["quarantined", "retracted", "superseded"]),
        )
        .group_by(
            DataPoint.source_id,
            DataPoint.source_kind,
            DataPoint.source_name,
            DataPoint.source_url,
            DataPoint.status,
        )
    )
    if state_slug:
        stmt = stmt.where(DataPoint.state_slug == state_slug)
    if lga_slug:
        stmt = stmt.where(DataPoint.lga_slug == lga_slug)
    if ward_slug:
        stmt = stmt.where(DataPoint.ward_slug == ward_slug)

    rows = session.exec(stmt).all()
    by_source: dict[str, dict[str, Any]] = {}
    for source_id, source_kind, source_name, source_url, dp_status, cnt, max_fetched in rows:
        entry = by_source.setdefault(
            source_id,
            {
                "source_id": source_id,
                "source_kind": source_kind,
                "source_name": source_name,
                "source_url": source_url,
                "total_datapoints": 0,
                "verified_count": 0,
                "unofficial_count": 0,
                "conflict_count": 0,
                "rejected_count": 0,
                "last_fetched_at": max_fetched,
            },
        )
        cnt_int = int(cnt)
        entry["total_datapoints"] += cnt_int
        key = f"{dp_status}_count"
        if key in entry:
            entry[key] += cnt_int
        if max_fetched is not None and (
            entry["last_fetched_at"] is None or max_fetched > entry["last_fetched_at"]
        ):
            entry["last_fetched_at"] = max_fetched

    result = []
    for entry in by_source.values():
        last_dt = entry.pop("last_fetched_at")
        entry["last_fetched_at"] = last_dt.isoformat() if last_dt else None
        entry["last_fetched_at_wat"] = format_wat(last_dt)
        result.append(entry)
    return sorted(result, key=lambda x: (-x["verified_count"], -x["total_datapoints"]))


def _resolve_prior_party_stats(
    session: Session,
    *,
    race: Race,
    election: Election | None,
    level: str,
    state_slug: str | None,
) -> tuple[str | None, dict[str, tuple[int, float]]]:
    """Return (baseline_label, {party: (prior_votes, prior_pct)}) from the prior election."""
    if election is None or not election.prior_election_slug:
        return (None, {})
    prior_el = session.exec(
        select(Election).where(Election.slug == election.prior_election_slug)
    ).first()
    if prior_el is None:
        return (None, {})
    baseline_label = f"vs {prior_el.cycle}"

    prior_stmt = select(Race).where(
        Race.election_id == prior_el.id,
        Race.office == race.office,
    )
    if race.state_slug is not None:
        prior_stmt = prior_stmt.where(Race.state_slug == race.state_slug)
    if race.district_slug is not None:
        prior_stmt = prior_stmt.where(Race.district_slug == race.district_slug)
    prior_race = session.exec(prior_stmt).first()
    if prior_race is None:
        return (baseline_label, {})

    prior_cands = list(
        session.exec(select(Candidate).where(Candidate.race_id == prior_race.id)).all()
    )
    prior_cand_by_id = {str(c.id): c for c in prior_cands if c.id is not None}

    if level == "state" and state_slug:
        prior_row = session.exec(
            select(ResultRow).where(
                ResultRow.race_id == prior_race.id,
                ResultRow.level == "state",
                ResultRow.state_slug == state_slug,
            )
        ).first()
    elif level == "national":
        prior_row = session.exec(
            select(ResultRow).where(
                ResultRow.race_id == prior_race.id,
                ResultRow.level == "national",
            )
        ).first()
    else:
        prior_row = None

    if prior_row is None or prior_row.valid_votes <= 0:
        return (baseline_label, {})

    out: dict[str, tuple[int, float]] = {}
    for cid_str, votes_val in (prior_row.votes_json or {}).items():
        pc = prior_cand_by_id.get(str(cid_str))
        if pc is None:
            continue
        v_int = int(votes_val)
        prev_v, _ = out.get(pc.party, (0, 0.0))
        tot_v = prev_v + v_int
        out[pc.party] = (tot_v, round((tot_v / prior_row.valid_votes) * 100.0, 2))
    return (baseline_label, out)


def _serialize_constituency_meta(
    session: Session,
    constituency_id: int | None,
) -> dict[str, Any] | None:
    if not constituency_id:
        return None
    const_obj = session.get(Constituency, constituency_id)
    if const_obj is None:
        return None
    members = list(
        session.exec(
            select(ConstituencyMember)
            .where(ConstituencyMember.constituency_id == const_obj.id)
            .order_by(ConstituencyMember.lga_slug, ConstituencyMember.ward_slug)
        ).all()
    )
    lga_names = {
        lga.slug: lga.name
        for lga in session.exec(select(LGA).where(LGA.state_slug == const_obj.state_slug)).all()
    }
    ward_names = {
        (w.lga_slug, w.slug): w.name
        for w in session.exec(select(Ward).where(Ward.state_slug == const_obj.state_slug)).all()
    }
    is_ward_split = any(m.ward_slug is not None for m in members)
    split_lgas = sorted({m.lga_slug for m in members if m.ward_slug is not None})
    return {
        "id": const_obj.id,
        "slug": const_obj.slug,
        "office": const_obj.office,
        "state_slug": const_obj.state_slug,
        "name": const_obj.name,
        "code": const_obj.code,
        "is_demo_mapping": const_obj.is_demo_mapping,
        "mapping_note": const_obj.mapping_note or DEMO_MAPPING_NOTE,
        "is_ward_split": is_ward_split,
        "split_lga_slug": split_lgas[0] if len(split_lgas) == 1 else None,
        "members": [
            {
                "lga_slug": m.lga_slug,
                "lga_name": lga_names.get(m.lga_slug, m.lga_slug),
                "ward_slug": m.ward_slug,
                "ward_name": ward_names.get((m.lga_slug, m.ward_slug)) if m.ward_slug else None,
            }
            for m in members
        ],
    }


def build_results_payload(
    session: Session,
    *,
    race: Race,
    level: str = "national",
    state_slug: str | None = None,
    lga_slug: str | None = None,
    ward_slug: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    election = session.get(Election, race.election_id)
    candidates = list(
        session.exec(
            select(Candidate).where(Candidate.race_id == race.id).order_by(Candidate.sort_order)
        ).all()
    )
    cand_by_id = {str(c.id): c for c in candidates if c.id is not None}

    if level == "national":
        summary_row = session.exec(
            select(ResultRow).where(ResultRow.race_id == race.id, ResultRow.level == "national")
        ).first()
    elif level == "constituency":
        summary_row = (
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race.id,
                    ResultRow.level == "constituency",
                )
            ).first()
            or session.exec(
                select(ResultRow).where(ResultRow.race_id == race.id, ResultRow.level == "national")
            ).first()
        )
    elif level == "state":
        summary_row = session.exec(
            select(ResultRow).where(
                ResultRow.race_id == race.id,
                ResultRow.level == "state",
                ResultRow.state_slug == state_slug,
            )
        ).first()
    elif level == "lga":
        summary_row = session.exec(
            select(ResultRow).where(
                ResultRow.race_id == race.id,
                ResultRow.level == "lga",
                ResultRow.state_slug == state_slug,
                ResultRow.lga_slug == lga_slug,
            )
        ).first()
    elif level == "ward":
        summary_row = session.exec(
            select(ResultRow).where(
                ResultRow.race_id == race.id,
                ResultRow.level == "ward",
                ResultRow.state_slug == state_slug,
                ResultRow.lga_slug == lga_slug,
                ResultRow.ward_slug == ward_slug,
            )
        ).first()
    else:
        summary_row = None

    summary_votes = {
        str(k): int(v) for k, v in (summary_row.votes_json if summary_row else {}).items()
    }
    summary_valid = summary_row.valid_votes if summary_row else 0
    summary_reported = summary_row.units_reported if summary_row else 0
    summary_expected = summary_row.units_expected if summary_row else 0
    summary_reporting_pct = compute_reporting_pct(summary_reported, summary_expected)
    summary_leader = compute_leader_and_margin(
        summary_votes,
        valid_votes=summary_valid,
        reporting_pct=summary_reporting_pct,
        declared_by_inec=race.declared_by_inec,
    )

    baseline_label, prior_party_stats = _resolve_prior_party_stats(
        session,
        race=race,
        election=election,
        level=level,
        state_slug=state_slug,
    )

    candidate_cards = []
    for c in candidates:
        cid = str(c.id)
        votes = summary_votes.get(cid, 0)
        pct = round((votes / summary_valid) * 100.0, 2) if summary_valid > 0 else 0.0
        party_meta = get_party_meta(c.party)
        if prior_party_stats:
            prev_votes, prev_pct = prior_party_stats.get(c.party, (0, 0.0))
        elif baseline_label is None and election is not None and not election.prior_election_slug:
            prev_votes, prev_pct = 0, 0.0
        else:
            prev_votes, prev_pct = c.previous_votes, c.previous_pct
        change_pct = (
            round(pct - prev_pct, 2)
            if (
                prior_party_stats
                or (election is not None and election.prior_election_slug)
                or prev_pct > 0
            )
            else None
        )
        candidate_cards.append(
            {
                "id": c.id,
                "name": c.name,
                "party": c.party,
                "party_name": party_meta.name,
                "party_color": party_meta.color,
                "party_tint": party_meta.tint,
                "initials": c.initials,
                "votes": votes,
                "pct": pct,
                "previous_votes": prev_votes,
                "previous_pct": prev_pct,
                "change_vs_previous_pct": change_pct if change_pct is not None else 0.0,
                "has_prior_baseline": change_pct is not None,
                "is_leader": summary_leader.leader_id == cid,
            }
        )
    candidate_cards.sort(key=lambda item: (-item["votes"], item["name"]))

    units_payload: list[dict[str, Any]] = []
    presidential_rule_payload: dict[str, Any] | None = None
    state_meta: dict[str, str] | None = None
    lga_meta: dict[str, str] | None = None
    ward_meta: dict[str, str | None] | None = None
    constituency_meta = _serialize_constituency_meta(session, race.constituency_id)

    if level == "constituency" or (level == "national" and race.constituency_id is not None):
        target_state = state_slug or race.state_slug
        if target_state:
            st_obj = session.get(State, target_state)
            if st_obj:
                state_meta = {"slug": st_obj.slug, "name": st_obj.name, "iso": st_obj.iso}
        is_ward_split = bool(constituency_meta and constituency_meta.get("is_ward_split"))
        if is_ward_split:
            w_rows = list(
                session.exec(
                    select(ResultRow).where(
                        ResultRow.race_id == race.id,
                        ResultRow.level == "ward",
                    )
                ).all()
            )
            w_rows.sort(key=lambda r: r.unit_name)
            units_payload = [
                _serialize_unit_row(
                    row,
                    cand_by_id,
                    declared_by_inec=race.declared_by_inec,
                    slug=row.ward_slug,
                )
                for row in w_rows
            ]
        else:
            l_rows = list(
                session.exec(
                    select(ResultRow).where(
                        ResultRow.race_id == race.id,
                        ResultRow.level == "lga",
                    )
                ).all()
            )
            l_rows.sort(key=lambda r: r.unit_name)
            units_payload = [
                _serialize_unit_row(
                    row,
                    cand_by_id,
                    declared_by_inec=race.declared_by_inec,
                    slug=row.lga_slug,
                )
                for row in l_rows
            ]
    elif level == "national":
        states_map = {s.slug: s for s in session.exec(select(State)).all()}
        state_rows = list(
            session.exec(
                select(ResultRow).where(ResultRow.race_id == race.id, ResultRow.level == "state")
            ).all()
        )
        state_rows.sort(key=lambda r: r.unit_name)
        for row in state_rows:
            st = states_map.get(row.state_slug or "")
            units_payload.append(
                _serialize_unit_row(
                    row,
                    cand_by_id,
                    declared_by_inec=race.declared_by_inec,
                    iso=st.iso if st else None,
                    slug=row.state_slug,
                )
            )
        if race.office == "presidential":
            unit_votes_list = [_row_to_unit_votes(r) for r in state_rows]
            rule = compute_presidential_25pct_rule(
                unit_votes_list,
                [str(c.id) for c in candidates if c.id is not None],
            )
            presidential_rule_payload = {
                "required_states": rule.required_states,
                "total_states": rule.total_states,
                "leader_id": int(rule.leader_id) if rule.leader_id else None,
                "winner_satisfies_rule": rule.winner_satisfies_rule,
                "runoff_possible": rule.runoff_possible,
                "status_note": rule.status_note,
                "candidates": [
                    {
                        "candidate_id": int(rc.candidate_id),
                        "name": cand_by_id[rc.candidate_id].name,
                        "party": cand_by_id[rc.candidate_id].party,
                        "party_color": get_party_meta(cand_by_id[rc.candidate_id].party).color,
                        "party_tint": get_party_meta(cand_by_id[rc.candidate_id].party).tint,
                        "total_votes": rc.total_votes,
                        "national_pct": rc.national_pct,
                        "states_25pct_count": rc.states_25pct_count,
                        "states_25pct_slugs": rc.states_25pct_slugs,
                        "fct_25pct": rc.fct_25pct,
                        "has_plurality": rc.has_plurality,
                        "satisfies_rule": rc.satisfies_rule,
                    }
                    for rc in rule.candidates
                    if rc.candidate_id in cand_by_id
                ],
            }

    elif level == "state" and state_slug:
        st_obj = session.get(State, state_slug)
        if st_obj:
            state_meta = {"slug": st_obj.slug, "name": st_obj.name, "iso": st_obj.iso}
        lga_rows = list(
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race.id,
                    ResultRow.level == "lga",
                    ResultRow.state_slug == state_slug,
                )
            ).all()
        )
        lga_rows.sort(key=lambda r: r.unit_name)
        units_payload = [
            _serialize_unit_row(
                row,
                cand_by_id,
                declared_by_inec=race.declared_by_inec,
                slug=row.lga_slug,
            )
            for row in lga_rows
        ]

    elif level == "lga" and state_slug and lga_slug:
        st_obj = session.get(State, state_slug)
        lga_obj = session.exec(
            select(LGA).where(LGA.state_slug == state_slug, LGA.slug == lga_slug)
        ).first()
        if st_obj:
            state_meta = {"slug": st_obj.slug, "name": st_obj.name, "iso": st_obj.iso}
        if lga_obj:
            lga_meta = {"slug": lga_obj.slug, "name": lga_obj.name}
        wards_by_slug = {
            w.slug: w
            for w in session.exec(
                select(Ward).where(Ward.state_slug == state_slug, Ward.lga_slug == lga_slug)
            ).all()
        }
        ward_rows = list(
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race.id,
                    ResultRow.level == "ward",
                    ResultRow.state_slug == state_slug,
                    ResultRow.lga_slug == lga_slug,
                )
            ).all()
        )
        pu_rows = list(
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race.id,
                    ResultRow.level == "pu",
                    ResultRow.state_slug == state_slug,
                    ResultRow.lga_slug == lga_slug,
                )
            ).all()
        )
        pus_by_ward: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for pu_row in sorted(pu_rows, key=lambda r: r.pu_code or ""):
            if pu_row.ward_slug:
                pus_by_ward[pu_row.ward_slug].append(
                    _serialize_unit_row(
                        pu_row,
                        cand_by_id,
                        declared_by_inec=race.declared_by_inec,
                        slug=pu_row.pu_code,
                        inec_code=pu_row.pu_code,
                    )
                )
        for w_row in sorted(ward_rows, key=lambda r: r.ward_slug or ""):
            w_obj = wards_by_slug.get(w_row.ward_slug or "")
            w_dict = _serialize_unit_row(
                w_row,
                cand_by_id,
                declared_by_inec=race.declared_by_inec,
                slug=w_row.ward_slug,
                inec_code=w_obj.inec_code if w_obj else None,
            )
            w_dict["polling_units"] = pus_by_ward.get(w_row.ward_slug or "", [])
            units_payload.append(w_dict)

    elif level == "ward" and state_slug and lga_slug and ward_slug:
        st_obj = session.get(State, state_slug)
        lga_obj = session.exec(
            select(LGA).where(LGA.state_slug == state_slug, LGA.slug == lga_slug)
        ).first()
        w_obj = session.exec(
            select(Ward).where(
                Ward.state_slug == state_slug,
                Ward.lga_slug == lga_slug,
                Ward.slug == ward_slug,
            )
        ).first()
        if st_obj:
            state_meta = {"slug": st_obj.slug, "name": st_obj.name, "iso": st_obj.iso}
        if lga_obj:
            lga_meta = {"slug": lga_obj.slug, "name": lga_obj.name}
        if w_obj:
            ward_meta = {
                "slug": w_obj.slug,
                "name": w_obj.name,
                "inec_code": w_obj.inec_code,
            }
        elif summary_row:
            ward_meta = {
                "slug": ward_slug,
                "name": summary_row.unit_name,
                "inec_code": None,
            }
        pu_rows = list(
            session.exec(
                select(ResultRow).where(
                    ResultRow.race_id == race.id,
                    ResultRow.level == "pu",
                    ResultRow.state_slug == state_slug,
                    ResultRow.lga_slug == lga_slug,
                    ResultRow.ward_slug == ward_slug,
                )
            ).all()
        )
        for pu_row in sorted(pu_rows, key=lambda r: r.pu_code or ""):
            units_payload.append(
                _serialize_unit_row(
                    pu_row,
                    cand_by_id,
                    declared_by_inec=race.declared_by_inec,
                    slug=pu_row.pu_code,
                    inec_code=pu_row.pu_code,
                )
            )

    summary_payload = (
        _serialize_unit_row(summary_row, cand_by_id, declared_by_inec=race.declared_by_inec)
        if summary_row
        else {
            "registered_voters": 0,
            "accredited_voters": 0,
            "valid_votes": 0,
            "rejected_votes": 0,
            "total_votes_cast": 0,
            "units_reported": 0,
            "units_expected": 0,
            "reporting_pct": 0.0,
            "turnout_pct": 0.0,
            "status": "no_results",
            "call_status": "no_results",
            "margin_votes": 0,
            "margin_pct": 0.0,
        }
    )

    total_units = len(units_payload)
    paged_units = units_payload[offset : offset + limit]

    return {
        "race": {
            "id": race.id,
            "slug": race.slug,
            "office": race.office,
            "name": race.name,
            "scope": race.scope,
            "state_slug": race.state_slug,
            "district_slug": race.district_slug,
            "district_name": race.district_name,
            "constituency_id": race.constituency_id,
            "election_id": race.election_id,
            "election_slug": election.slug if election else None,
            "election_name": election.name if election else None,
            "cycle": election.cycle if election else None,
            "prior_election_slug": election.prior_election_slug if election else None,
            "baseline_label": baseline_label,
            "status": race.status,
            "declared_by_inec": race.declared_by_inec,
            "called_candidate_id": race.called_candidate_id,
            "units_reported": race.units_reported,
            "units_expected": race.units_expected,
            "reporting_pct": compute_reporting_pct(race.units_reported, race.units_expected),
            "last_updated": race.last_updated.isoformat(),
            "last_updated_wat": format_wat(race.last_updated),
            "last_updated_time_wat": format_wat_time(race.last_updated),
        },
        "level": level,
        "state": state_meta,
        "lga": lga_meta,
        "ward": ward_meta,
        "constituency": constituency_meta,
        "summary": summary_payload,
        "candidates": candidate_cards,
        "units": paged_units,
        "pagination": {
            "limit": limit,
            "offset": offset,
            "total": total_units,
            "has_more": (offset + len(paged_units)) < total_units,
        },
        "presidential_rule": presidential_rule_payload,
        "sources": _collect_sources(
            session,
            race.id or 0,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
        ),
    }


def build_polling_units_page(
    session: Session,
    *,
    race: Race,
    state_slug: str,
    lga_slug: str,
    ward_slug: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    candidates = list(
        session.exec(
            select(Candidate).where(Candidate.race_id == race.id).order_by(Candidate.sort_order)
        ).all()
    )
    cand_by_id = {str(c.id): c for c in candidates if c.id is not None}

    stmt = select(ResultRow).where(
        ResultRow.race_id == race.id,
        ResultRow.level == "pu",
        ResultRow.state_slug == state_slug,
        ResultRow.lga_slug == lga_slug,
    )
    if ward_slug:
        stmt = stmt.where(ResultRow.ward_slug == ward_slug)

    all_rows = list(session.exec(stmt.order_by(ResultRow.ward_slug, ResultRow.pu_code)).all())
    total = len(all_rows)
    page_rows = all_rows[offset : offset + limit]
    items = [
        _serialize_unit_row(
            row,
            cand_by_id,
            declared_by_inec=race.declared_by_inec,
            slug=row.pu_code,
        )
        for row in page_rows
    ]
    return {
        "race_id": race.id,
        "state_slug": state_slug,
        "lga_slug": lga_slug,
        "ward_slug": ward_slug,
        "items": items,
        "pagination": {
            "limit": limit,
            "offset": offset,
            "total": total,
            "has_more": (offset + len(items)) < total,
        },
    }


LAZY_DEMO_NOTICE = "Demo result generated for this unit"
_DEFAULT_PUS_DIR = BACKEND_DIR.parent / "frontend" / "public" / "geo" / "pus"


def normalise_pu_code(raw_code: str) -> str:
    """Convert dashed PU code slugs (e.g. '19-04-01-001') back to INEC slash format."""
    cleaned = raw_code.strip()
    if "/" not in cleaned and re.fullmatch(r"\d+(?:-\d+)+", cleaned):
        return cleaned.replace("-", "/")
    return cleaned


def _load_pu_from_directory(
    pus_dir: Path,
    state_slug: str,
    lga_slug: str,
    candidate_codes: set[str],
) -> dict[str, Any] | None:
    path = pus_dir / state_slug / f"{lga_slug}.json"
    if not path.is_file():
        return None
    try:
        with path.open("r", encoding="utf-8") as fh:
            payload = json.load(fh)
    except Exception:
        return None
    fields: list[str] = payload.get(
        "fields", ["code", "name", "ward_code", "lat", "lon", "tier", "src"]
    )

    def _idx(col_name: str, default: int) -> int:
        return fields.index(col_name) if col_name in fields else default

    code_idx = _idx("code", 0)
    name_idx = _idx("name", 1)
    ward_idx = _idx("ward_code", 2)
    lat_idx = _idx("lat", 3)
    lon_idx = _idx("lon", 4)
    tier_idx = (
        fields.index("tier")
        if "tier" in fields
        else (fields.index("loc") if "loc" in fields else 5)
    )
    src_idx = fields.index("src") if "src" in fields else 6

    for row in payload.get("rows", []):
        if not isinstance(row, list) or len(row) <= max(code_idx, name_idx, ward_idx):
            continue
        code = str(row[code_idx])
        if code in candidate_codes:
            lat_val = row[lat_idx] if len(row) > lat_idx else None
            lon_val = row[lon_idx] if len(row) > lon_idx else None
            tier_val = row[tier_idx] if len(row) > tier_idx else None
            src_val = row[src_idx] if len(row) > src_idx else None
            return {
                "code": code,
                "name": str(row[name_idx]),
                "ward_code": str(row[ward_idx]),
                "lat": float(lat_val) if isinstance(lat_val, int | float) else None,
                "lon": float(lon_val) if isinstance(lon_val, int | float) else None,
                "tier": str(tier_val) if tier_val is not None else None,
                "src": str(src_val) if src_val is not None else None,
            }
    return None


def _allocate_votes_deterministic(
    valid_v: int, weights: list[float], cand_ids: list[str]
) -> dict[str, int]:
    if valid_v <= 0 or not cand_ids:
        return {cid: 0 for cid in cand_ids}
    w_sum = sum(weights) or 1.0
    out: dict[str, int] = {}
    alloc = 0
    for idx, cid in enumerate(cand_ids):
        if idx == len(cand_ids) - 1:
            out[cid] = max(0, valid_v - alloc)
        else:
            val = int(round(valid_v * (weights[idx] / w_sum)))
            alloc += val
            out[cid] = val
    return out


NO_RESULT_SOURCE = "No results collated yet"


def _load_parent_rows(
    session: Session,
    race: Race,
    state_slug: str,
    lga_slug: str,
    ward_slug: str | None,
) -> dict[str, ResultRow | None]:
    """Ward, LGA, state and national rows that a unit's demo result is drawn from."""

    def _one(level: str, **filters: str | None) -> ResultRow | None:
        stmt = select(ResultRow).where(ResultRow.race_id == race.id, ResultRow.level == level)
        for field, value in filters.items():
            stmt = stmt.where(getattr(ResultRow, field) == value)
        return session.exec(stmt).first()

    return {
        "ward": (
            _one("ward", state_slug=state_slug, lga_slug=lga_slug, ward_slug=ward_slug)
            if ward_slug
            else None
        ),
        "lga": _one("lga", state_slug=state_slug, lga_slug=lga_slug),
        "state": _one("state", state_slug=state_slug),
        "national": _one("national"),
    }


def resolve_unit_result(
    race: Race,
    cand_by_id: dict[str, Candidate],
    *,
    state_slug: str,
    lga_slug: str,
    ward_slug: str | None,
    code: str,
    name: str,
    pu_row: ResultRow | None,
    pu_reg: int,
    parents: dict[str, ResultRow | None],
) -> tuple[dict[str, Any], bool]:
    """Single source of truth for a polling unit's result.

    Used by the PU page, the side panel and the LGA dot summary so they always agree.
    Returns (serialised unit, is_generated_demo).

    A unit truly has no result when its seeded row has nothing reported, or when it has
    no seeded row and its ward (or its LGA, if the ward is unknown) has nothing reported.
    Otherwise unseeded units get a deterministic demo tally, never marked verified.
    """
    if pu_row is not None:
        payload = _serialize_unit_row(
            pu_row,
            cand_by_id,
            declared_by_inec=race.declared_by_inec,
            slug=code,
            inec_code=code,
        )
        payload["has_result"] = pu_row.units_reported > 0
        return payload, False

    gate = parents.get("ward") if ward_slug else parents.get("lga")
    if gate is None or gate.units_reported <= 0:
        empty = ResultRow(
            race_id=race.id or 0,
            level="pu",
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            pu_code=code,
            unit_name=name,
            registered_voters=max(0, pu_reg),
            units_reported=0,
            units_expected=1,
            votes_json={},
            status="no_results",
            source_id="none",
            source_name=NO_RESULT_SOURCE,
            confidence=0.0,
            updated_at=race.last_updated,
        )
        payload = _serialize_unit_row(empty, cand_by_id, slug=code, inec_code=code)
        payload["has_result"] = False
        return payload, False

    parent_row: ResultRow | None = None
    for level in ("ward", "lga", "state", "national"):
        cand_row = parents.get(level)
        if cand_row is not None and cand_row.valid_votes > 0:
            parent_row = cand_row
            break

    seed_digest = hashlib.sha256(f"{race.id}:{race.slug}:{code}".encode()).digest()
    rng = random.Random(int.from_bytes(seed_digest[:8], "big"))
    reg = pu_reg if pu_reg > 0 else rng.randint(400, 950)
    cand_ids = [cid for cid in cand_by_id]

    if parent_row is not None and parent_row.registered_voters > 0:
        parent_turnout = min(0.65, max(0.18, parent_row.valid_votes / parent_row.registered_voters))
        pu_turnout = min(0.75, max(0.15, parent_turnout * rng.uniform(0.78, 1.22)))
        parent_votes = {str(k): int(v) for k, v in (parent_row.votes_json or {}).items()}
        weights = [
            max(0.01, (parent_votes.get(cid, 0) / max(1, parent_row.valid_votes)))
            * rng.uniform(0.72, 1.28)
            for cid in cand_ids
        ]
    else:
        pu_turnout = rng.uniform(0.24, 0.40)
        weights = [rng.uniform(0.5, 1.5) for _ in cand_ids]

    valid_v = max(15, int(round(reg * pu_turnout)))
    rejected_v = max(1, int(round(valid_v * rng.uniform(0.015, 0.04))))
    accredited_v = valid_v + rejected_v + rng.randint(2, 14)
    votes_map = _allocate_votes_deterministic(valid_v, weights, cand_ids)

    synthetic_row = ResultRow(
        race_id=race.id or 0,
        level="pu",
        state_slug=state_slug,
        lga_slug=lga_slug,
        ward_slug=ward_slug,
        pu_code=code,
        unit_name=name,
        registered_voters=reg,
        accredited_voters=accredited_v,
        valid_votes=valid_v,
        rejected_votes=rejected_v,
        units_reported=1,
        units_expected=1,
        votes_json=votes_map,
        status="unofficial",
        source_id="demo-generated",
        source_name=LAZY_DEMO_NOTICE,
        source_url=None,
        confidence=0.5,
        updated_at=race.last_updated,
    )
    payload = _serialize_unit_row(
        synthetic_row, cand_by_id, declared_by_inec=False, slug=code, inec_code=code
    )
    payload["status"] = "unofficial"  # generated demo results are never verified
    payload["has_result"] = True
    return payload, True


def _load_lga_directory(pus_dir: Path, state_slug: str, lga_slug: str) -> list[dict[str, str]]:
    path = pus_dir / state_slug / f"{lga_slug}.json"
    if not path.is_file():
        return []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    fields: list[str] = payload.get("fields", ["code", "name", "ward_code"])
    ci = fields.index("code") if "code" in fields else 0
    ni = fields.index("name") if "name" in fields else 1
    wi = fields.index("ward_code") if "ward_code" in fields else 2
    out = []
    for row in payload.get("rows", []):
        if isinstance(row, list) and len(row) > max(ci, ni, wi):
            out.append({"code": str(row[ci]), "name": str(row[ni]), "ward_code": str(row[wi])})
    return out


def build_polling_unit_summary(
    session: Session,
    *,
    race: Race,
    state_slug: str,
    lga_slug: str,
    pus_dir: Path | None = None,
) -> dict[str, Any]:
    """Compact result for every INEC unit in an LGA, computed exactly like the PU page."""
    candidates = list(
        session.exec(
            select(Candidate).where(Candidate.race_id == race.id).order_by(Candidate.sort_order)
        ).all()
    )
    cand_by_id = {str(c.id): c for c in candidates if c.id is not None}
    directory = _load_lga_directory(pus_dir or _DEFAULT_PUS_DIR, state_slug, lga_slug)

    wards = list(
        session.exec(select(Ward).where(Ward.state_slug == state_slug, Ward.lga_slug == lga_slug))
    )
    ward_slugs = {w.slug for w in wards}
    ward_by_suffix = {
        w.inec_code.rsplit("/", 1)[-1]: w.slug for w in wards if w.inec_code and "/" in w.inec_code
    }
    pu_objs = {
        p.code: p
        for p in session.exec(
            select(PollingUnit).where(
                PollingUnit.state_slug == state_slug, PollingUnit.lga_slug == lga_slug
            )
        )
    }
    level_rows = list(
        session.exec(
            select(ResultRow).where(
                ResultRow.race_id == race.id,
                ResultRow.state_slug == state_slug,
                ResultRow.lga_slug == lga_slug,
                col(ResultRow.level).in_(["pu", "ward", "lga"]),
            )
        )
    )
    pu_rows = {r.pu_code: r for r in level_rows if r.level == "pu" and r.pu_code}
    ward_rows = {r.ward_slug: r for r in level_rows if r.level == "ward" and r.ward_slug}
    lga_row = next((r for r in level_rows if r.level == "lga"), None)
    state_row = session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race.id,
            ResultRow.level == "state",
            ResultRow.state_slug == state_slug,
        )
    ).first()
    national_row = session.exec(
        select(ResultRow).where(ResultRow.race_id == race.id, ResultRow.level == "national")
    ).first()

    units: list[dict[str, Any]] = []
    seen: set[str] = set()
    entries = directory or [
        {"code": c, "name": p.name, "ward_code": ""} for c, p in pu_objs.items()
    ]
    for entry in entries:
        code = entry["code"]
        if code in seen:
            continue
        seen.add(code)
        pu_row = pu_rows.get(code)
        pu_obj = pu_objs.get(code)
        ward_slug = (pu_row.ward_slug if pu_row else None) or (
            pu_obj.ward_slug if pu_obj else None
        )
        if ward_slug not in ward_slugs:
            ward_slug = ward_by_suffix.get(entry.get("ward_code", "")) or ward_slug
        parents = {
            "ward": ward_rows.get(ward_slug) if ward_slug else None,
            "lga": lga_row,
            "state": state_row,
            "national": national_row,
        }
        name = pu_row.unit_name if pu_row else (pu_obj.name if pu_obj else entry["name"])
        payload, generated = resolve_unit_result(
            race,
            cand_by_id,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            code=code,
            name=name,
            pu_row=pu_row,
            pu_reg=pu_obj.registered_voters if pu_obj else 0,
            parents=parents,
        )
        valid = int(payload.get("valid_votes") or 0)
        by_party = payload.get("votes_by_party") or {}
        top = sorted(by_party.items(), key=lambda kv: -kv[1])[:3] if valid > 0 else []
        units.append(
            {
                "code": code,
                "ward_slug": ward_slug,
                "has_result": bool(payload.get("has_result")),
                "status": payload.get("status"),
                "call_status": payload.get("call_status"),
                "leader_party": payload.get("leader_party") if valid > 0 else None,
                "party_pcts": [
                    {"party": p, "votes": int(v), "pct": round(v / valid * 100.0, 2)}
                    for p, v in top
                ],
                "valid_votes": valid,
                "is_generated_demo": generated,
                "source_name": payload.get("source_name"),
            }
        )
    return {
        "race_id": race.id,
        "race_slug": race.slug,
        "state_slug": state_slug,
        "lga_slug": lga_slug,
        "count": len(units),
        "units": units,
    }


def get_or_generate_polling_unit_result(
    session: Session,
    *,
    race: Race,
    state_slug: str,
    lga_slug: str,
    pu_code: str,
    ward_slug: str | None = None,
    pus_dir: Path | None = None,
) -> dict[str, Any] | None:
    """Return a polling unit's seeded/verified result or a deterministic lazy demo result.

    Seeded/verified ResultRows are returned verbatim. Units without a ResultRow get a
    deterministic demo tally seeded from the PU code and the ward's demo profile, cached
    in Redis, clearly labelled with LAZY_DEMO_NOTICE, and NEVER marked verified.
    """
    raw_code = pu_code.strip()
    norm_code = normalise_pu_code(raw_code)
    code_candidates = list({raw_code, norm_code})

    election = session.get(Election, race.election_id)
    candidates = list(
        session.exec(
            select(Candidate).where(Candidate.race_id == race.id).order_by(Candidate.sort_order)
        ).all()
    )
    cand_by_id = {str(c.id): c for c in candidates if c.id is not None}

    pu_obj = session.exec(
        select(PollingUnit).where(
            PollingUnit.state_slug == state_slug,
            PollingUnit.lga_slug == lga_slug,
            col(PollingUnit.code).in_(code_candidates),
        )
    ).first()

    resolved_pus_dir = pus_dir or _DEFAULT_PUS_DIR
    dir_entry = _load_pu_from_directory(
        resolved_pus_dir, state_slug, lga_slug, set(code_candidates)
    )

    pu_row = session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race.id,
            ResultRow.level == "pu",
            ResultRow.state_slug == state_slug,
            ResultRow.lga_slug == lga_slug,
            col(ResultRow.pu_code).in_(code_candidates),
        )
    ).first()

    if pu_obj is None and dir_entry is None and pu_row is None:
        return None

    resolved_code = (
        pu_row.pu_code
        if pu_row and pu_row.pu_code
        else (pu_obj.code if pu_obj else (dir_entry["code"] if dir_entry else norm_code))
    )
    resolved_name = (
        pu_row.unit_name
        if pu_row
        else (pu_obj.name if pu_obj else (dir_entry["name"] if dir_entry else resolved_code))
    )

    # Resolve Ward metadata
    w_obj: Ward | None = None
    target_ward_slug = (
        (pu_row.ward_slug if pu_row else None)
        or (pu_obj.ward_slug if pu_obj else None)
        or ward_slug
    )
    if target_ward_slug:
        w_obj = session.exec(
            select(Ward).where(
                Ward.state_slug == state_slug,
                Ward.lga_slug == lga_slug,
                Ward.slug == target_ward_slug,
            )
        ).first()
    if w_obj is None and dir_entry and dir_entry.get("ward_code"):
        w_suffix = f"/{dir_entry['ward_code']}"
        w_obj = session.exec(
            select(Ward).where(
                Ward.state_slug == state_slug,
                Ward.lga_slug == lga_slug,
                col(Ward.inec_code).endswith(w_suffix),
            )
        ).first()
    if w_obj is not None:
        target_ward_slug = w_obj.slug

    st_obj = session.get(State, state_slug)
    lga_obj = session.exec(
        select(LGA).where(LGA.state_slug == state_slug, LGA.slug == lga_slug)
    ).first()

    state_meta = (
        {"slug": st_obj.slug, "name": st_obj.name, "iso": st_obj.iso}
        if st_obj
        else {"slug": state_slug, "name": state_slug, "iso": ""}
    )
    lga_meta = (
        {"slug": lga_obj.slug, "name": lga_obj.name}
        if lga_obj
        else {"slug": lga_slug, "name": lga_slug}
    )
    ward_meta = (
        {
            "slug": w_obj.slug,
            "name": w_obj.name,
            "inec_code": w_obj.inec_code,
        }
        if w_obj
        else {
            "slug": target_ward_slug or "",
            "name": target_ward_slug or "",
            "inec_code": None,
        }
    )

    parents = _load_parent_rows(session, race, state_slug, lga_slug, target_ward_slug)
    unit_payload, is_generated_demo = resolve_unit_result(
        race,
        cand_by_id,
        state_slug=state_slug,
        lga_slug=lga_slug,
        ward_slug=target_ward_slug,
        code=resolved_code,
        name=resolved_name,
        pu_row=pu_row,
        pu_reg=pu_obj.registered_voters if pu_obj else 0,
        parents=parents,
    )
    demo_notice = LAZY_DEMO_NOTICE if is_generated_demo else None

    unit_payload["is_generated_demo"] = is_generated_demo
    unit_payload["demo_notice"] = demo_notice

    pu_votes = unit_payload.get("votes_by_candidate", {})
    pu_valid = int(unit_payload.get("valid_votes", 0) or 0)
    leader_cid = unit_payload.get("leader_candidate_id")
    candidate_cards = []
    for c in candidates:
        cid = str(c.id)
        v = int(pu_votes.get(cid, 0) or 0)
        pct = round((v / pu_valid) * 100.0, 2) if pu_valid > 0 else 0.0
        party_meta = get_party_meta(c.party)
        candidate_cards.append(
            {
                "id": c.id,
                "name": c.name,
                "party": c.party,
                "party_name": party_meta.name,
                "party_color": party_meta.color,
                "party_tint": party_meta.tint,
                "initials": c.initials,
                "votes": v,
                "pct": pct,
                "previous_votes": 0,
                "previous_pct": 0.0,
                "change_vs_previous_pct": 0.0,
                "has_prior_baseline": False,
                "is_leader": leader_cid == c.id,
            }
        )
    candidate_cards.sort(key=lambda item: (-item["votes"], item["name"]))

    return {
        "race": {
            "id": race.id,
            "slug": race.slug,
            "office": race.office,
            "name": race.name,
            "scope": race.scope,
            "state_slug": race.state_slug,
            "district_slug": race.district_slug,
            "district_name": race.district_name,
            "constituency_id": race.constituency_id,
            "election_id": race.election_id,
            "election_slug": election.slug if election else None,
            "election_name": election.name if election else None,
            "cycle": election.cycle if election else None,
            "prior_election_slug": election.prior_election_slug if election else None,
            "baseline_label": None,
            "status": race.status,
            "declared_by_inec": race.declared_by_inec,
            "called_candidate_id": race.called_candidate_id,
            "units_reported": race.units_reported,
            "units_expected": race.units_expected,
            "reporting_pct": compute_reporting_pct(race.units_reported, race.units_expected),
            "last_updated": race.last_updated.isoformat(),
            "last_updated_wat": format_wat(race.last_updated),
            "last_updated_time_wat": format_wat_time(race.last_updated),
        },
        "state": state_meta,
        "lga": lga_meta,
        "ward": ward_meta,
        "polling_unit": unit_payload,
        "candidates": candidate_cards,
        "is_generated_demo": is_generated_demo,
        "demo_notice": demo_notice,
        "location": (
            {
                "lat": dir_entry["lat"],
                "lon": dir_entry["lon"],
                "tier": dir_entry["tier"],
                "src": dir_entry["src"],
            }
            if dir_entry
            else None
        ),
        "sources": _collect_sources(
            session,
            race.id or 0,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=target_ward_slug,
        ),
    }


OFFICE_DISPLAY_LABELS: dict[str, str] = {
    "presidential": "President",
    "governorship": "Governor",
    "senate": "Senate",
    "house_of_reps": "House of Representatives",
    "state_assembly": "State House of Assembly",
    "area_council": "FCT Area Council Chairmanship",
}


def _serialize_seat_tally(summary: Any) -> dict[str, Any]:
    parties_payload = []
    for entry in summary.parties:
        meta = get_party_meta(entry.party)
        parties_payload.append(
            {
                "party": entry.party,
                "party_name": meta.name,
                "party_color": meta.color,
                "party_tint": meta.tint,
                "text_color": meta.text_color,
                "won": entry.won,
                "leading": entry.leading,
                "total": entry.total,
            }
        )
    return {
        "total_seats": summary.total_seats,
        "majority_threshold": summary.majority_threshold,
        "won_total": summary.won_total,
        "leading_total": summary.leading_total,
        "uncalled_total": summary.uncalled_total,
        "majority_party": summary.majority_party,
        "parties": parties_payload,
    }


def _evaluate_race_outcome(
    race: Race,
    summary_row: ResultRow | None,
    cand_by_id: dict[str, Candidate],
) -> tuple[DistrictOutcome, dict[str, Any]]:
    votes = {str(k): int(v) for k, v in (summary_row.votes_json if summary_row else {}).items()}
    valid_votes = summary_row.valid_votes if summary_row else 0
    units_reported = summary_row.units_reported if summary_row else race.units_reported
    units_expected = summary_row.units_expected if summary_row else race.units_expected
    reporting_pct = compute_reporting_pct(units_reported, units_expected)
    leader = compute_leader_and_margin(
        votes,
        valid_votes=valid_votes,
        reporting_pct=reporting_pct,
        declared_by_inec=race.declared_by_inec,
    )
    leader_cand = cand_by_id.get(leader.leader_id) if leader.leader_id else None
    runner_cand = cand_by_id.get(leader.runner_up_id) if leader.runner_up_id else None
    leader_party = leader_cand.party if leader_cand else None
    runner_party = runner_cand.party if runner_cand else None
    party_meta = get_party_meta(leader_party) if leader_party else None
    outcome = DistrictOutcome(
        seat_key=race.district_slug or race.slug,
        leader_party=leader_party,
        call_status=leader.call_status,
        is_tie=leader.is_tie,
    )
    detail = {
        "race_id": race.id,
        "race_slug": race.slug,
        "leader_candidate_id": int(leader.leader_id) if leader.leader_id else None,
        "leader_name": leader_cand.name if leader_cand else None,
        "leader_party": leader_party,
        "leader_color": party_meta.color if party_meta else "#8C8C8C",
        "leader_tint": party_meta.tint if party_meta else "#E5E5E5",
        "leader_votes": leader.leader_votes,
        "leader_pct": leader.leader_pct,
        "runner_up_party": runner_party,
        "runner_up_pct": leader.runner_up_pct,
        "margin_votes": leader.margin_votes,
        "margin_pct": leader.margin_pct,
        "is_tie": leader.is_tie,
        "call_status": leader.call_status,
        "reporting_pct": reporting_pct,
        "units_reported": units_reported,
        "units_expected": units_expected,
        "valid_votes": valid_votes,
        "registered_voters": summary_row.registered_voters if summary_row else 0,
        "status": summary_row.status if summary_row else "no_results",
        "votes_by_party": {
            cand_by_id[cid].party: int(cnt) for cid, cnt in votes.items() if cid in cand_by_id
        },
        "updated_at": (summary_row.updated_at if summary_row else race.last_updated).isoformat(),
    }
    return outcome, detail


def build_chamber_payload(
    session: Session,
    *,
    election_slug: str | None = None,
    office: str = "house_of_reps",
    state_slug: str | None = None,
) -> dict[str, Any]:
    """Build national or state chamber overview (seat tally, boards, mapping notes)."""
    el_stmt = (
        select(Election).where(Election.slug == election_slug)
        if election_slug
        else select(Election).where(Election.is_off_cycle == False).order_by(Election.cycle.desc())  # noqa: E712
    )
    election = (
        session.exec(el_stmt).first()
        or session.exec(select(Election).order_by(Election.cycle.desc())).first()
    )
    if election is None:
        return {"error": "No election found"}

    counts_data = load_constituency_counts()
    counts_totals = counts_data.get("totals", {})
    counts_states = counts_data.get("states", {})
    states_list = list(session.exec(select(State).order_by(State.name)).all())
    states_map = {s.slug: s for s in states_list}
    all_elections_map = {e.id: e for e in session.exec(select(Election)).all() if e.id is not None}

    notes: list[str] = []
    if office == "state_assembly":
        notes.append(ASSEMBLY_COUNT_NOTE)
        if state_slug == "fct":
            notes.append(FCT_NO_ASSEMBLY_NOTE)
    if office in ("senate", "house_of_reps", "state_assembly", "area_council"):
        has_demo_mapping = (
            session.exec(
                select(Constituency.id).where(
                    Constituency.office == office,
                    Constituency.is_demo_mapping == True,  # noqa: E712
                )
            ).first()
            is not None
        )
        notes.append(DEMO_MAPPING_NOTE if has_demo_mapping else FEDERAL_MAPPING_NOTE)

    # 1. State-level chamber view (district map + constituency board + state seat tally)
    if state_slug:
        st_obj = states_map.get(state_slug)
        consts = list(
            session.exec(
                select(Constituency)
                .where(Constituency.office == office, Constituency.state_slug == state_slug)
                .order_by(Constituency.name)
            ).all()
        )
        const_ids = [c.id for c in consts if c.id is not None]
        members = (
            list(
                session.exec(
                    select(ConstituencyMember)
                    .where(
                        ConstituencyMember.office == office,
                        ConstituencyMember.state_slug == state_slug,
                    )
                    .order_by(ConstituencyMember.lga_slug, ConstituencyMember.ward_slug)
                ).all()
            )
            if const_ids
            else []
        )
        lga_names = {
            lga.slug: lga.name
            for lga in session.exec(select(LGA).where(LGA.state_slug == state_slug)).all()
        }
        ward_names = {
            (w.lga_slug, w.slug): w.name
            for w in session.exec(select(Ward).where(Ward.state_slug == state_slug)).all()
        }

        races = list(
            session.exec(
                select(Race).where(
                    Race.election_id == election.id,
                    Race.office == office,
                    Race.state_slug == state_slug,
                )
            ).all()
        )
        races_by_const = {r.constituency_id: r for r in races if r.constituency_id is not None}
        cands_list = list(
            session.exec(
                select(Candidate)
                .join(Race)
                .where(
                    Race.election_id == election.id,
                    Race.office == office,
                    Race.state_slug == state_slug,
                )
            ).all()
        )
        cands_by_race: dict[int, dict[str, Candidate]] = defaultdict(dict)
        for cand in cands_list:
            if cand.id is not None:
                cands_by_race[cand.race_id][str(cand.id)] = cand

        summary_rows = list(
            session.exec(
                select(ResultRow)
                .join(Race)
                .where(
                    Race.election_id == election.id,
                    Race.office == office,
                    Race.state_slug == state_slug,
                    ResultRow.level.in_(("constituency", "national")),  # type: ignore[attr-defined]
                )
            ).all()
        )
        row_by_race: dict[int, ResultRow] = {}
        for row in summary_rows:
            if row.race_id not in row_by_race or row.level == "constituency":
                row_by_race[row.race_id] = row

        members_by_const: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for m in members:
            members_by_const[m.constituency_id].append(
                {
                    "lga_slug": m.lga_slug,
                    "lga_name": lga_names.get(m.lga_slug, m.lga_slug),
                    "ward_slug": m.ward_slug,
                    "ward_name": ward_names.get((m.lga_slug, m.ward_slug)) if m.ward_slug else None,
                }
            )

        outcomes: list[DistrictOutcome] = []
        constituencies_payload: list[dict[str, Any]] = []
        lga_constituencies: dict[str, list[dict[str, Any]]] = defaultdict(list)

        for c in consts:
            c_id = c.id or 0
            r_obj = races_by_const.get(c_id)
            c_members = members_by_const.get(c_id, [])
            is_ward_split = any(m["ward_slug"] is not None for m in c_members)
            if r_obj:
                outcome, detail = _evaluate_race_outcome(
                    r_obj,
                    row_by_race.get(r_obj.id or 0),
                    cands_by_race.get(r_obj.id or 0, {}),
                )
                outcomes.append(outcome)
            else:
                detail = {
                    "race_id": None,
                    "race_slug": None,
                    "leader_candidate_id": None,
                    "leader_name": None,
                    "leader_party": None,
                    "leader_color": "#8C8C8C",
                    "leader_tint": "#E5E5E5",
                    "leader_votes": 0,
                    "leader_pct": 0.0,
                    "runner_up_party": None,
                    "runner_up_pct": 0.0,
                    "margin_votes": 0,
                    "margin_pct": 0.0,
                    "is_tie": False,
                    "call_status": "no_results",
                    "reporting_pct": 0.0,
                    "units_reported": 0,
                    "units_expected": c.units_expected,
                    "valid_votes": 0,
                    "registered_voters": c.registered_voters,
                    "status": "no_results",
                    "votes_by_party": {},
                    "updated_at": election.date,
                }

            lga_label_parts = []
            seen_lgas: set[str] = set()
            for m in c_members:
                if m["lga_slug"] not in seen_lgas:
                    seen_lgas.add(m["lga_slug"])
                    lga_label_parts.append(m["lga_name"])
            if is_ward_split:
                ward_count = sum(1 for m in c_members if m["ward_slug"] is not None)
                coverage_label = f"{', '.join(lga_label_parts)} ({ward_count} wards)"
            else:
                coverage_label = ", ".join(lga_label_parts)

            entry = {
                "id": c_id,
                "slug": c.slug,
                "name": c.name,
                "code": c.code,
                "office": c.office,
                "state_slug": c.state_slug,
                "is_demo_mapping": c.is_demo_mapping,
                "mapping_note": c.mapping_note or DEMO_MAPPING_NOTE,
                "is_ward_split": is_ward_split,
                "coverage_label": coverage_label,
                "members": c_members,
                "lga_slugs": sorted(seen_lgas),
                **detail,
            }
            constituencies_payload.append(entry)
            for l_slug in seen_lgas:
                lga_constituencies[l_slug].append(
                    {
                        "slug": c.slug,
                        "name": c.name,
                        "race_id": detail["race_id"],
                        "leader_party": detail["leader_party"],
                        "leader_color": detail["leader_color"],
                        "leader_tint": detail["leader_tint"],
                        "leader_pct": detail["leader_pct"],
                        "margin_pct": detail["margin_pct"],
                        "reporting_pct": detail["reporting_pct"],
                        "call_status": detail["call_status"],
                        "is_ward_split": is_ward_split,
                        "votes_by_party": detail["votes_by_party"],
                        "valid_votes": detail["valid_votes"],
                        "registered_voters": detail["registered_voters"],
                    }
                )

        seat_tally = compute_seat_tally(
            outcomes,
            total_seats=len(consts),
            include_majority=len(consts) > 0,
        )
        return {
            "election": {
                "id": election.id,
                "slug": election.slug,
                "name": election.name,
                "cycle": election.cycle,
                "date": election.date,
                "status": election.status,
                "is_demo": election.is_demo,
            },
            "office": office,
            "office_label": OFFICE_DISPLAY_LABELS.get(office, office),
            "level": "state",
            "state": {
                "slug": state_slug,
                "name": st_obj.name if st_obj else state_slug,
                "iso": st_obj.iso if st_obj else "",
            },
            "notes": notes,
            "seat_tally": _serialize_seat_tally(seat_tally),
            "constituencies": constituencies_payload,
            "lga_constituencies": dict(lga_constituencies),
            "last_updated_wat": format_wat(datetime.now(UTC)),
        }

    # 2. National chamber view
    if office == "governorship":
        # Combine 28 general 2027 governorship races + 8 off-cycle governorship races
        races = list(
            session.exec(
                select(Race)
                .join(Election)
                .where(Race.office == "governorship")
                .where(
                    (Race.election_id == election.id) | (Election.is_off_cycle == True)  # noqa: E712
                )
                .order_by(Election.cycle.desc(), Race.id)
            ).all()
        )
        # Keep most recent per state_slug
        race_by_state: dict[str, Race] = {}
        for r in races:
            if r.state_slug and r.state_slug not in race_by_state:
                race_by_state[r.state_slug] = r
        selected_races = list(race_by_state.values())
    else:
        selected_races = list(
            session.exec(
                select(Race).where(Race.election_id == election.id, Race.office == office)
            ).all()
        )

    race_ids = [r.id for r in selected_races if r.id is not None]
    cands_all = (
        list(
            session.exec(
                select(Candidate).where(Candidate.race_id.in_(race_ids))  # type: ignore[attr-defined]
            ).all()
        )
        if race_ids
        else []
    )
    cands_by_race_nat: dict[int, dict[str, Candidate]] = defaultdict(dict)
    for c in cands_all:
        if c.id is not None:
            cands_by_race_nat[c.race_id][str(c.id)] = c

    if office == "governorship":
        sum_rows_all = (
            list(
                session.exec(
                    select(ResultRow).where(
                        ResultRow.race_id.in_(race_ids),  # type: ignore[attr-defined]
                        ResultRow.level == "national",
                    )
                ).all()
            )
            if race_ids
            else []
        )
    else:
        sum_rows_all = list(
            session.exec(
                select(ResultRow)
                .join(Race)
                .where(
                    Race.election_id == election.id,
                    Race.office == office,
                    ResultRow.level == "national",
                )
            ).all()
        )
    sum_row_by_race = {r.race_id: r for r in sum_rows_all}

    all_outcomes: list[DistrictOutcome] = []
    outcomes_by_state: dict[str, list[tuple[DistrictOutcome, dict[str, Any], Race]]] = defaultdict(
        list
    )

    for r in selected_races:
        outcome, detail = _evaluate_race_outcome(
            r,
            sum_row_by_race.get(r.id or 0),
            cands_by_race_nat.get(r.id or 0, {}),
        )
        all_outcomes.append(outcome)
        if r.state_slug:
            outcomes_by_state[r.state_slug].append((outcome, detail, r))

    expected_total_map = {
        "senate": int(counts_totals.get("senate", 109)),
        "house_of_reps": int(counts_totals.get("house", 360)),
        "state_assembly": int(counts_totals.get("assembly_statutory", 991)),
        "governorship": 36,
        "area_council": 6,
    }
    include_majority = office in ("senate", "house_of_reps", "area_council")
    seat_tally = compute_seat_tally(
        all_outcomes,
        total_seats=expected_total_map.get(office, len(all_outcomes)),
        include_majority=include_majority,
    )

    state_rows_payload: list[dict[str, Any]] = []
    for st in states_list:
        st_entries = outcomes_by_state.get(st.slug, [])
        st_outcomes = [o for o, _, _ in st_entries]
        st_tally = compute_seat_tally(
            st_outcomes,
            total_seats=len(st_outcomes),
            include_majority=False,
        )
        total_valid = sum(d["valid_votes"] for _, d, _ in st_entries)
        total_rep = sum(d["units_reported"] for _, d, _ in st_entries)
        total_exp = sum(d["units_expected"] for _, d, _ in st_entries)
        rep_pct = compute_reporting_pct(total_rep, total_exp)

        votes_by_party: dict[str, int] = defaultdict(int)
        for _, d, _ in st_entries:
            for party, v in d["votes_by_party"].items():
                votes_by_party[party] += v

        top_party_entry = st_tally.parties[0] if st_tally.parties else None
        dom_party = top_party_entry.party if top_party_entry else None
        dom_meta = get_party_meta(dom_party) if dom_party else None
        dom_votes = votes_by_party.get(dom_party, 0) if dom_party else 0
        dom_pct = round((dom_votes / total_valid) * 100.0, 2) if total_valid > 0 else 0.0

        if office == "governorship" and st.slug == "fct":
            call_status = "no_results"
        elif office == "governorship" and st_entries:
            call_status = st_entries[0][1]["call_status"]
        elif not st_entries or total_rep == 0:
            call_status = "no_results"
        elif rep_pct < 15.0:
            call_status = "too_early_to_call"
        elif st_tally.uncalled_total == 0 and st_tally.won_total == len(st_entries):
            call_status = "called"
        else:
            call_status = "leading"

        first_race = st_entries[0][2] if st_entries else None
        race_election = all_elections_map.get(first_race.election_id) if first_race else None

        count_key = {
            "senate": "senate",
            "house_of_reps": "house",
            "state_assembly": "assembly",
        }.get(office)
        statutory_seats = (
            int(counts_states.get(st.slug, {}).get(count_key, 0))
            if count_key
            else (1 if st.slug != "fct" else 0)
        )

        state_rows_payload.append(
            {
                "slug": st.slug,
                "name": st.name,
                "iso": st.iso,
                "state_slug": st.slug,
                "registered_voters": st.registered_voters,
                "valid_votes": total_valid,
                "units_reported": total_rep,
                "units_expected": total_exp,
                "reporting_pct": rep_pct,
                "seats_total": statutory_seats if count_key else len(st_entries),
                "seats_won": st_tally.won_total,
                "seats_leading": st_tally.leading_total,
                "seats_by_party": [
                    {
                        "party": p.party,
                        "party_color": get_party_meta(p.party).color,
                        "party_tint": get_party_meta(p.party).tint,
                        "won": p.won,
                        "leading": p.leading,
                        "total": p.total,
                    }
                    for p in st_tally.parties
                ],
                "leader_party": dom_party,
                "leader_name": dom_party,
                "leader_color": dom_meta.color if dom_meta else "#8C8C8C",
                "leader_tint": dom_meta.tint if dom_meta else "#E5E5E5",
                "leader_pct": dom_pct,
                "runner_up_party": st_tally.parties[1].party if len(st_tally.parties) > 1 else None,
                "margin_pct": st_entries[0][1]["margin_pct"]
                if office == "governorship" and st_entries
                else 0.0,
                "call_status": call_status,
                "status": st_entries[0][1]["status"] if st_entries else "no_results",
                "votes_by_party": dict(votes_by_party),
                "is_off_cycle": bool(race_election.is_off_cycle) if race_election else False,
                "election_slug": race_election.slug if race_election else election.slug,
                "election_date": race_election.date if race_election else election.date,
                "election_cycle": race_election.cycle if race_election else election.cycle,
                "race_id": first_race.id if first_race else None,
                "no_assembly_note": office == "state_assembly" and st.slug == "fct",
            }
        )

    latest_dt = max(
        (r.last_updated for r in selected_races),
        default=datetime.now(UTC),
    )

    return {
        "election": {
            "id": election.id,
            "slug": election.slug,
            "name": election.name,
            "cycle": election.cycle,
            "date": election.date,
            "status": election.status,
            "is_demo": election.is_demo,
        },
        "office": office,
        "office_label": OFFICE_DISPLAY_LABELS.get(office, office),
        "level": "national",
        "counts_meta": {
            "senate": counts_totals.get("senate", 109),
            "house": counts_totals.get("house", 360),
            "assembly_statutory": counts_totals.get("assembly_statutory", 991),
            "assembly_contested_2023": counts_totals.get("assembly_contested_2023", 993),
            "assembly_court_added_unallocated": counts_totals.get(
                "assembly_court_added_unallocated", 2
            ),
        },
        "notes": notes,
        "seat_tally": _serialize_seat_tally(seat_tally),
        "states": state_rows_payload,
        "last_updated": latest_dt.isoformat(),
        "last_updated_wat": format_wat(latest_dt),
    }


def build_state_history_payload(
    session: Session,
    *,
    state_slug: str,
) -> dict[str, Any]:
    """Return historical results by election year (2015-2027) for a state."""
    st_obj = session.get(State, state_slug)
    if st_obj is None:
        return {"state": None, "presidential": [], "governorship": []}

    elections_by_id = {e.id: e for e in session.exec(select(Election)).all() if e.id is not None}
    elections_by_slug = {e.slug: e for e in elections_by_id.values()}

    def _collect_office_history(target_office: str) -> list[dict[str, Any]]:
        stmt = (
            select(Race, ResultRow)
            .join(ResultRow, ResultRow.race_id == Race.id)
            .join(Election, Election.id == Race.election_id)
            .where(
                Race.office == target_office,
                ResultRow.level == "state",
                ResultRow.state_slug == state_slug,
            )
            .order_by(Election.cycle.desc(), Election.date.desc())
        )
        pairs = list(session.exec(stmt).all())
        if not pairs:
            return []

        race_ids = [r.id for r, _ in pairs if r.id is not None]
        cands_all = (
            list(
                session.exec(
                    select(Candidate).where(Candidate.race_id.in_(race_ids))  # type: ignore[attr-defined]
                ).all()
            )
            if race_ids
            else []
        )
        cands_by_race: dict[int, dict[str, Candidate]] = defaultdict(dict)
        for c in cands_all:
            if c.id is not None:
                cands_by_race[c.race_id][str(c.id)] = c

        # Index party shares by election_slug so we can compute exact swing vs prior_election_slug
        shares_by_el_slug: dict[str, dict[str, float]] = {}
        for r, row in pairs:
            el = elections_by_id.get(r.election_id)
            if not el or row.valid_votes <= 0:
                continue
            cmap = cands_by_race.get(r.id or 0, {})
            p_shares: dict[str, float] = {}
            for cid_str, v_val in (row.votes_json or {}).items():
                cand = cmap.get(str(cid_str))
                if cand:
                    p_shares[cand.party] = round((int(v_val) / row.valid_votes) * 100.0, 2)
            shares_by_el_slug[el.slug] = p_shares

        items: list[dict[str, Any]] = []
        for r, row in pairs:
            el = elections_by_id.get(r.election_id)
            if el is None:
                continue
            cmap = cands_by_race.get(r.id or 0, {})
            _, detail = _evaluate_race_outcome(r, row, cmap)
            winner_party = detail["leader_party"]
            prior_el = (
                elections_by_slug.get(el.prior_election_slug) if el.prior_election_slug else None
            )
            swing_pct: float | None = None
            if winner_party and prior_el and prior_el.slug in shares_by_el_slug:
                prior_share = shares_by_el_slug[prior_el.slug].get(winner_party)
                if prior_share is not None and detail["valid_votes"] > 0:
                    swing_pct = round(detail["leader_pct"] - prior_share, 2)

            items.append(
                {
                    "election_id": el.id,
                    "election_slug": el.slug,
                    "election_name": el.name,
                    "cycle": el.cycle,
                    "date": el.date,
                    "is_off_cycle": el.is_off_cycle,
                    "is_demo": el.is_demo,
                    "status": el.status,
                    "race_id": r.id,
                    "office": target_office,
                    "winner_party": winner_party,
                    "winner_name": detail["leader_name"],
                    "winner_color": detail["leader_color"],
                    "winner_tint": detail["leader_tint"],
                    "winner_pct": detail["leader_pct"],
                    "winner_votes": detail["leader_votes"],
                    "runner_up_party": detail["runner_up_party"],
                    "runner_up_pct": detail["runner_up_pct"],
                    "margin_pct": detail["margin_pct"],
                    "margin_votes": detail["margin_votes"],
                    "prior_cycle": prior_el.cycle if prior_el else None,
                    "swing_vs_prior_pct": swing_pct,
                    "reporting_pct": detail["reporting_pct"],
                    "valid_votes": detail["valid_votes"],
                    "call_status": detail["call_status"],
                }
            )
        return items

    return {
        "state": {"slug": st_obj.slug, "name": st_obj.name, "iso": st_obj.iso},
        "presidential": _collect_office_history("presidential"),
        "governorship": _collect_office_history("governorship"),
    }
