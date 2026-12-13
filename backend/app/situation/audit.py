"""Audit trail helper for situation-room actions. Never pass PINs or phone numbers here."""

from __future__ import annotations

from typing import Any

from sqlmodel import Session

from app.models import AuditLog


def record(
    session: Session,
    *,
    action: str,
    actor: str,
    actor_role: str | None,
    details: str,
    after: dict[str, Any] | None = None,
) -> None:
    """Add an audit row to the session; the caller commits with its own change."""
    session.add(
        AuditLog(
            action=action,
            actor=actor,
            actor_role=actor_role,
            details=details,
            after_json=after,
        )
    )
