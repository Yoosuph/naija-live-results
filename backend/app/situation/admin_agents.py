"""Agent administration: CSV import, roster, PIN reset, phone release, reassignment.

PINs are generated here and returned exactly once (import / reset responses). They are
never logged; audit rows carry agent ids and counts only.
"""

from __future__ import annotations

import csv
import io
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlmodel import Session, col, select

from app.auth import require_role
from app.db import get_session
from app.models import AdminUser, Agent
from app.situation import audit
from app.situation.agent_auth import generate_pin, hash_pin, normalise_phone
from app.situation.codes import level_of, resolve_unit

router = APIRouter()

SessionDep = Annotated[Session, Depends(get_session)]
AdminDep = Annotated[AdminUser, Depends(require_role("admin"))]
DeskDep = Annotated[AdminUser, Depends(require_role("desk"))]

CSV_HEADER = ["full_name", "phone", "role", "assignment_code", "is_reserve"]
MAX_IMPORT_ROWS = 500
ROLES = ("pu", "ward", "lga")
_RESERVE_VALUES = {"": False, "no": False, "false": False, "yes": True, "true": True}
_CODE_HINT = {"pu": "17/LL/WW/PPP", "ward": "17/LL/WW", "lga": "17/LL"}


class ImportIn(BaseModel):
    csv: str = Field(max_length=900_000)
    line_offset: int = Field(default=0, ge=0)


class AgentPatchIn(BaseModel):
    is_active: bool | None = None
    assignment_code: str | None = None
    is_reserve: bool | None = None


def _agent_item(session: Session, agent: Agent) -> dict[str, Any]:
    unit = resolve_unit(session, agent.assignment_code)
    return {
        "id": agent.id,
        "full_name": agent.full_name,
        "phone": agent.phone,
        "role": agent.role,
        "assignment_code": agent.assignment_code,
        "unit_name": unit.name if unit else None,
        "lga_slug": agent.lga_slug,
        "ward_slug": agent.ward_slug,
        "is_reserve": agent.is_reserve,
        "is_active": agent.is_active,
        "device_bound": agent.device_id is not None,
        "last_seen_at": agent.last_seen_at,
    }


def _validate_assignment(session: Session, role: str, code: str):
    """Return the UnitRef for a role/code pair or raise ValueError with a readable reason."""
    try:
        level = level_of(code)
    except ValueError as exc:
        raise ValueError(f"Not a Jigawa unit code (expected {_CODE_HINT[role]})") from exc
    if level != role:
        raise ValueError(f"Role {role} needs a {_CODE_HINT[role]} code")
    unit = resolve_unit(session, code)
    if unit is None:
        raise ValueError(f"Unknown unit code {code}")
    return unit


def _get_agent(session: Session, agent_id: int) -> Agent:
    agent = session.get(Agent, agent_id)
    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    return agent


@router.post("/agents/import")
def import_agents(body: ImportIn, session: SessionDep, user: AdminDep) -> dict[str, Any]:
    reader = csv.DictReader(io.StringIO(body.csv.strip().lstrip("﻿")))
    if [h.strip() for h in (reader.fieldnames or [])] != CSV_HEADER:
        raise HTTPException(
            status_code=422, detail=f"First line must be exactly: {','.join(CSV_HEADER)}"
        )
    rows = [(reader.line_num, row) for row in reader]
    if len(rows) > MAX_IMPORT_ROWS:
        raise HTTPException(
            status_code=422,
            detail=f"At most {MAX_IMPORT_ROWS} agents per upload; split the file",
        )

    existing_phones = set(session.exec(select(Agent.phone)).all())
    seen_in_file: set[str] = set()
    created: list[tuple[Agent, str]] = []
    errors: list[dict[str, Any]] = []

    for line_num, row in rows:
        line = line_num + body.line_offset
        try:
            name = (row.get("full_name") or "").strip()
            if not name:
                raise ValueError("full_name is required")
            try:
                phone = normalise_phone(row.get("phone") or "")
            except ValueError as exc:
                raise ValueError("Not a valid Nigerian mobile number") from exc
            if phone in existing_phones:
                raise ValueError("Phone already registered")
            if phone in seen_in_file:
                raise ValueError("Phone repeated in this file")
            role = (row.get("role") or "").strip().lower()
            if role not in ROLES:
                raise ValueError("role must be pu, ward or lga")
            reserve_raw = (row.get("is_reserve") or "").strip().lower()
            if reserve_raw not in _RESERVE_VALUES:
                raise ValueError("is_reserve must be yes or no")
            code = (row.get("assignment_code") or "").strip()
            unit = _validate_assignment(session, role, code)
        except ValueError as exc:
            errors.append({"line": line, "error": str(exc)})
            continue

        seen_in_file.add(phone)
        pin = generate_pin()
        agent = Agent(
            full_name=name,
            phone=phone,
            pin_hash=hash_pin(pin),
            role=role,
            assignment_code=code,
            lga_slug=unit.lga_slug,
            ward_slug=unit.ward_slug,
            is_reserve=_RESERVE_VALUES[reserve_raw],
        )
        session.add(agent)
        created.append((agent, pin))

    audit.record(
        session,
        action="situation.agents_import",
        actor=user.username,
        actor_role=user.role,
        details=f"Imported {len(created)} agents; {len(errors)} rows rejected",
    )
    session.commit()
    return {
        "created": [
            {
                "id": agent.id,
                "full_name": agent.full_name,
                "phone": agent.phone,
                "role": agent.role,
                "assignment_code": agent.assignment_code,
                "is_reserve": agent.is_reserve,
                "pin": pin,
            }
            for agent, pin in created
        ],
        "errors": errors,
    }


@router.get("/agents")
def list_agents(
    session: SessionDep,
    _user: DeskDep,
    lga: str | None = None,
    role: str | None = None,
    q: str | None = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> dict[str, Any]:
    conditions = []
    if lga:
        conditions.append(Agent.lga_slug == lga)
    if role:
        conditions.append(Agent.role == role)
    if q and q.strip():
        needle = f"%{q.strip().lower()}%"
        conditions.append(
            or_(
                func.lower(Agent.full_name).like(needle),
                col(Agent.phone).like(needle),
                col(Agent.assignment_code).like(needle),
            )
        )
    total = session.exec(select(func.count()).select_from(Agent).where(*conditions)).one()
    agents = session.exec(
        select(Agent)
        .where(*conditions)
        .order_by(col(Agent.assignment_code), col(Agent.id))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {"items": [_agent_item(session, a) for a in agents], "total": total}


@router.post("/agents/{agent_id}/reset-pin")
def reset_agent_pin(agent_id: int, session: SessionDep, user: DeskDep) -> dict[str, str]:
    agent = _get_agent(session, agent_id)
    pin = generate_pin()
    agent.pin_hash = hash_pin(pin)
    agent.failed_attempts = 0
    agent.lockout_count = 0
    agent.locked_until = None
    agent.token_version += 1
    session.add(agent)
    audit.record(
        session,
        action="situation.agent_reset_pin",
        actor=user.username,
        actor_role=user.role,
        details=f"Reset PIN for agent {agent.id}",
    )
    session.commit()
    return {"pin": pin}


@router.post("/agents/{agent_id}/release-device", status_code=status.HTTP_204_NO_CONTENT)
def release_agent_device(agent_id: int, session: SessionDep, user: DeskDep) -> Response:
    agent = _get_agent(session, agent_id)
    agent.device_id = None
    agent.token_version += 1
    session.add(agent)
    audit.record(
        session,
        action="situation.agent_release_device",
        actor=user.username,
        actor_role=user.role,
        details=f"Released phone binding for agent {agent.id}",
    )
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/agents/{agent_id}")
def patch_agent(
    agent_id: int, body: AgentPatchIn, session: SessionDep, user: AdminDep
) -> dict[str, Any]:
    agent = _get_agent(session, agent_id)
    changes: list[str] = []
    if body.assignment_code is not None and body.assignment_code != agent.assignment_code:
        try:
            unit = _validate_assignment(session, agent.role, body.assignment_code.strip())
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        agent.assignment_code = unit.code
        agent.lga_slug = unit.lga_slug
        agent.ward_slug = unit.ward_slug
        agent.token_version += 1
        changes.append(f"assignment -> {unit.code}")
    if body.is_active is not None and body.is_active != agent.is_active:
        agent.is_active = body.is_active
        agent.token_version += 1
        changes.append(f"active -> {body.is_active}")
    if body.is_reserve is not None and body.is_reserve != agent.is_reserve:
        agent.is_reserve = body.is_reserve
        changes.append(f"reserve -> {body.is_reserve}")
    session.add(agent)
    if changes:
        audit.record(
            session,
            action="situation.agent_update",
            actor=user.username,
            actor_role=user.role,
            details=f"Agent {agent.id}: {', '.join(changes)}",
        )
    session.commit()
    session.refresh(agent)
    return _agent_item(session, agent)
