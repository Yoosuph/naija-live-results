from __future__ import annotations

from app.models import AuditLog
from fastapi.testclient import TestClient
from sqlmodel import Session, select

HEADER = "full_name,phone,role,assignment_code,is_reserve"


def _import(client: TestClient, headers: dict[str, str], rows: list[str], line_offset: int = 0):
    return client.post(
        "/api/admin/agents/import",
        json={"csv": "\n".join([HEADER, *rows]), "line_offset": line_offset},
        headers=headers,
    )


def _login(client: TestClient, phone: str, pin: str, device: str = "device-A"):
    return client.post("/api/agent/login", json={"phone": phone, "pin": pin, "device_id": device})


def test_import_creates_agents_and_returns_pins_once(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    res = _import(
        client,
        admin_headers,
        [
            "Amina Bello,08031234567,pu,17/06/01/003,",
            "Musa Sani,+2348031234568,ward,17/06/01,no",
            "Hauwa Ali,2348031234569,lga,17/06,yes",
        ],
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["errors"] == []
    assert [c["role"] for c in body["created"]] == ["pu", "ward", "lga"]
    assert all(len(c["pin"]) == 6 and c["pin"].isdigit() for c in body["created"])
    assert body["created"][0]["phone"] == "+2348031234567"
    assert body["created"][2]["is_reserve"] is True

    roster = client.get("/api/admin/agents", headers=admin_headers).json()
    assert roster["total"] == 3
    assert all("pin" not in item for item in roster["items"])
    pu = next(i for i in roster["items"] if i["role"] == "pu")
    assert pu["unit_name"] == "Dagwaje Pri. School"
    assert pu["lga_slug"] == "dutse"
    assert pu["device_bound"] is False

    assert _login(client, "08031234567", body["created"][0]["pin"]).status_code == 200


def test_import_reports_row_errors(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    res = _import(
        client,
        admin_headers,
        [
            "Good Agent,08031234567,pu,17/06/01/003,",
            "Unknown Unit,08031234568,pu,17/06/01/999,",
            "Level Mismatch,08031234569,ward,17/06/01/003,",
            "Bad Phone,12345,pu,17/06/01/001,",
            ",08031234570,pu,17/06/01/001,",
        ],
    )
    body = res.json()
    assert [c["full_name"] for c in body["created"]] == ["Good Agent"]
    assert [e["line"] for e in body["errors"]] == [3, 4, 5, 6]
    assert "Unknown unit" in body["errors"][0]["error"]


def test_import_duplicate_phone_in_other_format_rejected(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _import(client, admin_headers, ["First,+2348031234567,pu,17/06/01/003,"])
    res = _import(
        client,
        admin_headers,
        ["Second,0803 123 4567,pu,17/06/01/001,", "Third,08031234599,pu,17/06/01/001,"],
    )
    body = res.json()
    assert body["errors"] == [{"line": 2, "error": "Phone already registered"}]
    assert len(body["created"]) == 1

    repeated = _import(
        client,
        admin_headers,
        ["A,08031234577,pu,17/06/01/001,", "B,+2348031234577,pu,17/06/01/002,"],
    ).json()
    assert repeated["errors"] == [{"line": 3, "error": "Phone repeated in this file"}]


def test_import_bad_header_422(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    res = client.post(
        "/api/admin/agents/import",
        json={"csv": "name,phone\nA,08031234567"},
        headers=admin_headers,
    )
    assert res.status_code == 422


def test_import_over_500_rows_422(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    rows = [f"A{i},0803{i:07d},pu,17/06/01/001," for i in range(501)]
    assert _import(client, admin_headers, rows).status_code == 422


def test_import_line_offset(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    body = _import(client, admin_headers, ["Bad,123,pu,17/06/01/001,"], line_offset=500).json()
    assert body["errors"][0]["line"] == 502


def test_reset_pin_revokes_old_token(
    jigawa_session: Session, make_agent, client: TestClient, reviewer_headers: dict[str, str]
) -> None:
    agent, _, headers = make_agent()
    res = client.post(f"/api/admin/agents/{agent.id}/reset-pin", headers=reviewer_headers)
    assert res.status_code == 200
    new_pin = res.json()["pin"]
    assert client.get("/api/agent/me", headers=headers).status_code == 401
    assert _login(client, agent.phone, new_pin, device="dev-1").status_code == 200


def test_release_device_allows_new_phone(
    jigawa_session: Session, make_agent, client: TestClient, reviewer_headers: dict[str, str]
) -> None:
    agent, pin, headers = make_agent()
    assert _login(client, agent.phone, pin, device="new-phone-1").status_code == 403
    res = client.post(f"/api/admin/agents/{agent.id}/release-device", headers=reviewer_headers)
    assert res.status_code == 204
    assert client.get("/api/agent/me", headers=headers).status_code == 401
    assert _login(client, agent.phone, pin, device="new-phone-1").status_code == 200


def test_patch_agent_reassign_and_deactivate(
    jigawa_session: Session, make_agent, client: TestClient, admin_headers: dict[str, str]
) -> None:
    agent, _, headers = make_agent()
    bad = client.patch(
        f"/api/admin/agents/{agent.id}", json={"assignment_code": "17/06/01"}, headers=admin_headers
    )
    assert bad.status_code == 422
    ok = client.patch(
        f"/api/admin/agents/{agent.id}",
        json={"assignment_code": "17/06/01/001", "is_reserve": True},
        headers=admin_headers,
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["assignment_code"] == "17/06/01/001"
    assert ok.json()["is_reserve"] is True
    assert client.get("/api/agent/me", headers=headers).status_code == 401

    off = client.patch(
        f"/api/admin/agents/{agent.id}", json={"is_active": False}, headers=admin_headers
    )
    assert off.json()["is_active"] is False


def test_desk_cannot_import_or_patch(
    jigawa_session: Session, make_agent, client: TestClient, reviewer_headers: dict[str, str]
) -> None:
    agent, _, _ = make_agent()
    assert _import(client, reviewer_headers, []).status_code == 403
    assert (
        client.patch(
            f"/api/admin/agents/{agent.id}", json={"is_active": False}, headers=reviewer_headers
        ).status_code
        == 403
    )


def test_roster_filters(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _import(
        client,
        admin_headers,
        [
            "Amina Bello,08031234567,pu,17/06/01/003,",
            "Musa Sani,08031234568,ward,17/06/01,",
            "Hadejia Agent,08031234569,lga,17/13,",
        ],
    )
    by_role = client.get("/api/admin/agents?role=ward", headers=admin_headers).json()
    assert [i["full_name"] for i in by_role["items"]] == ["Musa Sani"]
    by_q = client.get("/api/admin/agents?q=amina", headers=admin_headers).json()
    assert by_q["total"] == 1
    by_code = client.get("/api/admin/agents?q=17/06/01/003", headers=admin_headers).json()
    assert by_code["total"] == 1
    by_lga = client.get("/api/admin/agents?lga=dutse&page_size=1", headers=admin_headers).json()
    assert by_lga["total"] == 2 and len(by_lga["items"]) == 1


def test_audit_log_has_no_pin_or_phone(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    created = _import(client, admin_headers, ["Amina Bello,08031234567,pu,17/06/01/003,"]).json()
    agent_id = created["created"][0]["id"]
    reset = client.post(f"/api/admin/agents/{agent_id}/reset-pin", headers=admin_headers).json()
    secrets_seen = {created["created"][0]["pin"], reset["pin"], "8031234567"}
    logs = jigawa_session.exec(select(AuditLog)).all()
    assert any(log.action == "situation.agents_import" for log in logs)
    assert any(log.action == "situation.agent_reset_pin" for log in logs)
    for log in logs:
        text = f"{log.details} {log.after_json or ''}"
        assert not any(s in text for s in secrets_seen)


def test_viewer_cannot_list_agents(
    jigawa_session: Session, client: TestClient, viewer_headers: dict[str, str]
) -> None:
    assert client.get("/api/admin/agents", headers=viewer_headers).status_code == 403
