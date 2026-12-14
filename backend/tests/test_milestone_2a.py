from __future__ import annotations

import json
import logging
import random
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from app.admin import main as admin_cli_main
from app.cache import ResultCache
from app.config import get_settings
from app.ingest.base import NormalisedResult
from app.ingest.circuit_breaker import execute_with_retry
from app.ingest.fetcher import PoliteFetcher
from app.ingest.normaliser import AdminUnitNormaliser
from app.ingest.registry import default_registry
from app.ingest.runner import ingest_normalised_results
from app.main import rate_limiter
from app.models import AdminUser, DataPoint
from app.observability import JsonLogFormatter
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlmodel import Session, select

# ---------------------------------------------------------------------------
# 1. Cache, Stampede Protection, Serve-Stale, ETag / 304, Cache-Control
# ---------------------------------------------------------------------------


def test_cache_stampede_single_flight_and_serve_stale() -> None:
    fake_now = [1000.0]
    cache = ResultCache(clock=lambda: fake_now[0], use_settings_redis=False)
    calls = 0
    call_lock = threading.Lock()
    barrier = threading.Barrier(12)

    def slow_loader() -> dict[str, int]:
        nonlocal calls
        with call_lock:
            calls += 1
        time.sleep(0.05)
        return {"value": calls}

    def worker() -> tuple[bytes, str, str]:
        barrier.wait(timeout=5.0)
        return cache.get_or_compute(
            "stampede:key",
            endpoint="/api/results",
            loader=slow_loader,
            ttl_seconds=5,
            stale_ttl_seconds=30,
        )

    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(lambda _: worker(), range(12)))

    assert calls == 1
    assert all(json.loads(body) == {"value": 1} for body, _, _ in results)

    # Advance into stale window (5 < elapsed < 35): slow recompute serves stale to callers
    fake_now[0] = 1007.0
    started = threading.Event()
    release = threading.Event()

    def blocking_loader() -> dict[str, int]:
        nonlocal calls
        with call_lock:
            calls += 1
        started.set()
        release.wait(timeout=5.0)
        return {"value": calls}

    with ThreadPoolExecutor(max_workers=4) as pool:
        fut_refresh = pool.submit(
            lambda: cache.get_or_compute(
                "stampede:key",
                endpoint="/api/results",
                loader=blocking_loader,
                ttl_seconds=5,
                stale_ttl_seconds=30,
            )
        )
        assert started.wait(timeout=2.0)
        stale_res = cache.get_or_compute(
            "stampede:key",
            endpoint="/api/results",
            loader=blocking_loader,
            ttl_seconds=5,
            stale_ttl_seconds=30,
        )
        assert stale_res[2] == "STALE"
        assert json.loads(stale_res[0]) == {"value": 1}
        release.set()
        refreshed_res = fut_refresh.result(timeout=5.0)
        assert json.loads(refreshed_res[0]) == {"value": 2}
    assert calls == 2


# ---------------------------------------------------------------------------
# 2. Pagination
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# 3. Security: Auth, Roles, Lockout, CLI, Rate Limit, Headers, Body Size Limit
# ---------------------------------------------------------------------------


def test_auth_login_roles_lockout_and_cli(
    client: TestClient,
    db_session: Session,
    admin_headers: dict[str, str],
    reviewer_headers: dict[str, str],
    viewer_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Create user via CLI `python -m app.admin create-user`
    monkeypatch.setattr("app.admin.get_engine", lambda: db_session.get_bind())
    exit_code = admin_cli_main(
        [
            "create-user",
            "--username",
            "cli_reviewer",
            "--password",
            "StrongPass#2027",
            "--role",
            "reviewer",
        ]
    )
    assert exit_code == 0

    created_user = db_session.exec(
        select(AdminUser).where(AdminUser.username == "cli_reviewer")
    ).first()
    assert created_user is not None
    assert created_user.password_hash.startswith("$argon2")

    # Login with CLI user
    r_login = client.post(
        "/api/auth/login",
        json={"username": "cli_reviewer", "password": "StrongPass#2027"},
    )
    assert r_login.status_code == 200
    assert r_login.headers.get("cache-control") == "no-store"
    login_data = r_login.json()
    assert login_data["token_type"] == "bearer"
    assert login_data["user"]["role"] == "reviewer"

    # Check /api/auth/me
    r_me = client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {login_data['access_token']}"},
    )
    assert r_me.status_code == 200
    assert r_me.json()["username"] == "cli_reviewer"

    # Role checks: viewer can read audit logs, is forbidden from desk actions and users
    assert client.get("/api/admin/audit-logs", headers=viewer_headers).status_code == 200
    assert (
        client.post(
            "/api/room/reports/00000000-0000-0000-0000-000000000000/review",
            headers=viewer_headers,
            json={"action": "verify"},
        ).status_code
        == 403
    )
    assert client.get("/api/admin/users", headers=viewer_headers).status_code == 403

    # Reviewer cannot manage users, admin can
    assert client.get("/api/admin/users", headers=reviewer_headers).status_code == 403
    assert client.get("/api/admin/users", headers=admin_headers).status_code == 200
    r_create = client.post(
        "/api/admin/users",
        headers=admin_headers,
        json={"username": "new_viewer", "password": "ViewerPass#2027", "role": "viewer"},
    )
    assert r_create.status_code == 201

    # Lockout after configured failed attempts
    monkeypatch.setenv("LOGIN_MAX_FAILED_ATTEMPTS", "3")
    monkeypatch.setenv("RATE_LIMIT_LOGIN_PER_MINUTE", "100")
    get_settings.cache_clear()
    try:
        for _ in range(2):
            bad = client.post(
                "/api/auth/login",
                json={"username": "cli_reviewer", "password": "WrongPassword!"},
            )
            assert bad.status_code == 401
        locked = client.post(
            "/api/auth/login",
            json={"username": "cli_reviewer", "password": "WrongPassword!"},
        )
        assert locked.status_code == 423
        assert "Retry-After" in locked.headers

        # Even valid password rejected while locked
        still_locked = client.post(
            "/api/auth/login",
            json={"username": "cli_reviewer", "password": "StrongPass#2027"},
        )
        assert still_locked.status_code == 423

        # Admin unlocks user
        r_unlock = client.patch(
            f"/api/admin/users/{created_user.id}",
            headers=admin_headers,
            json={"unlock": True},
        )
        assert r_unlock.status_code == 200
        ok_again = client.post(
            "/api/auth/login",
            json={"username": "cli_reviewer", "password": "StrongPass#2027"},
        )
        assert ok_again.status_code == 200
    finally:
        get_settings.cache_clear()


def test_rate_limiting_security_headers_and_body_size_limit(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Security headers present on responses
    r = client.get("/api/health")
    assert r.status_code == 200
    hdrs = {k.lower(): v for k, v in r.headers.items()}
    assert hdrs["x-content-type-options"] == "nosniff"
    assert hdrs["x-frame-options"] == "DENY"
    assert hdrs["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "frame-ancestors 'none'" in hdrs["content-security-policy"]

    # Request body size limit
    monkeypatch.setenv("MAX_REQUEST_BODY_BYTES", "1024")
    get_settings.cache_clear()
    try:
        oversized = client.post(
            "/api/auth/login",
            content=json.dumps({"username": "admin", "password": "x" * 2048}),
            headers={"Content-Type": "application/json"},
        )
        assert oversized.status_code == 413
    finally:
        get_settings.cache_clear()

    # Public and login rate limiting
    rate_limiter.reset()
    monkeypatch.setenv("RATE_LIMIT_PUBLIC_PER_MINUTE", "3")
    monkeypatch.setenv("RATE_LIMIT_LOGIN_PER_MINUTE", "2")
    get_settings.cache_clear()
    try:
        for _ in range(3):
            assert client.get("/api/health").status_code == 200
        blocked = client.get("/api/health")
        assert blocked.status_code == 429
        assert "retry-after" in {k.lower() for k in blocked.headers}

        # Health/ready/metrics probes stay exempt
        assert client.get("/healthz").status_code == 200
        assert client.get("/readyz").status_code == 200
        assert client.get("/metrics").status_code == 200

        rate_limiter.reset()
        assert (
            client.post("/api/auth/login", json={"username": "x", "password": "y"}).status_code
            == 401
        )
        assert (
            client.post("/api/auth/login", json={"username": "x", "password": "y"}).status_code
            == 401
        )
        login_rl = client.post("/api/auth/login", json={"username": "x", "password": "y"})
        assert login_rl.status_code == 429
    finally:
        rate_limiter.reset()
        get_settings.cache_clear()


# ---------------------------------------------------------------------------
# 4. Anomaly Checks, Strict Validation, Quarantine, Release, Idempotent Upsert
# ---------------------------------------------------------------------------


def test_strict_pydantic_validation_on_ingest_models() -> None:
    with pytest.raises(ValidationError):
        NormalisedResult(
            state="Lagos",
            party_votes={"APC": -10},
            source_id="partner",
            source_url="https://example.org",
        )
    with pytest.raises(ValidationError):
        NormalisedResult(
            state="Lagos",
            party_votes={"APC": True},  # type: ignore[dict-item]
            source_id="partner",
            source_url="https://example.org",
        )
    with pytest.raises(ValidationError):
        NormalisedResult(
            state="   ",
            party_votes={"APC": 10},
            source_id="partner",
            source_url="https://example.org",
        )


def test_idempotent_upserts_deduplicate_identical_results(db_session: Session) -> None:
    normaliser = AdminUnitNormaliser()
    adapter = default_registry.get("partner-json-feed")

    item = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 002",
        party_votes={"APC": 310, "LP": 210},
        registered_voters=3500,
        accredited_voters=650,
        valid_votes=520,
        rejected_votes=10,
        source_id=adapter.id,
        source_url="https://example-partner.org/idempotent",
    )

    c1, _, q1, d1, _ = ingest_normalised_results(  # type: ignore[misc]
        db_session, adapter=adapter, items=[item], normaliser=normaliser, return_stats=True
    )
    assert c1 == 2 and q1 == 0 and d1 == 0

    # Re-ingest identical payload -> deduplicated!
    c2, _, q2, d2, _ = ingest_normalised_results(  # type: ignore[misc]
        db_session, adapter=adapter, items=[item], normaliser=normaliser, return_stats=True
    )
    assert c2 == 0 and q2 == 0 and d2 == 2

    rows = db_session.exec(
        select(DataPoint).where(
            DataPoint.source_id == adapter.id,
            DataPoint.state_slug == "lagos",
            DataPoint.pu_code == "PU 002",
        )
    ).all()
    assert len(rows) == 2


# ---------------------------------------------------------------------------
# 5. Circuit Breaker + Retry/Backoff + MockTransport + /api/admin/sources
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_retry_exponential_backoff_with_mock_transport() -> None:
    attempts = 0
    sleep_delays: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        attempts += 1
        if attempts < 3:
            return httpx.Response(503, text="upstream busy")
        return httpx.Response(200, json={"ok": True})

    async def fake_sleep(sec: float) -> None:
        sleep_delays.append(sec)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        fetcher = PoliteFetcher(min_interval_seconds=0.0, client=http_client)

        async def _call():
            return await fetcher.fetch_text("https://example.org/feed.json")

        res = await execute_with_retry(
            _call,
            timeout_seconds=5.0,
            max_retries=4,
            backoff_base_seconds=0.5,
            backoff_max_seconds=4.0,
            sleep_fn=fake_sleep,
            rng=random.Random(123),
        )

    assert attempts == 3
    assert json.loads(res.content) == {"ok": True}
    assert len(sleep_delays) == 2
    assert 0.5 <= sleep_delays[0] <= 0.75
    assert 1.0 <= sleep_delays[1] <= 1.5


# ---------------------------------------------------------------------------
# 6. SSE Resume & Heartbeat, Observability (/healthz, /readyz, /metrics, X-Request-ID)
# ---------------------------------------------------------------------------


def test_observability_healthz_readyz_metrics_request_id_and_json_logs(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # X-Request-ID generated when absent, propagated when present
    r_gen = client.get("/healthz")
    assert r_gen.status_code == 200
    assert r_gen.headers.get("x-request-id")

    r_prop = client.get("/healthz", headers={"X-Request-ID": "req-abc-123"})
    assert r_prop.status_code == 200
    assert r_prop.headers.get("x-request-id") == "req-abc-123"

    # /readyz returns 200 when DB ok, 503 when DB fails
    r_ready = client.get("/readyz")
    assert r_ready.status_code == 200
    assert r_ready.json()["checks"]["database"] == "ok"

    import app.main as main_mod

    monkeypatch.setattr(main_mod, "check_db_ready", lambda: False)
    r_not_ready = client.get("/readyz")
    assert r_not_ready.status_code == 503
    assert r_not_ready.json()["checks"]["database"] == "error"

    # /metrics Prometheus exposition
    r_metrics = client.get("/metrics")
    assert r_metrics.status_code == 200
    metrics_text = r_metrics.text
    assert "http_requests_total" in metrics_text
    assert "http_request_duration_seconds" in metrics_text
    assert "cache_hits_total" in metrics_text
    assert "cache_misses_total" in metrics_text
    assert "ingest_circuit_state" in metrics_text
    assert "sse_connected_clients" in metrics_text

    # Structured JSON log formatting
    formatter = JsonLogFormatter()
    record = logging.LogRecord(
        name="test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="http_request",
        args=(),
        exc_info=None,
    )
    record.request_id = "req-xyz"
    record.method = "GET"
    record.path = "/api/results"
    record.status = 200
    record.latency_ms = 3.2
    parsed_log = json.loads(formatter.format(record))
    assert parsed_log["request_id"] == "req-xyz"
    assert parsed_log["method"] == "GET"
    assert parsed_log["status"] == 200


def test_worker_cli_once_and_seed_dev_admin_only_in_development(
    db_session: Session,
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.seed import seed_database
    from app.worker import main as worker_main

    # 1. Worker --once executes against current DB cleanly
    monkeypatch.setattr("app.worker.get_engine", lambda: db_session.get_bind())
    monkeypatch.setattr("app.worker.init_db", lambda: None)
    monkeypatch.setattr("app.worker.dispose_engines", lambda: None)
    rc = worker_main(["--once", "--adapter", "demo-simulator"])
    assert rc == 0

    # 2. Seed creates dev admin ONLY when APP_ENV=development
    prod_db = tmp_path / "prod_seed.db"
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{prod_db}")
    get_settings.cache_clear()
    try:
        from app.db import get_engine, init_db

        init_db(f"sqlite:///{prod_db}")
        eng = get_engine(f"sqlite:///{prod_db}")
        with Session(eng) as s:
            seed_database(s, reset=True)
            users = s.exec(select(AdminUser)).all()
            assert users == []
    finally:
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_redis_cache_ratelimit_readyz_and_pubsub_fanout(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import os

    redis_url = os.environ.get("TEST_REDIS_URL", "").strip()
    if not redis_url:
        pytest.skip("TEST_REDIS_URL not set")

    import redis as sync_redis
    from app.events import EventBroadcaster
    from app.security import RateLimiter

    r_cli = sync_redis.Redis.from_url(redis_url, decode_responses=True)
    r_cli.flushdb()

    # 1. Redis-backed ResultCache + invalidation
    rcache = ResultCache(redis_client=r_cli)
    hits = 0

    def loader():
        nonlocal hits
        hits += 1
        return {"count": hits}

    b1, e1, st1 = rcache.get_or_compute("k1", endpoint="/api/results", loader=loader)
    b2, e2, st2 = rcache.get_or_compute("k1", endpoint="/api/results", loader=loader)
    assert st1 == "MISS" and st2 == "HIT" and b1 == b2 and e1 == e2
    rcache.invalidate()
    b3, _, st3 = rcache.get_or_compute("k1", endpoint="/api/results", loader=loader)
    assert st3 == "MISS" and json.loads(b3)["count"] == 2

    # 2. Redis-backed RateLimiter
    rl = RateLimiter(redis_client=r_cli)
    ok1, _, _ = rl.check("test:ip", limit=1, window_seconds=60)
    ok2, _, retry_after = rl.check("test:ip", limit=1, window_seconds=60)
    assert ok1 is True and ok2 is False and retry_after >= 1

    # 3. /readyz checks Redis when REDIS_URL is set
    monkeypatch.setenv("REDIS_URL", redis_url)
    get_settings.cache_clear()
    try:
        r_ready = client.get("/readyz")
        assert r_ready.status_code == 200
        assert r_ready.json()["checks"]["redis"] == "ok"

        # 4. Cross-worker Redis pub/sub fan-out
        bcast_api = EventBroadcaster()
        bcast_worker = EventBroadcaster()
        await bcast_api.start_redis_listener()
        import asyncio

        await asyncio.sleep(0.1)
        q = bcast_api.subscribe()
        await bcast_worker.publish("update", {"from": "worker"})
        evt = await asyncio.wait_for(q.get(), timeout=2.0)
        assert evt["from"] == "worker"
        bcast_api.unsubscribe(q)
        await bcast_api.stop_redis_listener()
    finally:
        get_settings.cache_clear()
        r_cli.close()

