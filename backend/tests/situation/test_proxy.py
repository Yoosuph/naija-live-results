from __future__ import annotations

import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from app.main import app
from app.models import Evidence, Report
from app.situation.evidence import LocalEvidenceStore, get_evidence_store
from fastapi.testclient import TestClient
from sqlmodel import Session, select

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 2000


@pytest.fixture()
def live(jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]) -> int:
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
def team(make_agent):
    pu1, _, pu1_h = make_agent(code="17/06/01/003", phone="+2348030000001", full_name="PU One")
    pu2, _, pu2_h = make_agent(code="17/06/02/001", phone="+2348030000002", full_name="PU Two")
    ward, _, ward_h = make_agent(
        role="ward", code="17/06/01", phone="+2348030000003", full_name="Ward Sup"
    )
    lga, _, lga_h = make_agent(
        role="lga", code="17/06", phone="+2348030000004", full_name="LGA Coord"
    )
    return {
        "pu1": (pu1, pu1_h),
        "pu2": (pu2, pu2_h),
        "ward": (ward, ward_h),
        "lga": (lga, lga_h),
    }


def _incident() -> dict:
    return {
        "uuid": str(uuid.uuid4()),
        "type": "incident",
        "device_time": datetime.now(UTC).isoformat(),
        "payload": {
            "category": "agent_denied",
            "severity": "high",
            "description": "Agent was sent away from the unit",
            "ongoing": True,
        },
    }


def test_ward_supervisor_sees_only_own_ward(
    jigawa_session: Session, live: int, team, client: TestClient
) -> None:
    _, ward_h = team["ward"]
    pu1, pu1_h = team["pu1"]
    client.post("/api/agent/reports", json=_incident(), headers=pu1_h)
    members = client.get("/api/agent/team", headers=ward_h).json()
    assert [m["full_name"] for m in members] == ["PU One"]
    member = members[0]
    assert member["unit_name"] == "Dagwaje Pri. School"
    assert member["phone"] == pu1.phone
    assert member["last_report_type"] == "incident"
    assert member["last_report_at"] is not None
    assert member["has_result"] is False


def test_lga_supervisor_sees_lga(
    jigawa_session: Session, live: int, team, client: TestClient
) -> None:
    _, lga_h = team["lga"]
    members = client.get("/api/agent/team", headers=lga_h).json()
    assert [m["assignment_code"] for m in members] == ["17/06/01", "17/06/01/003", "17/06/02/001"]


def test_proxy_report_records_entered_by(
    jigawa_session: Session, live: int, team, client: TestClient
) -> None:
    pu1, _ = team["pu1"]
    ward, ward_h = team["ward"]
    ballot = client.get(f"/api/agent/proxy/{pu1.id}/ballot", headers=ward_h)
    assert ballot.status_code == 200
    assert ballot.json()["unit"]["code"] == "17/06/01/003"
    assert ballot.json()["races"][0]["id"] == live
    assert "result" in ballot.json()["report_types"]

    res = client.post(f"/api/agent/proxy/{pu1.id}/reports", json=_incident(), headers=ward_h)
    assert res.status_code == 201, res.text
    row = jigawa_session.exec(select(Report)).one()
    assert row.agent_id == pu1.id
    assert row.entered_by_agent_id == ward.id
    assert row.unit_code == "17/06/01/003"

    # It shows in both the agent's and the supervisor's list.
    assert len(client.get("/api/agent/reports", headers=ward_h).json()) == 1
    assert len(client.get("/api/agent/reports", headers=team["pu1"][1]).json()) == 1


def test_proxy_outside_scope_403(
    jigawa_session: Session, live: int, team, client: TestClient
) -> None:
    pu2, _ = team["pu2"]
    _, ward_h = team["ward"]
    assert client.get(f"/api/agent/proxy/{pu2.id}/ballot", headers=ward_h).status_code == 403
    res = client.post(f"/api/agent/proxy/{pu2.id}/reports", json=_incident(), headers=ward_h)
    assert res.status_code == 403
    assert client.get("/api/agent/proxy/999999/ballot", headers=ward_h).status_code == 403


def test_pu_agent_cannot_use_team_403(
    jigawa_session: Session, live: int, team, client: TestClient
) -> None:
    pu1, pu1_h = team["pu1"]
    pu2, _ = team["pu2"]
    assert client.get("/api/agent/team", headers=pu1_h).status_code == 403
    res = client.post(f"/api/agent/proxy/{pu2.id}/reports", json=_incident(), headers=pu1_h)
    assert res.status_code == 403


def test_supervisor_uploads_evidence_for_proxy_report(
    jigawa_session: Session, live: int, team, client: TestClient, tmp_path: Path
) -> None:
    store = LocalEvidenceStore(tmp_path / "ev")
    app.dependency_overrides[get_evidence_store] = lambda: store
    pu1, _ = team["pu1"]
    ward, ward_h = team["ward"]
    body = _incident()
    client.post(f"/api/agent/proxy/{pu1.id}/reports", json=body, headers=ward_h)
    res = client.put(
        f"/api/agent/evidence/{uuid.uuid4()}",
        params={"report_uuid": body["uuid"], "kind": "photo", "variant": "original"},
        content=JPEG,
        headers={**ward_h, "Content-Type": "image/jpeg"},
    )
    assert res.status_code == 201, res.text
    assert jigawa_session.exec(select(Evidence)).one().uploaded_by_agent_id == ward.id
