"""Agent app API: login, profile and (in later tasks) reports, evidence and team."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, StringConstraints
from sqlalchemy import func, or_
from sqlmodel import Session, col, select

from app.auth import AccountLockedError, InvalidCredentialsError
from app.cache import ADMIN_CACHE_CONTROL
from app.db import get_session
from app.models import Agent, Evidence, Report
from app.situation.agent_auth import (
    DeviceMismatchError,
    authenticate_agent,
    create_agent_token,
    get_current_agent,
)
from app.situation.ballot import open_day, race_payload, races_for_unit
from app.situation.codes import REPORT_TYPES_BY_ROLE, lga_code_of, resolve_unit, ward_code_of
from app.situation.evidence import EvidenceError, EvidenceStore, get_evidence_store, save_evidence
from app.situation.report_schemas import ReportIn
from app.situation.reports import ReportError, submit_report


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = ADMIN_CACHE_CONTROL


router = APIRouter(prefix="/api/agent", tags=["agent"], dependencies=[Depends(_no_store)])

SessionDep = Annotated[Session, Depends(get_session)]
AgentDep = Annotated[Agent, Depends(get_current_agent)]


class LoginIn(BaseModel):
    phone: Annotated[str, StringConstraints(max_length=32)]
    pin: Annotated[str, StringConstraints(max_length=12)]
    device_id: Annotated[str, StringConstraints(min_length=1, max_length=128)]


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


def report_ack(report: Report, created: bool) -> dict[str, Any]:
    return {
        "uuid": report.uuid,
        "flags": report.flags,
        "server_time": report.server_time,
        "created": created,
        "quarantined": report.quarantine_reason is not None,
        "quarantine_reason": report.quarantine_reason,
    }


def post_report_for(
    session: Session, *, agent: Agent, body: ReportIn, entered_by: Agent | None, response: Response
) -> dict[str, Any]:
    try:
        report, created = submit_report(session, agent=agent, body=body, entered_by=entered_by)
    except ReportError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return report_ack(report, created)


@router.post("/reports", status_code=status.HTTP_201_CREATED)
def post_report(
    body: ReportIn, agent: AgentDep, session: SessionDep, response: Response
) -> dict[str, Any]:
    return post_report_for(session, agent=agent, body=body, entered_by=None, response=response)


@router.get("/reports")
def list_my_reports(
    agent: AgentDep,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[dict[str, Any]]:
    reports = session.exec(
        select(Report)
        .where(or_(Report.agent_id == agent.id, Report.entered_by_agent_id == agent.id))
        .order_by(col(Report.server_time).desc(), col(Report.id).desc())
        .limit(limit)
    ).all()
    uuids = [r.uuid for r in reports]
    counts = dict(
        session.exec(
            select(Evidence.report_uuid, func.count())
            .where(col(Evidence.report_uuid).in_(uuids))
            .group_by(Evidence.report_uuid)
        ).all()
    )
    return [
        {
            "uuid": r.uuid,
            "type": r.report_type,
            "race_id": r.race_id,
            "unit_code": r.unit_code,
            "server_time": r.server_time,
            "flags": r.flags,
            "supersedes_uuid": r.supersedes_uuid,
            "evidence_count": counts.get(r.uuid, 0),
            "entered_by_agent_id": r.entered_by_agent_id,
            "quarantined": r.quarantine_reason is not None,
        }
        for r in reports
    ]


def _parse_capture_time(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    except ValueError:
        return None


@router.put("/evidence/{evidence_uuid}", status_code=status.HTTP_201_CREATED)
async def put_evidence(
    evidence_uuid: UUID,
    request: Request,
    response: Response,
    agent: AgentDep,
    session: SessionDep,
    store: Annotated[EvidenceStore, Depends(get_evidence_store)],
    report_uuid: UUID,
    kind: Literal["photo", "video", "audio"],
    variant: Literal["original", "preview"] = "original",
    content_type: Annotated[str, Header()] = "",
    x_capture_time: Annotated[str | None, Header(alias="X-Capture-Time")] = None,
) -> dict[str, Any]:
    data = await request.body()
    if not data:
        raise HTTPException(status_code=422, detail="Empty file")
    try:
        evidence, created = save_evidence(
            session,
            store,
            uploader=agent,
            evidence_uuid=evidence_uuid,
            report_uuid=report_uuid,
            kind=kind,
            variant=variant,
            content_type=content_type,
            data=data,
            capture_time=_parse_capture_time(x_capture_time),
        )
    except EvidenceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return {
        "uuid": evidence.uuid,
        "sha256": evidence.sha256,
        "size_bytes": evidence.size_bytes,
        "created": created,
    }


def supervises(supervisor: Agent, target: Agent) -> bool:
    """Ward supervisors cover PU agents in their ward; LGA coordinators cover PU and ward agents."""
    if supervisor.id == target.id or not target.is_active:
        return False
    if supervisor.role == "ward" and target.role == "pu":
        return ward_code_of(target.assignment_code) == supervisor.assignment_code
    if supervisor.role == "lga" and target.role in ("pu", "ward"):
        return lga_code_of(target.assignment_code) == supervisor.assignment_code
    return False


def _require_supervisor(agent: Agent) -> None:
    if agent.role not in ("ward", "lga"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only ward and LGA supervisors have a team",
        )


def _supervised_target(session: Session, supervisor: Agent, agent_id: int) -> Agent:
    _require_supervisor(supervisor)
    target = session.get(Agent, agent_id)
    if target is None or not supervises(supervisor, target):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="This agent is not in your team"
        )
    return target


@router.get("/team")
def my_team(agent: AgentDep, session: SessionDep) -> list[dict[str, Any]]:
    _require_supervisor(agent)
    roles = ("pu",) if agent.role == "ward" else ("pu", "ward")
    candidates = session.exec(
        select(Agent)
        .where(
            Agent.is_active == True,  # noqa: E712
            col(Agent.role).in_(roles),
            col(Agent.assignment_code).startswith(f"{agent.assignment_code}/"),
        )
        .order_by(col(Agent.assignment_code), col(Agent.id))
    ).all()
    members = [m for m in candidates if supervises(agent, m)]

    latest: dict[int, Report] = {}
    with_result: set[int] = set()
    day = open_day(session)
    if day is not None and members:
        reports = session.exec(
            select(Report)
            .where(
                Report.election_day_id == day.id,
                col(Report.agent_id).in_([m.id for m in members]),
            )
            .order_by(col(Report.server_time).desc(), col(Report.id).desc())
        ).all()
        for report in reports:
            latest.setdefault(report.agent_id, report)
            if report.report_type in ("result", "collation"):
                with_result.add(report.agent_id)

    items = []
    for member in members:
        unit = resolve_unit(session, member.assignment_code)
        last = latest.get(member.id or 0)
        items.append(
            {
                "id": member.id,
                "full_name": member.full_name,
                "phone": member.phone,
                "role": member.role,
                "assignment_code": member.assignment_code,
                "unit_name": unit.name if unit else None,
                "is_reserve": member.is_reserve,
                "last_report_type": last.report_type if last else None,
                "last_report_at": last.server_time if last else None,
                "has_result": (member.id or 0) in with_result,
            }
        )
    return items


@router.get("/proxy/{agent_id}/ballot")
def proxy_ballot(agent_id: int, agent: AgentDep, session: SessionDep) -> dict[str, Any]:
    target = _supervised_target(session, agent, agent_id)
    return ballot_payload(session, target)


@router.post("/proxy/{agent_id}/reports", status_code=status.HTTP_201_CREATED)
def post_proxy_report(
    agent_id: int, body: ReportIn, agent: AgentDep, session: SessionDep, response: Response
) -> dict[str, Any]:
    target = _supervised_target(session, agent, agent_id)
    return post_report_for(session, agent=target, body=body, entered_by=agent, response=response)
