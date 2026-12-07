from __future__ import annotations

import json
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from redis import Redis
from sqlalchemy import func
from sqlmodel import Session, col, select

from app.analytics.collector import AnalyticsCollector, analytics_collector
from app.analytics.privacy import WAT_OFFSET, wat_day_for, wat_now
from app.analytics.rollup import aggregate_day_events
from app.ingest.registry import default_registry
from app.models import AnalyticsDaily, AnalyticsEvent, AuditLog, DataPoint, SourceStatus
from app.observability import api_health_window
from app.redis_client import get_sync_redis
from app.results.service import format_wat

SUMMARY_CACHE_TTL_SECONDS = 30


def _day_range(range_key: str) -> list[str]:
    today = wat_now().date()
    days_count = 1 if range_key == "today" else (7 if range_key == "7d" else 30)
    return [
        (today - timedelta(days=offset)).strftime("%Y-%m-%d")
        for offset in range(days_count - 1, -1, -1)
    ]


def _top_list(
    dim_map: dict[str, dict[str, int]],
    *,
    limit: int = 15,
) -> list[dict[str, Any]]:
    rows = [
        {
            "key": key,
            "pageviews": vals["pageviews"],
            "visitors": vals["visitors"],
        }
        for key, vals in dim_map.items()
        if vals["pageviews"] > 0 or vals["visitors"] > 0
    ]
    rows.sort(key=lambda item: (-item["pageviews"], -item["visitors"], item["key"]))
    return rows[:limit]


def build_analytics_summary(
    session: Session,
    *,
    range_key: str = "today",
    collector: AnalyticsCollector = analytics_collector,
    redis_client: Redis | None = None,
    use_cache: bool = True,
) -> dict[str, Any]:
    if range_key not in ("today", "7d", "30d"):
        range_key = "today"

    if collector.pending_count() > 0:
        collector.flush(session=session)

    r = redis_client if redis_client is not None else get_sync_redis()
    cache_key = f"nlr:analytics:summary:{range_key}"
    if use_cache and r is not None:
        try:
            cached_raw = r.get(cache_key)
            if cached_raw:
                cached = json.loads(cached_raw)
                cached["live_visitors"] = collector.get_live_visitors_count()
                return cached
        except Exception:
            pass

    days = _day_range(range_key)
    today_day = days[-1]

    # Fetch pre-computed daily rollups for finished days in the range
    past_days = [d for d in days if d < today_day]
    rollup_by_day: dict[str, list[AnalyticsDaily]] = defaultdict(list)
    if past_days:
        daily_rows = list(
            session.exec(
                select(AnalyticsDaily).where(col(AnalyticsDaily.day).in_(past_days))
            ).all()
        )
        for dr in daily_rows:
            rollup_by_day[dr.day].append(dr)

    # Identify days that need on-the-fly raw aggregation (today + any unrolled past day)
    raw_needed_days = [today_day] + [d for d in past_days if d not in rollup_by_day]
    raw_events_by_day: dict[str, list[AnalyticsEvent]] = defaultdict(list)
    if raw_needed_days:
        raw_rows = list(
            session.exec(
                select(AnalyticsEvent).where(col(AnalyticsEvent.day).in_(raw_needed_days))
            ).all()
        )
        for ev in raw_rows:
            raw_events_by_day[ev.day].append(ev)

    dim_totals: dict[str, dict[str, dict[str, int]]] = defaultdict(
        lambda: defaultdict(lambda: {"pageviews": 0, "visitors": 0})
    )
    day_totals: dict[str, dict[str, int]] = {d: {"pageviews": 0, "visitors": 0} for d in days}
    hour_totals: dict[str, dict[str, int]] = {
        f"{h:02d}": {"pageviews": 0, "visitors": 0} for h in range(24)
    }

    total_pageviews = 0
    total_visitors = 0
    single_page_visitors = 0
    total_duration_s = 0.0
    duration_count = 0

    def _ingest_bucket(
        day: str,
        dim: str,
        key: str,
        pv: int,
        vis: int,
        dur_sum: float,
        dur_cnt: int,
    ) -> None:
        nonlocal total_pageviews, total_visitors, single_page_visitors
        nonlocal total_duration_s, duration_count
        if dim == "totals":
            if key == "all":
                total_pageviews += pv
                total_visitors += vis
                total_duration_s += dur_sum
                duration_count += dur_cnt
                day_totals[day]["pageviews"] += pv
                day_totals[day]["visitors"] += vis
            elif key == "single_page_visitors":
                single_page_visitors += vis
            return
        if dim == "hour" and day == today_day and key in hour_totals:
            hour_totals[key]["pageviews"] += pv
            hour_totals[key]["visitors"] += vis
            return
        bucket = dim_totals[dim][key]
        bucket["pageviews"] += pv
        bucket["visitors"] += vis

    for day in days:
        if day in rollup_by_day:
            for dr in rollup_by_day[day]:
                _ingest_bucket(
                    day,
                    dr.dimension,
                    dr.key,
                    dr.pageviews,
                    dr.visitors,
                    dr.total_duration_s,
                    dr.duration_count,
                )
        else:
            agg = aggregate_day_events(raw_events_by_day.get(day, []))
            for (dim, key), vals in agg.items():
                _ingest_bucket(
                    day,
                    dim,
                    key,
                    vals["pageviews"],
                    vals["visitors"],
                    vals["total_duration_s"],
                    vals["duration_count"],
                )

    avg_time_s = round(total_duration_s / duration_count, 1) if duration_count > 0 else 0.0
    single_page_rate_pct = (
        round((single_page_visitors / total_visitors) * 100.0, 1) if total_visitors > 0 else 0.0
    )

    if range_key == "today":
        time_series = [
            {
                "label": f"{h:02d}:00",
                "ts_label": f"{today_day} {h:02d}:00 WAT",
                "pageviews": hour_totals[f"{h:02d}"]["pageviews"],
                "visitors": hour_totals[f"{h:02d}"]["visitors"],
            }
            for h in range(24)
        ]
    else:
        time_series = [
            {
                "label": d[5:],
                "ts_label": f"{d} WAT",
                "pageviews": day_totals[d]["pageviews"],
                "visitors": day_totals[d]["visitors"],
            }
            for d in days
        ]

    now_utc = datetime.now(UTC)
    payload: dict[str, Any] = {
        "range": range_key,
        "days": days,
        "live_visitors": collector.get_live_visitors_count(),
        "totals": {
            "pageviews": total_pageviews,
            "unique_visitors": total_visitors,
            "avg_time_on_page_s": avg_time_s,
            "single_page_rate_pct": single_page_rate_pct,
        },
        "time_series": time_series,
        "source_groups": _top_list(dim_totals["source_group"], limit=10),
        "referrer_domains": _top_list(dim_totals["referrer_domain"], limit=15),
        "utm_sources": _top_list(dim_totals["utm_source"], limit=15),
        "utm_mediums": _top_list(dim_totals["utm_medium"], limit=15),
        "utm_campaigns": _top_list(dim_totals["utm_campaign"], limit=15),
        "countries": _top_list(dim_totals["country"], limit=15),
        "ng_states": _top_list(dim_totals["ng_state"], limit=37),
        "cities": _top_list(dim_totals["city"], limit=15),
        "top_pages": _top_list(dim_totals["page"], limit=15),
        "viewed_states": _top_list(dim_totals["viewed_state"], limit=15),
        "viewed_lgas": _top_list(dim_totals["viewed_lga"], limit=15),
        "viewed_races": _top_list(dim_totals["viewed_race"], limit=15),
        "entry_pages": _top_list(dim_totals["entry_page"], limit=15),
        "exit_pages": _top_list(dim_totals["exit_page"], limit=15),
        "devices": _top_list(dim_totals["device"], limit=10),
        "browsers": _top_list(dim_totals["browser"], limit=10),
        "operating_systems": _top_list(dim_totals["os"], limit=10),
        "screen_buckets": _top_list(dim_totals["screen_bucket"], limit=10),
        "generated_at": now_utc.isoformat(),
        "generated_at_wat": format_wat(now_utc),
    }

    if use_cache and r is not None:
        try:
            r.set(cache_key, json.dumps(payload), ex=SUMMARY_CACHE_TTL_SECONDS)
        except Exception:
            pass

    return payload


def build_analytics_health(session: Session) -> dict[str, Any]:
    now_utc = datetime.now(UTC)
    today_wat_date = (now_utc + WAT_OFFSET).date()
    today_start_utc = datetime(
        today_wat_date.year, today_wat_date.month, today_wat_date.day, tzinfo=UTC
    ) - WAT_OFFSET
    today_end_utc = today_start_utc + timedelta(days=1)

    dp_rows = list(
        session.exec(
            select(DataPoint.source_id, DataPoint.status, func.count())
            .where(
                DataPoint.fetched_at >= today_start_utc,
                DataPoint.fetched_at < today_end_utc,
            )
            .group_by(DataPoint.source_id, DataPoint.status)
        ).all()
    )
    published_by_src: dict[str, int] = defaultdict(int)
    quarantined_by_src: dict[str, int] = defaultdict(int)
    for src_id, dp_status, cnt in dp_rows:
        c = int(cnt)
        if dp_status in ("unofficial", "verified"):
            published_by_src[src_id] += c
        elif dp_status == "quarantined":
            quarantined_by_src[src_id] += c

    conflict_logs = list(
        session.exec(
            select(AuditLog).where(
                AuditLog.action == "conflict_auto_resolved",
                AuditLog.created_at >= today_start_utc,
                AuditLog.created_at < today_end_utc,
            )
        ).all()
    )
    conflicts_by_src: dict[str, int] = defaultdict(int)
    for log in conflict_logs:
        after = log.after_json or {}
        winner_src = (after.get("winner") or {}).get("source_id")
        if isinstance(winner_src, str) and winner_src:
            conflicts_by_src[winner_src] += 1
        for sup in after.get("superseded") or []:
            sup_src = sup.get("source_id") if isinstance(sup, dict) else None
            if isinstance(sup_src, str) and sup_src and sup_src != winner_src:
                conflicts_by_src[sup_src] += 1

    db_statuses = {row.source_id: row for row in session.exec(select(SourceStatus)).all()}
    agents: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def _make_agent_entry(
        source_id: str,
        source_name: str,
        source_kind: str,
        st: SourceStatus | None,
    ) -> dict[str, Any]:
        last_run: datetime | None = None
        if st is not None:
            candidates = [dt for dt in (st.last_success_at, st.last_failure_at) if dt is not None]
            if candidates:
                last_run = max(candidates)
        return {
            "source_id": source_id,
            "source_name": source_name,
            "source_kind": source_kind,
            "last_run_at": last_run.isoformat() if last_run else None,
            "last_run_at_wat": format_wat(last_run) if last_run else None,
            "last_success_at": (
                st.last_success_at.isoformat() if st and st.last_success_at else None
            ),
            "last_success_at_wat": (
                format_wat(st.last_success_at) if st and st.last_success_at else None
            ),
            "results_published_today": published_by_src.get(source_id, 0),
            "quarantined_today": quarantined_by_src.get(source_id, 0),
            "conflicts_auto_resolved_today": conflicts_by_src.get(source_id, 0),
            "circuit_state": st.circuit_state if st else "closed",
            "last_error": st.last_error if st else None,
        }

    for adapter in default_registry.list():
        seen_ids.add(adapter.id)
        agents.append(
            _make_agent_entry(
                adapter.id,
                adapter.name,
                adapter.kind,
                db_statuses.get(adapter.id),
            )
        )

    for sid, st in db_statuses.items():
        if sid in seen_ids:
            continue
        agents.append(_make_agent_entry(st.source_id, st.source_name, st.source_kind, st))

    return {
        "api": api_health_window.snapshot(),
        "ingestion": {
            "day_wat": wat_day_for(now_utc),
            "totals_today": {
                "results_published_today": sum(published_by_src.values()),
                "quarantined_today": sum(quarantined_by_src.values()),
                "conflicts_auto_resolved_today": len(conflict_logs),
            },
            "agents": agents,
        },
        "generated_at": now_utc.isoformat(),
        "generated_at_wat": format_wat(now_utc),
    }
