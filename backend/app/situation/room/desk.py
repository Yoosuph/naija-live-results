"""Desk actions on reports (`/api/room/...`): review, set-aside release, incident progress.

Every action is a new append-only DeskAction row plus an audit row; nothing is updated or
deleted. Reads (incident queue, set-aside list) are ETag-polled like the rest of the room.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, StringConstraints
from sqlmodel import Session, col, select

from app.auth import require_role
from app.models import AdminUser, DeskAction, Report
from app.situation import audit
from app.situation.room.api import (
    NowDep,
    SessionDep,
    SettingsDep,
    StaffDep,
    _incident_json,
    _not_modified_response,
    _polled,
    _respond,
    _unit_names,
    is_desk,
)
from app.situation.room.snapshot import latest_review

router = APIRouter(prefix="/api/room", tags=["situation-room"])

DeskUser = Annotated[AdminUser, Depends(require_role("desk"))]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Assignee = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class ReviewIn(BaseModel):
    action: Literal["verify", "flag", "reject", "release", "note"]
    note: Note | None = None


class IncidentActionIn(BaseModel):
    action: Literal["acknowledge", "assign", "escalate", "resolve", "note"]
    assignee: Assignee | None = None
    note: Note | None = None


def _action_json(a: DeskAction, *, desk: bool = True) -> dict[str, Any]:
    """A desk action; its free text (assignee, note) goes to desk roles only."""
    return {
        "id": a.id,
        "report_uuid": a.report_uuid,
        "kind": a.kind,
        "action": a.action,
        "assignee": a.assignee if desk else None,
        "note": a.note if desk else None,
        "actor": a.actor,
        "actor_role": a.actor_role,
        "created_at": a.created_at,
    }


def _report_or_404(session: Session, uuid: str) -> Report:
    report = session.exec(select(Report).where(Report.uuid == uuid)).first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown report")
    return report


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def _record(
    session: Session,
    user: AdminUser,
    report: Report,
    *,
    kind: str,
    action: str,
    assignee: str | None = None,
    note: str | None = None,
) -> DeskAction:
    row = DeskAction(
        report_uuid=report.uuid,
        kind=kind,
        action=action,
        assignee=assignee,
        note=note,
        actor=user.username,
        actor_role=user.role,
    )
    session.add(row)
    audit.record(
        session,
        action=f"room.{kind}.{action}",
        actor=user.username,
        actor_role=user.role,
        details=f"{action} on {report.report_type} report {report.uuid} at {report.unit_code}",
        after={"report_uuid": report.uuid, "kind": kind, "action": action, "assignee": assignee},
    )
    session.commit()
    session.refresh(row)
    return row


@router.post("/reports/{uuid}/review", status_code=status.HTTP_201_CREATED)
def review_report(uuid: str, body: ReviewIn, session: SessionDep, user: DeskUser) -> dict[str, Any]:
    report = _report_or_404(session, uuid)
    prior = session.exec(
        select(DeskAction)
        .where(DeskAction.report_uuid == uuid, DeskAction.kind == "review")
        .order_by(col(DeskAction.id))
    ).all()
    decided = latest_review(prior)
    set_aside = report.quarantine_reason is not None

    if body.action == "note" and not body.note:
        raise _unprocessable("A note needs some text")
    if body.action == "release" and not set_aside:
        raise _conflict("Only a set-aside report can be released")
    if (
        body.action in ("verify", "flag")
        and set_aside
        and decided not in ("release", "verify", "flag")
    ):
        raise _conflict("Release this set-aside report before verifying or flagging it")

    row = _record(session, user, report, kind="review", action=body.action, note=body.note)
    return _action_json(row)


@router.post("/incidents/{uuid}/actions", status_code=status.HTTP_201_CREATED)
def act_on_incident(
    uuid: str, body: IncidentActionIn, session: SessionDep, user: DeskUser
) -> dict[str, Any]:
    report = _report_or_404(session, uuid)
    if report.report_type != "incident":
        raise _conflict("This report is not an incident")
    if body.action == "assign" and not body.assignee:
        raise _unprocessable("Say who the incident is assigned to")
    if body.action == "escalate" and not (
        body.note and any(word in body.note.lower() for word in ("legal", "security"))
    ):
        raise _unprocessable("Say whether this goes to the legal or the security team")
    if body.action == "note" and not body.note:
        raise _unprocessable("A note needs some text")

    row = _record(
        session,
        user,
        report,
        kind="incident",
        action=body.action,
        assignee=body.assignee if body.action == "assign" else None,
        note=body.note,
    )
    return _action_json(row)


@router.get("/incidents")
def list_incidents(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    which: Annotated[Literal["open", "all"], Query(alias="status")] = "open",
    day: str | None = None,
) -> Response:
    """Incident queue: critical first, then newest; `status=open` hides resolved ones."""
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    picked = snap.incidents if which == "all" else snap.open_incidents()
    items = []
    for inc in picked:
        desk = is_desk(user)
        item = _incident_json(snap, inc, desk=desk)
        acts = snap.actions.get(inc.uuid, [])
        item["actions"] = [_action_json(a, desk=desk) for a in acts if a.kind == "incident"]
        items.append(item)
    return _respond({"items": items, "watermark": snap.watermark}, etag)


@router.get("/set-aside")
def list_set_aside(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    which: Annotated[Literal["pending", "all"], Query(alias="status")] = "pending",
    day: str | None = None,
) -> Response:
    """Reports set aside for the desk: by default those still waiting for a decision."""
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    pending_only = which == "pending"
    items = []
    for r in sorted(
        snap.set_aside(pending_only=pending_only), key=lambda r: r.id or 0, reverse=True
    ):
        unit_name, lga_name = _unit_names(snap, r.unit_code)
        items.append(
            {
                "uuid": r.uuid,
                "type": r.report_type,
                "race_id": r.race_id,
                "unit_code": r.unit_code,
                "unit_name": unit_name,
                "lga_name": lga_name,
                "server_time": r.server_time,
                "reason": r.quarantine_reason,
                "review": snap.review.get(r.uuid),
                "payload": r.payload,
            }
        )
    return _respond({"items": items, "watermark": snap.watermark}, etag)
