from __future__ import annotations

import pytest
from app.config import get_settings
from app.main import app
from fastapi.testclient import TestClient
from sqlmodel import Session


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

