"""Live demo: simulated agents advance one step at a time, only during a rehearsal."""

from __future__ import annotations

import random

import pytest
from app.models import Agent, ElectionDay, PollingUnit, Report
from app.situation.agent_auth import hash_pin
from app.situation.codes import resolve_unit
from app.situation.demo import DemoError, demo_step
from fastapi.testclient import TestClient
from sqlmodel import Session, col, select
from tests.situation.room.helpers import staff

PIN_HASH = hash_pin("482916")


def make_day(client: TestClient, headers: dict, status: str = "rehearsal") -> None:
    client.post(
        "/api/admin/election-days",
        json={"slug": "gov-2027", "name": "Governorship 2027", "date": "2027-02-06"},
        headers=headers,
    )
    res = client.post(
        "/api/admin/election-days/gov-2027/races",
        json={
            "office": "governorship",
            "name": "Jigawa Governorship",
            "candidates": [
                {"party": "PDP", "name": "A"},
                {"party": "APC", "name": "B"},
                {"party": "ADC", "name": "C"},
            ],
        },
        headers=headers,
    )
    assert res.status_code == 201, res.text
    if status != "setup":
        res = client.patch(
            "/api/admin/election-days/gov-2027", json={"status": status}, headers=headers
        )
        assert res.status_code == 200, res.text


def add_agent(
    session: Session,
    code: str,
    n: int,
    *,
    name: str | None = None,
    phone: str | None = None,
    device_id: str | None = None,
    is_reserve: bool = False,
    is_active: bool = True,
) -> Agent:
    unit = resolve_unit(session, code)
    assert unit is not None
    agent = Agent(
        full_name=name or f"TEST Rehearsal {n:03d}",
        phone=phone or f"+234700000{n:04d}",
        pin_hash=PIN_HASH,
        role="pu",
        assignment_code=code,
        lga_slug=unit.lga_slug,
        ward_slug=unit.ward_slug,
        device_id=device_id,
        is_reserve=is_reserve,
        is_active=is_active,
    )
    session.add(agent)
    session.commit()
    session.refresh(agent)
    return agent


def unit_codes(session: Session, limit: int) -> list[str]:
    return list(
        session.exec(select(PollingUnit.code).order_by(col(PollingUnit.code)).limit(limit)).all()
    )


def tick(client: TestClient, headers: dict, count: int = 50):
    return client.post(
        "/api/admin/election-days/gov-2027/demo-tick", json={"count": count}, headers=headers
    )


def run_out(client: TestClient, headers: dict) -> int:
    sent = 0
    for _ in range(100):
        body = tick(client, headers).json()
        sent += body["sent"]
        if body["remaining"] == 0:
            return sent
    raise AssertionError("demo never finished")


@pytest.mark.parametrize("status", ["setup", "live"])
def test_refused_unless_the_day_is_in_rehearsal(
    client: TestClient, jigawa_session: Session, admin_headers: dict, status: str
):
    make_day(client, admin_headers, status)
    add_agent(jigawa_session, "17/06/01/003", 1)
    res = tick(client, admin_headers)
    assert res.status_code == 409
    assert "rehearsal" in res.json()["detail"]
    assert jigawa_session.exec(select(Report)).all() == []


def test_desk_can_run_it_principal_cannot(
    client: TestClient, jigawa_session: Session, admin_headers: dict
):
    make_day(client, admin_headers)
    add_agent(jigawa_session, "17/06/01/003", 1)
    assert tick(client, staff(jigawa_session, "principal")).status_code == 403
    res = tick(client, staff(jigawa_session, "desk"), count=1)
    assert res.status_code == 200
    assert res.json()["sent"] == 1


def test_only_free_demo_agents_send(
    client: TestClient, jigawa_session: Session, admin_headers: dict
):
    make_day(client, admin_headers)
    codes = unit_codes(jigawa_session, 6)
    demo = add_agent(jigawa_session, codes[0], 1)
    add_agent(jigawa_session, codes[1], 2, device_id="phone-of-a-tester")
    add_agent(jigawa_session, codes[2], 3, name="Musa Ibrahim", phone="+2348031234567")
    add_agent(jigawa_session, codes[3], 4, is_reserve=True)
    add_agent(jigawa_session, codes[4], 5, is_active=False)

    assert run_out(client, admin_headers) > 0
    reports = jigawa_session.exec(select(Report)).all()
    assert {r.agent_id for r in reports} == {demo.id}
    assert all(r.is_rehearsal and r.quarantine_reason is None for r in reports)


def test_each_agent_walks_the_day_in_order_with_sound_figures(
    client: TestClient, jigawa_session: Session, admin_headers: dict
):
    make_day(client, admin_headers)
    agent = add_agent(jigawa_session, "17/06/01/003", 1)
    run_out(client, admin_headers)
    reports = jigawa_session.exec(
        select(Report).where(Report.agent_id == agent.id).order_by(col(Report.id))
    ).all()
    steps = [r.report_type for r in reports if r.report_type != "incident"]
    assert steps == ["checkin", "opening", "accreditation", "close", "result"]
    result = next(r for r in reports if r.report_type == "result")
    figures = result.payload
    assert sum(figures["votes"].values()) == figures["total_valid"]
    assert figures["total_valid"] + figures["rejected"] == figures["total_used"]
    assert figures["total_used"] <= figures["accredited"] <= figures["registered"]
    assert set(figures["votes"]) == {"PDP", "APC", "ADC"}
    assert result.flags == []


def test_pdp_leads_across_the_state(jigawa_session: Session, client, admin_headers):
    make_day(client, admin_headers)
    for n, code in enumerate(unit_codes(jigawa_session, 400)[::5], start=1):
        add_agent(jigawa_session, code, n)
    day = jigawa_session.exec(select(ElectionDay)).one()
    rng = random.Random(7)
    while demo_step(jigawa_session, day, rng=rng, count=40)["remaining"]:
        pass
    votes: dict[str, int] = {}
    for r in jigawa_session.exec(select(Report).where(Report.report_type == "result")).all():
        for party, n in r.payload["votes"].items():
            votes[party] = votes.get(party, 0) + n
    assert votes["PDP"] > votes["APC"] > votes["ADC"]


def test_engine_refuses_a_live_day(jigawa_session: Session, client, admin_headers):
    make_day(client, admin_headers, "live")
    day = jigawa_session.exec(select(ElectionDay)).one()
    with pytest.raises(DemoError):
        demo_step(jigawa_session, day, rng=random.Random(1), count=1)


def test_a_few_agents_stay_away_from_their_unit_all_day(
    jigawa_session: Session, client: TestClient, admin_headers: dict
):
    from app.situation.room.agents_away import agents_away

    make_day(client, admin_headers)
    precise = jigawa_session.exec(
        select(PollingUnit.code).where(col(PollingUnit.location_tier) == "verified").limit(400)
    ).all()
    for n, code in enumerate(precise[::4], start=1):
        add_agent(jigawa_session, code, n)
    day = jigawa_session.exec(select(ElectionDay)).one()
    rng = random.Random(11)
    while demo_step(jigawa_session, day, rng=rng, count=40)["remaining"]:
        pass
    reports = list(jigawa_session.exec(select(Report)).all())
    listed = agents_away(jigawa_session, reports, far_metres=1000, live=False)
    assert 1 <= len(listed) <= 15
    for row in listed:
        mine = [r for r in reports if r.agent_id == row["agent_id"]]
        assert "far_from_unit" in next(r for r in mine if r.report_type == "checkin").flags
        assert row["report_type"] == "result"  # still away at the end of the day
