"""Agents whose latest position is far from the polling unit they report for.

Only units with an exact location (verified or corrected) can be judged; elsewhere we
only know roughly where the unit is. An agent drops off the list as soon as a later
report comes from near the unit. Desk only: this names agents.
"""

from __future__ import annotations

from typing import Any

from sqlmodel import Session, col, select

from app.models import Agent, PollingUnit, Report
from app.situation.checks import PRECISE_LOCATION_TIERS, haversine_m


def agents_away(
    session: Session, reports: list[Report], *, far_metres: float, live: bool
) -> list[dict[str, Any]]:
    latest: dict[int, Report] = {}
    for r in reports:
        if r.lat is None or r.lon is None or (live and r.is_rehearsal):
            continue
        current = latest.get(r.agent_id)
        if current is None or (r.server_time, r.id or 0) >= (current.server_time, current.id or 0):
            latest[r.agent_id] = r
    if not latest:
        return []

    codes = {r.unit_code for r in latest.values()}
    units = {
        u.code: u
        for u in session.exec(select(PollingUnit).where(col(PollingUnit.code).in_(codes))).all()
    }
    agents = {
        a.id: a for a in session.exec(select(Agent).where(col(Agent.id).in_(list(latest)))).all()
    }

    rows: list[dict[str, Any]] = []
    for agent_id, r in latest.items():
        unit = units.get(r.unit_code)
        agent = agents.get(agent_id)
        if (
            unit is None
            or agent is None
            or unit.location_tier not in PRECISE_LOCATION_TIERS
            or unit.lat is None
            or unit.lon is None
        ):
            continue
        assert r.lat is not None and r.lon is not None
        distance = haversine_m(r.lat, r.lon, unit.lat, unit.lon)
        if distance <= far_metres:
            continue
        rows.append(
            {
                "agent_id": agent_id,
                "name": agent.full_name,
                "role": agent.role,
                "unit_code": unit.code,
                "unit_name": unit.name,
                "lga_slug": agent.lga_slug,
                "unit_lat": unit.lat,
                "unit_lon": unit.lon,
                "lat": r.lat,
                "lon": r.lon,
                "accuracy_m": r.accuracy_m,
                "distance_m": round(distance),
                "report_type": r.report_type,
                "server_time": r.server_time,
            }
        )
    rows.sort(key=lambda row: -row["distance_m"])
    return rows
