from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest
from app.auth import create_access_token, create_admin_user, decode_access_token
from app.main import app
from app.models import PollingUnit
from app.situation.room import api as room_api
from fastapi.testclient import TestClient
from sqlmodel import Session, func, select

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


@pytest.fixture()
def agent_headers(make_agent) -> dict[str, str]:
    _, _, headers = make_agent(full_name=AGENT_NAME, phone=AGENT_PHONE)
    return headers


def test_room_requires_staff_token(day: int, client: TestClient, agent_headers) -> None:
    assert client.get("/api/room/overview").status_code == 401
    assert client.get("/api/room/overview", headers=agent_headers).status_code == 401


def test_overview_without_reports_returns_nulls_not_zeros(
    day: int, client: TestClient, jigawa_session: Session, fixed_now
) -> None:
    body = client.get("/api/room/overview", headers=staff(jigawa_session, "desk")).json()
    t = body["totals"]
    assert t["pus_reported"] == 0
    assert (
        t["pus_expected"]
        == jigawa_session.exec(
            select(func.count()).select_from(PollingUnit).where(PollingUnit.state_slug == "jigawa")
        ).one()
    )
    assert (t["leader"], t["turnout"], t["our_share"]) == (None, None, None)
    assert body["race"]["id"] == day
    # Two-thirds of the LGAs present (27 in production -> 18; the test DB seeds 2).
    lgas = len(body["lga_rule"]["rows"])
    assert body["lga_rule"]["needed"] == -(-2 * lgas // 3)


def test_overview_counts_only_counted_reports_and_shows_coverage(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, make_agent, fixed_now
) -> None:
    send(client, agent_headers, "checkin")
    send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    # Set aside: made for another day -> stored, never counted.
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    send(client, other, "result", race_id=day, payload=figures(900, 1), election_day="old-day")
    body = client.get("/api/room/overview", headers=staff(jigawa_session, "desk")).json()
    assert body["totals"]["votes"] == {"PDP": 300, "APC": 100}
    assert body["totals"]["pus_reported"] == 1
    assert body["totals"]["leader"] == "PDP"
    assert body["set_aside"] == 1
    assert body["coverage_counts"]["result_in"] == 1
    assert body["by_lga"]["dutse"]["pus_reported"] == 1
    lgas = {lg["slug"]: lg for lg in body["lgas"]}
    assert lgas["dutse"]["name"] == "Dutse"
    assert lgas["dutse"]["code"].startswith("17/")


def test_coverage_lists_all_jigawa_units(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    send(client, agent_headers, "checkin")
    body = client.get("/api/room/coverage", headers=staff(jigawa_session, "desk")).json()
    expected = jigawa_session.exec(
        select(func.count()).select_from(PollingUnit).where(PollingUnit.state_slug == "jigawa")
    ).one()
    assert len(body["units"]) == expected
    row = next(u for u in body["units"] if u[0] == PU)
    assert row[1:3] == ["checked_in", "checked_in"]
    # 12:00 WAT: every unit without a check-in is silent.
    assert body["by_lga"]["dutse"]["silent"] >= 1
    assert {"slug": "dutse", "code": "17/06", "name": "Dutse"} in body["lgas"]


def test_results_drilldown_state_lga_ward_pu(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    h = staff(jigawa_session, "desk")
    state = client.get(f"/api/room/results?race_id={day}&level=state", headers=h).json()
    dutse = next(c for c in state["children"] if c["slug"] == "dutse")
    assert dutse["totals"]["votes"]["PDP"] == 300
    lga = client.get(f"/api/room/results?race_id={day}&level=lga&code=17/06", headers=h).json()
    ward = next(c for c in lga["children"] if c["code"] == "17/06/01")
    assert ward["totals"]["pus_reported"] == 1
    pus = client.get(f"/api/room/results?race_id={day}&level=ward&code=17/06/01", headers=h).json()[
        "pus"
    ]
    row = next(p for p in pus if p["code"] == PU)
    assert row["figures"]["votes"]["PDP"] == 300
    assert row["state"] == "ok"
    assert next(p for p in pus if p["code"] == OTHER_PU)["figures"] is None


def test_feed_returns_newest_first_and_after_id(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    send(client, agent_headers, "checkin")
    send(client, agent_headers, "incident")
    h = staff(jigawa_session, "desk")
    items = client.get("/api/room/feed", headers=h).json()["items"]
    assert [i["type"] for i in items] == ["incident", "checkin"]
    assert items[0]["severity"] == "critical"
    newer = client.get(f"/api/room/feed?after_id={items[1]['id']}", headers=h).json()["items"]
    assert [i["type"] for i in newer] == ["incident"]


def test_unit_timeline_includes_versions_and_set_aside_reports(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    first = send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    send(
        client,
        agent_headers,
        "result",
        race_id=day,
        payload=figures(310, 100),
        supersedes_uuid=first["uuid"],
    )
    send(client, agent_headers, "checkin", election_day="old-day")
    body = client.get(f"/api/room/units/{PU}", headers=staff(jigawa_session, "desk")).json()
    assert body["unit"]["code"] == PU
    kinds = [(r["type"], r["superseded"], r["quarantine_reason"]) for r in body["reports"]]
    assert ("result", True, None) in kinds
    assert ("result", False, None) in kinds
    assert ("checkin", False, "other_day") in kinds


def test_desk_sees_agent_contact_on_unit_timeline(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    send(client, agent_headers, "checkin")
    body = client.get(f"/api/room/units/{PU}", headers=staff(jigawa_session, "desk")).json()
    assert body["reports"][0]["agent"] == {"name": AGENT_NAME, "phone": AGENT_PHONE}
    as_principal = client.get(
        f"/api/room/units/{PU}", headers=staff(jigawa_session, "principal")
    ).json()
    assert "agent" not in as_principal["reports"][0]


def test_principal_payloads_contain_no_agent_pii(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    send(client, agent_headers, "checkin")
    send(client, agent_headers, "incident")
    send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    h = staff(jigawa_session, "principal")
    paths = [
        "/api/room/day",
        "/api/room/overview",
        "/api/room/coverage",
        f"/api/room/results?race_id={day}&level=state",
        f"/api/room/results?race_id={day}&level=ward&code=17/06/01",
        "/api/room/feed",
        f"/api/room/units/{PU}",
    ]
    digits = AGENT_PHONE.lstrip("+")
    for path in paths:
        res = client.get(path, headers=h)
        assert res.status_code == 200, (path, res.text)
        text = res.text
        assert AGENT_NAME not in text, path
        assert digits not in text and digits[3:] not in text, path
        assert "dev-1" not in text, path


def test_evidence_stream_requires_staff_and_returns_bytes(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now, tmp_path
) -> None:
    from app.situation.evidence import LocalEvidenceStore, get_evidence_store

    local = LocalEvidenceStore(tmp_path)
    app.dependency_overrides[get_evidence_store] = lambda: local
    report = send(client, agent_headers, "checkin")
    ev_uuid = str(uuid.uuid4())
    meta = {"report_uuid": report["uuid"], "kind": "photo", "variant": "original"}
    up = client.put(
        f"/api/agent/evidence/{ev_uuid}",
        params=meta,
        content=b"\xff\xd8\xff-jpeg-bytes",
        headers={**agent_headers, "Content-Type": "image/jpeg"},
    )
    assert up.status_code in (200, 201), up.text
    assert client.get(f"/api/room/evidence/{ev_uuid}").status_code == 401
    res = client.get(f"/api/room/evidence/{ev_uuid}", headers=staff(jigawa_session, "principal"))
    assert res.status_code == 200
    assert res.content == b"\xff\xd8\xff-jpeg-bytes"
    assert res.headers["content-type"].startswith("image/jpeg")
    assert "no-store" in res.headers["cache-control"]


def test_unchanged_poll_returns_304(
    day: int, client: TestClient, jigawa_session: Session, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    first = client.get("/api/room/overview", headers=h)
    etag = first.headers["etag"]
    again = client.get("/api/room/overview", headers={**h, "If-None-Match": etag})
    assert again.status_code == 304


def test_new_report_changes_etag(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    etag = client.get("/api/room/overview", headers=h).headers["etag"]
    send(client, agent_headers, "checkin")
    after = client.get("/api/room/overview", headers={**h, "If-None-Match": etag})
    assert after.status_code == 200
    assert after.headers["etag"] != etag


def test_room_screens_sharing_ip_are_limited_per_user(
    day: int, client: TestClient, jigawa_session: Session, fixed_now, monkeypatch
) -> None:
    from app.config import get_settings

    monkeypatch.setenv("RATE_LIMIT_PUBLIC_PER_MINUTE", "120")
    get_settings.cache_clear()
    try:
        a = staff(jigawa_session, "desk", "screen-a")
        b = staff(jigawa_session, "desk", "screen-b")
        for _ in range(130):
            assert client.get("/api/room/day", headers=a).status_code == 200
            assert client.get("/api/room/day", headers=b).status_code == 200
    finally:
        get_settings.cache_clear()


def test_principal_token_lasts_16_hours(jigawa_session: Session) -> None:
    user = create_admin_user(
        jigawa_session, username="candidate", password="RoomPassword123!", role="principal"
    )
    token, seconds = create_access_token(user)
    assert seconds == 16 * 3600
    claims = decode_access_token(token)
    assert claims["exp"] - claims["iat"] == 16 * 3600
    desk = create_admin_user(
        jigawa_session, username="desk1", password="RoomPassword123!", role="desk"
    )
    assert create_access_token(desk)[1] == 30 * 60


def test_room_day_lists_races_with_expected_units(
    day: int, client: TestClient, jigawa_session: Session, fixed_now
) -> None:
    body = client.get("/api/room/day", headers=staff(jigawa_session, "principal")).json()
    assert body["day"]["slug"] == "gov-2027"
    assert body["races"][0]["id"] == day
    assert body["races"][0]["pus_expected"] > 0
