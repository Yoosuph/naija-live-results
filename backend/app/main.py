from __future__ import annotations

import asyncio
import json
import logging
import secrets
from collections import defaultdict
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlmodel import Session, select
from sse_starlette.sse import EventSourceResponse

from app.brand import get_brand
from app.config import APP_DATA_DIR, get_settings
from app.db import get_engine, get_session, init_db
from app.events import broadcaster
from app.ingest.runner import run_ingest_once, run_ingest_watch
from app.models import AuditLog, Candidate, DataPoint, Election, Race, UnmappedUnit
from app.parties import list_parties_payload
from app.results.engine import compute_reporting_pct
from app.results.service import (
    apply_datapoints_for_unit,
    build_results_payload,
    format_wat,
    resolve_race,
)

brand = get_brand()
logger = logging.getLogger(f"{brand.logger_name}.main")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    init_db()
    if settings.admin_disabled_in_production:
        logger.error(
            "ADMIN_TOKEN is unset or set to a development default while APP_ENV=production; "
            "admin endpoints are disabled and will return HTTP 503."
        )
    elif settings.is_default_admin_token:
        logger.warning(
            "ADMIN_TOKEN is using the development default. Set ADMIN_TOKEN in .env for non-dev use."
        )

    stop_event = asyncio.Event()
    ingest_task: asyncio.Task[None] | None = None
    if settings.INGEST_ENABLED:
        engine = get_engine()
        ingest_task = asyncio.create_task(
            run_ingest_watch(
                engine,
                interval_seconds=settings.INGEST_INTERVAL_SECONDS,
                stop_event=stop_event,
            )
        )

    try:
        yield
    finally:
        stop_event.set()
        if ingest_task is not None:
            ingest_task.cancel()
            with suppress(asyncio.CancelledError):
                await ingest_task


settings = get_settings()
app = FastAPI(
    title=f"{brand.product_name} API",
    version="0.1.0",
    description=f"{brand.tagline} — {brand.social.description}",
    contact={
        "name": brand.credits.text,
        "url": brand.credits.url,
        "email": brand.contact_email,
    },
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def require_admin_token(
    authorization: str | None = Header(default=None),
    x_admin_token: str | None = Header(default=None),
) -> str:
    current_settings = get_settings()
    if current_settings.admin_disabled_in_production:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Admin actions are disabled in production: ADMIN_TOKEN must be "
                "configured with a non-default secret."
            ),
        )

    expected = current_settings.ADMIN_TOKEN.strip()
    provided: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()
    elif x_admin_token:
        provided = x_admin_token.strip()

    if not expected or not provided or not secrets.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing admin token",
        )
    return "admin"


@app.get("/api/health")
def health() -> dict[str, Any]:
    now = datetime.now(UTC)
    return {
        "status": "ok",
        "demo": True,
        "product": brand.product_name,
        "timestamp": now.isoformat(),
        "timestamp_wat": format_wat(now),
    }


@app.get("/api/brand")
def get_brand_info() -> dict[str, Any]:
    return brand.to_public_dict()


@app.get("/api/parties")
def get_parties() -> dict[str, Any]:
    return list_parties_payload()


@app.get("/api/geo/admin-units")
def get_admin_units() -> dict[str, Any]:
    path = APP_DATA_DIR / "admin-units.json"
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@app.get("/api/elections")
def list_elections(session: Session = Depends(get_session)) -> dict[str, Any]:
    elections = list(session.exec(select(Election).order_by(Election.cycle.desc())).all())
    races = list(session.exec(select(Race).order_by(Race.id)).all())
    races_by_election: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for r in races:
        races_by_election[r.election_id].append(
            {
                "id": r.id,
                "slug": r.slug,
                "office": r.office,
                "name": r.name,
                "scope": r.scope,
                "state_slug": r.state_slug,
                "status": r.status,
                "declared_by_inec": r.declared_by_inec,
                "units_reported": r.units_reported,
                "units_expected": r.units_expected,
                "reporting_pct": compute_reporting_pct(r.units_reported, r.units_expected),
                "last_updated": r.last_updated.isoformat(),
                "last_updated_wat": format_wat(r.last_updated),
            }
        )

    return {
        "elections": [
            {
                "id": e.id,
                "slug": e.slug,
                "name": e.name,
                "date": e.date,
                "type": e.type,
                "cycle": e.cycle,
                "status": e.status,
                "is_demo": e.is_demo,
                "races": races_by_election.get(e.id or 0, []),
            }
            for e in elections
        ]
    }


@app.get("/api/races")
def list_races(
    election: str | None = Query(default=None),
    office: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(Race).join(Election)
    if election:
        if election.isdigit():
            stmt = stmt.where(Election.id == int(election))
        else:
            stmt = stmt.where(Election.slug == election)
    if office:
        stmt = stmt.where(Race.office == office)
    races = list(session.exec(stmt.order_by(Election.cycle.desc(), Race.id)).all())
    elections_map = {e.id: e for e in session.exec(select(Election)).all()}

    return {
        "races": [
            {
                "id": r.id,
                "slug": r.slug,
                "office": r.office,
                "name": r.name,
                "scope": r.scope,
                "state_slug": r.state_slug,
                "district_name": r.district_name,
                "election_id": r.election_id,
                "election_slug": elections_map[r.election_id].slug
                if r.election_id in elections_map
                else None,
                "election_name": elections_map[r.election_id].name
                if r.election_id in elections_map
                else None,
                "cycle": elections_map[r.election_id].cycle
                if r.election_id in elections_map
                else None,
                "status": r.status,
                "declared_by_inec": r.declared_by_inec,
                "units_reported": r.units_reported,
                "units_expected": r.units_expected,
                "reporting_pct": compute_reporting_pct(r.units_reported, r.units_expected),
                "last_updated": r.last_updated.isoformat(),
                "last_updated_wat": format_wat(r.last_updated),
            }
            for r in races
        ]
    }


@app.get("/api/results")
def get_results(
    race: str | None = Query(default=None),
    level: str = Query(default="national", pattern="^(national|state|lga)$"),
    state: str | None = Query(default=None),
    lga: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    race_obj = resolve_race(session, race)
    if race_obj is None:
        raise HTTPException(status_code=404, detail="Race not found")
    if level in ("state", "lga") and not state:
        raise HTTPException(status_code=400, detail="state query parameter is required")
    if level == "lga" and not lga:
        raise HTTPException(status_code=400, detail="lga query parameter is required")

    return build_results_payload(
        session,
        race=race_obj,
        level=level,
        state_slug=state,
        lga_slug=lga,
    )


@app.get("/api/stream")
async def stream_updates(request: Request) -> EventSourceResponse:
    queue = broadcaster.subscribe()

    async def event_generator():
        try:
            initial = {
                "lastUpdated": broadcaster.last_updated.isoformat(),
                "lastUpdatedWat": format_wat(broadcaster.last_updated),
            }
            yield {"event": "update", "data": json.dumps(initial)}
            while True:
                if await request.is_disconnected():
                    break
                try:
                    evt = await asyncio.wait_for(queue.get(), timeout=15.0)
                    payload = {
                        "lastUpdated": evt.get("lastUpdated", datetime.now(UTC).isoformat()),
                        "lastUpdatedWat": format_wat(broadcaster.last_updated),
                        **{k: v for k, v in evt.items() if k not in ("type", "lastUpdated")},
                    }
                    yield {"event": evt.get("type", "update"), "data": json.dumps(payload)}
                except TimeoutError:
                    yield {
                        "event": "ping",
                        "data": json.dumps({"lastUpdated": broadcaster.last_updated.isoformat()}),
                    }
        finally:
            broadcaster.unsubscribe(queue)

    return EventSourceResponse(event_generator())


class ReviewDecisionBody(BaseModel):
    notes: str | None = None
    reject_competing: bool = True


@app.get("/api/admin/review")
def get_admin_review_queue(
    status_filter: str = Query(default="pending", pattern="^(pending|all|conflict|unofficial)$"),
    _admin: str = Depends(require_admin_token),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    stmt = select(DataPoint)
    if status_filter == "pending":
        stmt = stmt.where(DataPoint.status.in_(["unofficial", "conflict"]))  # type: ignore[attr-defined]
    elif status_filter in ("conflict", "unofficial"):
        stmt = stmt.where(DataPoint.status == status_filter)
    dps = list(session.exec(stmt.order_by(DataPoint.fetched_at.desc()).limit(250)).all())

    cands = {c.id: c for c in session.exec(select(Candidate)).all()}
    races = {r.id: r for r in session.exec(select(Race)).all()}

    serialized = []
    conflict_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for dp in dps:
        cand = cands.get(dp.candidate_id)
        race = races.get(dp.race_id)
        entry = {
            "id": dp.id,
            "race_id": dp.race_id,
            "race_name": race.name if race else None,
            "level": dp.level,
            "state_slug": dp.state_slug,
            "lga_slug": dp.lga_slug,
            "ward_slug": dp.ward_slug,
            "pu_code": dp.pu_code,
            "candidate_id": dp.candidate_id,
            "candidate_name": cand.name if cand else None,
            "party": cand.party if cand else None,
            "votes": dp.votes,
            "source_id": dp.source_id,
            "source_kind": dp.source_kind,
            "source_name": dp.source_name,
            "source_url": dp.source_url,
            "fetched_at": dp.fetched_at.isoformat(),
            "fetched_at_wat": format_wat(dp.fetched_at),
            "confidence": dp.confidence,
            "status": dp.status,
            "conflict_key": dp.conflict_key,
            "verified_by": dp.verified_by,
            "verified_at": dp.verified_at.isoformat() if dp.verified_at else None,
            "notes": dp.notes,
        }
        serialized.append(entry)
        if dp.status == "conflict" and dp.conflict_key:
            conflict_groups[dp.conflict_key].append(entry)

    unmapped = list(
        session.exec(
            select(UnmappedUnit)
            .where(UnmappedUnit.resolved == False)  # noqa: E712
            .order_by(UnmappedUnit.created_at.desc())
            .limit(50)
        ).all()
    )
    audit_logs = list(
        session.exec(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(50)).all()
    )

    return {
        "datapoints": serialized,
        "conflicts": [
            {"conflict_key": key, "options": opts} for key, opts in conflict_groups.items()
        ],
        "unmapped_units": [
            {
                "id": u.id,
                "source_id": u.source_id,
                "raw_state": u.raw_state,
                "raw_lga": u.raw_lga,
                "raw_ward": u.raw_ward,
                "raw_pu": u.raw_pu,
                "reason": u.reason,
                "created_at": u.created_at.isoformat(),
                "created_at_wat": format_wat(u.created_at),
            }
            for u in unmapped
        ],
        "audit_logs": [
            {
                "id": a.id,
                "action": a.action,
                "datapoint_id": a.datapoint_id,
                "actor": a.actor,
                "details": a.details,
                "created_at": a.created_at.isoformat(),
                "created_at_wat": format_wat(a.created_at),
            }
            for a in audit_logs
        ],
    }


@app.post("/api/admin/datapoints/{datapoint_id}/verify")
async def verify_datapoint(
    datapoint_id: int,
    body: ReviewDecisionBody | None = None,
    admin_actor: str = Depends(require_admin_token),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    dp = session.get(DataPoint, datapoint_id)
    if dp is None:
        raise HTTPException(status_code=404, detail="DataPoint not found")

    now = datetime.now(UTC)
    dp.status = "verified"
    dp.verified_by = admin_actor
    dp.verified_at = now
    if body and body.notes:
        dp.notes = body.notes
    session.add(dp)

    rejected_competing = 0
    if (body is None or body.reject_competing) and dp.conflict_key:
        competing = session.exec(
            select(DataPoint).where(
                DataPoint.conflict_key == dp.conflict_key,
                DataPoint.id != dp.id,
                DataPoint.status.in_(["unofficial", "conflict"]),  # type: ignore[attr-defined]
            )
        ).all()
        for other in competing:
            other.status = "rejected"
            other.notes = f"Superseded by verified datapoint #{dp.id}"
            session.add(other)
            rejected_competing += 1

    session.add(
        AuditLog(
            action="verify",
            datapoint_id=dp.id,
            actor=admin_actor,
            details=(
                f"Verified datapoint #{dp.id} ({dp.source_id}, votes={dp.votes}) "
                f"for {dp.state_slug}/{dp.lga_slug}/{dp.pu_code}; "
                f"superseded={rejected_competing}"
            ),
            created_at=now,
        )
    )
    session.flush()

    apply_datapoints_for_unit(
        session,
        race_id=dp.race_id,
        level=dp.level,
        state_slug=dp.state_slug,
        lga_slug=dp.lga_slug,
        ward_slug=dp.ward_slug,
        pu_code=dp.pu_code,
    )
    session.commit()
    await broadcaster.publish("update", {"verified_datapoint_id": dp.id})

    return {
        "id": dp.id,
        "status": dp.status,
        "verified_by": dp.verified_by,
        "verified_at": dp.verified_at.isoformat() if dp.verified_at else None,
        "superseded_count": rejected_competing,
    }


@app.post("/api/admin/datapoints/{datapoint_id}/reject")
async def reject_datapoint(
    datapoint_id: int,
    body: ReviewDecisionBody | None = None,
    admin_actor: str = Depends(require_admin_token),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    dp = session.get(DataPoint, datapoint_id)
    if dp is None:
        raise HTTPException(status_code=404, detail="DataPoint not found")

    now = datetime.now(UTC)
    dp.status = "rejected"
    dp.verified_by = admin_actor
    dp.verified_at = now
    if body and body.notes:
        dp.notes = body.notes
    session.add(dp)

    session.add(
        AuditLog(
            action="reject",
            datapoint_id=dp.id,
            actor=admin_actor,
            details=(
                f"Rejected datapoint #{dp.id} ({dp.source_id}, votes={dp.votes}) "
                f"for {dp.state_slug}/{dp.lga_slug}/{dp.pu_code}"
            ),
            created_at=now,
        )
    )
    session.flush()

    apply_datapoints_for_unit(
        session,
        race_id=dp.race_id,
        level=dp.level,
        state_slug=dp.state_slug,
        lga_slug=dp.lga_slug,
        ward_slug=dp.ward_slug,
        pu_code=dp.pu_code,
    )
    session.commit()
    await broadcaster.publish("update", {"rejected_datapoint_id": dp.id})

    return {"id": dp.id, "status": dp.status}


@app.post("/api/ingest/run")
async def trigger_ingest_run(
    _admin: str = Depends(require_admin_token),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    report = await run_ingest_once(session, demo_mode=True)
    return {
        "adapters_run": report.adapters_run,
        "documents_fetched": report.documents_fetched,
        "results_parsed": report.results_parsed,
        "datapoints_created": report.datapoints_created,
        "unmapped_logged": report.unmapped_logged,
        "errors": report.errors,
    }
