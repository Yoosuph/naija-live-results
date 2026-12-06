from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlmodel import Session, select

from app.models import (
    LGA,
    Candidate,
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
        win = select_winning_observation(obs_list)
        if win is not None:
            winning_votes[cand_key] = win.votes
            winners.append(win)

    if not winners:
        return

    primary = max(
        winners,
        key=lambda o: (
            2
            if o.status == "verified" and o.source_kind == "official"
            else 1
            if o.status == "verified"
            else 0,
            o.confidence,
        ),
    )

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

    if conflicts:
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
        race = session.exec(select(Race).where(Race.slug == raw)).first()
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
    stmt = select(DataPoint).where(
        DataPoint.race_id == race_id,
        DataPoint.status != "quarantined",
    )
    if state_slug:
        stmt = stmt.where(DataPoint.state_slug == state_slug)
    if lga_slug:
        stmt = stmt.where(DataPoint.lga_slug == lga_slug)
    if ward_slug:
        stmt = stmt.where(DataPoint.ward_slug == ward_slug)
    dps = session.exec(stmt).all()
    by_source: dict[str, dict[str, Any]] = {}
    for dp in dps:
        entry = by_source.setdefault(
            dp.source_id,
            {
                "source_id": dp.source_id,
                "source_kind": dp.source_kind,
                "source_name": dp.source_name,
                "source_url": dp.source_url,
                "total_datapoints": 0,
                "verified_count": 0,
                "unofficial_count": 0,
                "conflict_count": 0,
                "rejected_count": 0,
                "last_fetched_at": dp.fetched_at,
            },
        )
        entry["total_datapoints"] += 1
        key = f"{dp.status}_count"
        if key in entry:
            entry[key] += 1
        if dp.fetched_at > entry["last_fetched_at"]:
            entry["last_fetched_at"] = dp.fetched_at

    result = []
    for entry in by_source.values():
        last_dt = entry.pop("last_fetched_at")
        entry["last_fetched_at"] = last_dt.isoformat()
        entry["last_fetched_at_wat"] = format_wat(last_dt)
        result.append(entry)
    return sorted(result, key=lambda x: (-x["verified_count"], -x["total_datapoints"]))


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

    candidate_cards = []
    for c in candidates:
        cid = str(c.id)
        votes = summary_votes.get(cid, 0)
        pct = round((votes / summary_valid) * 100.0, 2) if summary_valid > 0 else 0.0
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
                "votes": votes,
                "pct": pct,
                "previous_votes": c.previous_votes,
                "previous_pct": c.previous_pct,
                "change_vs_previous_pct": round(pct - c.previous_pct, 2),
                "is_leader": summary_leader.leader_id == cid,
            }
        )
    candidate_cards.sort(key=lambda item: (-item["votes"], item["name"]))

    units_payload: list[dict[str, Any]] = []
    presidential_rule_payload: dict[str, Any] | None = None
    state_meta: dict[str, str] | None = None
    lga_meta: dict[str, str] | None = None
    ward_meta: dict[str, str | None] | None = None

    if level == "national":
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
            "election_id": race.election_id,
            "election_slug": election.slug if election else None,
            "election_name": election.name if election else None,
            "cycle": election.cycle if election else None,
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

    all_rows = list(
        session.exec(stmt.order_by(ResultRow.ward_slug, ResultRow.pu_code)).all()
    )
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
