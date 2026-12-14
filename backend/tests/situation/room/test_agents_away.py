"""Agents whose latest position is far from the polling unit they report for (desk only)."""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlmodel import Session
from tests.situation.room.helpers import PU, send, staff

# PU 17/06/01/003 (verified location) is at 11.91604, 9.38477; 0.045° of latitude ≈ 5 km.
AT_UNIT = {"lat": 11.91610, "lon": 9.38470, "accuracy_m": 15}
FIVE_KM_NORTH = {"lat": 11.96104, "lon": 9.38477, "accuracy_m": 20}
ROUGH_PU = "17/06/01/008"  # only a ward-level location is known


def away(client: TestClient, headers: dict) -> list[dict]:
    res = client.get("/api/room/agents-away", headers=headers)
    assert res.status_code == 200, res.text
    return res.json()["agents"]


def test_lists_an_agent_far_from_their_unit(
    client: TestClient, jigawa_session: Session, day, fixed_now, make_agent
):
    _, _, far = make_agent(code=PU, phone="+2348030000011", full_name="Far Agent", device_id="d1")
    _, _, near = make_agent(
        code="17/06/01/001", phone="+2348030000012", full_name="Near Agent", device_id="d2"
    )
    send(client, far, "checkin", **FIVE_KM_NORTH)
    send(client, near, "checkin", lat=11.69861, lon=9.34974, accuracy_m=10)

    rows = away(client, staff(jigawa_session, "desk"))
    assert [r["name"] for r in rows] == ["Far Agent"]
    row = rows[0]
    assert row["unit_code"] == PU
    assert row["unit_name"]
    assert row["lga_slug"] == "dutse"
    assert 4800 < row["distance_m"] < 5200
    assert row["report_type"] == "checkin"
    assert (row["lat"], row["lon"]) == (FIVE_KM_NORTH["lat"], FIVE_KM_NORTH["lon"])
    assert (row["unit_lat"], row["unit_lon"]) == (11.91604, 9.38477)
    assert "phone" not in row


def test_drops_off_once_the_agent_reports_from_the_unit(
    client: TestClient, jigawa_session: Session, day, fixed_now, make_agent
):
    _, _, headers = make_agent(code=PU)
    send(client, headers, "checkin", **FIVE_KM_NORTH)
    desk = staff(jigawa_session, "desk")
    assert len(away(client, desk)) == 1
    send(client, headers, "incident", **AT_UNIT)
    assert away(client, desk) == []


def test_skips_units_without_an_exact_location_and_reports_without_gps(
    client: TestClient, jigawa_session: Session, day, fixed_now, make_agent
):
    _, _, rough = make_agent(code=ROUGH_PU, phone="+2348030000021", device_id="d1")
    _, _, no_gps = make_agent(code=PU, phone="+2348030000022", device_id="d2")
    send(client, rough, "checkin", lat=12.5, lon=10.0, accuracy_m=10)
    send(client, no_gps, "checkin")
    assert away(client, staff(jigawa_session, "desk")) == []


def test_principal_cannot_see_agent_positions(
    client: TestClient, jigawa_session: Session, day, fixed_now, make_agent
):
    _, _, headers = make_agent(code=PU)
    send(client, headers, "checkin", **FIVE_KM_NORTH)
    res = client.get("/api/room/agents-away", headers=staff(jigawa_session, "principal"))
    assert res.status_code == 403
