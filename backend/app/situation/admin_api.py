"""Situation-room admin API: election days and ballots (agents are added in admin_agents)."""

from __future__ import annotations

import random
import re
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, StringConstraints, field_validator
from sqlalchemy import func
from sqlmodel import Session, select

from app.auth import require_role
from app.cache import ADMIN_CACHE_CONTROL
from app.db import get_session
from app.models import AdminUser, Candidate, Constituency, Election, ElectionDay, Race, Report
from app.situation import admin_agents, audit
from app.situation.ballot import (
    CONSTITUENCY_OFFICES,
    OFFICE_SCOPE,
    OPEN_STATUSES,
    day_payload,
    open_day,
    race_payload,
)
from app.situation.codes import STATE_SLUG
from app.situation.demo import DemoError, demo_step
from app.situation.evidence import EvidenceStore, get_evidence_store, wipe_rehearsal


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = ADMIN_CACHE_CONTROL


router = APIRouter(prefix="/api/admin", tags=["situation-admin"], dependencies=[Depends(_no_store)])

SessionDep = Annotated[Session, Depends(get_session)]
AdminDep = Annotated[AdminUser, Depends(require_role("admin"))]
DeskDep = Annotated[AdminUser, Depends(require_role("desk"))]

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "setup": {"rehearsal", "live"},
    "rehearsal": {"setup", "live"},
    "live": {"closed"},
    "closed": set(),
}
HTTP_422 = 422  # literal: the Starlette constant name changed between versions
_PARTY_RE = re.compile(r"^[A-Z]{1,6}$")


class DayIn(BaseModel):
    slug: Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{1,62}$")]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    date: Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")]


class DayStatusIn(BaseModel):
    status: Literal["setup", "rehearsal", "live", "closed"]


class CandidateIn(BaseModel):
    party: str
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]

    @field_validator("party")
    @classmethod
    def _party(cls, value: str) -> str:
        code = value.strip().upper()
        if not _PARTY_RE.match(code):
            raise ValueError("Party code must be 1-6 letters")
        return code


class RaceIn(BaseModel):
    office: Literal["presidential", "governorship", "senate", "house_of_reps", "state_assembly"]
    constituency_slug: str | None = None
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    candidates: list[CandidateIn] = Field(min_length=1, max_length=40)

    @field_validator("candidates")
    @classmethod
    def _unique_parties(cls, value: list[CandidateIn]) -> list[CandidateIn]:
        parties = [c.party for c in value]
        if len(set(parties)) != len(parties):
            raise ValueError("Each party may appear only once in a race")
        return value


def _get_day(session: Session, slug: str) -> ElectionDay:
    day = session.exec(select(ElectionDay).where(ElectionDay.slug == slug)).first()
    if day is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Election day not found")
    return day


def _initials(name: str) -> str:
    return "".join(word[0] for word in name.split()[:2]).upper() or "?"


@router.post("/election-days", status_code=status.HTTP_201_CREATED)
def create_election_day(body: DayIn, session: SessionDep, user: AdminDep) -> dict[str, Any]:
    if session.exec(select(ElectionDay).where(ElectionDay.slug == body.slug)).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Slug already used")
    day = ElectionDay(slug=body.slug, name=body.name, date=body.date)
    session.add(day)
    audit.record(
        session,
        action="situation.day_create",
        actor=user.username,
        actor_role=user.role,
        details=f"Created election day {body.slug}",
    )
    session.commit()
    session.refresh(day)
    return day_payload(session, day)


@router.get("/election-days")
def list_election_days(session: SessionDep, _user: DeskDep) -> list[dict[str, Any]]:
    days = session.exec(select(ElectionDay).order_by(ElectionDay.date, ElectionDay.slug)).all()
    return [day_payload(session, d) for d in days]


@router.patch("/election-days/{slug}")
def set_election_day_status(
    slug: str, body: DayStatusIn, session: SessionDep, user: AdminDep
) -> dict[str, Any]:
    day = _get_day(session, slug)
    target = body.status
    if target not in ALLOWED_TRANSITIONS[day.status]:
        raise HTTPException(
            status_code=HTTP_422,
            detail=f"Cannot move from {day.status} to {target}",
        )
    if target in OPEN_STATUSES:
        other = open_day(session)
        if other is not None and other.id != day.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Another election day is already open",
            )
    if target == "live":
        rehearsal_reports = session.exec(
            select(func.count())
            .select_from(Report)
            .where(Report.election_day_id == day.id, Report.is_rehearsal == True)  # noqa: E712
        ).one()
        if rehearsal_reports:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail="Wipe rehearsal data first"
            )
    previous = day.status
    day.status = target
    session.add(day)
    audit.record(
        session,
        action="situation.day_status",
        actor=user.username,
        actor_role=user.role,
        details=f"Election day {slug}: {previous} -> {target}",
    )
    session.commit()
    session.refresh(day)
    return day_payload(session, day)


@router.post("/election-days/{slug}/races", status_code=status.HTTP_201_CREATED)
def add_race(slug: str, body: RaceIn, session: SessionDep, user: AdminDep) -> dict[str, Any]:
    day = _get_day(session, slug)
    if day.status in ("live", "closed"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Races cannot be added once the day is live or closed",
        )

    constituency: Constituency | None = None
    if body.office in CONSTITUENCY_OFFICES:
        if not body.constituency_slug:
            raise HTTPException(
                status_code=HTTP_422,
                detail="A constituency is required for this office",
            )
        constituency = session.exec(
            select(Constituency).where(
                Constituency.office == body.office,
                Constituency.state_slug == STATE_SLUG,
                Constituency.slug == body.constituency_slug,
            )
        ).first()
        if constituency is None:
            raise HTTPException(status_code=HTTP_422, detail="Unknown constituency")

    election_slug = f"{day.slug}-{body.office}"
    election = session.exec(select(Election).where(Election.slug == election_slug)).first()
    if election is None:
        election = Election(
            slug=election_slug,
            name=f"{day.name} – {body.office}",
            date=day.date,
            type=body.office,
            cycle=int(day.date[:4]),
            status="upcoming",
            is_demo=False,
            state_slug=STATE_SLUG,
            election_day_id=day.id,
        )
        session.add(election)
        session.flush()

    race_slug = f"{body.office}-{constituency.slug}" if constituency else body.office
    if session.exec(
        select(Race).where(Race.election_id == election.id, Race.slug == race_slug)
    ).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Race already exists")

    race = Race(
        election_id=election.id or 0,
        slug=race_slug,
        office=body.office,
        name=body.name,
        scope=OFFICE_SCOPE[body.office],
        state_slug=STATE_SLUG,
        district_name=constituency.name if constituency else None,
        district_slug=constituency.slug if constituency else None,
        constituency_id=constituency.id if constituency else None,
        status="not_started",
        units_expected=constituency.units_expected if constituency else 0,
    )
    session.add(race)
    session.flush()
    session.add_all(
        Candidate(
            race_id=race.id or 0,
            name=c.name,
            party=c.party,
            initials=_initials(c.name),
            sort_order=i,
        )
        for i, c in enumerate(body.candidates)
    )
    audit.record(
        session,
        action="situation.race_create",
        actor=user.username,
        actor_role=user.role,
        details=f"Added {race_slug} to {day.slug} with {len(body.candidates)} candidates",
    )
    session.commit()
    session.refresh(race)
    return race_payload(session, race)


@router.post("/election-days/{slug}/wipe-rehearsal")
def wipe_rehearsal_data(
    slug: str,
    session: SessionDep,
    user: AdminDep,
    store: Annotated[EvidenceStore, Depends(get_evidence_store)],
) -> dict[str, int]:
    day = _get_day(session, slug)
    if day.status in ("live", "closed"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Rehearsal data can only be wiped before the day goes live",
        )
    counts = wipe_rehearsal(session, store, day)
    audit.record(
        session,
        action="situation.wipe_rehearsal",
        actor=user.username,
        actor_role=user.role,
        details=(
            f"Wiped rehearsal data for {slug}: {counts['reports']} reports, "
            f"{counts['evidence']} evidence files"
        ),
    )
    session.commit()
    return counts


# Agent administration routes share this router's prefix and no-store header.
class DemoTickIn(BaseModel):
    count: int = Field(default=3, ge=1, le=60)


@router.post("/election-days/{slug}/demo-tick")
def demo_tick(slug: str, body: DemoTickIn, session: SessionDep, _user: DeskDep) -> dict[str, int]:
    """Live demo: advance a few demo agents by one report. Rehearsal days only."""
    day = _get_day(session, slug)
    try:
        return demo_step(session, day, rng=random.Random(), count=body.count)
    except DemoError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


router.include_router(admin_agents.router)
