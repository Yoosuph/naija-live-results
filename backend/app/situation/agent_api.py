"""Agent app API: login, profile and (in later tasks) reports, evidence and team."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, StringConstraints
from sqlmodel import Session

from app.auth import AccountLockedError, InvalidCredentialsError
from app.cache import ADMIN_CACHE_CONTROL
from app.db import get_session
from app.models import Agent
from app.situation.agent_auth import (
    DeviceMismatchError,
    authenticate_agent,
    create_agent_token,
    get_current_agent,
)
from app.situation.ballot import open_day, race_payload, races_for_unit
from app.situation.codes import REPORT_TYPES_BY_ROLE, resolve_unit


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = ADMIN_CACHE_CONTROL


router = APIRouter(prefix="/api/agent", tags=["agent"], dependencies=[Depends(_no_store)])

SessionDep = Annotated[Session, Depends(get_session)]
AgentDep = Annotated[Agent, Depends(get_current_agent)]


class LoginIn(BaseModel):
    phone: Annotated[str, StringConstraints(max_length=32)]
    pin: Annotated[str, StringConstraints(max_length=12)]
    device_id: Annotated[str, StringConstraints(min_length=8, max_length=128)]


def unit_payload(session: Session, code: str) -> dict[str, Any]:
    unit = resolve_unit(session, code)
    if unit is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Your assigned unit was not found. Contact your coordinator.",
        )
    return {
        "level": unit.level,
        "code": unit.code,
        "name": unit.name,
        "lga_slug": unit.lga_slug,
        "lga_name": unit.lga_name,
        "ward_slug": unit.ward_slug,
        "ward_name": unit.ward_name,
        "lat": unit.lat,
        "lon": unit.lon,
    }


def ballot_payload(session: Session, agent: Agent) -> dict[str, Any]:
    """Unit, open election day, races and report types for an agent's assignment."""
    unit = unit_payload(session, agent.assignment_code)
    day = open_day(session)
    races = (
        races_for_unit(session, day=day, lga_slug=agent.lga_slug, ward_slug=agent.ward_slug)
        if day is not None
        else []
    )
    return {
        "unit": unit,
        "election_day": (
            {"slug": day.slug, "name": day.name, "date": day.date, "status": day.status}
            if day is not None
            else None
        ),
        "races": [race_payload(session, r) for r in races],
        "report_types": list(REPORT_TYPES_BY_ROLE[agent.role]),
    }


def me_payload(session: Session, agent: Agent) -> dict[str, Any]:
    return {
        "agent": {
            "id": agent.id,
            "full_name": agent.full_name,
            "role": agent.role,
            "assignment_code": agent.assignment_code,
            "is_reserve": agent.is_reserve,
        },
        **ballot_payload(session, agent),
    }


@router.post("/login")
def agent_login(body: LoginIn, session: SessionDep, response: Response) -> dict[str, Any]:
    try:
        agent = authenticate_agent(
            session, phone=body.phone, pin=body.pin, device_id=body.device_id
        )
    except AccountLockedError as exc:
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except DeviceMismatchError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except InvalidCredentialsError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc

    token, expires_in = create_agent_token(agent)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "me": me_payload(session, agent),
    }


@router.get("/me")
def agent_me(agent: AgentDep, session: SessionDep) -> dict[str, Any]:
    return me_payload(session, agent)
