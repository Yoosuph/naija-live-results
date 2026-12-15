from __future__ import annotations

import os
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, Header, HTTPException, status
from jwt import InvalidTokenError
from sqlmodel import Session, select

from app.config import Settings, get_settings
from app.db import get_session
from app.models import AdminUser

VALID_ROLES = ("viewer", "principal", "reviewer", "desk", "admin")
# principal = candidate's read-only view; desk = situation-room staff.
ROLE_LEVELS: dict[str, int] = {
    "viewer": 1,
    "principal": 1,
    "reviewer": 2,
    "desk": 2,
    "admin": 3,
}

_USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,64}$")
_PASSWORD_HASHER = PasswordHasher()


class AuthenticationError(Exception):
    """Base authentication failure."""


class InvalidCredentialsError(AuthenticationError):
    """Wrong username/password or inactive account."""


class AccountLockedError(AuthenticationError):
    """Account temporarily locked due to repeated failed attempts."""

    def __init__(self, retry_after_seconds: int) -> None:
        self.retry_after_seconds = max(1, retry_after_seconds)
        super().__init__(
            f"Account is temporarily locked. Try again in {self.retry_after_seconds} seconds."
        )


def ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def hash_password(password: str) -> str:
    return _PASSWORD_HASHER.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _PASSWORD_HASHER.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def validate_startup_security(
    settings: Settings | None = None, *, on_vercel: bool | None = None
) -> None:
    cfg = settings or get_settings()
    if cfg.is_production and cfg.is_weak_secret_key:
        raise RuntimeError(
            "Refusing to start in production: SECRET_KEY must be set to a strong secret "
            "(at least 32 characters, not a development placeholder)."
        )
    if on_vercel is None:
        on_vercel = os.environ.get("VERCEL") == "1"
    if on_vercel:
        # Vercel functions have no lasting disk: SQLite or local evidence would vanish.
        if cfg.resolved_database_url.startswith("sqlite"):
            raise RuntimeError("Refusing to start on Vercel: set DATABASE_URL to Postgres.")
        if cfg.EVIDENCE_STORE != "vercel-blob":
            raise RuntimeError("Refusing to start on Vercel: set EVIDENCE_STORE=vercel-blob.")


def create_access_token(
    user: AdminUser,
    *,
    settings: Settings | None = None,
) -> tuple[str, int]:
    cfg = settings or get_settings()
    now = datetime.now(UTC)
    if user.role == "principal":
        expires_delta = timedelta(hours=max(1, cfg.PRINCIPAL_JWT_EXPIRE_HOURS))
    else:
        expires_delta = timedelta(minutes=max(1, cfg.JWT_EXPIRE_MINUTES))
    exp = now + expires_delta
    payload: dict[str, Any] = {
        "sub": str(user.id),
        "username": user.username,
        "role": user.role,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": uuid.uuid4().hex,
    }
    token = jwt.encode(payload, cfg.SECRET_KEY, algorithm=cfg.JWT_ALGORITHM)
    return token, int(expires_delta.total_seconds())


def decode_access_token(
    token: str,
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    return jwt.decode(
        token,
        cfg.SECRET_KEY,
        algorithms=[cfg.JWT_ALGORITHM],
        options={"require": ["sub", "exp", "role", "username"]},
    )


def create_admin_user(
    session: Session,
    *,
    username: str,
    password: str,
    role: str = "reviewer",
    update_if_exists: bool = False,
) -> AdminUser:
    cleaned_username = username.strip()
    if not _USERNAME_RE.match(cleaned_username):
        raise ValueError(
            "Username must be 3-64 characters using letters, numbers, '.', '_', or '-'."
        )
    cleaned_role = role.strip().lower()
    if cleaned_role not in VALID_ROLES:
        raise ValueError(f"Role must be one of: {', '.join(VALID_ROLES)}")
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")

    now = datetime.now(UTC)
    existing = session.exec(select(AdminUser).where(AdminUser.username == cleaned_username)).first()
    if existing is not None:
        if not update_if_exists:
            raise ValueError(f"User {cleaned_username!r} already exists.")
        existing.password_hash = hash_password(password)
        existing.role = cleaned_role
        existing.is_active = True
        existing.failed_attempts = 0
        existing.locked_until = None
        existing.updated_at = now
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return existing

    user = AdminUser(
        username=cleaned_username,
        password_hash=hash_password(password),
        role=cleaned_role,
        is_active=True,
        failed_attempts=0,
        locked_until=None,
        created_at=now,
        updated_at=now,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def authenticate_user(
    session: Session,
    *,
    username: str,
    password: str,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> AdminUser:
    cfg = settings or get_settings()
    current_time = ensure_utc(now) or datetime.now(UTC)
    cleaned_username = username.strip()

    user = session.exec(select(AdminUser).where(AdminUser.username == cleaned_username)).first()
    if user is None or not user.is_active:
        raise InvalidCredentialsError("Invalid username or password.")

    locked_until = ensure_utc(user.locked_until)
    if locked_until is not None and locked_until > current_time:
        remaining = int((locked_until - current_time).total_seconds()) + 1
        raise AccountLockedError(remaining)

    if not verify_password(password, user.password_hash):
        user.failed_attempts += 1
        user.updated_at = current_time
        if user.failed_attempts >= cfg.LOGIN_MAX_FAILED_ATTEMPTS:
            user.locked_until = current_time + timedelta(seconds=cfg.LOGIN_LOCKOUT_SECONDS)
            session.add(user)
            session.commit()
            raise AccountLockedError(cfg.LOGIN_LOCKOUT_SECONDS)
        session.add(user)
        session.commit()
        raise InvalidCredentialsError("Invalid username or password.")

    user.failed_attempts = 0
    user.locked_until = None
    user.updated_at = current_time
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def get_current_user(
    authorization: str | None = Header(default=None),
    session: Session = Depends(get_session),
) -> AdminUser:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = authorization[7:].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        claims = decode_access_token(token)
        user_id = int(claims["sub"])
    except (InvalidTokenError, KeyError, TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user = session.get(AdminUser, user_id)
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account not found or disabled",
            headers={"WWW-Authenticate": "Bearer"},
        )

    locked_until = ensure_utc(user.locked_until)
    if locked_until is not None and locked_until > datetime.now(UTC):
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Account is temporarily locked",
        )

    return user


def require_role(min_role: str):
    required_level = ROLE_LEVELS[min_role]

    def _dependency(user: AdminUser = Depends(get_current_user)) -> AdminUser:
        user_level = ROLE_LEVELS.get(user.role, 0)
        if user_level < required_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires {min_role} role or higher",
            )
        return user

    return _dependency
