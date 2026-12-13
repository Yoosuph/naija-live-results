"""Election days and the races on each unit's ballot."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from sqlmodel import Session, col, select

from app.models import Candidate, ConstituencyMember, Election, ElectionDay, Race

OFFICE_SCOPE: dict[str, str] = {
    "presidential": "national",
    "governorship": "state",
    "senate": "senatorial_district",
    "house_of_reps": "federal_constituency",
    "state_assembly": "state_constituency",
}
OFFICE_ORDER: list[str] = [
    "presidential",
    "senate",
    "house_of_reps",
    "governorship",
    "state_assembly",
]
CONSTITUENCY_OFFICES = frozenset({"senate", "house_of_reps", "state_assembly"})
OPEN_STATUSES = ("rehearsal", "live")


def open_day(session: Session) -> ElectionDay | None:
    """The election day currently accepting reports (rehearsal or live), if any."""
    return session.exec(
        select(ElectionDay).where(col(ElectionDay.status).in_(OPEN_STATUSES))
    ).first()


def constituencies_covering(
    members: Iterable[ConstituencyMember], *, lga_slug: str, ward_slug: str | None
) -> set[int]:
    """Constituencies whose membership includes the given LGA (and ward, if given)."""
    return {
        m.constituency_id
        for m in members
        if m.lga_slug == lga_slug
        and (m.ward_slug is None or ward_slug is None or m.ward_slug == ward_slug)
    }


def race_covers(race: Race, covering: set[int]) -> bool:
    """A state-wide race covers every unit; a constituency race covers its members."""
    return race.scope in ("national", "state") or race.constituency_id in covering


def races_for_unit(
    session: Session, *, day: ElectionDay, lga_slug: str, ward_slug: str | None
) -> list[Race]:
    """Races voted on `day` that cover the given LGA (and ward, if given)."""
    races = session.exec(
        select(Race)
        .join(Election, col(Race.election_id) == col(Election.id))
        .where(Election.election_day_id == day.id)
    ).all()

    members = session.exec(
        select(ConstituencyMember).where(ConstituencyMember.lga_slug == lga_slug)
    ).all()
    covering = constituencies_covering(members, lga_slug=lga_slug, ward_slug=ward_slug)
    selected = [r for r in races if race_covers(r, covering)]
    order = {office: i for i, office in enumerate(OFFICE_ORDER)}
    return sorted(selected, key=lambda r: (order.get(r.office, len(order)), r.name))


def race_payload(session: Session, race: Race) -> dict[str, Any]:
    candidates = session.exec(
        select(Candidate).where(Candidate.race_id == race.id).order_by(col(Candidate.sort_order))
    ).all()
    return {
        "id": race.id,
        "office": race.office,
        "name": race.name,
        "candidates": [{"id": c.id, "party": c.party, "name": c.name} for c in candidates],
    }


def day_payload(session: Session, day: ElectionDay) -> dict[str, Any]:
    races = session.exec(
        select(Race)
        .join(Election, col(Race.election_id) == col(Election.id))
        .where(Election.election_day_id == day.id)
    ).all()
    order = {office: i for i, office in enumerate(OFFICE_ORDER)}
    races = sorted(races, key=lambda r: (order.get(r.office, len(order)), r.name))
    return {
        "slug": day.slug,
        "name": day.name,
        "date": day.date,
        "status": day.status,
        "races": [race_payload(session, r) for r in races],
    }
