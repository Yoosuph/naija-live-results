"""Field-agent authentication: phone number + 6-digit PIN, one bound phone per agent.

Agent tokens carry `kind="agent"` and no `username`, so staff endpoints reject them and
agent endpoints reject staff tokens. Bumping `Agent.token_version` revokes every token.
"""

from __future__ import annotations

import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from fastapi import Depends, Header, HTTPException, status
from jwt import InvalidTokenError
from sqlmodel import Session, select

from app.auth import (
    AccountLockedError,
    AuthenticationError,
    InvalidCredentialsError,
    ensure_utc,
    hash_password,
    verify_password,
)
from app.config import Settings, get_settings
from app.db import get_session
from app.models import Agent
from app.situation import audit

DEVICE_MISMATCH_DETAIL = (
    "This account is linked to another phone. Ask your coordinator to release it."
)
_LAST_SEEN_RESOLUTION = timedelta(minutes=1)
_PHONE_STRIP_RE = re.compile(r"[\s\-().]")
_NG_MOBILE_RE = re.compile(r"^[789]\d{9}$")


class DeviceMismatchError(AuthenticationError):
    """Correct PIN, but the account is bound to a different phone."""


def normalise_phone(raw: str) -> str:
    """Return a Nigerian mobile number as +234XXXXXXXXXX, or raise ValueError."""
    cleaned = _PHONE_STRIP_RE.sub("", raw or "")
    if cleaned.startswith("+234"):
        local = cleaned[4:]
    elif cleaned.startswith("234"):
        local = cleaned[3:]
    elif cleaned.startswith("0") and len(cleaned) == 11:
        local = cleaned[1:]
    else:
        raise ValueError("Not a Nigerian mobile number")
    if not _NG_MOBILE_RE.match(local):
        raise ValueError("Not a Nigerian mobile number")
    return f"+234{local}"


def _is_weak_pin(pin: str) -> bool:
    if len(set(pin)) == 1:
        return True
    steps = {int(b) - int(a) for a, b in zip(pin, pin[1:], strict=False)}
    return steps in ({1}, {-1})


def generate_pin() -> str:
    while True:
        pin = f"{secrets.randbelow(1_000_000):06d}"
        if not _is_weak_pin(pin):
            return pin


def hash_pin(pin: str) -> str:
    return hash_password(pin)


def verify_pin(pin: str, pin_hash: str) -> bool:
    return verify_password(pin, pin_hash)


def _audit_login(session: Session, outcome: str, agent: Agent | None) -> None:
    who = f"agent {agent.id}" if agent is not None else "unknown agent"
    audit.record(
        session,
        action="situation.agent_login",
        actor=f"agent:{agent.id}" if agent is not None else "agent:unknown",
        actor_role="agent",
        details=f"Login {outcome} for {who}",
    )


def authenticate_agent(
    session: Session,
    *,
    phone: str,
    pin: str,
    device_id: str,
    now: datetime | None = None,
    settings: Settings | None = None,
) -> Agent:
    cfg = settings or get_settings()
    current = ensure_utc(now) or datetime.now(UTC)
    try:
        normalised = normalise_phone(phone)
    except ValueError:
        normalised = None

    agent = (
        session.exec(select(Agent).where(Agent.phone == normalised)).first() if normalised else None
    )
    if agent is None or not agent.is_active:
        _audit_login(session, "unknown", agent)
        session.commit()
        raise InvalidCredentialsError("Phone number or PIN is not correct.")

    locked_until = ensure_utc(agent.locked_until)
    if locked_until is not None and locked_until > current:
        _audit_login(session, "locked", agent)
        session.commit()
        raise AccountLockedError(int((locked_until - current).total_seconds()) + 1)

    if not verify_pin(pin, agent.pin_hash):
        agent.failed_attempts += 1
        if agent.failed_attempts >= cfg.AGENT_MAX_FAILED_PINS:
            agent.lockout_count += 1
            agent.failed_attempts = 0
            seconds = min(
                cfg.AGENT_LOCKOUT_BASE_SECONDS * 2 ** (agent.lockout_count - 1),
                cfg.AGENT_LOCKOUT_MAX_SECONDS,
            )
            agent.locked_until = current + timedelta(seconds=seconds)
            session.add(agent)
            _audit_login(session, "locked", agent)
            session.commit()
            raise AccountLockedError(seconds)
        session.add(agent)
        _audit_login(session, "bad_pin", agent)
        session.commit()
        raise InvalidCredentialsError("Phone number or PIN is not correct.")

    if agent.device_id is not None and agent.device_id != device_id:
        _audit_login(session, "device_mismatch", agent)
        audit.record(
            session,
            action="situation.device_mismatch",
            actor=f"agent:{agent.id}",
            actor_role="agent",
            details=f"Agent {agent.id} tried to log in from an unbound phone",
        )
        session.commit()
        raise DeviceMismatchError(DEVICE_MISMATCH_DETAIL)

    agent.device_id = device_id
    agent.failed_attempts = 0
    agent.lockout_count = 0
    agent.locked_until = None
    agent.last_seen_at = current
    session.add(agent)
    _audit_login(session, "ok", agent)
    session.commit()
    session.refresh(agent)
    return agent


def create_agent_token(agent: Agent, *, settings: Settings | None = None) -> tuple[str, int]:
    cfg = settings or get_settings()
    now = datetime.now(UTC)
    expires = timedelta(hours=max(1, cfg.AGENT_TOKEN_HOURS))
    payload: dict[str, Any] = {
        "sub": str(agent.id),
        "kind": "agent",
        "role": agent.role,
        "unit": agent.assignment_code,
        "tv": agent.token_version,
        "dev": agent.device_id,
        "iat": int(now.timestamp()),
        "exp": int((now + expires).timestamp()),
        "jti": uuid.uuid4().hex,
    }
    token = jwt.encode(payload, cfg.SECRET_KEY, algorithm=cfg.JWT_ALGORITHM)
    return token, int(expires.total_seconds())


def decode_agent_token(token: str, *, settings: Settings | None = None) -> dict[str, Any]:
    cfg = settings or get_settings()
    claims = jwt.decode(
        token,
        cfg.SECRET_KEY,
        algorithms=[cfg.JWT_ALGORITHM],
        options={"require": ["sub", "exp", "kind", "tv"]},
    )
    if claims.get("kind") != "agent":
        raise InvalidTokenError("Not an agent token")
    return claims


def agent_rate_subject(authorization: str | None) -> str | None:
    """Agent id for rate limiting, if the bearer token is a valid agent token."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    try:
        return str(decode_agent_token(authorization[7:].strip())["sub"])
    except (InvalidTokenError, KeyError):
        return None


def _unauthorised(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_agent(
    authorization: str | None = Header(default=None),
    x_device_id: str | None = Header(default=None, alias="X-Device-ID"),
    session: Session = Depends(get_session),
) -> Agent:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise _unauthorised("Please log in again")
    try:
        claims = decode_agent_token(authorization[7:].strip())
        agent_id = int(claims["sub"])
    except (InvalidTokenError, KeyError, TypeError, ValueError) as exc:
        raise _unauthorised("Please log in again") from exc

    agent = session.get(Agent, agent_id)
    if agent is None or not agent.is_active or claims.get("tv") != agent.token_version:
        raise _unauthorised("Please log in again")
    if not x_device_id or claims.get("dev") != x_device_id or agent.device_id != x_device_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=DEVICE_MISMATCH_DETAIL)

    now = datetime.now(UTC)
    last_seen = ensure_utc(agent.last_seen_at)
    if last_seen is None or now - last_seen >= _LAST_SEEN_RESOLUTION:
        agent.last_seen_at = now
        session.add(agent)
        session.commit()
        session.refresh(agent)
    return agent
