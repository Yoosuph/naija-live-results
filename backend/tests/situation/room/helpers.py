"""Shared helpers for room API tests."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from app.auth import create_access_token, create_admin_user
from fastapi.testclient import TestClient
from sqlmodel import Session

PU = "17/06/01/003"
OTHER_PU = "17/06/01/001"
AGENT_NAME = "Musa Ibrahim Danladi"
AGENT_PHONE = "+2348031234567"


def figures(pdp: int, apc: int) -> dict:
    valid = pdp + apc
    return {
        "registered": 1000,
        "accredited": valid + 10,
        "rejected": 10,
        "total_valid": valid,
        "total_used": valid + 10,
        "votes": {"PDP": pdp, "APC": apc},
        "announced": True,
        "posted_ec60e": True,
        "agent_signed": True,
        "irev_upload_witnessed": False,
    }


def staff(session: Session, role: str, username: str | None = None) -> dict[str, str]:
    user = create_admin_user(
        session,
        username=username or f"room-{role}",
        password="RoomPassword123!",
        role=role,
        update_if_exists=True,
    )
    token, _ = create_access_token(user)
    return {"Authorization": f"Bearer {token}"}


def send(client: TestClient, headers: dict, kind: str, **extra) -> dict:
    payloads = {
        "checkin": {},
        "incident": {
            "category": "violence",
            "severity": "critical",
            "description": "Thugs at the unit",
            "ongoing": True,
        },
    }
    body = {
        "uuid": str(uuid.uuid4()),
        "type": kind,
        "device_time": datetime.now(UTC).isoformat(),
        "payload": payloads.get(kind, {}),
        **extra,
    }
    res = client.post("/api/agent/reports", json=body, headers=headers)
    assert res.status_code in (200, 201), res.text
    return body
