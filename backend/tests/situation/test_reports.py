from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from app.auth import ensure_utc
from app.models import ElectionDay, Report
from app.situation import reports as reports_module
from app.situation.report_schemas import ReportIn
from app.situation.reports import submit_report
from fastapi.testclient import TestClient
from sqlalchemy import func
from sqlmodel import Session, select

FIGURES = {
    "registered": 500,
    "accredited": 300,
    "rejected": 5,
    "total_valid": 290,
    "total_used": 295,
    "votes": {"PDP": 150, "APC": 140},
    "announced": True,
    "posted_ec60e": True,
    "agent_signed": True,
    "irev_upload_witnessed": False,
}


def _open_day(client: TestClient, admin_headers: dict[str, str], status: str = "live") -> int:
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
    if status != "setup":
        client.patch(
            "/api/admin/election-days/gov-2027", json={"status": status}, headers=admin_headers
        )
    return race["id"]


def _body(report_type: str = "incident", **overrides) -> dict:
    payloads = {
        "incident": {
            "category": "violence",
            "severity": "critical",
            "description": "Thugs at the unit",
            "ongoing": True,
        },
        "checkin": {},
        "result": FIGURES,
    }
    body = {
        "uuid": str(uuid.uuid4()),
        "type": report_type,
        "device_time": datetime.now(UTC).isoformat(),
        "lat": None,
        "lon": None,
        "payload": payloads.get(report_type, {}),
    }
    body.update(overrides)
    return body


@pytest.fixture()
def live(jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]) -> int:
    return _open_day(client, admin_headers)


def test_submit_incident_201(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post("/api/agent/reports", json=_body(), headers=headers)
    assert res.status_code == 201, res.text
    assert res.json()["created"] is True
    assert res.json()["flags"] == []
    row = jigawa_session.exec(select(Report)).one()
    assert (row.level, row.unit_code, row.lga_slug, row.ward_slug) == (
        "pu",
        "17/06/01/003",
        "dutse",
        "abaya",
    )
    assert row.payload["category"] == "violence"
    assert row.is_rehearsal is False


def test_checkin_without_gps_is_flagged(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post("/api/agent/reports", json=_body("checkin"), headers=headers)
    assert res.json()["flags"] == ["no_gps"]


def test_resend_same_uuid_is_idempotent(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    body = _body()
    assert client.post("/api/agent/reports", json=body, headers=headers).status_code == 201
    again = client.post("/api/agent/reports", json=body, headers=headers)
    assert again.status_code == 200
    assert again.json()["created"] is False
    assert jigawa_session.exec(select(func.count()).select_from(Report)).one() == 1


def test_same_uuid_other_agent_409(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, one = make_agent()
    _, _, two = make_agent(phone="+2348030000002", code="17/06/01/001")
    body = _body()
    client.post("/api/agent/reports", json=body, headers=one)
    assert client.post("/api/agent/reports", json=body, headers=two).status_code == 409


def test_result_flags_over_voting(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    payload = {
        **FIGURES,
        "total_valid": 300,
        "total_used": 305,
        "votes": {"PDP": 160, "APC": 140},
    }
    res = client.post(
        "/api/agent/reports", json=_body("result", race_id=live, payload=payload), headers=headers
    )
    assert res.status_code == 201, res.text
    assert "over_voting" in res.json()["flags"]


def test_result_votes_must_match_ballot(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    for votes in ({"PDP": 1}, {"PDP": 1, "APC": 1, "LP": 0}):
        res = client.post(
            "/api/agent/reports",
            json=_body("result", race_id=live, payload={**FIGURES, "votes": votes}),
            headers=headers,
        )
        assert res.status_code == 422
        assert res.json()["detail"] == "Votes must list exactly: PDP, APC"


def test_result_needs_race_and_valid_payload(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    assert (
        client.post("/api/agent/reports", json=_body("result"), headers=headers).status_code == 422
    )
    bad = {**FIGURES, "accredited": -1}
    res = client.post(
        "/api/agent/reports", json=_body("result", race_id=live, payload=bad), headers=headers
    )
    assert res.status_code == 422
    assert "accredited" in res.json()["detail"]
    extra = client.post(
        "/api/agent/reports",
        json=_body(payload={**_body()["payload"], "hack": 1}),
        headers=headers,
    )
    assert extra.status_code == 422
    incident_with_race = client.post(
        "/api/agent/reports", json=_body(race_id=live), headers=headers
    )
    assert incident_with_race.status_code == 422


def test_result_race_not_on_ballot_422(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post(
        "/api/agent/reports", json=_body("result", race_id=live + 999), headers=headers
    )
    assert res.status_code == 422
    assert res.json()["detail"] == "Race not on this unit's ballot"


def test_ward_agent_cannot_send_result(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent(role="ward", code="17/06/01", phone="+2348030000009")
    res = client.post("/api/agent/reports", json=_body("result", race_id=live), headers=headers)
    assert res.status_code == 422
    collation = client.post(
        "/api/agent/reports",
        json=_body(
            "collation",
            race_id=live,
            payload={
                k: v
                for k, v in FIGURES.items()
                if k not in ("posted_ec60e", "irev_upload_witnessed")
            },
        ),
        headers=headers,
    )
    assert collation.status_code == 201, collation.text
    row = jigawa_session.exec(select(Report)).one()
    assert (row.level, row.unit_code) == ("ward", "17/06/01")


def test_reporting_closed_409(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str], make_agent
) -> None:
    _open_day(client, admin_headers, status="setup")
    _, _, headers = make_agent()
    res = client.post("/api/agent/reports", json=_body(), headers=headers)
    assert res.status_code == 409
    assert res.json()["detail"] == "Reporting is not open"


def test_rehearsal_reports_are_tagged(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str], make_agent
) -> None:
    _open_day(client, admin_headers, status="rehearsal")
    _, _, headers = make_agent()
    assert client.post("/api/agent/reports", json=_body(), headers=headers).status_code == 201
    assert jigawa_session.exec(select(Report)).one().is_rehearsal is True


def test_supersedes_must_match_type_and_agent(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    _, _, other = make_agent(phone="+2348030000002", code="17/06/01/001")
    first = _body("result", race_id=live)
    client.post("/api/agent/reports", json=first, headers=headers)
    incident = _body()
    client.post("/api/agent/reports", json=incident, headers=headers)

    fix = _body("result", race_id=live, supersedes_uuid=first["uuid"])
    assert client.post("/api/agent/reports", json=fix, headers=headers).status_code == 201

    wrong_type = _body("result", race_id=live, supersedes_uuid=incident["uuid"])
    assert client.post("/api/agent/reports", json=wrong_type, headers=headers).status_code == 422

    not_mine = _body("result", race_id=live, supersedes_uuid=first["uuid"])
    assert client.post("/api/agent/reports", json=not_mine, headers=other).status_code == 422


def test_device_time_far_off_is_accepted(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post(
        "/api/agent/reports",
        json=_body(device_time="2019-01-01T08:00:00+01:00"),
        headers=headers,
    )
    assert res.status_code == 201
    row = jigawa_session.exec(select(Report)).one()
    assert ensure_utc(row.device_time) == datetime(2019, 1, 1, 7, 0, tzinfo=UTC)
    assert abs(ensure_utc(row.server_time) - datetime.now(UTC)) < timedelta(seconds=5)


def test_naive_device_time_422(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post(
        "/api/agent/reports", json=_body(device_time="2027-03-06T08:00:00"), headers=headers
    )
    assert res.status_code == 422


def test_list_reports_newest_first(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    first, second = _body("checkin"), _body()
    client.post("/api/agent/reports", json=first, headers=headers)
    client.post("/api/agent/reports", json=second, headers=headers)
    listed = client.get("/api/agent/reports", headers=headers).json()
    assert [r["uuid"] for r in listed] == [second["uuid"], first["uuid"]]
    assert listed[0]["type"] == "incident"
    assert listed[0]["evidence_count"] == 0
    assert listed[0]["unit_code"] == "17/06/01/003"


def test_concurrent_duplicate_insert_returns_existing(
    jigawa_session: Session, live: int, make_agent, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent, _, _ = make_agent()
    body = ReportIn.model_validate(_body())
    existing, created = submit_report(jigawa_session, agent=agent, body=body)
    assert created is True

    real_find = reports_module._find_by_uuid
    calls = {"n": 0}

    def miss_once(session: Session, report_uuid: str):
        calls["n"] += 1
        return None if calls["n"] == 1 else real_find(session, report_uuid)

    monkeypatch.setattr(reports_module, "_find_by_uuid", miss_once)
    again, created_again = submit_report(jigawa_session, agent=agent, body=body)
    assert created_again is False
    assert again.id == existing.id
    assert calls["n"] == 2


def _count(session: Session) -> int:
    return session.exec(select(func.count()).select_from(Report)).one()


def test_rehearsal_report_on_live_day_is_stored_quarantined(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str], make_agent
) -> None:
    # Queued offline during rehearsal, sent after the rehearsal wipe and Go live: kept, set aside.
    _open_day(client, admin_headers, status="rehearsal")
    _, _, headers = make_agent()
    queued = _body(election_day="gov-2027", rehearsal=True)
    client.patch(
        "/api/admin/election-days/gov-2027", json={"status": "live"}, headers=admin_headers
    )
    res = client.post("/api/agent/reports", json=queued, headers=headers)
    assert res.status_code == 201, res.text
    assert res.json()["quarantined"] is True
    assert res.json()["quarantine_reason"] == "made_in_rehearsal"
    row = jigawa_session.exec(select(Report)).one()
    assert row.quarantine_reason == "made_in_rehearsal"
    assert row.is_rehearsal is False


def test_report_for_other_day_is_stored_quarantined(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post(
        "/api/agent/reports",
        json=_body(election_day="gov-2023", rehearsal=False),
        headers=headers,
    )
    assert res.status_code == 201, res.text
    assert res.json()["quarantine_reason"] == "other_day"
    assert jigawa_session.exec(select(Report)).one().quarantine_reason == "other_day"


def test_report_for_closed_day_is_stored_quarantined(
    jigawa_session: Session, live: int, make_agent, client: TestClient, admin_headers
) -> None:
    _, _, headers = make_agent()
    client.patch(
        "/api/admin/election-days/gov-2027", json={"status": "closed"}, headers=admin_headers
    )
    res = client.post(
        "/api/agent/reports", json=_body(election_day="gov-2027", rehearsal=False), headers=headers
    )
    assert res.status_code == 201, res.text
    assert res.json()["quarantined"] is True
    row = jigawa_session.exec(select(Report)).one()
    assert row.quarantine_reason == "day_closed"
    day = jigawa_session.exec(select(ElectionDay).where(ElectionDay.slug == "gov-2027")).one()
    assert row.election_day_id == day.id


def test_no_open_day_and_no_stamp_still_409(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str], make_agent
) -> None:
    _open_day(client, admin_headers, status="setup")
    _, _, headers = make_agent()
    for body in (_body(), _body(election_day="never-existed", rehearsal=False)):
        res = client.post("/api/agent/reports", json=body, headers=headers)
        assert res.status_code == 409
        assert res.json()["detail"] == "Reporting is not open"
    assert _count(jigawa_session) == 0


def test_quarantined_resend_is_idempotent(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    body = _body(election_day="gov-2023", rehearsal=False)
    first = client.post("/api/agent/reports", json=body, headers=headers)
    again = client.post("/api/agent/reports", json=body, headers=headers)
    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json()["quarantine_reason"] == "other_day"
    assert _count(jigawa_session) == 1


def test_normal_report_is_not_quarantined(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post("/api/agent/reports", json=_body(), headers=headers)
    assert res.json()["quarantined"] is False
    assert res.json()["quarantine_reason"] is None


def test_report_stamped_with_the_open_day_is_accepted(
    jigawa_session: Session, live: int, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    res = client.post(
        "/api/agent/reports", json=_body(election_day="gov-2027", rehearsal=False), headers=headers
    )
    assert res.status_code == 201, res.text
    assert jigawa_session.exec(select(Report)).one().is_rehearsal is False
