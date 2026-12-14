"""Read API for the situation room (`/api/room/*`): staff only, polled with ETags.

The Principal (role ``principal``) gets the same figures as the desk but never an agent's
name, phone or device; desk and admin see the agent contact on a unit's timeline.
"""

from __future__ import annotations

import hashlib
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlmodel import Session, col, select

from app.auth import ROLE_LEVELS, require_role
from app.config import Settings, get_settings
from app.db import get_session
from app.models import AdminUser, Agent, Evidence
from app.situation.codes import level_of, resolve_unit
from app.situation.evidence import EvidenceStore, get_evidence_store
from app.situation.room.agents_away import agents_away
from app.situation.room.aggregate import Totals, by_lga, by_ward, lga_rule, totals
from app.situation.room.coverage import STAGE_KEYS, coverage_counts, map_status
from app.situation.room.snapshot import (
    IncidentInfo,
    Snapshot,
    incident_state,
    latest_review,
    load_snapshot,
    pick_day,
    watermark,
)

router = APIRouter(prefix="/api/room", tags=["situation-room"])

SessionDep = Annotated[Session, Depends(get_session)]
StaffDep = Annotated[AdminUser, Depends(require_role("principal"))]
DeskDep = Annotated[AdminUser, Depends(require_role("desk"))]
SettingsDep = Annotated[Settings, Depends(get_settings)]
DESK_LEVEL = ROLE_LEVELS["desk"]
FEED_LIMIT = 50


def room_now() -> datetime:
    """Current time; overridden in tests to pin silence rules to a moment on election day."""
    return datetime.now(UTC)


NowDep = Annotated[datetime, Depends(room_now)]


def is_desk(user: AdminUser) -> bool:
    return ROLE_LEVELS.get(user.role, 0) >= DESK_LEVEL


# --- helpers ---------------------------------------------------------------------------


def _etag(mark: str, request: Request, role_view: str) -> str:
    query = "&".join(sorted(f"{k}={v}" for k, v in request.query_params.multi_items()))
    raw = f"{mark}|{request.url.path}|{query}|{role_view}"
    return f'W/"{hashlib.sha256(raw.encode()).hexdigest()[:32]}"'


def _not_modified(request: Request, etag: str) -> bool:
    sent = request.headers.get("if-none-match")
    return bool(sent) and etag in [s.strip() for s in sent.split(",")]


def _respond(body: dict[str, Any], etag: str) -> JSONResponse:
    return JSONResponse(
        jsonable_encoder(body),
        headers={"ETag": etag, "Cache-Control": "private, no-cache"},
    )


def _day_or_404(session: Session, slug: str | None):
    day = pick_day(session, slug)
    if day is None:
        raise HTTPException(status_code=404, detail="No election day yet")
    return day


def _polled(
    request: Request,
    session: Session,
    user: AdminUser,
    now: datetime,
    settings: Settings,
    day_slug: str | None,
) -> tuple[Snapshot | None, str]:
    """Returns (snapshot, etag); snapshot is None when the client already has this version."""
    day = _day_or_404(session, day_slug)
    etag = _etag(watermark(session, day, now), request, "desk" if is_desk(user) else "principal")
    if _not_modified(request, etag):
        return None, etag
    return load_snapshot(session, day, now=now, settings=settings), etag


def _not_modified_response(etag: str) -> Response:
    return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "private, no-cache"})


def totals_json(t: Totals, our_party: str) -> dict[str, Any]:
    return {
        "pus_reported": t.pus_reported,
        "pus_expected": t.pus_expected,
        "reported_share": t.reported_share,
        "registered": t.registered,
        "accredited": t.accredited,
        "rejected": t.rejected,
        "total_valid": t.total_valid,
        "total_used": t.total_used,
        "votes": t.votes,
        "turnout": t.turnout,
        "leader": t.leader,
        "our_share": t.share(our_party),
    }


def _day_json(snap: Snapshot) -> dict[str, Any]:
    d = snap.day
    return {"slug": d.slug, "name": d.name, "date": d.date, "status": d.status}


def _race_json(snap: Snapshot, race_id: int | None) -> dict[str, Any] | None:
    race = snap.race(race_id)
    if race is None:
        return None
    return {
        "id": race.id,
        "name": race.name,
        "office": race.office,
        "scope_label": race.scope_label,
        "pus_expected": len(race.pu_codes),
    }


def _expected_by(snap: Snapshot, codes: frozenset[str], key) -> dict[str, int]:
    out: dict[str, int] = defaultdict(int)
    for code in codes:
        pu = snap.pus.get(code)
        if pu is not None:
            out[key(pu)] += 1
    return out


def _incident_json(snap: Snapshot, i: IncidentInfo, *, desk: bool) -> dict[str, Any]:
    """An incident for the room; the assignee (desk free text) goes to desk roles only."""
    pu = snap.pus.get(i.unit_code)
    lga = next((lg for lg in snap.lgas if pu is not None and lg.slug == pu.lga_slug), None)
    return {
        "uuid": i.uuid,
        "unit_code": i.unit_code,
        "unit_name": pu.name if pu else i.unit_code,
        "lga_name": lga.name if lga else None,
        "category": i.category,
        "severity": i.severity,
        "description": i.description,
        "ongoing": i.ongoing,
        "server_time": i.server_time,
        "status": i.status,
        "assignee": i.assignee if desk else None,
        "set_aside": i.set_aside,
    }


def _unit_names(snap: Snapshot, code: str) -> tuple[str, str | None]:
    pu = snap.pus.get(code)
    if pu is not None:
        lga = next((lg for lg in snap.lgas if lg.slug == pu.lga_slug), None)
        return pu.name, lga.name if lga else None
    ward = snap.wards.get(code)
    if ward is not None:
        lga = next((lg for lg in snap.lgas if lg.slug == ward.lga_slug), None)
        return ward.name, lga.name if lga else None
    lga = next((lg for lg in snap.lgas if lg.code == code), None)
    return (lga.name, lga.name) if lga else (code, None)


# --- routes ----------------------------------------------------------------------------


@router.get("/day")
def room_day(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    day: str | None = None,
) -> Response:
    picked = pick_day(session, day)
    if picked is None:
        return _respond({"day": None, "races": []}, 'W/"no-day"')
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    races = [_race_json(snap, r.id) for r in snap.races]
    return _respond({"day": _day_json(snap), "races": races, "our_party": settings.OUR_PARTY}, etag)


@router.get("/overview")
def room_overview(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    day: str | None = None,
    race_id: int | None = None,
) -> Response:
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    race = snap.race(race_id)
    party = settings.OUR_PARTY
    body: dict[str, Any] = {
        "day": _day_json(snap),
        "race": _race_json(snap, race.id if race else None),
        "our_party": party,
        "watermark": snap.watermark,
        "lgas": [{"slug": lg.slug, "code": lg.code, "name": lg.name} for lg in snap.lgas],
    }
    counted = list(snap.counted.get(race.id, {}).values()) if race else []
    codes = race.pu_codes if race else frozenset()
    lga_expected = _expected_by(snap, codes, lambda pu: pu.lga_slug)
    lga_totals = by_lga(counted, {lg.slug: lga_expected.get(lg.slug, 0) for lg in snap.lgas})
    rule = (
        lga_rule(
            lga_totals,
            party,
            lgas=[lg.slug for lg in snap.lgas],
            provisional_below=settings.LGA_PROVISIONAL_BELOW,
        )
        if race is not None and race.office == "governorship"
        else None
    )
    open_incidents = snap.open_incidents()
    by_severity = {s: 0 for s in ("critical", "high", "medium", "low")}
    for i in open_incidents:
        by_severity[i.severity] = by_severity.get(i.severity, 0) + 1
    body.update(
        {
            "totals": totals_json(totals(counted, pus_expected=len(codes)), party),
            "by_lga": {slug: totals_json(t, party) for slug, t in lga_totals.items()},
            # The 25%-in-two-thirds spread rule belongs to the governorship only.
            "lga_rule": None
            if rule is None
            else {
                "rows": [
                    {
                        "lga_slug": r.lga_slug,
                        "share": r.share,
                        "met": r.met,
                        "provisional": r.provisional,
                    }
                    for r in rule.rows
                ],
                "met_count": rule.met_count,
                "provisional_met_count": rule.provisional_met_count,
                "needed": rule.needed,
                "total_lgas": rule.total_lgas,
            },
            "coverage_counts": coverage_counts(snap.coverage.values()),
            "incidents_open": by_severity,
            # Critical and still untouched by the desk: the room's red banner stays loud for these.
            "critical_unacknowledged": sum(
                1 for i in open_incidents if i.severity == "critical" and i.status == "open"
            ),
            "latest_critical": [
                _incident_json(snap, i, desk=is_desk(user))
                for i in sorted(
                    (i for i in open_incidents if i.severity == "critical"),
                    key=lambda i: i.report_id,
                    reverse=True,
                )[:3]
            ],
            "conflicts": sum(1 for u in counted if u.state == "conflict"),
            "set_aside": len(snap.set_aside()),
        }
    )
    return _respond(body, etag)


@router.get("/coverage")
def room_coverage(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    day: str | None = None,
) -> Response:
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    units = []
    per_lga: dict[str, list] = defaultdict(list)
    for code, u in snap.coverage.items():
        units.append([code, map_status(u), u.stage, u.silent, u.incident])
        pu = snap.pus.get(code)
        if pu is not None:
            per_lga[pu.lga_slug].append(u)
    by_lga_counts = {
        lg.slug: {
            **coverage_counts(per_lga.get(lg.slug, [])),
            "total": len(per_lga.get(lg.slug, [])),
        }
        for lg in snap.lgas
    }
    return _respond(
        {
            "day": _day_json(snap),
            "lgas": [{"slug": lg.slug, "code": lg.code, "name": lg.name} for lg in snap.lgas],
            "units": units,
            "stages": list(STAGE_KEYS),
            "by_lga": by_lga_counts,
            "watermark": snap.watermark,
        },
        etag,
    )


@router.get("/agents-away")
def room_agents_away(
    request: Request,
    session: SessionDep,
    user: DeskDep,
    now: NowDep,
    settings: SettingsDep,
    day: str | None = None,
) -> Response:
    """Agents whose latest position is far from their unit. Desk only: it names agents."""
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    rows = agents_away(
        session, snap.reports, far_metres=settings.CHECKIN_FAR_METRES, live=snap.live
    )
    return _respond(
        {
            "day": _day_json(snap),
            "far_metres": settings.CHECKIN_FAR_METRES,
            "agents": rows,
            "watermark": snap.watermark,
        },
        etag,
    )


@router.get("/results")
def room_results(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    level: Literal["state", "lga", "ward"] = "state",
    code: str | None = None,
    race_id: int | None = None,
    day: str | None = None,
) -> Response:
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    race = snap.race(race_id)
    if race is None:
        raise HTTPException(status_code=404, detail="No race on this day")
    party = settings.OUR_PARTY
    counted = snap.counted.get(race.id, {})
    body: dict[str, Any] = {
        "day": _day_json(snap),
        "race": _race_json(snap, race.id),
        "level": level,
        "our_party": party,
    }

    if level == "state":
        units = list(counted.values())
        expected = _expected_by(snap, race.pu_codes, lambda pu: pu.lga_slug)
        lga_totals = by_lga(units, {lg.slug: expected.get(lg.slug, 0) for lg in snap.lgas})
        body.update(
            {
                "code": "17",
                "name": "Jigawa",
                "totals": totals_json(totals(units, pus_expected=len(race.pu_codes)), party),
                "children": [
                    {
                        "code": lg.code,
                        "slug": lg.slug,
                        "name": lg.name,
                        "totals": totals_json(lga_totals[lg.slug], party),
                    }
                    for lg in snap.lgas
                ],
            }
        )
        return _respond(body, etag)

    if code is None:
        raise HTTPException(status_code=422, detail="code is required below state level")
    try:
        code_level = level_of(code)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Unknown unit code") from exc
    if code_level != level:
        raise HTTPException(status_code=422, detail=f"{code} is not a {level} code")

    if level == "lga":
        lga = next((lg for lg in snap.lgas if lg.code == code), None)
        if lga is None:
            raise HTTPException(status_code=404, detail="Unknown LGA")
        units = [u for u in counted.values() if u.lga_slug == lga.slug]
        in_race = [c for c in race.pu_codes if snap.pus[c].lga_slug == lga.slug]
        ward_expected = _expected_by(snap, frozenset(in_race), lambda pu: pu.ward_code)
        wards = sorted(
            (w for w in snap.wards.values() if w.lga_slug == lga.slug), key=lambda w: w.name
        )
        ward_totals = by_ward(units, {w.code: ward_expected.get(w.code, 0) for w in wards})
        body.update(
            {
                "code": lga.code,
                "slug": lga.slug,
                "name": lga.name,
                "totals": totals_json(totals(units, pus_expected=len(in_race)), party),
                "children": [
                    {
                        "code": w.code,
                        "slug": w.slug,
                        "name": w.name,
                        "totals": totals_json(ward_totals[w.code], party),
                    }
                    for w in wards
                ],
            }
        )
        return _respond(body, etag)

    ward = snap.wards.get(code)
    if ward is None:
        raise HTTPException(status_code=404, detail="Unknown ward")
    in_race = sorted(c for c in race.pu_codes if snap.pus[c].ward_code == code)
    units = [counted[c] for c in in_race if c in counted]
    flags_by_uuid = {r.uuid: r.flags for r in snap.reports}
    pus = []
    for c in in_race:
        unit = counted.get(c)
        pus.append(
            {
                "code": c,
                "name": snap.pus[c].name,
                "figures": (
                    {
                        "registered": unit.figures.registered,
                        "accredited": unit.figures.accredited,
                        "rejected": unit.figures.rejected,
                        "total_valid": unit.figures.total_valid,
                        "total_used": unit.figures.total_used,
                        "votes": unit.figures.votes,
                    }
                    if unit
                    else None
                ),
                "state": unit.state if unit else None,
                "report_uuid": unit.report_uuid if unit else None,
                "flags": flags_by_uuid.get(unit.report_uuid, []) if unit else [],
                "coverage": map_status(snap.coverage[c]) if c in snap.coverage else None,
            }
        )
    lga = next((lg for lg in snap.lgas if lg.slug == ward.lga_slug), None)
    body.update(
        {
            "code": ward.code,
            "name": ward.name,
            "lga": {"code": lga.code, "name": lga.name} if lga else None,
            "totals": totals_json(totals(units, pus_expected=len(in_race)), party),
            "pus": pus,
        }
    )
    return _respond(body, etag)


@router.get("/feed")
def room_feed(
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    after_id: int | None = None,
    day: str | None = None,
) -> Response:
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    race_names = {r.id: r.name for r in snap.races}
    picked = [r for r in snap.reports if after_id is None or (r.id or 0) > after_id]
    picked = sorted(picked, key=lambda r: r.id or 0, reverse=True)[:FEED_LIMIT]
    items = []
    for r in picked:
        unit_name, lga_name = _unit_names(snap, r.unit_code)
        summary = None
        if r.report_type == "incident":
            summary = str(r.payload.get("category", "")).replace("_", " ")
        elif r.race_id is not None:
            summary = race_names.get(r.race_id)
        items.append(
            {
                "id": r.id,
                "uuid": r.uuid,
                "type": r.report_type,
                "level": r.level,
                "unit_code": r.unit_code,
                "unit_name": unit_name,
                "lga_name": lga_name,
                "server_time": r.server_time,
                "severity": r.payload.get("severity") if r.report_type == "incident" else None,
                "quarantined": r.quarantine_reason is not None,
                "summary": summary,
            }
        )
    return _respond({"items": items, "watermark": snap.watermark}, etag)


@router.get("/units/{code:path}")
def room_unit(
    code: str,
    request: Request,
    session: SessionDep,
    user: StaffDep,
    now: NowDep,
    settings: SettingsDep,
    day: str | None = None,
) -> Response:
    unit = resolve_unit(session, code)
    if unit is None:
        raise HTTPException(status_code=404, detail="Unknown unit")
    snap, etag = _polled(request, session, user, now, settings, day)
    if snap is None:
        return _not_modified_response(etag)
    reports = [r for r in snap.reports if r.unit_code == unit.code]
    uuids = [r.uuid for r in reports]
    superseded = {r.supersedes_uuid for r in reports if r.supersedes_uuid}
    evidence: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if uuids:
        for e in session.exec(
            select(Evidence)
            .where(col(Evidence.report_uuid).in_(uuids))
            .order_by(col(Evidence.server_time))
        ).all():
            evidence[e.report_uuid].append(
                {
                    "uuid": e.uuid,
                    "kind": e.kind,
                    "variant": e.variant,
                    "content_type": e.content_type,
                    "size_bytes": e.size_bytes,
                    "sha256": e.sha256,
                    "capture_time": e.capture_time,
                    "server_time": e.server_time,
                }
            )
    desk = is_desk(user)
    agents: dict[int, Agent] = {}
    if desk and reports:
        ids = {r.agent_id for r in reports}
        agents = {
            a.id: a
            for a in session.exec(select(Agent).where(col(Agent.id).in_(ids))).all()
            if a.id is not None
        }
    counted_uuids = {u.report_uuid for per_race in snap.counted.values() for u in per_race.values()}
    items = []
    for r in reports:
        acts = snap.actions.get(r.uuid, [])
        item: dict[str, Any] = {
            "id": r.id,
            "uuid": r.uuid,
            "type": r.report_type,
            "race_id": r.race_id,
            "server_time": r.server_time,
            "device_time": r.device_time,
            "payload": r.payload,
            "flags": r.flags,
            "supersedes_uuid": r.supersedes_uuid,
            "superseded": r.uuid in superseded,
            "counted": r.uuid in counted_uuids,
            "quarantine_reason": r.quarantine_reason,
            "is_rehearsal": r.is_rehearsal,
            "entered_by_proxy": r.entered_by_agent_id is not None,
            "review": latest_review(acts),
            "incident": (
                {
                    "status": incident_state(acts)[0],
                    "assignee": incident_state(acts)[1] if desk else None,
                }
                if r.report_type == "incident"
                else None
            ),
            # Desk notes and assignees are free text staff may fill with names and numbers:
            # desk roles only.
            "actions": [
                {
                    "kind": a.kind,
                    "action": a.action,
                    "assignee": a.assignee if desk else None,
                    "note": a.note if desk else None,
                    "actor": a.actor,
                    "created_at": a.created_at,
                }
                for a in acts
            ],
            "evidence": evidence.get(r.uuid, []),
        }
        if desk:
            agent = agents.get(r.agent_id)
            item["agent"] = (
                {"name": agent.full_name, "phone": agent.phone} if agent is not None else None
            )
        items.append(item)
    cov = snap.coverage.get(unit.code)
    return _respond(
        {
            "day": _day_json(snap),
            "unit": {
                "code": unit.code,
                "level": unit.level,
                "name": unit.name,
                "lga_name": unit.lga_name,
                "ward_name": unit.ward_name,
                "lat": unit.lat,
                "lon": unit.lon,
            },
            "coverage": (
                {"status": map_status(cov), "stage": cov.stage, "silent": cov.silent}
                if cov
                else None
            ),
            "reports": items,
            "watermark": snap.watermark,
        },
        etag,
    )


@router.get("/evidence/{evidence_uuid}")
def room_evidence(
    evidence_uuid: str,
    session: SessionDep,
    _user: StaffDep,
    store: Annotated[EvidenceStore, Depends(get_evidence_store)],
) -> Response:
    ev = session.exec(select(Evidence).where(Evidence.uuid == evidence_uuid)).first()
    if ev is None:
        raise HTTPException(status_code=404, detail="Unknown evidence")
    try:
        data = store.open(ev.storage_key)
    except (FileNotFoundError, KeyError) as exc:
        raise HTTPException(status_code=404, detail="Evidence file missing") from exc
    return Response(
        content=data,
        media_type=ev.content_type,
        headers={"Cache-Control": "private, no-store", "X-Content-SHA256": ev.sha256},
    )
