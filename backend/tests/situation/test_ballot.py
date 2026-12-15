from __future__ import annotations

from datetime import UTC, datetime

from app.models import Agent, AuditLog, ElectionDay, Report
from app.situation.ballot import races_for_unit
from fastapi.testclient import TestClient
from sqlmodel import Session, select

CANDIDATES = [{"party": "pdp", "name": "Candidate One"}, {"party": "APC", "name": "Candidate Two"}]


def _day(client: TestClient, headers: dict[str, str], slug: str = "gov-2027") -> dict:
    res = client.post(
        "/api/admin/election-days",
        json={"slug": slug, "name": "Governorship 2027", "date": "2027-03-06"},
        headers=headers,
    )
    assert res.status_code == 201, res.text
    return res.json()


def _race(client, headers, office, constituency_slug=None, slug="gov-2027", name=None):
    return client.post(
        f"/api/admin/election-days/{slug}/races",
        json={
            "office": office,
            "constituency_slug": constituency_slug,
            "name": name or f"{office} {constituency_slug or ''}".strip(),
            "candidates": CANDIDATES,
        },
        headers=headers,
    )


def test_create_day_and_governorship_race(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    day = _day(client, admin_headers)
    assert day == {
        "slug": "gov-2027",
        "name": "Governorship 2027",
        "date": "2027-03-06",
        "status": "setup",
        "races": [],
    }
    res = _race(client, admin_headers, "governorship", name="Jigawa Governorship")
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["office"] == "governorship"
    assert [c["party"] for c in body["candidates"]] == ["PDP", "APC"]

    listed = client.get("/api/admin/election-days", headers=admin_headers).json()
    assert listed[0]["races"][0]["name"] == "Jigawa Governorship"
    assert jigawa_session.exec(
        select(AuditLog).where(AuditLog.action == "situation.race_create")
    ).first()


def test_duplicate_day_slug_409(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _day(client, admin_headers)
    res = client.post(
        "/api/admin/election-days",
        json={"slug": "gov-2027", "name": "Again", "date": "2027-03-06"},
        headers=admin_headers,
    )
    assert res.status_code == 409


def test_bad_party_code_422(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _day(client, admin_headers)
    res = client.post(
        "/api/admin/election-days/gov-2027/races",
        json={
            "office": "governorship",
            "constituency_slug": None,
            "name": "Gov",
            "candidates": [{"party": "P D P", "name": "X"}, {"party": "PDP", "name": "Y"}],
        },
        headers=admin_headers,
    )
    assert res.status_code == 422


def test_senate_race_requires_known_constituency(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _day(client, admin_headers)
    assert _race(client, admin_headers, "senate").status_code == 422
    assert _race(client, admin_headers, "senate", "nowhere").status_code == 422
    assert _race(client, admin_headers, "senate", "jigawa-north-east").status_code == 201


def test_races_for_unit_dutse(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _day(client, admin_headers)
    for office, const in [
        ("governorship", None),
        ("senate", "jigawa-south-west"),
        ("senate", "jigawa-north-east"),
        ("house_of_reps", "jigawa-dutse-kiyawa"),
    ]:
        assert _race(client, admin_headers, office, const).status_code == 201

    day = jigawa_session.exec(select(ElectionDay)).one()
    dutse = races_for_unit(jigawa_session, day=day, lga_slug="dutse", ward_slug=None)
    assert [(r.office, r.district_slug) for r in dutse] == [
        ("senate", "jigawa-south-west"),
        ("house_of_reps", "jigawa-dutse-kiyawa"),
        ("governorship", None),
    ]
    hadejia = races_for_unit(jigawa_session, day=day, lga_slug="hadejia", ward_slug="x")
    assert [(r.office, r.district_slug) for r in hadejia] == [
        ("senate", "jigawa-north-east"),
        ("governorship", None),
    ]


def test_status_transitions(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _day(client, admin_headers)
    _day(client, admin_headers, slug="pres-2027")

    def patch(slug: str, status: str):
        return client.patch(
            f"/api/admin/election-days/{slug}", json={"status": status}, headers=admin_headers
        )

    assert patch("gov-2027", "rehearsal").status_code == 200
    other = patch("pres-2027", "rehearsal")
    assert other.status_code == 409
    assert other.json()["detail"] == "Another election day is already open"

    day = jigawa_session.exec(select(ElectionDay).where(ElectionDay.slug == "gov-2027")).one()
    agent = Agent(
        full_name="A",
        phone="+2348030000001",
        pin_hash="x",
        role="pu",
        assignment_code="17/06/01/003",
        lga_slug="dutse",
    )
    jigawa_session.add(agent)
    jigawa_session.commit()
    jigawa_session.add(
        Report(
            uuid="r-1",
            agent_id=agent.id or 0,
            election_day_id=day.id or 0,
            level="pu",
            unit_code="17/06/01/003",
            lga_slug="dutse",
            report_type="checkin",
            device_time=datetime.now(UTC),
            is_rehearsal=True,
        )
    )
    jigawa_session.commit()

    blocked = patch("gov-2027", "live")
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "Wipe rehearsal data first"
    assert patch("gov-2027", "setup").status_code == 200
    assert patch("gov-2027", "closed").status_code == 422
    assert patch("pres-2027", "live").status_code == 200
    assert patch("pres-2027", "setup").status_code == 422
    assert patch("pres-2027", "closed").status_code == 200


def test_no_races_added_to_live_day(
    jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]
) -> None:
    _day(client, admin_headers)
    client.patch(
        "/api/admin/election-days/gov-2027", json={"status": "live"}, headers=admin_headers
    )
    assert _race(client, admin_headers, "governorship").status_code == 409


def test_desk_cannot_create_days(
    jigawa_session: Session, client: TestClient, reviewer_headers: dict[str, str]
) -> None:
    res = client.post(
        "/api/admin/election-days",
        json={"slug": "x-2027", "name": "X", "date": "2027-03-06"},
        headers=reviewer_headers,
    )
    assert res.status_code == 403
    assert client.get("/api/admin/election-days", headers=reviewer_headers).status_code == 200
