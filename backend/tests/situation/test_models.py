from __future__ import annotations

from datetime import UTC, datetime

import pytest
from app.auth import ROLE_LEVELS, create_admin_user
from app.models import Agent, ElectionDay, Report
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select


def _agent(phone: str = "+2348031234567") -> Agent:
    return Agent(
        full_name="Test Agent",
        phone=phone,
        pin_hash="x",
        role="pu",
        assignment_code="17/06/01/003",
        lga_slug="dutse",
    )


def test_report_round_trip(db_session: Session) -> None:
    day = ElectionDay(slug="gov-2027", name="Governorship 2027", date="2027-03-06")
    agent = _agent()
    db_session.add_all([day, agent])
    db_session.commit()
    report = Report(
        uuid="00000000-0000-0000-0000-000000000001",
        agent_id=agent.id or 0,
        election_day_id=day.id or 0,
        level="pu",
        unit_code="17/06/01/003",
        lga_slug="dutse",
        report_type="incident",
        payload={"category": "violence"},
        flags=["x"],
        device_time=datetime.now(UTC),
    )
    db_session.add(report)
    db_session.commit()
    db_session.expire_all()

    got = db_session.exec(select(Report)).one()
    assert got.payload == {"category": "violence"}
    assert got.flags == ["x"]
    assert got.review_status == "new"
    assert got.is_rehearsal is False
    assert day.status == "setup"


def test_staff_roles_principal_and_desk(db_session: Session) -> None:
    p = create_admin_user(
        db_session, username="principal1", password="Password-123456", role="principal"
    )
    d = create_admin_user(db_session, username="desk1", password="Password-123456", role="desk")
    assert p.role == "principal"
    assert d.role == "desk"
    assert ROLE_LEVELS["principal"] == 1
    assert ROLE_LEVELS["desk"] == 2


def test_agent_phone_unique(db_session: Session) -> None:
    db_session.add(_agent())
    db_session.commit()
    db_session.add(_agent())
    with pytest.raises(IntegrityError):
        db_session.commit()
