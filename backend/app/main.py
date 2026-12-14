from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlmodel import Session, select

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
)
from app.config import APP_DATA_DIR, get_settings
from app.db import check_db_ready, dispose_engines, get_session, init_db
from app.models import (
    AdminUser,
    AuditLog,
)
from app.observability import (
    RequestIdObservabilityMiddleware,
    configure_logging,
    render_metrics,
    sync_circuit_metrics_from_db,
)
from app.parties import list_parties_payload
from app.redis_client import check_redis_ready, get_sync_redis, reset_redis_clients
from app.results.service import (
    format_wat,
)
from app.security import RateLimiter, SecurityMiddleware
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
    try:
        yield
    finally:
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


class LoginBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class CreateUserBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=256)
    role: Literal["viewer", "principal", "reviewer", "desk", "admin"] = "reviewer"


class UpdateUserBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["viewer", "principal", "reviewer", "desk", "admin"] | None = None
    is_active: bool | None = None
    unlock: bool = False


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
