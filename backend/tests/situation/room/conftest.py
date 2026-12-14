from __future__ import annotations

from datetime import UTC, datetime

import pytest
from app.main import app
from app.situation.room import api as room_api
from app.situation.room import snapshot
from fastapi.testclient import TestClient
from sqlmodel import Session
from tests.situation.room.helpers import AGENT_NAME, AGENT_PHONE


@pytest.fixture(autouse=True)
def _fresh_room_snapshot_cache():
    """Each test has a fresh database whose ids restart at 1, so equal watermarks can occur
    across tests (never within one database); clear the per-process snapshot cache."""
    snapshot.clear_cache()
    yield
    snapshot.clear_cache()


@pytest.fixture()
def day(jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]) -> int:
    client.post(
        "/api/admin/election-days",
        json={"slug": "gov-2027", "name": "Governorship 2027", "date": "2027-03-06"},
        headers=admin_headers,
    )
    race = client.post(
        "/api/admin/election-days/gov-2027/races",
        json={
            "office": "governorship",
            "name": "Jigawa Governorship",
            "candidates": [{"party": "PDP", "name": "A"}, {"party": "APC", "name": "B"}],
        },
        headers=admin_headers,
    ).json()
    client.patch(
        "/api/admin/election-days/gov-2027", json={"status": "live"}, headers=admin_headers
    )
    return race["id"]


@pytest.fixture()
def fixed_now():
    """Election day, 12:00 WAT."""
    now = datetime(2027, 3, 6, 11, 0, tzinfo=UTC)
    app.dependency_overrides[room_api.room_now] = lambda: now
    yield now
    app.dependency_overrides.pop(room_api.room_now, None)


@pytest.fixture()
def agent_headers(make_agent) -> dict[str, str]:
    _, _, headers = make_agent(full_name=AGENT_NAME, phone=AGENT_PHONE)
    return headers
