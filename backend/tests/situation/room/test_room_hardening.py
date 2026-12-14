"""Fixes from the whole-branch review: what the room shows, and to whom."""

from __future__ import annotations

from app.models import Race, Report
from app.situation.room import snapshot
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from tests.situation.room.helpers import AGENT_NAME, AGENT_PHONE, OTHER_PU, PU, figures, send, staff

DESK_NOTE_PHONE = "08069990001"


def test_lga_rule_is_only_for_the_governorship(
    day: int, client: TestClient, jigawa_session: Session, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    assert client.get("/api/room/overview", headers=h).json()["lga_rule"] is not None
    race = jigawa_session.get(Race, day)
    assert race is not None
    race.office = "senate"
    jigawa_session.add(race)
    jigawa_session.commit()
    snapshot.clear_cache()  # races are read into the snapshot; offices never change mid-day
    body = client.get(f"/api/room/overview?race_id={day}", headers=h).json()
    assert body["lga_rule"] is None


def test_set_aside_rejected_and_rehearsal_reports_never_move_live_totals(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, make_agent, fixed_now
) -> None:
    send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    send(client, other, "result", race_id=day, payload=figures(900, 1), rehearsal=True)
    send(client, other, "result", race_id=day, payload=figures(800, 1), election_day="old-day")
    rejected = send(client, other, "result", race_id=day, payload=figures(700, 1))
    tagged = send(client, other, "result", race_id=day, payload=figures(600, 1))
    desk = staff(jigawa_session, "desk")
    res = client.post(
        f"/api/room/reports/{rejected['uuid']}/review", json={"action": "reject"}, headers=desk
    )
    assert res.status_code in (200, 201), res.text
    row = jigawa_session.exec(select(Report).where(Report.uuid == tagged["uuid"])).one()
    row.is_rehearsal = True  # a rehearsal-tagged row that slipped onto the live day
    jigawa_session.add(row)
    jigawa_session.commit()

    body = client.get("/api/room/overview", headers=desk).json()
    assert body["totals"]["votes"] == {"PDP": 300, "APC": 100}
    assert body["totals"]["pus_reported"] == 1
    assert body["set_aside"] == 2


def test_set_aside_critical_incident_still_raises_the_alarm(
    day: int, client: TestClient, jigawa_session: Session, make_agent, fixed_now
) -> None:
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    sent = send(client, other, "incident", election_day="old-day")
    desk = staff(jigawa_session, "desk")
    overview = client.get("/api/room/overview", headers=desk).json()
    assert overview["incidents_open"]["critical"] == 1
    assert overview["set_aside"] == 1
    items = client.get("/api/room/incidents", headers=desk).json()["items"]
    assert [(i["uuid"], i["set_aside"]) for i in items] == [(sent["uuid"], True)]
    coverage = client.get("/api/room/coverage", headers=desk).json()
    unit = next(u for u in coverage["units"] if u[0] == OTHER_PU)
    assert unit[1] == "incident"


def test_principal_sees_no_desk_free_text_or_agent_pii_anywhere(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    send(client, agent_headers, "checkin")
    incident = send(client, agent_headers, "incident")
    result = send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    desk = staff(jigawa_session, "desk")
    for path, body in (
        (
            f"/api/room/incidents/{incident['uuid']}/actions",
            {"action": "assign", "assignee": f"Sani {DESK_NOTE_PHONE}"},
        ),
        (
            f"/api/room/incidents/{incident['uuid']}/actions",
            {"action": "note", "note": f"Called agent on {DESK_NOTE_PHONE}"},
        ),
        (
            f"/api/room/reports/{result['uuid']}/review",
            {"action": "note", "note": f"Agent says ring {DESK_NOTE_PHONE}"},
        ),
    ):
        res = client.post(path, json=body, headers=desk)
        assert res.status_code in (200, 201), (path, res.text)

    h = staff(jigawa_session, "principal")
    paths = [
        "/api/room/day",
        "/api/room/overview",
        "/api/room/coverage",
        f"/api/room/results?race_id={day}&level=state",
        f"/api/room/results?race_id={day}&level=ward&code=17/06/01",
        "/api/room/feed",
        f"/api/room/units/{PU}",
        "/api/room/incidents?status=all",
        "/api/room/set-aside?status=all",
    ]
    digits = AGENT_PHONE.lstrip("+")
    for path in paths:
        res = client.get(path, headers=h)
        assert res.status_code == 200, (path, res.text)
        text = res.text
        assert AGENT_NAME not in text, path
        assert digits not in text and digits[3:] not in text, path
        assert "dev-1" not in text, path
        assert DESK_NOTE_PHONE not in text, path
        assert "Sani" not in text, path
    # The desk still sees its own notes and the assignee.
    desk_items = client.get("/api/room/incidents", headers=desk).text
    assert DESK_NOTE_PHONE in desk_items
