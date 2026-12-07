from __future__ import annotations

import os
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path

import pytest
from app.analytics.collector import analytics_collector
from app.analytics.privacy import daily_salt_store
from app.auth import create_access_token, create_admin_user
from app.cache import result_cache
from app.config import get_settings
from app.db import dispose_engines, get_engine, get_session, init_db
from app.events import broadcaster
from app.main import app, rate_limiter
from app.models import (
    LGA,
    Candidate,
    DataPoint,
    Election,
    PollingUnit,
    Race,
    ResultRow,
    State,
    Ward,
)
from app.observability import api_health_window
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel
from sse_starlette.sse import AppStatus


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--postgres",
        action="store_true",
        default=False,
        help="Run test suite against TEST_DATABASE_URL Postgres instance",
    )


@pytest.fixture()
def db_session(
    request: pytest.FixtureRequest,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[Session]:
    use_postgres = bool(request.config.getoption("--postgres"))
    test_pg_url = os.environ.get("TEST_DATABASE_URL", "").strip()

    if use_postgres:
        if not test_pg_url:
            pytest.fail("--postgres requested but TEST_DATABASE_URL is not set")
        db_url = test_pg_url
    elif test_pg_url and os.environ.get("USE_TEST_DATABASE_URL") == "1":
        db_url = test_pg_url
    else:
        db_file = tmp_path / "test_results.db"
        db_url = f"sqlite:///{db_file}"

    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "1")
    get_settings.cache_clear()
    dispose_engines()
    result_cache.invalidate()
    rate_limiter.reset()
    rate_limiter._redis = None
    analytics_collector.reset()
    daily_salt_store.reset()
    api_health_window.reset()
    broadcaster._subscribers.clear()
    broadcaster._history.clear()
    broadcaster._local_seq = 0
    AppStatus.should_exit = False
    AppStatus.should_exit_event = None

    engine = get_engine(db_url)
    if not db_url.startswith("sqlite"):
        import app.models  # noqa: F401

        SQLModel.metadata.drop_all(engine)
    init_db(db_url)

    with Session(engine) as session:
        _seed_minimal_test_data(session)
        yield session

    dispose_engines()
    result_cache.invalidate()
    rate_limiter.reset()
    analytics_collector.reset()
    daily_salt_store.reset()
    api_health_window.reset()
    get_settings.cache_clear()


@pytest.fixture()
def client(db_session: Session) -> Generator[TestClient]:
    def _override_session() -> Generator[Session]:
        yield db_session

    app.dependency_overrides[get_session] = _override_session
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()


@pytest.fixture()
def admin_headers(db_session: Session) -> dict[str, str]:
    user = create_admin_user(
        db_session,
        username="testadmin",
        password="TestAdminPassword123!",
        role="admin",
        update_if_exists=True,
    )
    token, _ = create_access_token(user)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def reviewer_headers(db_session: Session) -> dict[str, str]:
    user = create_admin_user(
        db_session,
        username="testreviewer",
        password="TestReviewerPassword123!",
        role="reviewer",
        update_if_exists=True,
    )
    token, _ = create_access_token(user)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def viewer_headers(db_session: Session) -> dict[str, str]:
    user = create_admin_user(
        db_session,
        username="testviewer",
        password="TestViewerPassword123!",
        role="viewer",
        update_if_exists=True,
    )
    token, _ = create_access_token(user)
    return {"Authorization": f"Bearer {token}"}


def _seed_minimal_test_data(session: Session) -> None:
    now = datetime.now(UTC)
    lagos = State(
        slug="lagos",
        name="Lagos",
        iso="NG-LA",
        registered_voters=7000,
        lgas_count=1,
        units_expected=2,
    )
    fct = State(
        slug="fct",
        name="FCT",
        iso="NG-FC",
        registered_voters=3000,
        lgas_count=1,
        units_expected=1,
    )
    session.add_all([lagos, fct])
    session.flush()

    ikeja = LGA(
        state_slug="lagos",
        slug="ikeja",
        name="Ikeja",
        registered_voters=7000,
        wards_count=1,
        units_expected=2,
    )
    amac = LGA(
        state_slug="fct",
        slug="abuja-municipal",
        name="Abuja Municipal",
        registered_voters=3000,
        wards_count=1,
        units_expected=1,
    )
    session.add_all([ikeja, amac])
    session.flush()

    w1 = Ward(
        lga_id=ikeja.id or 0,
        state_slug="lagos",
        lga_slug="ikeja",
        slug="demo-ward-01",
        name="Demo Ward 01",
        inec_code="24/11/01",
        registered_voters=7000,
        units_expected=2,
    )
    w2 = Ward(
        lga_id=amac.id or 0,
        state_slug="fct",
        lga_slug="abuja-municipal",
        slug="demo-ward-01",
        name="Demo Ward 01",
        inec_code="37/06/01",
        registered_voters=3000,
        units_expected=1,
    )
    session.add_all([w1, w2])
    session.flush()

    pu1 = PollingUnit(
        ward_id=w1.id or 0,
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug="demo-ward-01",
        code="PU 001",
        inec_code="24/11/01/001",
        name="Demo Ward 01 - PU 001",
        registered_voters=3500,
    )
    pu2 = PollingUnit(
        ward_id=w1.id or 0,
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug="demo-ward-01",
        code="PU 002",
        inec_code="24/11/01/002",
        name="Demo Ward 01 - PU 002",
        registered_voters=3500,
    )
    pu3 = PollingUnit(
        ward_id=w2.id or 0,
        state_slug="fct",
        lga_slug="abuja-municipal",
        ward_slug="demo-ward-01",
        code="PU 001",
        inec_code="37/06/01/001",
        name="Demo Ward 01 - PU 001",
        registered_voters=3000,
    )
    session.add_all([pu1, pu2, pu3])
    session.flush()

    e27 = Election(
        slug="2027",
        name="2027 General Election (Demo)",
        date="2027-02-20",
        type="presidential",
        cycle=2027,
        status="live",
        is_demo=True,
    )
    session.add(e27)
    session.flush()

    race = Race(
        election_id=e27.id or 0,
        slug="presidential",
        office="presidential",
        name="Presidential Election (Demo)",
        scope="national",
        status="live",
        units_expected=3,
        units_reported=3,
        last_updated=now,
    )
    session.add(race)
    session.flush()

    c_apc = Candidate(
        race_id=race.id or 0,
        name="Demo Candidate A (APC)",
        party="APC",
        initials="DA",
        previous_pct=36.0,
        sort_order=1,
    )
    c_pdp = Candidate(
        race_id=race.id or 0,
        name="Demo Candidate B (PDP)",
        party="PDP",
        initials="DB",
        previous_pct=30.0,
        sort_order=2,
    )
    c_lp = Candidate(
        race_id=race.id or 0,
        name="Demo Candidate C (LP)",
        party="LP",
        initials="DC",
        previous_pct=25.0,
        sort_order=3,
    )
    session.add_all([c_apc, c_pdp, c_lp])
    session.flush()

    lagos_votes = {str(c_apc.id): 600, str(c_pdp.id): 200, str(c_lp.id): 400}
    fct_votes = {str(c_apc.id): 150, str(c_pdp.id): 150, str(c_lp.id): 300}
    nat_votes = {str(c_apc.id): 750, str(c_pdp.id): 350, str(c_lp.id): 700}

    rows = [
        ResultRow(
            race_id=race.id or 0,
            level="pu",
            state_slug="lagos",
            lga_slug="ikeja",
            ward_slug="demo-ward-01",
            pu_code="PU 001",
            unit_name="Demo Ward 01 - PU 001",
            registered_voters=3500,
            accredited_voters=650,
            valid_votes=600,
            rejected_votes=10,
            units_reported=1,
            units_expected=1,
            votes_json={str(c_apc.id): 300, str(c_pdp.id): 100, str(c_lp.id): 200},
            status="unofficial",
            source_id="partner-json-feed",
            source_name="Civic Partner JSON Feed",
            source_url="https://example-partner.org/results.json",
            confidence=0.88,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="pu",
            state_slug="lagos",
            lga_slug="ikeja",
            ward_slug="demo-ward-01",
            pu_code="PU 002",
            unit_name="Demo Ward 01 - PU 002",
            registered_voters=3500,
            accredited_voters=640,
            valid_votes=600,
            rejected_votes=10,
            units_reported=1,
            units_expected=1,
            votes_json={str(c_apc.id): 300, str(c_pdp.id): 100, str(c_lp.id): 200},
            status="verified",
            source_id="inec-irev",
            source_name="INEC IReV",
            source_url="https://www.inecelectionresults.ng",
            confidence=0.99,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="ward",
            state_slug="lagos",
            lga_slug="ikeja",
            ward_slug="demo-ward-01",
            unit_name="Demo Ward 01",
            registered_voters=7000,
            accredited_voters=1290,
            valid_votes=1200,
            rejected_votes=20,
            units_reported=2,
            units_expected=2,
            votes_json=lagos_votes,
            status="unofficial",
            source_id="partner-json-feed",
            source_name="Civic Partner JSON Feed",
            confidence=0.88,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="lga",
            state_slug="lagos",
            lga_slug="ikeja",
            unit_name="Ikeja",
            registered_voters=7000,
            accredited_voters=1290,
            valid_votes=1200,
            rejected_votes=20,
            units_reported=2,
            units_expected=2,
            votes_json=lagos_votes,
            status="unofficial",
            source_id="partner-json-feed",
            source_name="Civic Partner JSON Feed",
            confidence=0.88,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="state",
            state_slug="lagos",
            unit_name="Lagos",
            registered_voters=7000,
            accredited_voters=1290,
            valid_votes=1200,
            rejected_votes=20,
            units_reported=2,
            units_expected=2,
            votes_json=lagos_votes,
            status="unofficial",
            source_id="partner-json-feed",
            source_name="Civic Partner JSON Feed",
            confidence=0.88,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="pu",
            state_slug="fct",
            lga_slug="abuja-municipal",
            ward_slug="demo-ward-01",
            pu_code="PU 001",
            unit_name="Demo Ward 01 - PU 001",
            registered_voters=3000,
            accredited_voters=620,
            valid_votes=600,
            rejected_votes=5,
            units_reported=1,
            units_expected=1,
            votes_json=fct_votes,
            status="verified",
            source_id="inec-irev",
            source_name="INEC IReV",
            confidence=0.99,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="ward",
            state_slug="fct",
            lga_slug="abuja-municipal",
            ward_slug="demo-ward-01",
            unit_name="Demo Ward 01",
            registered_voters=3000,
            accredited_voters=620,
            valid_votes=600,
            rejected_votes=5,
            units_reported=1,
            units_expected=1,
            votes_json=fct_votes,
            status="verified",
            source_id="inec-irev",
            source_name="INEC IReV",
            confidence=0.99,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="lga",
            state_slug="fct",
            lga_slug="abuja-municipal",
            unit_name="Abuja Municipal",
            registered_voters=3000,
            accredited_voters=620,
            valid_votes=600,
            rejected_votes=5,
            units_reported=1,
            units_expected=1,
            votes_json=fct_votes,
            status="verified",
            source_id="inec-irev",
            source_name="INEC IReV",
            confidence=0.99,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="state",
            state_slug="fct",
            unit_name="FCT",
            registered_voters=3000,
            accredited_voters=620,
            valid_votes=600,
            rejected_votes=5,
            units_reported=1,
            units_expected=1,
            votes_json=fct_votes,
            status="verified",
            source_id="inec-irev",
            source_name="INEC IReV",
            confidence=0.99,
        ),
        ResultRow(
            race_id=race.id or 0,
            level="national",
            unit_name="Nigeria",
            registered_voters=10000,
            accredited_voters=1910,
            valid_votes=1800,
            rejected_votes=25,
            units_reported=3,
            units_expected=3,
            votes_json=nat_votes,
            status="unofficial",
            source_id="multi-source",
            source_name="Mixed Sources",
            confidence=0.9,
        ),
    ]
    session.add_all(rows)

    ckey = f"{race.id}:pu:lagos:ikeja:demo-ward-01:PU 001:{c_apc.id}"
    dp1 = DataPoint(
        race_id=race.id or 0,
        level="pu",
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug="demo-ward-01",
        pu_code="PU 001",
        candidate_id=c_apc.id or 0,
        votes=300,
        source_id="partner-json-feed",
        source_kind="partner",
        source_name="Civic Partner JSON Feed",
        source_url="https://example-partner.org/results.json",
        confidence=0.88,
        status="conflict",
        conflict_key=ckey,
    )
    dp2 = DataPoint(
        race_id=race.id or 0,
        level="pu",
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug="demo-ward-01",
        pu_code="PU 001",
        candidate_id=c_apc.id or 0,
        votes=240,
        source_id="media-liveblog",
        source_kind="media",
        source_name="Nigerian Media Liveblog",
        source_url="https://example-media.ng/live",
        confidence=0.75,
        status="conflict",
        conflict_key=ckey,
    )
    session.add_all([dp1, dp2])
    session.commit()
