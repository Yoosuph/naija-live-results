"""The platform is the Jigawa situation room: the inherited national results API is gone."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

RETIRED = [
    ("GET", "/api/elections"),
    ("GET", "/api/races"),
    ("GET", "/api/chamber"),
    ("GET", "/api/constituency-results"),
    ("GET", "/api/states/jigawa/history"),
    ("GET", "/api/results"),
    ("GET", "/api/results/polling-units"),
    ("GET", "/api/results/polling-units/summary"),
    ("GET", "/api/results/polling-unit"),
    ("GET", "/api/stream"),
    ("GET", "/api/admin/review"),
    ("GET", "/api/admin/quarantine"),
    ("GET", "/api/admin/sources"),
    ("POST", "/api/admin/sources/inec-irev/reset"),
    ("POST", "/api/admin/datapoints/1/verify"),
    ("POST", "/api/admin/datapoints/1/reject"),
    ("POST", "/api/admin/datapoints/1/release"),
    ("POST", "/api/admin/datapoints/1/retract"),
    ("POST", "/api/admin/results/override"),
    ("POST", "/api/analytics/collect"),
    ("GET", "/api/admin/analytics/summary"),
    ("GET", "/api/admin/analytics/health"),
    ("POST", "/api/ingest/run"),
]


@pytest.mark.parametrize(("method", "path"), RETIRED)
def test_national_route_is_gone(
    client: TestClient, admin_headers: dict[str, str], method: str, path: str
) -> None:
    res = client.request(method, path, headers=admin_headers, json={})
    assert res.status_code == 404, f"{method} {path} still answers {res.status_code}"


@pytest.mark.parametrize(
    "path",
    [
        "/healthz",
        "/api/health",
        "/api/brand",
        "/api/parties",
        "/api/geo/admin-units",
        "/api/auth/me",
        "/api/admin/users",
        "/api/admin/audit-logs",
        "/api/admin/election-days",
    ],
)
def test_kept_routes_still_answer(
    client: TestClient, admin_headers: dict[str, str], path: str
) -> None:
    res = client.get(path, headers=admin_headers)
    assert res.status_code == 200, f"{path} answered {res.status_code}"
