from __future__ import annotations

import pytest
from app.situation.geo_seed import seed_jigawa
from sqlmodel import Session


@pytest.fixture()
def jigawa_session(db_session: Session) -> Session:
    """Base test DB plus real Jigawa geography for Dutse and Hadejia only (fast)."""
    seed_jigawa(db_session, only_lgas={"dutse", "hadejia"})
    return db_session


AGENT_PIN = "482916"


@pytest.fixture()
def make_agent(jigawa_session: Session):
    """Factory: create an agent bound to device "dev-1" and return (agent, pin, headers)."""
    from app.models import Agent
    from app.situation.agent_auth import create_agent_token, hash_pin
    from app.situation.codes import resolve_unit

    def _make(
        role: str = "pu",
        code: str = "17/06/01/003",
        phone: str = "+2348030000001",
        full_name: str = "Test Agent",
        device_id: str = "dev-1",
    ):
        unit = resolve_unit(jigawa_session, code)
        assert unit is not None, f"unknown unit {code}"
        agent = Agent(
            full_name=full_name,
            phone=phone,
            pin_hash=hash_pin(AGENT_PIN),
            role=role,
            assignment_code=code,
            lga_slug=unit.lga_slug,
            ward_slug=unit.ward_slug,
            device_id=device_id,
        )
        jigawa_session.add(agent)
        jigawa_session.commit()
        jigawa_session.refresh(agent)
        token, _ = create_agent_token(agent)
        headers = {"Authorization": f"Bearer {token}", "X-Device-ID": device_id}
        return agent, AGENT_PIN, headers

    return _make
