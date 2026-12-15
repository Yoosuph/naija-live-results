"""Live demo for rehearsals: simulated agents move through the day one report at a time.

Each call advances a few random demo agents by one step (check-in, opening, accreditation,
close, then a result for every race on their ballot), now and then raising an incident or
spending the day away from its unit. Reports go through `submit_report`, so every check runs.

Only for a day in rehearsal, and only for demo agents: full name starts "TEST " and phone
starts +234700000. An agent someone is logged in as (device bound), a reserve or an
inactive agent is never used. Votes lean to PDP, with a couple of LGAs close or APC-held.
"""

from __future__ import annotations

import hashlib
import math
import random
import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

from sqlmodel import Session, col, select

from app.models import Agent, Candidate, ElectionDay, PollingUnit, Race, Report
from app.situation.ballot import races_for_unit
from app.situation.checks import PRECISE_LOCATION_TIERS
from app.situation.report_schemas import ReportIn
from app.situation.reports import ReportError, submit_report

DEMO_NAME_PREFIX = "TEST "
DEMO_PHONE_PREFIX = "+234700000"
STEPS = ("checkin", "opening", "accreditation", "close", "result")
INCIDENT_CHANCE = 0.04
AWAY_CHANCE = 0.06
OUR_PARTY = "PDP"
RIVAL = "APC"

INCIDENTS = (
    ("vote_buying", "medium", "Party agents seen sharing money near the queue"),
    ("bvas_failure", "high", "BVAS stopped reading fingerprints"),
    ("intimidation", "high", "Thugs harassing voters at the unit"),
    ("materials_late", "low", "Materials arrived late"),
    ("violence", "critical", "Fight broke out; ballot box at risk"),
    ("names_missing", "low", "Several voters cannot find their names"),
)


class DemoError(Exception):
    """The demo cannot run now (the day is not in rehearsal)."""


def is_demo_agent(agent: Agent) -> bool:
    return agent.full_name.startswith(DEMO_NAME_PREFIX) and agent.phone.startswith(
        DEMO_PHONE_PREFIX
    )


def lga_lean(slug: str) -> float:
    """A fixed lean per LGA between -0.12 and +0.14 around PDP's base share."""
    h = int(hashlib.sha256(slug.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return -0.12 + 0.26 * h


def _hhmm(rng: random.Random, start_min: int, end_min: int) -> str:
    m = rng.randint(start_min, end_min)
    return f"{m // 60:02d}:{m % 60:02d}"


def _votes(rng: random.Random, parties: list[str], valid: int, lean: float) -> dict[str, int]:
    pdp = min(0.8, max(0.15, 0.5 + lean + rng.uniform(-0.07, 0.07)))
    apc = min(0.8, max(0.05, 0.8 - pdp + rng.uniform(-0.05, 0.05)))
    if pdp + apc > 0.97:
        apc = 0.97 - pdp
    shares: dict[str, float] = {}
    others = [p for p in parties if p not in (OUR_PARTY, RIVAL)]
    rest = 1.0
    if OUR_PARTY in parties:
        shares[OUR_PARTY] = pdp
        rest -= pdp
    if RIVAL in parties:
        shares[RIVAL] = apc
        rest -= apc
    weights = [rng.random() ** 2 + 0.01 for _ in others]
    total_w = sum(weights) or 1.0
    for party, w in zip(others, weights, strict=True):
        shares[party] = rest * w / total_w
    if not others and shares:  # only PDP/APC on the ballot: hand the rest to the leader
        top = max(shares, key=lambda p: shares[p])
        shares[top] += rest
    votes = {p: int(valid * shares.get(p, 0.0)) for p in parties}
    leader = max(votes, key=lambda p: votes[p])
    votes[leader] += valid - sum(votes.values())
    return votes


def _figures(unit_code: str, rng: random.Random, parties: list[str], lean: float) -> dict:
    unit_rng = random.Random(unit_code)  # same register and turnout for every race at a unit
    registered = unit_rng.randint(400, 1500)
    accredited = int(registered * unit_rng.uniform(0.35, 0.6))
    rejected = rng.randint(1, max(1, accredited // 40))
    valid = accredited - rejected
    return {
        "registered": registered,
        "accredited": accredited,
        "rejected": rejected,
        "total_valid": valid,
        "total_used": accredited,
        "votes": _votes(rng, parties, valid, lean),
        "announced": True,
        "posted_ec60e": rng.random() > 0.05,
        "agent_signed": True,
        "irev_upload_witnessed": rng.random() > 0.3,
    }


def stays_away(agent: Agent, unit: PollingUnit | None) -> bool:
    """A few demo agents spend the whole day away from their unit (a fixed choice per agent),
    so the room's "agents away" view has something to show."""
    return (
        unit is not None
        and unit.location_tier in PRECISE_LOCATION_TIERS
        and random.Random(f"away-{agent.id}").random() < AWAY_CHANCE
    )


def _position(
    rng: random.Random, agent: Agent, unit: PollingUnit | None
) -> tuple[float | None, float | None, float | None]:
    if unit is None or unit.lat is None or unit.lon is None:
        return None, None, None
    jitter_lat, jitter_lon = rng.uniform(-0.0006, 0.0006), rng.uniform(-0.0006, 0.0006)
    if stays_away(agent, unit):
        spot = random.Random(f"spot-{agent.id}")  # the same wrong place all day
        dist = spot.uniform(2000, 6000)
        bearing = spot.uniform(0, 2 * math.pi)
        dlat = dist * math.cos(bearing) / 111_320
        dlon = dist * math.sin(bearing) / (111_320 * math.cos(math.radians(unit.lat)))
        return unit.lat + dlat + jitter_lat, unit.lon + dlon + jitter_lon, rng.uniform(10, 40)
    return unit.lat + jitter_lat, unit.lon + jitter_lon, rng.uniform(5, 30)


def demo_step(
    session: Session,
    day: ElectionDay,
    *,
    rng: random.Random,
    count: int,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Advance up to `count` demo agents by one step. Returns {"sent", "remaining"}."""
    if day.status != "rehearsal":
        raise DemoError("The live demo only runs while the election day is in rehearsal")
    now = now or datetime.now(UTC)

    agents = [
        a
        for a in session.exec(
            select(Agent).where(
                Agent.role == "pu",
                Agent.is_active == True,  # noqa: E712
                Agent.is_reserve == False,  # noqa: E712
                col(Agent.device_id).is_(None),
                col(Agent.full_name).startswith(DEMO_NAME_PREFIX),
                col(Agent.phone).startswith(DEMO_PHONE_PREFIX),
            )
        ).all()
        if is_demo_agent(a)
    ]
    if not agents:
        return {"sent": 0, "remaining": 0}

    done: dict[int, set[str]] = defaultdict(set)
    results: dict[int, set[int]] = defaultdict(set)
    ids = [a.id for a in agents]
    for agent_id, kind, race_id in session.exec(
        select(Report.agent_id, Report.report_type, Report.race_id).where(
            Report.election_day_id == day.id, col(Report.agent_id).in_(ids)
        )
    ).all():
        done[agent_id].add(kind)
        if kind == "result" and race_id is not None:
            results[agent_id].add(race_id)

    ballots: dict[tuple[str, str | None], list[Race]] = {}

    def ballot(agent: Agent) -> list[Race]:
        key = (agent.lga_slug, agent.ward_slug)
        if key not in ballots:
            ballots[key] = races_for_unit(
                session, day=day, lga_slug=agent.lga_slug, ward_slug=agent.ward_slug
            )
        return ballots[key]

    def next_step(agent: Agent) -> tuple[str, Race | None] | None:
        assert agent.id is not None
        for step in STEPS:
            if step == "result":
                missing = [r for r in ballot(agent) if r.id not in results[agent.id]]
                if missing:
                    return "result", missing[0]
            elif step not in done[agent.id]:
                return step, None
        return None

    pending = [a for a in agents if next_step(a) is not None]
    rng.shuffle(pending)
    picked = pending[:count]
    units = {
        u.code: u
        for u in session.exec(
            select(PollingUnit).where(
                col(PollingUnit.code).in_([a.assignment_code for a in picked])
            )
        ).all()
    }
    parties_by_race: dict[int, list[str]] = {}

    sent = 0
    for agent in picked:
        assert agent.id is not None
        step = next_step(agent)
        if step is None:
            continue
        kind, race = step
        unit = units.get(agent.assignment_code)
        payload: dict[str, Any]
        if kind != "checkin" and rng.random() < INCIDENT_CHANCE:
            category, severity, text = rng.choice(INCIDENTS)
            kind, race = "incident", None
            payload = {
                "category": category,
                "severity": severity,
                "description": text,
                "ongoing": rng.random() < 0.5,
            }
        elif kind == "checkin":
            payload = {}
        elif kind == "opening":
            payload = {
                "officials_arrived_at": _hhmm(rng, 7 * 60 + 20, 8 * 60 + 30),
                "bvas_present": True,
                "bvas_working": rng.random() > 0.05,
                "accreditation_started_at": _hhmm(rng, 8 * 60 + 30, 9 * 60 + 30),
                "security_present": rng.random() > 0.1,
                "ec8a_forms_present": True,
            }
        elif kind == "accreditation":
            payload = {
                "accredited_so_far": rng.randint(60, 400),
                "queue": rng.choice(["none", "short", "long"]),
            }
        elif kind == "close":
            payload = {
                "voting_ended_at": _hhmm(rng, 14 * 60 + 30, 15 * 60 + 30),
                "queue_at_close": rng.randint(0, 40),
            }
        else:
            assert race is not None and race.id is not None
            if race.id not in parties_by_race:
                parties_by_race[race.id] = list(
                    session.exec(
                        select(Candidate.party)
                        .where(Candidate.race_id == race.id)
                        .order_by(col(Candidate.sort_order))
                    ).all()
                )
            payload = _figures(
                agent.assignment_code, rng, parties_by_race[race.id], lga_lean(agent.lga_slug)
            )

        lat, lon, accuracy = _position(rng, agent, unit)
        body = ReportIn(
            uuid=uuid.uuid4(),
            type=kind,
            race_id=race.id if race is not None else None,
            device_time=now,
            lat=lat,
            lon=lon,
            accuracy_m=accuracy,
            payload=payload,
            election_day=day.slug,
            rehearsal=True,
        )
        try:
            submit_report(session, agent=agent, body=body, now=now)
        except ReportError:
            session.rollback()
            continue
        sent += 1
        if kind == "result" and race is not None and race.id is not None:
            results[agent.id].add(race.id)
        else:
            done[agent.id].add(kind)

    remaining = sum(1 for a in agents if next_step(a) is not None)
    return {"sent": sent, "remaining": remaining}
