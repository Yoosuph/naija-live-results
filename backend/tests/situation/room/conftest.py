from __future__ import annotations

import pytest
from app.situation.room import snapshot


@pytest.fixture(autouse=True)
def _fresh_room_snapshot_cache():
    """Each test has a fresh database whose ids restart at 1, so equal watermarks can occur
    across tests (never within one database); clear the per-process snapshot cache."""
    snapshot.clear_cache()
    yield
    snapshot.clear_cache()
