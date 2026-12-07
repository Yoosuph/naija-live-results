from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete
from sqlmodel import Session, col, select

from app.analytics.privacy import WAT_OFFSET, wat_day_for
from app.config import get_settings
from app.models import AnalyticsDaily, AnalyticsEvent


def aggregate_day_events(events: list[AnalyticsEvent]) -> dict[tuple[str, str], dict[str, Any]]:
    """Aggregate raw AnalyticsEvent rows for a single WAT day into dimension buckets."""
    pageviews = [e for e in events if e.event_type == "pageview"]
    leaves = [e for e in events if e.event_type == "leave"]

    # Map (dimension, key) -> {pageviews: int, visitors: set[str], dur_sum: float, dur_cnt: int}
    buckets: dict[tuple[str, str], dict[str, Any]] = {}

    def _add(dim: str, key: str | None, visitor_hash: str) -> None:
        if not key:
            return
        cleaned = str(key)[:255]
        entry = buckets.get((dim, cleaned))
        if entry is None:
            entry = {"pageviews": 0, "visitors": set(), "dur_sum": 0.0, "dur_cnt": 0}
            buckets[(dim, cleaned)] = entry
        entry["pageviews"] += 1
        entry["visitors"].add(visitor_hash)

    pv_count_by_visitor: dict[str, int] = defaultdict(int)
    last_pv_by_visitor: dict[str, AnalyticsEvent] = {}

    for ev in pageviews:
        vh = ev.visitor_hash
        pv_count_by_visitor[vh] += 1
        prev = last_pv_by_visitor.get(vh)
        if prev is None or (ev.ts, ev.id or 0) >= (prev.ts, prev.id or 0):
            last_pv_by_visitor[vh] = ev

        ts_utc = ev.ts.replace(tzinfo=UTC) if ev.ts.tzinfo is None else ev.ts.astimezone(UTC)
        hour_key = (ts_utc + WAT_OFFSET).strftime("%H")

        _add("totals", "all", vh)
        _add("hour", hour_key, vh)
        _add("source_group", ev.source_group, vh)
        _add("referrer_domain", ev.referrer_domain, vh)
        _add("utm_source", ev.utm_source, vh)
        _add("utm_medium", ev.utm_medium, vh)
        _add("utm_campaign", ev.utm_campaign, vh)
        _add("country", ev.country, vh)
        _add("ng_state", ev.ng_state, vh)
        _add("city", ev.city, vh)
        _add("page", ev.path, vh)
        _add("page_kind", ev.page_kind, vh)
        _add("viewed_state", ev.state, vh)
        if ev.state and ev.lga:
            _add("viewed_lga", f"{ev.state}/{ev.lga}", vh)
        elif ev.lga:
            _add("viewed_lga", ev.lga, vh)
        if ev.election and ev.office:
            _add("viewed_race", f"{ev.election} · {ev.office}", vh)
        elif ev.office:
            _add("viewed_race", ev.office, vh)
        if ev.is_entry:
            _add("entry_page", ev.path, vh)
        _add("device", ev.device, vh)
        _add("browser", ev.browser, vh)
        _add("os", ev.os, vh)
        _add("screen_bucket", ev.screen_bucket, vh)

    # Single-page visitors (visitors with exactly 1 pageview on this day)
    single_page_visitors = {vh for vh, cnt in pv_count_by_visitor.items() if cnt == 1}
    if single_page_visitors:
        buckets[("totals", "single_page_visitors")] = {
            "pageviews": len(single_page_visitors),
            "visitors": single_page_visitors,
            "dur_sum": 0.0,
            "dur_cnt": 0,
        }

    # Exit pages (last pageview per visitor on this day)
    for vh, last_ev in last_pv_by_visitor.items():
        _add("exit_page", last_ev.path, vh)

    # Duration from leave events
    dur_sum = 0.0
    dur_cnt = 0
    for lv in leaves:
        if lv.duration_s is not None and 0.0 <= lv.duration_s <= 86400.0:
            dur_sum += float(lv.duration_s)
            dur_cnt += 1
    if dur_cnt > 0:
        totals_entry = buckets.setdefault(
            ("totals", "all"),
            {"pageviews": 0, "visitors": set(), "dur_sum": 0.0, "dur_cnt": 0},
        )
        totals_entry["dur_sum"] += dur_sum
        totals_entry["dur_cnt"] += dur_cnt

    result: dict[tuple[str, str], dict[str, Any]] = {}
    for (dim, key), val in buckets.items():
        result[(dim, key)] = {
            "pageviews": int(val["pageviews"]),
            "visitors": len(val["visitors"]),
            "total_duration_s": round(float(val["dur_sum"]), 2),
            "duration_count": int(val["dur_cnt"]),
        }
    return result


def rollup_analytics_day(session: Session, day: str) -> int:
    """Compute and persist daily rollups for `day` (idempotent replacement)."""
    events = list(session.exec(select(AnalyticsEvent).where(AnalyticsEvent.day == day)).all())
    agg = aggregate_day_events(events)

    session.exec(delete(AnalyticsDaily).where(AnalyticsDaily.day == day))  # type: ignore[arg-type]
    rows = [
        AnalyticsDaily(
            day=day,
            dimension=dim,
            key=key,
            pageviews=vals["pageviews"],
            visitors=vals["visitors"],
            total_duration_s=vals["total_duration_s"],
            duration_count=vals["duration_count"],
        )
        for (dim, key), vals in agg.items()
    ]
    if rows:
        session.add_all(rows)
    session.commit()
    return len(rows)


def rollup_finished_days(session: Session, *, today_day: str | None = None) -> list[str]:
    """Roll up any finished day (< today_day) present in raw analytics_event."""
    cutoff_day = today_day or wat_day_for()
    raw_days = list(
        session.exec(
            select(AnalyticsEvent.day)
            .where(AnalyticsEvent.day < cutoff_day)
            .distinct()
        ).all()
    )
    rolled_days_already = set(
        session.exec(
            select(AnalyticsDaily.day)
            .where(AnalyticsDaily.day < cutoff_day)
            .distinct()
        ).all()
    )
    days_to_process = sorted(d for d in raw_days if d not in rolled_days_already)
    for day in days_to_process:
        rollup_analytics_day(session, day)
    return days_to_process


def purge_old_raw_events(
    session: Session,
    *,
    retention_days: int | None = None,
    now_utc: datetime | None = None,
) -> int:
    """Roll up finished days then delete raw analytics_event rows older than retention window."""
    eff_retention = (
        retention_days
        if retention_days is not None
        else max(1, get_settings().ANALYTICS_RAW_RETENTION_DAYS)
    )
    ref_now = now_utc or datetime.now(UTC)
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=UTC)
    cutoff_dt = ref_now - timedelta(days=eff_retention)
    cutoff_day = wat_day_for(cutoff_dt)

    # Ensure any finished days about to be purged have been rolled up first
    old_days = list(
        session.exec(
            select(AnalyticsEvent.day)
            .where(col(AnalyticsEvent.ts) < cutoff_dt)
            .distinct()
        ).all()
    )
    today_day = wat_day_for(ref_now)
    for day in sorted(old_days):
        if day < today_day:
            already = session.exec(
                select(AnalyticsDaily.id).where(AnalyticsDaily.day == day).limit(1)
            ).first()
            if already is None:
                rollup_analytics_day(session, day)

    res = session.exec(
        delete(AnalyticsEvent).where(col(AnalyticsEvent.ts) < cutoff_dt)  # type: ignore[arg-type]
    )
    session.commit()
    _ = cutoff_day
    return int(res.rowcount or 0)
