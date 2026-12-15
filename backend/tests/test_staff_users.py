from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.mark.parametrize("role", ["principal", "desk"])
def test_admin_can_create_room_staff(
    client: TestClient, admin_headers: dict[str, str], role: str
) -> None:
    """The room's own roles can be created through the users API, not only the CLI."""
    res = client.post(
        "/api/admin/users",
        headers=admin_headers,
        json={"username": f"room-{role}", "password": "Room-Staff-Pass-1", "role": role},
    )
    assert res.status_code == 201, res.text
    assert res.json()["role"] == role
