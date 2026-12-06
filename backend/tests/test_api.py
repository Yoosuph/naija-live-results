from __future__ import annotations

import json
import logging

import pytest
from app.brand import get_brand
from app.config import get_settings
from app.main import app
from app.models import AuditLog, DataPoint
from fastapi.testclient import TestClient
from sqlmodel import Session, select


def test_health_parties_and_geo_endpoints(client: TestClient) -> None:
    r_health = client.get("/api/health", headers={"Origin": "http://localhost:3000"})
    assert r_health.status_code == 200
    assert r_health.headers.get("access-control-allow-origin") == "http://localhost:3000"
    body = r_health.json()
    assert body["status"] == "ok"
    assert "WAT" in body["timestamp_wat"]

    r_parties = client.get("/api/parties")
    assert r_parties.status_code == 200
    parties_list = r_parties.json()["parties"]
    codes = {p["code"] for p in parties_list}
    assert {"APC", "PDP", "LP", "NNPP", "Others"}.issubset(codes)
    by_code = {p["code"]: p for p in parties_list}
    assert by_code["APC"]["color"] == "#2F6EA6"
    assert by_code["APC"]["tint"] == "#D6E3F0"
    assert all(p["tint"].startswith("#") for p in parties_list)

    r_geo = client.get("/api/geo/admin-units")
    assert r_geo.status_code == 200
    geo = r_geo.json()
    assert len(geo) == 37
    assert sum(len(v["lgas"]) for v in geo.values()) == 774


def test_elections_races_and_results_levels(client: TestClient) -> None:
    r_elections = client.get("/api/elections")
    assert r_elections.status_code == 200
    assert len(r_elections.json()["elections"]) == 1

    r_races = client.get("/api/races")
    assert r_races.status_code == 200
    race_id = r_races.json()["races"][0]["id"]

    # National level
    r_nat = client.get(f"/api/results?race={race_id}&level=national")
    assert r_nat.status_code == 200
    nat = r_nat.json()
    assert nat["level"] == "national"
    assert nat["summary"]["valid_votes"] == 1800
    assert len(nat["units"]) == 2
    assert nat["presidential_rule"] is not None
    assert nat["presidential_rule"]["required_states"] == 24

    # State level
    r_st = client.get(f"/api/results?race={race_id}&level=state&state=lagos")
    assert r_st.status_code == 200
    st = r_st.json()
    assert st["state"]["slug"] == "lagos"
    assert len(st["units"]) == 1
    assert st["units"][0]["slug"] == "ikeja"

    # LGA level
    r_lga = client.get(f"/api/results?race={race_id}&level=lga&state=lagos&lga=ikeja")
    assert r_lga.status_code == 200
    lga = r_lga.json()
    assert lga["lga"]["slug"] == "ikeja"
    assert len(lga["units"]) == 1
    assert len(lga["units"][0]["polling_units"]) == 2

    # Missing state param returns 400
    r_bad = client.get(f"/api/results?race={race_id}&level=state")
    assert r_bad.status_code == 400


def test_admin_auth_verify_and_reject_flow(client: TestClient, db_session: Session) -> None:
    # Unauthenticated fails
    assert client.get("/api/admin/review").status_code == 401

    headers = {"Authorization": "Bearer dev-admin-token"}
    r_queue = client.get("/api/admin/review", headers=headers)
    assert r_queue.status_code == 200
    q_data = r_queue.json()
    assert len(q_data["conflicts"]) == 1
    options = q_data["conflicts"][0]["options"]
    assert len(options) == 2

    # Pick the media-liveblog option (240 votes) and verify it, superseding partner (300 votes)
    media_opt = next(o for o in options if o["source_id"] == "media-liveblog")
    r_verify = client.post(
        f"/api/admin/datapoints/{media_opt['id']}/verify",
        headers=headers,
        json={"notes": "Matches Form EC8A", "reject_competing": True},
    )
    assert r_verify.status_code == 200
    assert r_verify.json()["status"] == "verified"
    assert r_verify.json()["superseded_count"] == 1

    # Check AuditLog recorded verification
    logs = db_session.exec(select(AuditLog).where(AuditLog.action == "verify")).all()
    assert len(logs) == 1

    # Check national/state results updated from 300 -> 240 on PU 001 (600 -> 540 APC in Lagos)
    r_st = client.get("/api/results?level=state&state=lagos")
    assert r_st.status_code == 200
    apc_card = next(c for c in r_st.json()["candidates"] if c["party"] == "APC")
    assert apc_card["votes"] == 540

    # Test reject endpoint on another datapoint
    other_dp = db_session.exec(select(DataPoint).where(DataPoint.id == media_opt["id"])).first()
    assert other_dp is not None
    r_reject = client.post(
        f"/api/admin/datapoints/{other_dp.id}/reject",
        headers=headers,
        json={"notes": "Reverted in test"},
    )
    assert r_reject.status_code == 200
    assert r_reject.json()["status"] == "rejected"


    # Check response never echoes the admin token
    assert "dev-admin-token" not in r_queue.text
    assert "dev-admin-token" not in r_verify.text
    assert "dev-admin-token" not in r_reject.text


@pytest.mark.parametrize("token_override", [None, "dev-admin-token", ""])
def test_production_refuses_admin_actions_when_token_unset_or_default(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    token_override: str | None,
) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    if token_override is None:
        monkeypatch.delenv("ADMIN_TOKEN", raising=False)
    else:
        monkeypatch.setenv("ADMIN_TOKEN", token_override)
    get_settings.cache_clear()

    caplog.set_level(logging.ERROR, logger=get_brand().logger_name)
    headers = {"Authorization": "Bearer dev-admin-token"}

    try:
        with TestClient(app) as tc:
            # Startup error logged without leaking token
            error_messages = [
                rec.message for rec in caplog.records if rec.levelno >= logging.ERROR
            ]
            assert any(
                "ADMIN_TOKEN" in msg and "APP_ENV=production" in msg for msg in error_messages
            )
            assert all("dev-admin-token" not in msg for msg in error_messages)

            # Public endpoints stay operational
            assert tc.get("/api/health").status_code == 200

            # All admin actions return 503 with a clear message and never echo any token
            for method, url in (
                ("GET", "/api/admin/review"),
                ("POST", "/api/admin/datapoints/1/verify"),
                ("POST", "/api/admin/datapoints/1/reject"),
                ("POST", "/api/ingest/run"),
            ):
                resp = tc.request(method, url, headers=headers)
                assert resp.status_code == 503
                detail = resp.json()["detail"]
                assert "ADMIN_TOKEN" in detail
                assert "production" in detail.lower()
                assert "dev-admin-token" not in resp.text
    finally:
        get_settings.cache_clear()


def test_production_allows_admin_with_custom_token_and_never_echoes_token(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    custom_secret = "custom-prod-secret-value"
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("ADMIN_TOKEN", custom_secret)
    get_settings.cache_clear()
    caplog.set_level(logging.ERROR, logger=get_brand().logger_name)

    try:
        with TestClient(app) as tc:
            assert not [r for r in caplog.records if r.levelno >= logging.ERROR]

            bad = tc.get("/api/admin/review", headers={"Authorization": "Bearer wrong-token"})
            assert bad.status_code == 401
            assert "wrong-token" not in bad.text
            assert custom_secret not in bad.text

            ok = tc.get("/api/admin/review", headers={"Authorization": f"Bearer {custom_secret}"})
            assert ok.status_code == 200
            assert custom_secret not in ok.text
            assert custom_secret not in str(ok.headers)
    finally:
        get_settings.cache_clear()


def test_sse_stream_emits_initial_update(client: TestClient) -> None:
    with client.stream("GET", "/api/stream") as resp:
        assert resp.status_code == 200
        lines = []
        for line in resp.iter_lines():
            if line:
                lines.append(line)
            if any(line.startswith("data:") for line in lines):
                break
        data_line = next(line for line in lines if line.startswith("data:"))
        payload = json.loads(data_line.removeprefix("data:").strip())
        assert "lastUpdated" in payload
        assert "WAT" in payload["lastUpdatedWat"]
