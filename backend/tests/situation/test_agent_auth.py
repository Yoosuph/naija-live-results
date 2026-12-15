from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from app.auth import AccountLockedError, InvalidCredentialsError
from app.config import get_settings
from app.models import Agent, AuditLog
from app.situation.agent_auth import (
    authenticate_agent,
    generate_pin,
    hash_pin,
    normalise_phone,
)
from fastapi.testclient import TestClient
from sqlmodel import Session, select

MISMATCH = "This account is linked to another phone. Ask your coordinator to release it."


def _unbound_agent(session: Session, phone: str = "+2348031234567") -> Agent:
    agent = Agent(
        full_name="Field Agent",
        phone=phone,
        pin_hash=hash_pin("482916"),
        role="pu",
        assignment_code="17/06/01/003",
        lga_slug="dutse",
    )
    session.add(agent)
    session.commit()
    session.refresh(agent)
    return agent


def _login(client: TestClient, pin: str = "482916", device: str = "A", phone="08031234567"):
    return client.post(
        "/api/agent/login", json={"phone": phone, "pin": pin, "device_id": f"device-{device}"}
    )


def test_normalise_phone_variants() -> None:
    for raw in ("08031234567", "2348031234567", "+234 803 123 4567", "0803-123-4567"):
        assert normalise_phone(raw) == "+2348031234567"
    for bad in ("0603123456", "12345", "06031234567", ""):
        with pytest.raises(ValueError):
            normalise_phone(bad)


def test_generate_pin_shape() -> None:
    pins = [generate_pin() for _ in range(200)]
    assert all(len(p) == 6 and p.isdigit() for p in pins)
    assert not set(pins) & {"000000", "111111", "123456", "654321", "987654"}


def test_login_binds_device_then_rejects_other_device(
    jigawa_session: Session, client: TestClient
) -> None:
    agent = _unbound_agent(jigawa_session)
    first = _login(client, device="A")
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["token_type"] == "bearer"
    assert body["me"]["agent"]["id"] == agent.id

    second = _login(client, device="B")
    assert second.status_code == 403
    assert second.json()["detail"] == MISMATCH
    jigawa_session.expire_all()
    assert jigawa_session.get(Agent, agent.id).device_id == "device-A"
    outcomes = [
        a.details
        for a in jigawa_session.exec(
            select(AuditLog).where(AuditLog.action == "situation.agent_login")
        ).all()
    ]
    assert any("device_mismatch" in d for d in outcomes)
    assert all("8031234567" not in d and "482916" not in d for d in outcomes)


def test_wrong_pin_lockout_escalates(jigawa_session: Session, client: TestClient) -> None:
    agent = _unbound_agent(jigawa_session)
    for _ in range(4):
        assert _login(client, pin="000001").status_code == 401
    locked = _login(client, pin="000001")
    assert locked.status_code == 423
    assert locked.headers["Retry-After"] == "900"

    later = datetime.now(UTC) + timedelta(seconds=901)
    for _ in range(4):
        with pytest.raises(InvalidCredentialsError):
            authenticate_agent(
                jigawa_session, phone=agent.phone, pin="000001", device_id="device-A", now=later
            )
    with pytest.raises(AccountLockedError) as exc:
        authenticate_agent(
            jigawa_session, phone=agent.phone, pin="000001", device_id="device-A", now=later
        )
    assert exc.value.retry_after_seconds == 1800


def test_correct_pin_while_locked_is_423(jigawa_session: Session, client: TestClient) -> None:
    _unbound_agent(jigawa_session)
    for _ in range(5):
        _login(client, pin="000001")
    assert _login(client).status_code == 423


def test_unknown_phone_is_401(jigawa_session: Session, client: TestClient) -> None:
    assert _login(client, phone="09099999999").status_code == 401
    assert _login(client, phone="not-a-phone").status_code == 401


def test_agent_token_rejected_by_staff_endpoint(make_agent, client: TestClient) -> None:
    _, _, headers = make_agent()
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_staff_token_rejected_by_agent_endpoint(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    assert client.get("/api/agent/me", headers=admin_headers).status_code == 401


def test_wrong_device_header_403(make_agent, client: TestClient) -> None:
    _, _, headers = make_agent()
    assert (
        client.get("/api/agent/me", headers={**headers, "X-Device-ID": "dev-2"}).status_code == 403
    )


def test_token_version_bump_revokes(
    jigawa_session: Session, make_agent, client: TestClient
) -> None:
    agent, _, headers = make_agent()
    assert client.get("/api/agent/me", headers=headers).status_code == 200
    agent.token_version += 1
    jigawa_session.add(agent)
    jigawa_session.commit()
    assert client.get("/api/agent/me", headers=headers).status_code == 401


def test_me_shows_unit_and_open_day_races(
    jigawa_session: Session, make_agent, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _, _, headers = make_agent()
    closed = client.get("/api/agent/me", headers=headers).json()
    assert closed["election_day"] is None
    assert closed["races"] == []

    client.post(
        "/api/admin/election-days",
        json={"slug": "gov-2027", "name": "Governorship 2027", "date": "2027-03-06"},
        headers=admin_headers,
    )
    client.post(
        "/api/admin/election-days/gov-2027/races",
        json={
            "office": "governorship",
            "name": "Jigawa Governorship",
            "candidates": [{"party": "PDP", "name": "A"}, {"party": "APC", "name": "B"}],
        },
        headers=admin_headers,
    )
    client.patch(
        "/api/admin/election-days/gov-2027", json={"status": "live"}, headers=admin_headers
    )

    me = client.get("/api/agent/me", headers=headers).json()
    assert me["unit"]["name"] == "Dagwaje Pri. School"
    assert me["unit"]["lga_name"] == "Dutse"
    assert me["election_day"]["status"] == "live"
    assert len(me["races"]) == 1
    assert me["races"][0]["candidates"][0]["party"] == "PDP"
    assert me["report_types"] == [
        "checkin",
        "opening",
        "accreditation",
        "incident",
        "close",
        "result",
    ]


def test_agents_sharing_ip_are_limited_separately(
    jigawa_session: Session, make_agent, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, _, one = make_agent()
    _, _, two = make_agent(phone="+2348030000002", code="17/06/01/001")
    monkeypatch.setenv("RATE_LIMIT_AGENT_PER_MINUTE", "5")
    monkeypatch.setenv("RATE_LIMIT_PUBLIC_PER_MINUTE", "5")
    get_settings.cache_clear()

    for _ in range(5):
        assert client.get("/api/agent/me", headers=one).status_code == 200
        assert client.get("/api/agent/me", headers=two).status_code == 200
    assert client.get("/api/agent/me", headers=one).status_code == 429
