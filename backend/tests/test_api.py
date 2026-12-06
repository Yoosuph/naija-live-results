from __future__ import annotations

import json

import pytest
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
    assert lga["units"][0]["inec_code"] == "24/11/01"
    assert len(lga["units"][0]["polling_units"]) == 2
    assert lga["units"][0]["polling_units"][0]["pu_code"] == "PU 001"

    # Ward level
    r_ward = client.get(
        f"/api/results?race={race_id}&level=ward&state=lagos&lga=ikeja&ward=demo-ward-01"
    )
    assert r_ward.status_code == 200
    ward_payload = r_ward.json()
    assert ward_payload["level"] == "ward"
    assert ward_payload["ward"]["slug"] == "demo-ward-01"
    assert ward_payload["ward"]["inec_code"] == "24/11/01"
    assert len(ward_payload["units"]) == 2
    assert ward_payload["units"][0]["pu_code"] == "PU 001"

    # Polling units paginated endpoint returns codes and accepts long ward slugs (>64 chars)
    r_pu = client.get(
        f"/api/results/polling-units?race={race_id}&state=lagos&lga=ikeja&ward=demo-ward-01"
    )
    assert r_pu.status_code == 200
    pu_items = r_pu.json()["items"]
    assert len(pu_items) == 2
    assert {item["pu_code"] for item in pu_items} == {"PU 001", "PU 002"}

    long_ward_slug = "somorika-ogbe-sasaro-onumu-eshawa-ogugu-igboshi-afe-igboshi-ele-aiyegunle"
    r_pu_long = client.get(
        f"/api/results/polling-units?race={race_id}&state=edo&lga=akoko-edo&ward={long_ward_slug}"
    )
    assert r_pu_long.status_code == 200
    assert r_pu_long.json()["items"] == []

    # Missing state param returns 400
    r_bad = client.get(f"/api/results?race={race_id}&level=state")
    assert r_bad.status_code == 400


def test_admin_auth_verify_and_reject_flow(
    client: TestClient,
    db_session: Session,
    reviewer_headers: dict[str, str],
) -> None:
    # Unauthenticated fails
    assert client.get("/api/admin/review").status_code == 401

    r_queue = client.get("/api/admin/review", headers=reviewer_headers)
    assert r_queue.status_code == 200
    assert r_queue.headers.get("cache-control") == "no-store"
    q_data = r_queue.json()
    assert len(q_data["conflicts"]) == 1
    options = q_data["conflicts"][0]["options"]
    assert len(options) == 2

    # Pick the media-liveblog option (240 votes) and verify it, superseding partner (300 votes)
    media_opt = next(o for o in options if o["source_id"] == "media-liveblog")
    r_verify = client.post(
        f"/api/admin/datapoints/{media_opt['id']}/verify",
        headers=reviewer_headers,
        json={"notes": "Matches Form EC8A", "reject_competing": True},
    )
    assert r_verify.status_code == 200
    assert r_verify.json()["status"] == "verified"
    assert r_verify.json()["superseded_count"] == 1

    # Check AuditLog recorded verification with before_json and after_json
    logs = db_session.exec(select(AuditLog).where(AuditLog.action == "verify")).all()
    assert len(logs) == 1
    assert logs[0].actor == "testreviewer"
    assert logs[0].before_json is not None and logs[0].after_json is not None
    assert logs[0].before_json["status"] == "conflict"
    assert logs[0].after_json["status"] == "verified"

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
        headers=reviewer_headers,
        json={"notes": "Reverted in test"},
    )
    assert r_reject.status_code == 200
    assert r_reject.json()["status"] == "rejected"


@pytest.mark.parametrize(
    "secret_override",
    [None, "", "dev-insecure-secret-key-change-in-production", "too-short"],
)
def test_production_refuses_startup_when_secret_key_missing_or_weak(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
    secret_override: str | None,
) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    if secret_override is None:
        monkeypatch.delenv("SECRET_KEY", raising=False)
    else:
        monkeypatch.setenv("SECRET_KEY", secret_override)
    get_settings.cache_clear()

    try:
        with pytest.raises(RuntimeError, match="SECRET_KEY"):
            with TestClient(app):
                pass
    finally:
        get_settings.cache_clear()


def test_production_starts_with_strong_secret_key_and_hsts(
    client: TestClient,
    admin_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strong_secret = "prod-strong-secret-key-at-least-32-characters-long-9988"
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SECRET_KEY", strong_secret)
    get_settings.cache_clear()

    try:
        with TestClient(app) as tc:
            resp = tc.get("/api/health")
            assert resp.status_code == 200
            assert "strict-transport-security" in {k.lower(): v for k, v in resp.headers.items()}
            assert strong_secret not in resp.text
    finally:
        get_settings.cache_clear()


def test_sse_stream_emits_initial_update(client: TestClient) -> None:
    with client.stream("GET", "/api/stream") as resp:
        assert resp.status_code == 200
        lines = []
        for line in resp.iter_lines():
            if line:
                lines.append(line)
            if any(ln.startswith("retry:") for ln in lines):
                break
        assert any(line.startswith("id:") for line in lines)
        assert any(line.startswith("retry:") for line in lines)
        data_line = next(line for line in lines if line.startswith("data:"))
        payload = json.loads(data_line.removeprefix("data:").strip())
        assert "lastUpdated" in payload
        assert "WAT" in payload["lastUpdatedWat"]
