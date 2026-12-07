from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

import pytest
from app.analytics.collector import AnalyticsCollector, BufferedAnalyticsEvent
from app.analytics.geo import geo_lookup
from app.analytics.privacy import (
    bucket_screen_width,
    classify_referrer,
    compute_visitor_hash,
    daily_salt_store,
    is_bot_ua,
    parse_user_agent,
    sanitize_and_parse_path,
    wat_day_for,
)
from app.analytics.rollup import purge_old_raw_events, rollup_analytics_day, rollup_finished_days
from app.main import rate_limiter
from app.models import AnalyticsDaily, AnalyticsEvent
from app.security import resolve_client_ip
from fastapi.testclient import TestClient
from sqlmodel import Session, select


def test_client_ip_resolution_and_rate_limiter_reuse(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # CF-Connecting-IP wins over everything
    assert (
        resolve_client_ip(
            {
                "CF-Connecting-IP": "197.210.1.1",
                "True-Client-IP": "102.89.1.1",
                "X-Forwarded-For": "1.2.3.4, 5.6.7.8, 9.10.11.12",
            },
            "127.0.0.1",
        )
        == "197.210.1.1"
    )

    # True-Client-IP wins when CF-Connecting-IP is absent
    assert (
        resolve_client_ip(
            {
                "True-Client-IP": "102.89.1.1",
                "X-Forwarded-For": "1.2.3.4, 5.6.7.8, 9.10.11.12",
            },
            "127.0.0.1",
        )
        == "102.89.1.1"
    )

    # Spoofed XFF entries beyond TRUSTED_PROXY_HOPS (default 2 from right) are ignored
    assert (
        resolve_client_ip(
            {"X-Forwarded-For": "8.8.8.8, 197.210.44.55, 10.0.0.2"},
            "127.0.0.1",
            trusted_proxy_hops=2,
        )
        == "197.210.44.55"
    )

    # Falls back to client.host
    assert resolve_client_ip({}, "198.51.100.7") == "198.51.100.7"

    # Rate limiter uses resolved client IP (cannot bypass by spoofing leftmost XFF)
    rate_limiter.reset()
    monkeypatch.setenv("RATE_LIMIT_PUBLIC_PER_MINUTE", "2")
    from app.config import get_settings

    get_settings.cache_clear()
    try:
        r1 = client.get(
            "/api/health", headers={"X-Forwarded-For": "1.1.1.1, 197.210.10.20, 10.0.0.1"}
        )
        r2 = client.get(
            "/api/health", headers={"X-Forwarded-For": "2.2.2.2, 197.210.10.20, 10.0.0.1"}
        )
        r3 = client.get(
            "/api/health", headers={"X-Forwarded-For": "3.3.3.3, 197.210.10.20, 10.0.0.1"}
        )
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
    finally:
        rate_limiter.reset()
        get_settings.cache_clear()


def test_bot_filtering_ua_parsing_and_screen_buckets() -> None:
    assert is_bot_ua(None) is True
    assert is_bot_ua("") is True
    assert (
        is_bot_ua("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)")
        is True
    )
    assert is_bot_ua("WhatsApp/2.23.20.0 A") is True
    assert is_bot_ua("Slackbot-LinkExpanding 1.0") is True
    assert is_bot_ua("Twitterbot/1.0") is True
    assert is_bot_ua("curl/8.5.0") is True
    assert is_bot_ua("python-requests/2.32.3") is True
    assert is_bot_ua("UptimeRobot/2.0") is True
    assert is_bot_ua("Mozilla/5.0 HeadlessChrome/130.0.0.0 Safari/537.36") is True
    assert (
        is_bot_ua("Mozilla/5.0 HeadlessChrome/130.0.0.0 Safari/537.36", has_test_header=True)
        is False
    )

    real_mobile_ua = (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
    )
    assert is_bot_ua(real_mobile_ua) is False
    parsed_mobile = parse_user_agent(real_mobile_ua)
    assert parsed_mobile.device == "mobile"
    assert parsed_mobile.browser == "Safari"
    assert parsed_mobile.os == "iOS"

    android_ua = (
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    )
    parsed_android = parse_user_agent(android_ua)
    assert parsed_android.device == "mobile"
    assert parsed_android.browser == "Chrome"
    assert parsed_android.os == "Android"

    assert bucket_screen_width(390) == "<480"
    assert bucket_screen_width(600) == "480-767"
    assert bucket_screen_width(820) == "768-1023"
    assert bucket_screen_width(1280) == "1024-1439"
    assert bucket_screen_width(1440) == "1440+"
    assert bucket_screen_width(None) == "unknown"


def test_referrer_grouping_and_path_sanitization() -> None:
    assert classify_referrer(None) == (None, "direct")
    assert classify_referrer("https://results-web-um9l.onrender.com/2027/presidential") == (
        None,
        "direct",
    )
    assert classify_referrer("http://localhost:3000/about") == (None, "direct")
    assert classify_referrer("https://www.google.com/search?q=nigeria") == ("google.com", "search")
    assert classify_referrer("https://duckduckgo.com/?q=inec") == ("duckduckgo.com", "search")
    assert classify_referrer("https://t.co/abc123") == ("t.co", "social")
    assert classify_referrer("https://l.facebook.com/l.php?u=x") == ("l.facebook.com", "social")
    assert classify_referrer("https://wa.me/2348000000000") == ("wa.me", "social")
    assert classify_referrer("https://example-news.ng/story/123") == (
        "example-news.ng",
        "other",
    )

    p = sanitize_and_parse_path(
        "/2027/presidential/state/lagos/lga/ikeja?race=1&utm_source=x&fbclid=99"
    )
    assert p.clean_path == "/2027/presidential/state/lagos/lga/ikeja?utm_source=x"
    assert p.page_kind == "lga"
    assert p.election == "2027"
    assert p.office == "presidential"
    assert p.state == "lagos"
    assert p.lga == "ikeja"
    assert p.utm_source == "x"


def test_geo_lookup_country_and_nigeria_states() -> None:
    us = geo_lookup.lookup("8.8.8.8")
    assert us.country == "US"
    assert us.ng_state is None

    lagos = geo_lookup.lookup("2.18.12.5")
    assert lagos.country == "NG"
    assert lagos.ng_state == "Lagos"
    assert lagos.city == "Lagos"

    oyo = geo_lookup.lookup("41.78.8.10")
    assert oyo.country == "NG"
    assert oyo.ng_state == "Oyo"
    assert oyo.city == "Ido"

    fct = geo_lookup.lookup("34.175.220.157")
    assert fct.country == "NG"
    assert fct.ng_state == "FCT Abuja"
    assert fct.city == "Abuja"


def test_visitor_hash_rotates_with_salt_and_never_stores_raw_ip(db_session: Session) -> None:
    day = wat_day_for()
    s1 = daily_salt_store.get_salt(day)
    h1 = compute_visitor_hash(day=day, ip="197.210.1.5", browser="Chrome", os="Android", salt=s1)
    s2 = daily_salt_store.rotate_salt(day)
    h2 = compute_visitor_hash(day=day, ip="197.210.1.5", browser="Chrome", os="Android", salt=s2)
    assert s1 != s2
    assert h1 != h2
    assert "197.210.1.5" not in h1


def test_batching_flush_rollup_and_retention_jobs(db_session: Session) -> None:
    collector = AnalyticsCollector(batch_size=5, use_settings_redis=False)
    now = datetime.now(UTC)
    old_dt = now - timedelta(days=35)
    old_day = wat_day_for(old_dt)
    yesterday_dt = now - timedelta(days=1)
    yesterday_day = wat_day_for(yesterday_dt)

    # Enqueue buffered events and verify nothing hits DB until flush
    collector.enqueue(
        BufferedAnalyticsEvent(
            ts=old_dt,
            day=old_day,
            visitor_hash="v-old-1",
            pageview_id="pv-old-1",
            event_type="pageview",
            path="/",
            page_kind="national",
            election="2027",
            office="presidential",
            state=None,
            lga=None,
            referrer_domain="google.com",
            source_group="search",
            utm_source="newsletter",
            utm_medium="email",
            utm_campaign="launch",
            country="NG",
            ng_state="Lagos",
            city="Lagos",
            device="mobile",
            browser="Chrome",
            os="Android",
            screen_bucket="<480",
            duration_s=None,
            is_entry=True,
        )
    )
    collector.enqueue(
        BufferedAnalyticsEvent(
            ts=yesterday_dt,
            day=yesterday_day,
            visitor_hash="v-yest-1",
            pageview_id="pv-yest-1",
            event_type="pageview",
            path="/2027/presidential/state/kano",
            page_kind="state",
            election="2027",
            office="presidential",
            state="kano",
            lga=None,
            referrer_domain="t.co",
            source_group="social",
            utm_source=None,
            utm_medium=None,
            utm_campaign=None,
            country="NG",
            ng_state="Kano",
            city="Kano",
            device="desktop",
            browser="Firefox",
            os="Windows",
            screen_bucket="1440+",
            duration_s=None,
            is_entry=True,
        )
    )
    collector.enqueue(
        BufferedAnalyticsEvent(
            ts=yesterday_dt + timedelta(seconds=25),
            day=yesterday_day,
            visitor_hash="v-yest-1",
            pageview_id="pv-yest-1",
            event_type="leave",
            path="/2027/presidential/state/kano",
            page_kind="state",
            election="2027",
            office="presidential",
            state="kano",
            lga=None,
            referrer_domain="t.co",
            source_group="social",
            utm_source=None,
            utm_medium=None,
            utm_campaign=None,
            country="NG",
            ng_state="Kano",
            city="Kano",
            device="desktop",
            browser="Firefox",
            os="Windows",
            screen_bucket="1440+",
            duration_s=25.0,
            is_entry=False,
        )
    )

    assert collector.pending_count() == 3
    assert db_session.exec(select(AnalyticsEvent)).all() == []

    flushed = collector.flush(session=db_session)
    assert flushed == 3
    assert collector.pending_count() == 0

    # Roll up finished days
    rolled_days = rollup_finished_days(db_session, today_day=wat_day_for(now))
    assert old_day in rolled_days
    assert yesterday_day in rolled_days

    # Verify idempotent single-day rollup
    count_rows = rollup_analytics_day(db_session, yesterday_day)
    assert count_rows > 0

    # Retention deletes raw events older than 30 days, keeps yesterday raw & keeps all daily rollups
    deleted = purge_old_raw_events(db_session, retention_days=30, now_utc=now)
    assert deleted == 1

    remaining_raw = db_session.exec(select(AnalyticsEvent)).all()
    assert all(ev.day == yesterday_day for ev in remaining_raw)

    old_rollups = db_session.exec(
        select(AnalyticsDaily).where(
            AnalyticsDaily.day == old_day,
            AnalyticsDaily.dimension == "totals",
            AnalyticsDaily.key == "all",
        )
    ).all()
    assert len(old_rollups) == 1
    assert old_rollups[0].pageviews == 1


def test_collect_and_admin_summary_auth_and_shape(
    client: TestClient,
    reviewer_headers: dict[str, str],
    viewer_headers: dict[str, str],
) -> None:
    # Auth checks on analytics admin endpoints
    assert client.get("/api/admin/analytics/summary").status_code == 401
    assert client.get("/api/admin/analytics/health").status_code == 401
    assert client.get("/api/admin/analytics/summary", headers=viewer_headers).status_code == 403
    assert client.get("/api/admin/analytics/health", headers=viewer_headers).status_code == 403

    # Oversized collect body (> 2048 bytes) rejected with 413
    oversized = json.dumps(
        {"path": "/" + "a" * 2100, "pageview_id": "p1", "event_type": "pageview"}
    )
    assert (
        client.post(
            "/api/analytics/collect",
            content=oversized,
            headers={"Content-Type": "text/plain", "User-Agent": "Mozilla/5.0 Chrome/125.0"},
        ).status_code
        == 413
    )

    # Bot request returns 204 and is ignored
    r_bot = client.post(
        "/api/analytics/collect",
        content=json.dumps({"path": "/", "pageview_id": "bot-1", "event_type": "pageview"}),
        headers={"Content-Type": "text/plain", "User-Agent": "WhatsApp/2.23.20"},
    )
    assert r_bot.status_code == 204

    # Real mobile visitor sending text/plain beacon (no CORS preflight needed)
    mobile_ua = (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1"
    )
    r_pv = client.post(
        "/api/analytics/collect",
        content=json.dumps(
            {
                "path": "/2027/presidential/state/lagos?utm_source=x&race=1",
                "referrer": "https://t.co/share123",
                "utm_source": "x",
                "utm_medium": "social",
                "utm_campaign": "election_day",
                "screen_width": 390,
                "event_type": "pageview",
                "pageview_id": "pv-real-1",
            }
        ),
        headers={
            "Content-Type": "text/plain",
            "User-Agent": mobile_ua,
            "CF-Connecting-IP": "2.18.12.10",
        },
    )
    assert r_pv.status_code == 204

    r_lv = client.post(
        "/api/analytics/collect",
        content=json.dumps(
            {
                "path": "/2027/presidential/state/lagos?utm_source=x",
                "screen_width": 390,
                "event_type": "leave",
                "duration_s": 18.5,
                "pageview_id": "pv-real-1",
            }
        ),
        headers={
            "Content-Type": "text/plain",
            "User-Agent": mobile_ua,
            "CF-Connecting-IP": "2.18.12.10",
        },
    )
    assert r_lv.status_code == 204

    r_sum = client.get("/api/admin/analytics/summary?range=today", headers=reviewer_headers)
    assert r_sum.status_code == 200
    data = r_sum.json()
    assert data["range"] == "today"
    assert data["live_visitors"] >= 1
    assert data["totals"]["pageviews"] == 1
    assert data["totals"]["unique_visitors"] == 1
    assert data["totals"]["avg_time_on_page_s"] == 18.5
    assert len(data["time_series"]) == 24
    assert data["source_groups"] == [{"key": "social", "pageviews": 1, "visitors": 1}]
    assert data["referrer_domains"] == [{"key": "t.co", "pageviews": 1, "visitors": 1}]
    assert data["utm_campaigns"] == [{"key": "election_day", "pageviews": 1, "visitors": 1}]
    assert data["countries"] == [{"key": "NG", "pageviews": 1, "visitors": 1}]
    assert data["ng_states"] == [{"key": "Lagos", "pageviews": 1, "visitors": 1}]
    assert data["viewed_states"] == [{"key": "lagos", "pageviews": 1, "visitors": 1}]
    assert data["devices"] == [{"key": "mobile", "pageviews": 1, "visitors": 1}]
    assert data["screen_buckets"] == [{"key": "<480", "pageviews": 1, "visitors": 1}]

    r_health = client.get("/api/admin/analytics/health", headers=reviewer_headers)
    assert r_health.status_code == 200
    health = r_health.json()
    assert "api" in health and "rpm_5m" in health["api"] and "p95_latency_ms" in health["api"]
    assert "ingestion" in health and len(health["ingestion"]["agents"]) >= 4
