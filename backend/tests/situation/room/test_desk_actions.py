from __future__ import annotations

from app.main import app
from app.models import AuditLog, DeskAction
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from tests.situation.room.helpers import OTHER_PU, figures, send, staff


def review(client: TestClient, h: dict, uuid: str, action: str, **extra):
    return client.post(
        f"/api/room/reports/{uuid}/review", json={"action": action, **extra}, headers=h
    )


def incident_action(client: TestClient, h: dict, uuid: str, action: str, **extra):
    return client.post(
        f"/api/room/incidents/{uuid}/actions", json={"action": action, **extra}, headers=h
    )


def votes(client: TestClient, h: dict) -> dict:
    return client.get("/api/room/overview", headers=h).json()["totals"]["votes"]


def test_desk_can_verify_flag_reject_and_counting_follows(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    sent = send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    assert votes(client, h) == {"PDP": 300, "APC": 100}

    res = review(client, h, sent["uuid"], "verify")
    assert res.status_code == 201, res.text
    assert res.json()["action"] == "verify"
    assert res.json()["actor"] == "room-desk"
    assert review(client, h, sent["uuid"], "flag", note="Figures look high").status_code == 201
    assert votes(client, h) == {"PDP": 300, "APC": 100}

    assert (
        review(client, h, sent["uuid"], "reject", note="Photo shows other unit").status_code == 201
    )
    assert votes(client, h) == {}
    timeline = client.get("/api/room/units/17/06/01/003", headers=h).json()
    assert timeline["reports"][0]["review"] == "reject"
    assert [a["action"] for a in timeline["reports"][0]["actions"]] == ["verify", "flag", "reject"]


def test_release_counts_set_aside_report(
    day: int, client: TestClient, jigawa_session: Session, make_agent, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    sent = send(
        client, other, "result", race_id=day, payload=figures(50, 40), election_day="old-day"
    )
    assert votes(client, h) == {}
    pending = client.get("/api/room/set-aside", headers=h).json()["items"]
    assert [(i["uuid"], i["reason"], i["review"]) for i in pending] == [
        (sent["uuid"], "other_day", None)
    ]

    assert (
        review(client, h, sent["uuid"], "release", note="Phone had yesterday's day").status_code
        == 201
    )
    assert votes(client, h) == {"PDP": 50, "APC": 40}
    assert client.get("/api/room/set-aside", headers=h).json()["items"] == []
    everything = client.get("/api/room/set-aside?status=all", headers=h).json()["items"]
    assert everything[0]["review"] == "release"
    assert client.get("/api/room/overview", headers=h).json()["set_aside"] == 0


def test_verifying_a_released_report_keeps_it_counted(
    day: int, client: TestClient, jigawa_session: Session, make_agent, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    sent = send(
        client, other, "result", race_id=day, payload=figures(50, 40), election_day="old-day"
    )
    assert review(client, h, sent["uuid"], "verify").status_code == 409
    assert review(client, h, sent["uuid"], "release").status_code == 201
    assert review(client, h, sent["uuid"], "verify").status_code == 201
    assert votes(client, h) == {"PDP": 50, "APC": 40}


def test_release_only_for_set_aside(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    sent = send(client, agent_headers, "result", race_id=day, payload=figures(300, 100))
    res = review(client, h, sent["uuid"], "release")
    assert res.status_code == 409
    assert review(client, h, "no-such-report", "verify").status_code == 404
    assert review(client, h, sent["uuid"], "approve").status_code == 422
    assert review(client, h, sent["uuid"], "note").status_code == 422  # a note needs text


def test_principal_cannot_act(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    h = staff(jigawa_session, "principal")
    sent = send(client, agent_headers, "incident")
    assert review(client, h, sent["uuid"], "verify").status_code == 403
    assert incident_action(client, h, sent["uuid"], "acknowledge").status_code == 403
    assert client.get("/api/room/incidents", headers=h).status_code == 200
    assert review(client, agent_headers, sent["uuid"], "verify").status_code == 401


def test_incident_lifecycle_and_sort_order(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, make_agent, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    medium = send(
        client,
        agent_headers,
        "incident",
        payload={
            "category": "materials_late",
            "severity": "medium",
            "description": "Late",
            "ongoing": False,
        },
    )
    critical = send(client, agent_headers, "incident")
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    critical_newer = send(client, other, "incident")

    items = client.get("/api/room/incidents", headers=h).json()["items"]
    assert [i["uuid"] for i in items] == [critical_newer["uuid"], critical["uuid"], medium["uuid"]]
    assert items[0]["status"] == "open"
    assert items[0]["unit_code"] == OTHER_PU
    assert items[0]["lga_name"] == "Dutse"

    u = critical["uuid"]
    assert incident_action(client, h, u, "acknowledge").status_code == 201
    assert (
        incident_action(client, h, u, "assign", assignee="Ward coordinator Chamo").status_code
        == 201
    )
    assert (
        incident_action(client, h, u, "escalate", note="Sent to security desk").status_code == 201
    )
    one = next(
        i for i in client.get("/api/room/incidents", headers=h).json()["items"] if i["uuid"] == u
    )
    assert (one["status"], one["assignee"]) == ("escalated", "Ward coordinator Chamo")
    assert [a["action"] for a in one["actions"]] == ["acknowledge", "assign", "escalate"]

    assert incident_action(client, h, u, "resolve", note="Police on site").status_code == 201
    open_items = client.get("/api/room/incidents?status=open", headers=h).json()["items"]
    assert u not in [i["uuid"] for i in open_items]
    all_items = client.get("/api/room/incidents?status=all", headers=h).json()["items"]
    assert next(i for i in all_items if i["uuid"] == u)["status"] == "resolved"
    overview = client.get("/api/room/overview", headers=h).json()
    assert overview["incidents_open"]["critical"] == 1


def test_assign_requires_assignee(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    inc = send(client, agent_headers, "incident")
    assert incident_action(client, h, inc["uuid"], "assign").status_code == 422
    assert (
        incident_action(client, h, inc["uuid"], "escalate", note="please look").status_code == 422
    )
    assert incident_action(client, h, inc["uuid"], "escalate", note="Legal team").status_code == 201
    not_incident = send(client, agent_headers, "checkin")
    assert incident_action(client, h, not_incident["uuid"], "acknowledge").status_code == 409


def test_actions_are_append_only_and_audited(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, fixed_now
) -> None:
    for route in app.routes:
        path = getattr(route, "path", "")
        if path.startswith("/api/room"):
            assert not (set(getattr(route, "methods", set())) & {"PUT", "PATCH", "DELETE"}), path

    h = staff(jigawa_session, "desk")
    inc = send(client, agent_headers, "incident")
    before = client.get("/api/room/overview", headers=h)
    assert incident_action(client, h, inc["uuid"], "acknowledge").status_code == 201
    after = client.get("/api/room/overview", headers=h)
    assert before.headers["etag"] != after.headers["etag"]

    rows = jigawa_session.exec(select(DeskAction)).all()
    assert [(r.report_uuid, r.kind, r.action, r.actor_role) for r in rows] == [
        (inc["uuid"], "incident", "acknowledge", "desk")
    ]
    audit = jigawa_session.exec(
        select(AuditLog).where(AuditLog.action == "room.incident.acknowledge")
    ).all()
    assert len(audit) == 1
    assert audit[0].actor == "room-desk"
    assert inc["uuid"] in audit[0].details


def test_overview_counts_critical_incidents_nobody_has_acknowledged(
    day: int, client: TestClient, jigawa_session: Session, agent_headers, make_agent, fixed_now
) -> None:
    h = staff(jigawa_session, "desk")
    first = send(client, agent_headers, "incident")
    _, _, other = make_agent(code=OTHER_PU, phone="+2348030000009", device_id="dev-9")
    second = send(client, other, "incident")

    def counts() -> tuple[int, int]:
        o = client.get("/api/room/overview", headers=h).json()
        return o["incidents_open"]["critical"], o["critical_unacknowledged"]

    assert counts() == (2, 2)
    assert incident_action(client, h, first["uuid"], "acknowledge").status_code == 201
    assert counts() == (2, 1)
    # Escalating without acknowledging first still means the desk has picked it up.
    assert (
        incident_action(client, h, second["uuid"], "escalate", note="Security").status_code == 201
    )
    assert counts() == (2, 0)
    assert incident_action(client, h, first["uuid"], "resolve").status_code == 201
    assert counts() == (1, 0)
