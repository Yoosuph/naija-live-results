from __future__ import annotations

from fastapi.testclient import TestClient


def test_every_response_is_noindex(client: TestClient) -> None:
    for path in ("/healthz", "/api/elections", "/api/agent/me"):
        assert client.get(path).headers.get("x-robots-tag") == "noindex, nofollow"
