from __future__ import annotations

import pytest
from app.situation.geo_seed import seed_jigawa
from sqlmodel import Session


@pytest.fixture()
def jigawa_session(db_session: Session) -> Session:
    """Base test DB plus real Jigawa geography for Dutse and Hadejia only (fast)."""
    seed_jigawa(db_session, only_lgas={"dutse", "hadejia"})
    return db_session
