from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from collections.abc import Callable
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlmodel import Session, select
from sse_starlette.sse import EventSourceResponse

from app.analytics.collector import (
    BufferedAnalyticsEvent,
    analytics_collector,
    run_analytics_background_loop,
)
from app.analytics.geo import geo_lookup
from app.analytics.privacy import (
    bucket_screen_width,
    classify_referrer,
    compute_visitor_hash,
    daily_salt_store,
    is_bot_ua,
    parse_user_agent,
    sanitize_and_parse_path,
    wat_day_for,
)
from app.analytics.service import build_analytics_health, build_analytics_summary
from app.auth import (
    AccountLockedError,
    InvalidCredentialsError,
    authenticate_user,
    create_access_token,
    create_admin_user,
    ensure_utc,
    require_role,
    validate_startup_security,
)
from app.brand import get_brand
from app.cache import (
    ADMIN_CACHE_CONTROL,
    PUBLIC_CACHE_CONTROL,
    compute_strong_etag,
    etag_matches,
    result_cache,
)
from app.config import APP_DATA_DIR, get_settings
from app.db import check_db_ready, dispose_engines, get_engine, get_session, init_db
from app.events import SSE_HEARTBEAT_SECONDS, SSE_RETRY_MS, broadcaster
from app.ingest.circuit_breaker import SourceCircuitBreaker
from app.ingest.registry import default_registry
from app.ingest.runner import compute_datapoint_content_hash, run_ingest_once, run_ingest_watch
from app.models import (
    LGA,
    AdminUser,
    AuditLog,
    Candidate,
    DataPoint,
    Election,
    PollingUnit,
    Race,
    ResultRow,
    SourceStatus,
    State,
    UnmappedUnit,
    Ward,
)
from app.observability import (
    RequestIdObservabilityMiddleware,
    configure_logging,
    render_metrics,
    sync_circuit_metrics_from_db,
)
from app.parties import list_parties_payload
from app.redis_client import check_redis_ready, get_sync_redis, reset_redis_clients
from app.results.engine import compute_reporting_pct
from app.results.service import (
    apply_datapoints_for_unit,
    build_chamber_payload,
    build_polling_unit_summary,
    build_polling_units_page,
    build_results_payload,
    build_state_history_payload,
    format_wat,
    get_or_generate_polling_unit_result,
    normalise_pu_code,
    resolve_race,
)
from app.security import RateLimiter, SecurityMiddleware, resolve_client_ip_from_request
from app.situation import admin_api as situation_admin_api
from app.situation import agent_api as situation_agent_api
from app.situation.room import api as situation_room_api
from app.situation.room import desk as situation_room_desk

brand = get_brand()
logger = logging.getLogger(f"{brand.logger_name}.main")

rate_limiter = RateLimiter()


def _no_store_response(data: Any, status_code: int = 200) -> Response:
    body = json.dumps(data, separators=(",", ":"), ensure_ascii=False, default=str).encode("utf-8")
    return Response(
        content=body,
        status_code=status_code,
        media_type="application/json",
        headers={"Cache-Control": ADMIN_CACHE_CONTROL},
    )


def _public_etag_response(
    request: Request,
    *,
    cache_key: str,
    endpoint: str,
    loader: Callable[[], dict[str, Any]],
) -> Response:
    body_bytes, etag, cache_status = result_cache.get_or_compute(
        cache_key,
        endpoint=endpoint,
        loader=loader,
    )
    if_none_match = request.headers.get("if-none-match")
    if etag_matches(if_none_match, etag):
        return Response(
            status_code=status.HTTP_304_NOT_MODIFIED,
            headers={
                "ETag": etag,
                "Cache-Control": PUBLIC_CACHE_CONTROL,
                "X-Cache": cache_status,
            },
        )
    return Response(
        content=body_bytes,
        status_code=status.HTTP_200_OK,
        media_type="application/json",
        headers={
            "ETag": etag,
            "Cache-Control": PUBLIC_CACHE_CONTROL,
            "X-Cache": cache_status,
        },
    )


@lru_cache(maxsize=8)
def _cached_static_bytes_etag(cache_id: str) -> tuple[bytes, str]:
    if cache_id == "brand":
        payload: Any = brand.to_public_dict()
    elif cache_id == "parties":
        payload = list_parties_payload()
    elif cache_id == "admin_units":
        path = APP_DATA_DIR / "admin-units.json"
        with path.open("r", encoding="utf-8") as fh:
            payload = json.load(fh)
    else:
        raise ValueError(f"Unknown static payload id: {cache_id}")
    body_bytes = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return body_bytes, compute_strong_etag(body_bytes)


def _static_etag_response(request: Request, cache_id: str) -> Response:
    body_bytes, etag = _cached_static_bytes_etag(cache_id)
    if etag_matches(request.headers.get("if-none-match"), etag):
        return Response(
            status_code=status.HTTP_304_NOT_MODIFIED,
            headers={"ETag": etag, "Cache-Control": PUBLIC_CACHE_CONTROL},
        )
    return Response(
        content=body_bytes,
        status_code=status.HTTP_200_OK,
        media_type="application/json",
        headers={"ETag": etag, "Cache-Control": PUBLIC_CACHE_CONTROL},
    )


def _request_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    cfg = get_settings()
    configure_logging(cfg.LOG_LEVEL)
    validate_startup_security(cfg)
    init_db()
    rate_limiter._redis = get_sync_redis(cfg)
    await broadcaster.start_redis_listener()

    stop_event = asyncio.Event()
    ingest_task: asyncio.Task[None] | None = None
    if cfg.INGEST_ENABLED:
        engine = get_engine()
        ingest_task = asyncio.create_task(
            run_ingest_watch(
                engine,
                interval_seconds=cfg.INGEST_INTERVAL_SECONDS,
                stop_event=stop_event,
            )
        )
    analytics_task = asyncio.create_task(
        run_analytics_background_loop(stop_event, collector=analytics_collector)
    )

    try:
        yield
    finally:
        stop_event.set()
        if ingest_task is not None:
            ingest_task.cancel()
            with suppress(asyncio.CancelledError):
                await ingest_task
        analytics_task.cancel()
        with suppress(asyncio.CancelledError):
            await analytics_task
        if analytics_collector.pending_count() > 0:
            analytics_collector.flush()
        await broadcaster.stop_redis_listener()
        reset_redis_clients()
        dispose_engines()


settings = get_settings()
app = FastAPI(
    title=f"{brand.product_name} API",
    version="0.2.0",
    description=f"{brand.tagline} — {brand.social.description}",
    contact={
        "name": brand.credits.text,
        "url": brand.credits.url,
        "email": brand.contact_email,
    },
    lifespan=lifespan,
)

# Middleware execution order is reverse of registration order:
# RequestIdObservabilityMiddleware -> SecurityMiddleware -> CORSMiddleware -> FastAPI router
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "If-None-Match",
        "X-Request-ID",
        "X-Analytics-Test",
        "X-Device-ID",
        "X-Capture-Time",
    ],
    expose_headers=["ETag", "X-Request-ID", "Cache-Control", "Retry-After"],
)
app.add_middleware(SecurityMiddleware, rate_limiter=rate_limiter)
app.add_middleware(RequestIdObservabilityMiddleware)

app.include_router(situation_admin_api.router)
app.include_router(situation_agent_api.router)
app.include_router(situation_room_api.router)
app.include_router(situation_room_desk.router)


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {
        "status": "ok",
        "timestamp": datetime.now(UTC).isoformat(),
    }


@app.get("/readyz")
def readyz() -> Response:
    db_ok = check_db_ready()
    redis_status = check_redis_ready()
    ready = db_ok and redis_status in ("ok", "not_configured")
    payload = {
        "status": "ready" if ready else "not_ready",
        "checks": {
            "database": "ok" if db_ok else "error",
            "redis": redis_status,
        },
        "timestamp": datetime.now(UTC).isoformat(),
    }
    return Response(
        content=json.dumps(payload),
        status_code=status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE,
        media_type="application/json",
        headers={"Cache-Control": ADMIN_CACHE_CONTROL},
    )


@app.get("/metrics")
def metrics(session: Session = Depends(get_session)) -> Response:
    sync_circuit_metrics_from_db(session)
    return Response(
        content=render_metrics(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
        headers={"Cache-Control": ADMIN_CACHE_CONTROL},
    )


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
def get_brand_info(request: Request) -> Response:
    return _static_etag_response(request, "brand")


@app.get("/api/parties")
def get_parties(request: Request) -> Response:
    return _static_etag_response(request, "parties")


@app.get("/api/geo/admin-units")
def get_admin_units(request: Request) -> Response:
    return _static_etag_response(request, "admin_units")


@app.get("/api/elections")
def list_elections(
    request: Request,
    include_districts: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> Response:
    def _load() -> dict[str, Any]:
        total = int(session.exec(select(func.count()).select_from(Election)).one())
        elections = list(
            session.exec(
                select(Election)
                .order_by(Election.cycle.desc(), Election.date.desc(), Election.id)
                .offset(offset)
                .limit(limit)
            ).all()
        )
        election_ids = [e.id for e in elections if e.id is not None]

        # Count races per (election_id, office) cleanly without pulling 1,500+ rows unless requested
        office_counts_rows = (
            list(
                session.exec(
                    select(Race.election_id, Race.office, func.count())
                    .where(Race.election_id.in_(election_ids))  # type: ignore[attr-defined]
                    .group_by(Race.election_id, Race.office)
                ).all()
            )
            if election_ids
            else []
        )
        office_counts_by_el: dict[int, dict[str, int]] = defaultdict(dict)
        for el_id, off, cnt in office_counts_rows:
            office_counts_by_el[el_id][off] = int(cnt)

        race_stmt = select(Race).where(Race.election_id.in_(election_ids))  # type: ignore[attr-defined]
        if not include_districts:
            race_stmt = race_stmt.where(Race.office.in_(("presidential", "governorship")))  # type: ignore[attr-defined]
        races = list(session.exec(race_stmt.order_by(Race.id)).all()) if election_ids else []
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
                    "district_slug": r.district_slug,
                    "district_name": r.district_name,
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
                    "is_off_cycle": e.is_off_cycle,
                    "state_slug": e.state_slug,
                    "prior_election_slug": e.prior_election_slug,
                    "office_counts": office_counts_by_el.get(e.id or 0, {}),
                    "races": races_by_election.get(e.id or 0, []),
                }
                for e in elections
            ],
            "pagination": {
                "limit": limit,
                "offset": offset,
                "total": total,
                "has_more": (offset + len(elections)) < total,
            },
        }

    return _public_etag_response(
        request,
        cache_key=f"elections:{int(include_districts)}:{limit}:{offset}",
        endpoint="/api/elections",
        loader=_load,
    )


@app.get("/api/races")
def list_races(
    request: Request,
    election: str | None = Query(default=None, max_length=64),
    office: str | None = Query(default=None, max_length=64),
    state: str | None = Query(default=None, max_length=64, pattern=r"^[a-z0-9-]+$"),
    district: str | None = Query(default=None, max_length=128, pattern=r"^[a-z0-9-]+$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> Response:
    def _load() -> dict[str, Any]:
        stmt = select(Race).join(Election)
        if election:
            if election.isdigit():
                stmt = stmt.where(Election.id == int(election))
            else:
                stmt = stmt.where(Election.slug == election)
        if office:
            stmt = stmt.where(Race.office == office)
        if state:
            stmt = stmt.where(Race.state_slug == state)
        if district:
            stmt = stmt.where(Race.district_slug == district)

        all_matching = list(session.exec(stmt.order_by(Election.cycle.desc(), Race.id)).all())
        total = len(all_matching)
        races = all_matching[offset : offset + limit]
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
                    "district_slug": r.district_slug,
                    "district_name": r.district_name,
                    "constituency_id": r.constituency_id,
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
            ],
            "pagination": {
                "limit": limit,
                "offset": offset,
                "total": total,
                "has_more": (offset + len(races)) < total,
            },
        }

    cache_key = (
        f"races:{election or ''}:{office or ''}:{state or ''}:{district or ''}:{limit}:{offset}"
    )
    return _public_etag_response(
        request,
        cache_key=cache_key,
        endpoint="/api/races",
        loader=_load,
    )


@app.get("/api/chamber")
def get_chamber_overview(
    request: Request,
    office: str = Query(
        pattern="^(governorship|senate|house_of_reps|state_assembly|area_council)$"
    ),
    election: str | None = Query(default=None, max_length=64),
    state: str | None = Query(default=None, max_length=64, pattern=r"^[a-z0-9-]+$"),
    session: Session = Depends(get_session),
) -> Response:
    def _load() -> dict[str, Any]:
        if state:
            st_obj = session.get(State, state)
            if st_obj is None:
                raise HTTPException(status_code=404, detail="State not found")
        return build_chamber_payload(
            session,
            election_slug=election,
            office=office,
            state_slug=state,
        )

    cache_key = f"chamber:{election or ''}:{office}:{state or ''}"
    return _public_etag_response(
        request,
        cache_key=cache_key,
        endpoint="/api/chamber",
        loader=_load,
    )


@app.get("/api/constituency-results")
def get_constituency_results(
    request: Request,
    office: str = Query(pattern="^(senate|house_of_reps|state_assembly|area_council)$"),
    state: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    district: str = Query(min_length=1, max_length=128, pattern=r"^[a-z0-9-]+$"),
    election: str = Query(default="2027", max_length=64),
    session: Session = Depends(get_session),
) -> Response:
    def _load() -> dict[str, Any]:
        race_obj = session.exec(
            select(Race)
            .join(Election)
            .where(
                Election.slug == election,
                Race.office == office,
                Race.state_slug == state,
                Race.district_slug == district,
            )
        ).first()
        if race_obj is None:
            raise HTTPException(status_code=404, detail="Constituency race not found")
        return build_results_payload(
            session,
            race=race_obj,
            level="constituency",
            state_slug=state,
        )

    cache_key = f"const-results:{election}:{office}:{state}:{district}"
    return _public_etag_response(
        request,
        cache_key=cache_key,
        endpoint="/api/constituency-results",
        loader=_load,
    )


@app.get("/api/states/{state_slug}/history")
def get_state_history(
    request: Request,
    state_slug: str,
    session: Session = Depends(get_session),
) -> Response:
    def _load() -> dict[str, Any]:
        st_obj = session.get(State, state_slug)
        if st_obj is None:
            raise HTTPException(status_code=404, detail="State not found")
        return build_state_history_payload(session, state_slug=state_slug)

    return _public_etag_response(
        request,
        cache_key=f"state-history:{state_slug}",
        endpoint="/api/states/history",
        loader=_load,
    )


@app.get("/api/results")
def get_results(
    request: Request,
    race: str | None = Query(default=None, max_length=64),
    level: str = Query(default="national", pattern="^(national|constituency|state|lga|ward)$"),
    state: str | None = Query(default=None, max_length=64, pattern=r"^[a-z0-9-]+$"),
    lga: str | None = Query(default=None, max_length=64, pattern=r"^[a-z0-9-]+$"),
    ward: str | None = Query(default=None, max_length=128, pattern=r"^[a-z0-9-]+$"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> Response:
    if level in ("state", "lga", "ward") and not state:
        raise HTTPException(status_code=400, detail="state query parameter is required")
    if level in ("lga", "ward") and not lga:
        raise HTTPException(status_code=400, detail="lga query parameter is required")
    if level == "ward" and not ward:
        raise HTTPException(status_code=400, detail="ward query parameter is required")

    def _load() -> dict[str, Any]:
        race_obj = resolve_race(session, race)
        if race_obj is None:
            raise HTTPException(status_code=404, detail="Race not found")
        return build_results_payload(
            session,
            race=race_obj,
            level=level,
            state_slug=state,
            lga_slug=lga,
            ward_slug=ward,
            limit=limit,
            offset=offset,
        )

    cache_key = (
        f"results:q:{race or ''}:{level}:{state or ''}:{lga or ''}:{ward or ''}:{limit}:{offset}"
    )
    return _public_etag_response(
        request,
        cache_key=cache_key,
        endpoint="/api/results",
        loader=_load,
    )


@app.get("/api/results/polling-units")
def get_polling_units_paginated(
    request: Request,
    race: str | None = Query(default=None, max_length=64),
    state: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    lga: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    ward: str | None = Query(default=None, max_length=128, pattern=r"^[a-z0-9-]+$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> Response:
    def _load() -> dict[str, Any]:
        race_obj = resolve_race(session, race)
        if race_obj is None:
            raise HTTPException(status_code=404, detail="Race not found")
        return build_polling_units_page(
            session,
            race=race_obj,
            state_slug=state,
            lga_slug=lga,
            ward_slug=ward,
            limit=limit,
            offset=offset,
        )

    cache_key = f"pu:q:{race or ''}:{state}:{lga}:{ward or ''}:{limit}:{offset}"
    return _public_etag_response(
        request,
        cache_key=cache_key,
        endpoint="/api/results/polling-units",
        loader=_load,
    )


@app.get("/api/results/polling-units/summary")
def get_polling_unit_summary(
    request: Request,
    race: str | None = Query(default=None, max_length=64),
    race_id: str | None = Query(default=None, max_length=64),
    state: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    lga: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    session: Session = Depends(get_session),
) -> Response:
    """Compact result for every unit in an LGA, matching the PU page and panel exactly."""
    race_key = race or race_id

    def _load() -> dict[str, Any]:
        race_obj = resolve_race(session, race_key)
        if race_obj is None:
            raise HTTPException(status_code=404, detail="Race not found")
        return build_polling_unit_summary(session, race=race_obj, state_slug=state, lga_slug=lga)

    return _public_etag_response(
        request,
        cache_key=f"pu-summary:q:{race_key or ''}:{state}:{lga}",
        endpoint="/api/results/polling-units/summary",
        loader=_load,
    )


@app.get("/api/results/polling-unit")
def get_single_polling_unit_result(
    request: Request,
    race: str | None = Query(default=None, max_length=64),
    state: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    lga: str = Query(min_length=1, max_length=64, pattern=r"^[a-z0-9-]+$"),
    ward: str | None = Query(default=None, max_length=128, pattern=r"^[a-z0-9-]+$"),
    pu_code: str = Query(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9/_ -]+$"),
    session: Session = Depends(get_session),
) -> Response:
    norm_code = normalise_pu_code(pu_code)

    def _load() -> dict[str, Any]:
        race_obj = resolve_race(session, race)
        if race_obj is None:
            raise HTTPException(status_code=404, detail="Race not found")
        payload = get_or_generate_polling_unit_result(
            session,
            race=race_obj,
            state_slug=state,
            lga_slug=lga,
            ward_slug=ward,
            pu_code=pu_code,
        )
        if payload is None:
            raise HTTPException(status_code=404, detail="Polling unit not found")
        return payload

    cache_key = f"pu-single:q:{race or ''}:{state}:{lga}:{ward or ''}:{norm_code}"
    return _public_etag_response(
        request,
        cache_key=cache_key,
        endpoint="/api/results/polling-unit",
        loader=_load,
    )


@app.get("/api/stream")
async def stream_updates(
    request: Request,
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    last_event_id_query: str | None = Query(default=None, alias="last_event_id"),
) -> EventSourceResponse:
    resume_id = last_event_id or last_event_id_query
    queue = broadcaster.subscribe()

    async def event_generator():
        try:
            missed = broadcaster.get_events_after(resume_id)
            if missed:
                for evt in missed:
                    evt_ts = evt.get("lastUpdated", broadcaster.last_updated.isoformat())
                    parsed_ts = datetime.fromisoformat(evt_ts)
                    payload = {
                        "lastUpdated": evt_ts,
                        "lastUpdatedWat": format_wat(parsed_ts),
                        **{k: v for k, v in evt.items() if k not in ("id", "type", "lastUpdated")},
                    }
                    yield {
                        "id": str(evt["id"]),
                        "event": evt.get("type", "update"),
                        "data": json.dumps(payload),
                        "retry": SSE_RETRY_MS,
                    }
            else:
                initial_id = max(1, broadcaster.current_event_id())
                initial = {
                    "lastUpdated": broadcaster.last_updated.isoformat(),
                    "lastUpdatedWat": format_wat(broadcaster.last_updated),
                }
                yield {
                    "id": str(initial_id),
                    "event": "update",
                    "data": json.dumps(initial),
                    "retry": SSE_RETRY_MS,
                }

            while True:
                if await request.is_disconnected():
                    break
                try:
                    evt = await asyncio.wait_for(queue.get(), timeout=SSE_HEARTBEAT_SECONDS)
                    evt_ts = evt.get("lastUpdated", datetime.now(UTC).isoformat())
                    parsed_ts = datetime.fromisoformat(evt_ts)
                    payload = {
                        "lastUpdated": evt_ts,
                        "lastUpdatedWat": format_wat(parsed_ts),
                        **{k: v for k, v in evt.items() if k not in ("id", "type", "lastUpdated")},
                    }
                    yield {
                        "id": str(evt.get("id", broadcaster.current_event_id())),
                        "event": evt.get("type", "update"),
                        "data": json.dumps(payload),
                        "retry": SSE_RETRY_MS,
                    }
                except TimeoutError:
                    yield {"comment": "heartbeat"}
        finally:
            broadcaster.unsubscribe(queue)

    return EventSourceResponse(
        event_generator(),
        ping=3600,  # explicit 15s heartbeat comment handled in generator above
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


class LoginBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ReviewDecisionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notes: str | None = Field(default=None, max_length=500)
    reject_competing: bool = True


class ReleaseQuarantineBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notes: str | None = Field(default=None, max_length=500)
    verify: bool = False


class CreateUserBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=256)
    role: Literal["viewer", "reviewer", "admin"] = "reviewer"


class UpdateUserBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["viewer", "reviewer", "admin"] | None = None
    is_active: bool | None = None
    unlock: bool = False


class OverrideResultBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    race: str | int | None = None
    race_id: int | None = None
    level: Literal["pu", "ward", "lga", "state"] = "pu"
    state_slug: str = Field(min_length=1, max_length=64)
    lga_slug: str | None = Field(default=None, max_length=64)
    ward_slug: str | None = Field(default=None, max_length=128)
    pu_code: str | None = Field(default=None, max_length=64)
    votes: dict[str, int] = Field(min_length=1)
    reason: str = Field(min_length=1, max_length=500)
    registered_voters: int | None = Field(default=None, ge=0)
    accredited_voters: int | None = Field(default=None, ge=0)
    rejected_votes: int | None = Field(default=None, ge=0)


class RetractDecisionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notes: str | None = Field(default=None, max_length=500)
    reason: str | None = Field(default=None, max_length=500)


class CollectAnalyticsBody(BaseModel):
    model_config = ConfigDict(extra="ignore")

    path: str = Field(default="/", min_length=1, max_length=512)
    referrer: str | None = Field(default=None, max_length=512)
    utm_source: str | None = Field(default=None, max_length=128)
    utm_medium: str | None = Field(default=None, max_length=128)
    utm_campaign: str | None = Field(default=None, max_length=128)
    screen_width: int | None = Field(default=None, ge=0, le=20_000)
    event_type: Literal["pageview", "leave"] = "pageview"
    duration_s: float | None = Field(default=None, ge=0.0, le=86_400.0)
    pageview_id: str = Field(min_length=1, max_length=64)


@app.post("/api/auth/login")
def login(
    body: LoginBody,
    session: Session = Depends(get_session),
) -> Response:
    try:
        user = authenticate_user(
            session,
            username=body.username,
            password=body.password,
        )
    except AccountLockedError as exc:
        return Response(
            content=json.dumps({"detail": str(exc)}),
            status_code=status.HTTP_423_LOCKED,
            media_type="application/json",
            headers={
                "Cache-Control": ADMIN_CACHE_CONTROL,
                "Retry-After": str(exc.retry_after_seconds),
            },
        )
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    token, expires_in = create_access_token(user)
    return _no_store_response(
        {
            "access_token": token,
            "token_type": "bearer",
            "expires_in": expires_in,
            "user": {
                "id": user.id,
                "username": user.username,
                "role": user.role,
            },
        }
    )


@app.get("/api/auth/me")
def get_me(user: AdminUser = Depends(require_role("viewer"))) -> Response:
    return _no_store_response(
        {
            "id": user.id,
            "username": user.username,
            "role": user.role,
            "is_active": user.is_active,
        }
    )


def _serialize_datapoint(
    dp: DataPoint,
    cands: dict[int | None, Candidate],
    races: dict[int | None, Race],
) -> dict[str, Any]:
    cand = cands.get(dp.candidate_id)
    race = races.get(dp.race_id)
    return {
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
        "registered_voters": dp.registered_voters,
        "accredited_voters": dp.accredited_voters,
        "valid_votes": dp.valid_votes,
        "rejected_votes": dp.rejected_votes,
        "source_id": dp.source_id,
        "source_kind": dp.source_kind,
        "source_name": dp.source_name,
        "source_url": dp.source_url,
        "fetched_at": dp.fetched_at.isoformat(),
        "fetched_at_wat": format_wat(dp.fetched_at),
        "confidence": dp.confidence,
        "status": dp.status,
        "conflict_key": dp.conflict_key,
        "quarantine_reasons": dp.quarantine_reasons or [],
        "verified_by": dp.verified_by,
        "verified_at": dp.verified_at.isoformat() if dp.verified_at else None,
        "notes": dp.notes,
    }


@app.get("/api/admin/review")
def get_admin_review_queue(
    status_filter: str = Query(
        default="pending", pattern="^(pending|all|conflict|unofficial|quarantined)$"
    ),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    audit_limit: int = Query(default=50, ge=1, le=200),
    audit_offset: int = Query(default=0, ge=0),
    _user: AdminUser = Depends(require_role("viewer")),
    session: Session = Depends(get_session),
) -> Response:
    stmt = select(DataPoint)
    if status_filter == "pending":
        stmt = stmt.where(DataPoint.status.in_(["unofficial", "conflict"]))  # type: ignore[attr-defined]
    elif status_filter in ("conflict", "unofficial", "quarantined"):
        stmt = stmt.where(DataPoint.status == status_filter)

    total_dps = int(session.exec(select(func.count()).select_from(stmt.subquery())).one())
    dps = list(
        session.exec(stmt.order_by(DataPoint.fetched_at.desc()).offset(offset).limit(limit)).all()
    )

    cands = {c.id: c for c in session.exec(select(Candidate)).all()}
    races = {r.id: r for r in session.exec(select(Race)).all()}

    serialized = [_serialize_datapoint(dp, cands, races) for dp in dps]

    conflict_dps = list(
        session.exec(
            select(DataPoint)
            .where(DataPoint.status == "conflict")
            .order_by(DataPoint.fetched_at.desc())
            .limit(200)
        ).all()
    )
    conflict_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for dp in conflict_dps:
        if dp.conflict_key:
            conflict_groups[dp.conflict_key].append(_serialize_datapoint(dp, cands, races))

    quarantined_dps = list(
        session.exec(
            select(DataPoint)
            .where(DataPoint.status == "quarantined")
            .order_by(DataPoint.fetched_at.desc())
            .limit(limit)
        ).all()
    )

    unmapped = list(
        session.exec(
            select(UnmappedUnit)
            .where(UnmappedUnit.resolved == False)  # noqa: E712
            .order_by(UnmappedUnit.created_at.desc())
            .limit(50)
        ).all()
    )
    total_audit = int(session.exec(select(func.count()).select_from(AuditLog)).one())
    audit_logs = list(
        session.exec(
            select(AuditLog)
            .order_by(AuditLog.created_at.desc())
            .offset(audit_offset)
            .limit(audit_limit)
        ).all()
    )
    auto_resolved_logs = list(
        session.exec(
            select(AuditLog)
            .where(AuditLog.action == "conflict_auto_resolved")
            .order_by(AuditLog.created_at.desc())
            .limit(50)
        ).all()
    )
    published_dps = list(
        session.exec(
            select(DataPoint)
            .where(DataPoint.status.in_(["unofficial", "verified"]))  # type: ignore[attr-defined]
            .order_by(DataPoint.fetched_at.desc())
            .limit(60)
        ).all()
    )

    return _no_store_response(
        {
            "datapoints": serialized,
            "published_datapoints": [
                _serialize_datapoint(dp, cands, races) for dp in published_dps
            ],
            "pagination": {
                "limit": limit,
                "offset": offset,
                "total": total_dps,
                "has_more": (offset + len(serialized)) < total_dps,
            },
            "conflicts": [
                {"conflict_key": key, "options": opts} for key, opts in conflict_groups.items()
            ],
            "auto_resolved_conflicts": [
                {
                    "id": a.id,
                    "action": a.action,
                    "datapoint_id": a.datapoint_id,
                    "actor": a.actor,
                    "before_json": a.before_json,
                    "after_json": a.after_json,
                    "details": a.details,
                    "created_at": a.created_at.isoformat(),
                    "created_at_wat": format_wat(a.created_at),
                }
                for a in auto_resolved_logs
            ],
            "quarantined": [_serialize_datapoint(dp, cands, races) for dp in quarantined_dps],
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
                    "actor_role": a.actor_role,
                    "before_json": a.before_json,
                    "after_json": a.after_json,
                    "details": a.details,
                    "request_id": a.request_id,
                    "created_at": a.created_at.isoformat(),
                    "created_at_wat": format_wat(a.created_at),
                }
                for a in audit_logs
            ],
            "audit_pagination": {
                "limit": audit_limit,
                "offset": audit_offset,
                "total": total_audit,
                "has_more": (audit_offset + len(audit_logs)) < total_audit,
            },
        }
    )


@app.get("/api/admin/quarantine")
def get_quarantined_datapoints(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: AdminUser = Depends(require_role("viewer")),
    session: Session = Depends(get_session),
) -> Response:
    base_stmt = select(DataPoint).where(DataPoint.status == "quarantined")
    total = int(session.exec(select(func.count()).select_from(base_stmt.subquery())).one())
    dps = list(
        session.exec(
            base_stmt.order_by(DataPoint.fetched_at.desc()).offset(offset).limit(limit)
        ).all()
    )
    cands = {c.id: c for c in session.exec(select(Candidate)).all()}
    races = {r.id: r for r in session.exec(select(Race)).all()}
    items = [_serialize_datapoint(dp, cands, races) for dp in dps]
    return _no_store_response(
        {
            "items": items,
            "pagination": {
                "limit": limit,
                "offset": offset,
                "total": total,
                "has_more": (offset + len(items)) < total,
            },
        }
    )


@app.get("/api/admin/audit-logs")
def get_audit_logs(
    action: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: AdminUser = Depends(require_role("viewer")),
    session: Session = Depends(get_session),
) -> Response:
    stmt = select(AuditLog)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    total = int(session.exec(select(func.count()).select_from(stmt.subquery())).one())
    logs = list(
        session.exec(stmt.order_by(AuditLog.created_at.desc()).offset(offset).limit(limit)).all()
    )
    items = [
        {
            "id": a.id,
            "action": a.action,
            "datapoint_id": a.datapoint_id,
            "actor": a.actor,
            "actor_role": a.actor_role,
            "before_json": a.before_json,
            "after_json": a.after_json,
            "details": a.details,
            "request_id": a.request_id,
            "created_at": a.created_at.isoformat(),
            "created_at_wat": format_wat(a.created_at),
        }
        for a in logs
    ]
    return _no_store_response(
        {
            "items": items,
            "pagination": {
                "limit": limit,
                "offset": offset,
                "total": total,
                "has_more": (offset + len(items)) < total,
            },
        }
    )


@app.get("/api/admin/sources")
def get_admin_sources(
    _user: AdminUser = Depends(require_role("viewer")),
    session: Session = Depends(get_session),
) -> Response:
    db_statuses = {row.source_id: row for row in session.exec(select(SourceStatus)).all()}
    sources_payload = []
    seen_ids: set[str] = set()

    for adapter in default_registry.list():
        seen_ids.add(adapter.id)
        st = db_statuses.get(adapter.id)
        sources_payload.append(
            {
                "source_id": adapter.id,
                "source_name": adapter.name,
                "source_kind": adapter.kind,
                "base_url": adapter.base_url,
                "circuit_state": st.circuit_state if st else "closed",
                "failure_count": st.failure_count if st else 0,
                "consecutive_successes": st.consecutive_successes if st else 0,
                "last_failure_at": st.last_failure_at.isoformat()
                if st and st.last_failure_at
                else None,
                "opened_at": st.opened_at.isoformat() if st and st.opened_at else None,
                "next_retry_at": st.next_retry_at.isoformat() if st and st.next_retry_at else None,
                "last_success_at": st.last_success_at.isoformat()
                if st and st.last_success_at
                else None,
                "last_error": st.last_error if st else None,
                "total_successes": st.total_successes if st else 0,
                "total_failures": st.total_failures if st else 0,
                "total_quarantines": st.total_quarantines if st else 0,
            }
        )

    for sid, st in db_statuses.items():
        if sid in seen_ids:
            continue
        sources_payload.append(
            {
                "source_id": st.source_id,
                "source_name": st.source_name,
                "source_kind": st.source_kind,
                "base_url": None,
                "circuit_state": st.circuit_state,
                "failure_count": st.failure_count,
                "consecutive_successes": st.consecutive_successes,
                "last_failure_at": st.last_failure_at.isoformat() if st.last_failure_at else None,
                "opened_at": st.opened_at.isoformat() if st.opened_at else None,
                "next_retry_at": st.next_retry_at.isoformat() if st.next_retry_at else None,
                "last_success_at": st.last_success_at.isoformat() if st.last_success_at else None,
                "last_error": st.last_error,
                "total_successes": st.total_successes,
                "total_failures": st.total_failures,
                "total_quarantines": st.total_quarantines,
            }
        )

    return _no_store_response({"sources": sources_payload})


@app.post("/api/admin/sources/{source_id}/reset")
def reset_admin_source_circuit(
    source_id: str,
    request: Request,
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    breaker = SourceCircuitBreaker()
    existing = session.get(SourceStatus, source_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Source status not found")
    before = {"circuit_state": existing.circuit_state, "failure_count": existing.failure_count}
    updated = breaker.reset_circuit(session, source_id=source_id)
    assert updated is not None
    session.add(
        AuditLog(
            action="circuit_reset",
            actor=user.username,
            actor_role=user.role,
            before_json=before,
            after_json={"circuit_state": updated.circuit_state, "failure_count": 0},
            details=f"Reset circuit breaker for source {source_id}",
            request_id=_request_id(request),
            created_at=datetime.now(UTC),
        )
    )
    session.commit()
    return _no_store_response({"source_id": source_id, "circuit_state": updated.circuit_state})


@app.post("/api/admin/datapoints/{datapoint_id}/verify")
async def verify_datapoint(
    datapoint_id: int,
    request: Request,
    body: ReviewDecisionBody | None = None,
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    dp = session.get(DataPoint, datapoint_id)
    if dp is None:
        raise HTTPException(status_code=404, detail="DataPoint not found")
    if dp.status == "quarantined":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Datapoint is quarantined; release from quarantine before verifying.",
        )

    before = {
        "status": dp.status,
        "votes": dp.votes,
        "verified_by": dp.verified_by,
        "notes": dp.notes,
    }
    now = datetime.now(UTC)
    dp.status = "verified"
    dp.verified_by = user.username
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
            other_before = {"status": other.status, "notes": other.notes}
            other.status = "rejected"
            other.notes = f"Superseded by verified datapoint #{dp.id}"
            session.add(other)
            session.add(
                AuditLog(
                    action="reject",
                    datapoint_id=other.id,
                    actor=user.username,
                    actor_role=user.role,
                    before_json=other_before,
                    after_json={"status": "rejected", "notes": other.notes},
                    details=f"Superseded datapoint #{other.id} by verification of #{dp.id}",
                    request_id=_request_id(request),
                    created_at=now,
                )
            )
            rejected_competing += 1

    after = {
        "status": dp.status,
        "votes": dp.votes,
        "verified_by": dp.verified_by,
        "notes": dp.notes,
    }
    session.add(
        AuditLog(
            action="verify",
            datapoint_id=dp.id,
            actor=user.username,
            actor_role=user.role,
            before_json=before,
            after_json=after,
            details=(
                f"Verified datapoint #{dp.id} ({dp.source_id}, votes={dp.votes}) "
                f"for {dp.state_slug}/{dp.lga_slug}/{dp.pu_code}; "
                f"superseded={rejected_competing}"
            ),
            request_id=_request_id(request),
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
    result_cache.invalidate()
    await broadcaster.publish("update", {"verified_datapoint_id": dp.id})

    return _no_store_response(
        {
            "id": dp.id,
            "status": dp.status,
            "verified_by": dp.verified_by,
            "verified_at": dp.verified_at.isoformat() if dp.verified_at else None,
            "superseded_count": rejected_competing,
        }
    )


@app.post("/api/admin/datapoints/{datapoint_id}/reject")
async def reject_datapoint(
    datapoint_id: int,
    request: Request,
    body: ReviewDecisionBody | None = None,
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    dp = session.get(DataPoint, datapoint_id)
    if dp is None:
        raise HTTPException(status_code=404, detail="DataPoint not found")

    before = {
        "status": dp.status,
        "votes": dp.votes,
        "verified_by": dp.verified_by,
        "notes": dp.notes,
    }
    now = datetime.now(UTC)
    dp.status = "rejected"
    dp.verified_by = user.username
    dp.verified_at = now
    if body and body.notes:
        dp.notes = body.notes
    session.add(dp)

    session.add(
        AuditLog(
            action="reject",
            datapoint_id=dp.id,
            actor=user.username,
            actor_role=user.role,
            before_json=before,
            after_json={
                "status": dp.status,
                "votes": dp.votes,
                "verified_by": dp.verified_by,
                "notes": dp.notes,
            },
            details=(
                f"Rejected datapoint #{dp.id} ({dp.source_id}, votes={dp.votes}) "
                f"for {dp.state_slug}/{dp.lga_slug}/{dp.pu_code}"
            ),
            request_id=_request_id(request),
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
    result_cache.invalidate()
    await broadcaster.publish("update", {"rejected_datapoint_id": dp.id})

    return _no_store_response({"id": dp.id, "status": dp.status})


@app.post("/api/admin/datapoints/{datapoint_id}/release")
async def release_quarantined_datapoint(
    datapoint_id: int,
    request: Request,
    body: ReleaseQuarantineBody | None = None,
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    dp = session.get(DataPoint, datapoint_id)
    if dp is None:
        raise HTTPException(status_code=404, detail="DataPoint not found")
    if dp.status != "quarantined":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Datapoint #{dp.id} is not quarantined (status={dp.status})",
        )

    before = {
        "status": dp.status,
        "quarantine_reasons": dp.quarantine_reasons,
        "notes": dp.notes,
    }
    now = datetime.now(UTC)
    new_status = "verified" if (body and body.verify) else "unofficial"
    dp.status = new_status
    if new_status == "verified":
        dp.verified_by = user.username
        dp.verified_at = now
    if body and body.notes:
        dp.notes = body.notes
    session.add(dp)

    session.add(
        AuditLog(
            action="quarantine_release",
            datapoint_id=dp.id,
            actor=user.username,
            actor_role=user.role,
            before_json=before,
            after_json={"status": dp.status, "notes": dp.notes},
            details=(
                f"Released datapoint #{dp.id} from quarantine to {dp.status} "
                f"({dp.state_slug}/{dp.lga_slug}/{dp.pu_code})"
            ),
            request_id=_request_id(request),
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
    result_cache.invalidate()
    await broadcaster.publish("update", {"released_datapoint_id": dp.id})

    return _no_store_response({"id": dp.id, "status": dp.status})


@app.post("/api/admin/datapoints/{datapoint_id}/retract")
async def retract_datapoint(
    datapoint_id: int,
    request: Request,
    body: RetractDecisionBody | None = None,
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    dp = session.get(DataPoint, datapoint_id)
    if dp is None:
        raise HTTPException(status_code=404, detail="DataPoint not found")

    before = {
        "status": dp.status,
        "votes": dp.votes,
        "source_id": dp.source_id,
        "verified_by": dp.verified_by,
        "notes": dp.notes,
    }
    now = datetime.now(UTC)
    retract_note = (body.notes or body.reason) if body else None
    dp.status = "retracted"
    dp.verified_by = user.username
    dp.verified_at = now
    if retract_note:
        dp.notes = retract_note
    session.add(dp)

    session.add(
        AuditLog(
            action="retract",
            datapoint_id=dp.id,
            actor=user.username,
            actor_role=user.role,
            before_json=before,
            after_json={
                "status": dp.status,
                "votes": dp.votes,
                "verified_by": dp.verified_by,
                "notes": dp.notes,
            },
            details=(
                f"Retracted datapoint #{dp.id} ({dp.source_id}, votes={dp.votes}) "
                f"for {dp.state_slug}/{dp.lga_slug}/{dp.pu_code}"
            ),
            request_id=_request_id(request),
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
    result_cache.invalidate()
    await broadcaster.publish("update", {"retracted_datapoint_id": dp.id})

    return _no_store_response({"id": dp.id, "status": dp.status})


@app.post("/api/admin/results/override")
async def override_unit_result(
    body: OverrideResultBody,
    request: Request,
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    race_arg = body.race_id if body.race_id is not None else body.race
    race_obj = resolve_race(session, race_arg)
    if race_obj is None or race_obj.id is None:
        raise HTTPException(status_code=404, detail="Race not found")

    state_slug = body.state_slug.strip().lower()
    lga_slug = body.lga_slug.strip().lower() if body.lga_slug else None
    ward_slug = body.ward_slug.strip().lower() if body.ward_slug else None
    pu_code = body.pu_code.strip() if body.pu_code else None

    if session.get(State, state_slug) is None:
        raise HTTPException(status_code=404, detail=f"State '{state_slug}' not found")
    if body.level in ("lga", "ward", "pu"):
        if not lga_slug:
            raise HTTPException(status_code=400, detail="lga_slug is required for this level")
        lga_obj = session.exec(
            select(LGA).where(LGA.state_slug == state_slug, LGA.slug == lga_slug)
        ).first()
        if lga_obj is None:
            raise HTTPException(status_code=404, detail=f"LGA '{lga_slug}' not found")
    if body.level in ("ward", "pu"):
        if not ward_slug:
            raise HTTPException(status_code=400, detail="ward_slug is required for this level")
        ward_obj = session.exec(
            select(Ward).where(
                Ward.state_slug == state_slug,
                Ward.lga_slug == lga_slug,
                Ward.slug == ward_slug,
            )
        ).first()
        if ward_obj is None:
            raise HTTPException(status_code=404, detail=f"Ward '{ward_slug}' not found")
    if body.level == "pu":
        if not pu_code:
            raise HTTPException(status_code=400, detail="pu_code is required for pu level")
        pu_obj = session.exec(
            select(PollingUnit).where(
                PollingUnit.state_slug == state_slug,
                PollingUnit.lga_slug == lga_slug,
                PollingUnit.ward_slug == ward_slug,
                PollingUnit.code == pu_code,
            )
        ).first()
        if pu_obj is None:
            raise HTTPException(status_code=404, detail=f"Polling unit '{pu_code}' not found")

    candidates = list(session.exec(select(Candidate).where(Candidate.race_id == race_obj.id)).all())
    by_id = {str(c.id): c for c in candidates if c.id is not None}
    by_party = {c.party.upper(): c for c in candidates if c.id is not None}

    resolved_votes: dict[int, int] = {}
    for raw_key, raw_val in body.votes.items():
        if raw_val < 0:
            raise HTTPException(status_code=400, detail="Votes must be non-negative")
        cand = by_id.get(str(raw_key).strip()) or by_party.get(str(raw_key).strip().upper())
        if cand is None or cand.id is None:
            raise HTTPException(status_code=400, detail=f"Unknown candidate or party: {raw_key}")
        resolved_votes[cand.id] = int(raw_val)

    existing_row = session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race_obj.id,
            ResultRow.level == body.level,
            ResultRow.state_slug == state_slug,
            ResultRow.lga_slug == lga_slug,
            ResultRow.ward_slug == ward_slug,
            ResultRow.pu_code == pu_code,
        )
    ).first()

    now = datetime.now(UTC)

    # Preserve existing ResultRow candidate tallies for candidates not in body.votes if no DP exists
    if existing_row and existing_row.votes_json:
        for cid_str, existing_v in existing_row.votes_json.items():
            if not str(cid_str).isdigit():
                continue
            cid_int = int(cid_str)
            if cid_int in resolved_votes or cid_int not in {c.id for c in candidates}:
                continue
            ckey = (
                f"{race_obj.id}:{body.level}:{state_slug}:"
                f"{lga_slug or ''}:{ward_slug or ''}:{pu_code or ''}:{cid_int}"
            )
            has_dp = session.exec(
                select(DataPoint.id).where(
                    DataPoint.conflict_key == ckey,
                    DataPoint.status.in_(["unofficial", "verified", "conflict"]),  # type: ignore[attr-defined]
                )
            ).first()
            if has_dp is None:
                base_src_id = existing_row.source_id or "seed-baseline"
                base_hash = compute_datapoint_content_hash(
                    race_id=race_obj.id,
                    level=body.level,
                    state_slug=state_slug,
                    lga_slug=lga_slug,
                    ward_slug=ward_slug,
                    pu_code=pu_code,
                    candidate_id=cid_int,
                    source_id=base_src_id,
                    votes=int(existing_v),
                    registered_voters=existing_row.registered_voters,
                    accredited_voters=existing_row.accredited_voters,
                    valid_votes=existing_row.valid_votes,
                    rejected_votes=existing_row.rejected_votes,
                    total_votes_cast=None,
                )
                session.add(
                    DataPoint(
                        race_id=race_obj.id,
                        level=body.level,
                        state_slug=state_slug,
                        lga_slug=lga_slug,
                        ward_slug=ward_slug,
                        pu_code=pu_code,
                        candidate_id=cid_int,
                        votes=int(existing_v),
                        registered_voters=existing_row.registered_voters,
                        accredited_voters=existing_row.accredited_voters,
                        valid_votes=existing_row.valid_votes,
                        rejected_votes=existing_row.rejected_votes,
                        source_id=base_src_id,
                        source_kind="official" if base_src_id == "inec-irev" else "partner",
                        source_name=existing_row.source_name or "Baseline",
                        source_url=existing_row.source_url or "https://www.inecelectionresults.ng",
                        fetched_at=now,
                        confidence=existing_row.confidence,
                        status="verified" if existing_row.status == "verified" else "unofficial",
                        conflict_key=ckey,
                        content_hash=f"{base_hash}:{now.timestamp()}",
                    )
                )

    created_ids: list[int] = []
    valid_sum = sum(resolved_votes.values())
    for cid_int, new_votes in resolved_votes.items():
        ckey = (
            f"{race_obj.id}:{body.level}:{state_slug}:"
            f"{lga_slug or ''}:{ward_slug or ''}:{pu_code or ''}:{cid_int}"
        )
        prior_active = list(
            session.exec(
                select(DataPoint).where(
                    DataPoint.conflict_key == ckey,
                    DataPoint.status.in_(["unofficial", "verified", "conflict"]),  # type: ignore[attr-defined]
                )
            ).all()
        )
        prior_snapshot = [
            {"id": p.id, "source_id": p.source_id, "votes": p.votes, "status": p.status}
            for p in prior_active
        ]
        for p in prior_active:
            p.status = "superseded"
            p.notes = (
                f"{p.notes}; Superseded by admin override ({user.username})"
                if p.notes
                else f"Superseded by admin override ({user.username})"
            )
            session.add(p)

        raw_hash = compute_datapoint_content_hash(
            race_id=race_obj.id,
            level=body.level,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            pu_code=pu_code,
            candidate_id=cid_int,
            source_id="admin-override",
            votes=new_votes,
            registered_voters=body.registered_voters,
            accredited_voters=body.accredited_voters,
            valid_votes=valid_sum,
            rejected_votes=body.rejected_votes,
            total_votes_cast=None,
        )
        dp = DataPoint(
            race_id=race_obj.id,
            level=body.level,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            pu_code=pu_code,
            candidate_id=cid_int,
            votes=new_votes,
            registered_voters=body.registered_voters,
            accredited_voters=body.accredited_voters,
            valid_votes=valid_sum,
            rejected_votes=body.rejected_votes,
            source_id="admin-override",
            source_kind="admin",
            source_name=f"Admin Override ({user.username})",
            source_url="admin://override",
            fetched_at=now,
            confidence=1.0,
            status="verified",
            verified_by=user.username,
            verified_at=now,
            conflict_key=ckey,
            content_hash=f"{raw_hash}:{now.isoformat()}",
            notes=body.reason.strip(),
        )
        session.add(dp)
        session.flush()
        if dp.id is not None:
            created_ids.append(dp.id)

        session.add(
            AuditLog(
                action="admin_override",
                datapoint_id=dp.id,
                actor=user.username,
                actor_role=user.role,
                before_json={
                    "previous_datapoints": prior_snapshot,
                    "previous_row_votes": existing_row.votes_json if existing_row else None,
                },
                after_json={
                    "status": dp.status,
                    "votes": dp.votes,
                    "reason": body.reason.strip(),
                    "source_id": dp.source_id,
                },
                details=(
                    f"Admin override on {state_slug}/{lga_slug or '-'}/{pu_code or body.level} "
                    f"cand={cid_int} votes={new_votes}: {body.reason.strip()}"
                ),
                request_id=_request_id(request),
                created_at=now,
            )
        )

    session.flush()
    apply_datapoints_for_unit(
        session,
        race_id=race_obj.id,
        level=body.level,
        state_slug=state_slug,
        lga_slug=lga_slug,
        ward_slug=ward_slug,
        pu_code=pu_code,
    )
    session.commit()
    result_cache.invalidate()
    await broadcaster.publish("update", {"admin_override_datapoint_ids": created_ids})

    return _no_store_response(
        {
            "ok": True,
            "race_id": race_obj.id,
            "level": body.level,
            "state_slug": state_slug,
            "lga_slug": lga_slug,
            "ward_slug": ward_slug,
            "pu_code": pu_code,
            "datapoint_ids": created_ids,
        }
    )


@app.post("/api/analytics/collect", status_code=status.HTTP_204_NO_CONTENT)
async def collect_analytics_event(request: Request) -> Response:
    raw_body = await request.body()
    if len(raw_body) > 2048:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Analytics payload exceeds 2048 bytes",
        )
    if not raw_body.strip():
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    try:
        parsed_json = json.loads(raw_body.decode("utf-8"))
        body = CollectAnalyticsBody.model_validate(parsed_json)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid analytics payload") from exc

    ua = request.headers.get("user-agent")
    has_test_header = bool(request.headers.get("x-analytics-test"))
    if is_bot_ua(ua, has_test_header=has_test_header):
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    parsed_path = sanitize_and_parse_path(
        body.path,
        utm_source=body.utm_source,
        utm_medium=body.utm_medium,
        utm_campaign=body.utm_campaign,
    )
    if parsed_path.page_kind == "admin":
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    now = datetime.now(UTC)
    day = wat_day_for(now)
    client_ip = resolve_client_ip_from_request(request)
    parsed_ua = parse_user_agent(ua)
    salt = daily_salt_store.get_salt(day)
    visitor_hash = compute_visitor_hash(
        day=day,
        ip=client_ip,
        browser=parsed_ua.browser,
        os=parsed_ua.os,
        salt=salt,
    )

    host_header = request.headers.get("host", "").split(":")[0].strip()
    extra_internal = {host_header} if host_header else None
    ref_domain, source_group = classify_referrer(body.referrer, internal_hosts=extra_internal)
    geo = geo_lookup.lookup(client_ip)

    is_entry = (
        analytics_collector.mark_entry_if_new(day, visitor_hash)
        if body.event_type == "pageview"
        else False
    )

    analytics_collector.enqueue(
        BufferedAnalyticsEvent(
            ts=now,
            day=day,
            visitor_hash=visitor_hash,
            pageview_id=body.pageview_id[:64],
            event_type=body.event_type,
            path=parsed_path.clean_path,
            page_kind=parsed_path.page_kind,
            election=parsed_path.election,
            office=parsed_path.office,
            state=parsed_path.state,
            lga=parsed_path.lga,
            referrer_domain=ref_domain,
            source_group=source_group,
            utm_source=parsed_path.utm_source,
            utm_medium=parsed_path.utm_medium,
            utm_campaign=parsed_path.utm_campaign,
            country=geo.country,
            ng_state=geo.ng_state,
            city=geo.city,
            device=parsed_ua.device,
            browser=parsed_ua.browser,
            os=parsed_ua.os,
            screen_bucket=bucket_screen_width(body.screen_width),
            duration_s=body.duration_s if body.event_type == "leave" else None,
            is_entry=is_entry,
        )
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/api/admin/analytics/summary")
def get_admin_analytics_summary(
    range: Literal["today", "7d", "30d"] = Query(default="today"),
    _user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    return _no_store_response(build_analytics_summary(session, range_key=range))


@app.get("/api/admin/analytics/health")
def get_admin_analytics_health(
    _user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    return _no_store_response(build_analytics_health(session))


@app.get("/api/admin/users")
def list_admin_users(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: AdminUser = Depends(require_role("admin")),
    session: Session = Depends(get_session),
) -> Response:
    total = int(session.exec(select(func.count()).select_from(AdminUser)).one())
    users = list(
        session.exec(select(AdminUser).order_by(AdminUser.id).offset(offset).limit(limit)).all()
    )
    now = datetime.now(UTC)
    items = [
        {
            "id": u.id,
            "username": u.username,
            "role": u.role,
            "is_active": u.is_active,
            "failed_attempts": u.failed_attempts,
            "is_locked": bool(u.locked_until and (ensure_utc(u.locked_until) or now) > now),
            "locked_until": u.locked_until.isoformat() if u.locked_until else None,
            "created_at": u.created_at.isoformat(),
        }
        for u in users
    ]
    return _no_store_response(
        {
            "users": items,
            "pagination": {
                "limit": limit,
                "offset": offset,
                "total": total,
                "has_more": (offset + len(items)) < total,
            },
        }
    )


@app.post("/api/admin/users", status_code=status.HTTP_201_CREATED)
def create_user_endpoint(
    body: CreateUserBody,
    request: Request,
    admin_user: AdminUser = Depends(require_role("admin")),
    session: Session = Depends(get_session),
) -> Response:
    try:
        created = create_admin_user(
            session,
            username=body.username,
            password=body.password,
            role=body.role,
            update_if_exists=False,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    session.add(
        AuditLog(
            action="user_create",
            actor=admin_user.username,
            actor_role=admin_user.role,
            before_json=None,
            after_json={"id": created.id, "username": created.username, "role": created.role},
            details=f"Created admin user {created.username} with role={created.role}",
            request_id=_request_id(request),
            created_at=datetime.now(UTC),
        )
    )
    session.commit()
    return _no_store_response(
        {
            "id": created.id,
            "username": created.username,
            "role": created.role,
            "is_active": created.is_active,
        },
        status_code=status.HTTP_201_CREATED,
    )


@app.patch("/api/admin/users/{user_id}")
def update_user_endpoint(
    user_id: int,
    body: UpdateUserBody,
    request: Request,
    admin_user: AdminUser = Depends(require_role("admin")),
    session: Session = Depends(get_session),
) -> Response:
    target = session.get(AdminUser, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")

    before = {
        "role": target.role,
        "is_active": target.is_active,
        "failed_attempts": target.failed_attempts,
        "locked_until": target.locked_until.isoformat() if target.locked_until else None,
    }
    if body.role is not None:
        target.role = body.role
    if body.is_active is not None:
        target.is_active = body.is_active
    if body.unlock:
        target.failed_attempts = 0
        target.locked_until = None
    target.updated_at = datetime.now(UTC)
    session.add(target)

    session.add(
        AuditLog(
            action="user_update",
            actor=admin_user.username,
            actor_role=admin_user.role,
            before_json=before,
            after_json={
                "role": target.role,
                "is_active": target.is_active,
                "failed_attempts": target.failed_attempts,
                "locked_until": target.locked_until.isoformat() if target.locked_until else None,
            },
            details=f"Updated user {target.username}",
            request_id=_request_id(request),
            created_at=datetime.now(UTC),
        )
    )
    session.commit()
    return _no_store_response(
        {
            "id": target.id,
            "username": target.username,
            "role": target.role,
            "is_active": target.is_active,
            "failed_attempts": target.failed_attempts,
        }
    )


@app.post("/api/ingest/run")
async def trigger_ingest_run(
    user: AdminUser = Depends(require_role("reviewer")),
    session: Session = Depends(get_session),
) -> Response:
    report = await run_ingest_once(
        session,
        demo_mode=True,
        actor=f"api:{user.username}",
    )
    return _no_store_response(
        {
            "adapters_run": report.adapters_run,
            "adapters_skipped_circuit_open": report.adapters_skipped_circuit_open,
            "documents_fetched": report.documents_fetched,
            "results_parsed": report.results_parsed,
            "datapoints_created": report.datapoints_created,
            "datapoints_quarantined": report.datapoints_quarantined,
            "datapoints_deduplicated": report.datapoints_deduplicated,
            "unmapped_logged": report.unmapped_logged,
            "errors": report.errors,
        }
    )
