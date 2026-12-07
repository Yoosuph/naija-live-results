from __future__ import annotations

import asyncio
import logging
import threading
import time
from collections import deque
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from redis import Redis
from sqlmodel import Session

from app.brand import get_brand
from app.db import get_engine
from app.models import AnalyticsEvent
from app.redis_client import get_sync_redis

logger = logging.getLogger(f"{get_brand().logger_name}.analytics")

LIVE_WINDOW_SECONDS = 300.0  # 5 minutes
LIVE_REDIS_KEY = "nlr:analytics:live"
FLUSH_INTERVAL_SECONDS = 5.0
FLUSH_BATCH_SIZE = 200


@dataclass(slots=True)
class BufferedAnalyticsEvent:
    ts: datetime
    day: str
    visitor_hash: str
    pageview_id: str
    event_type: str
    path: str
    page_kind: str
    election: str | None
    office: str | None
    state: str | None
    lga: str | None
    referrer_domain: str | None
    source_group: str
    utm_source: str | None
    utm_medium: str | None
    utm_campaign: str | None
    country: str | None
    ng_state: str | None
    city: str | None
    device: str
    browser: str
    os: str
    screen_bucket: str
    duration_s: float | None
    is_entry: bool

    def to_model(self) -> AnalyticsEvent:
        return AnalyticsEvent(
            ts=self.ts,
            day=self.day,
            visitor_hash=self.visitor_hash,
            pageview_id=self.pageview_id,
            event_type=self.event_type,
            path=self.path,
            page_kind=self.page_kind,
            election=self.election,
            office=self.office,
            state=self.state,
            lga=self.lga,
            referrer_domain=self.referrer_domain,
            source_group=self.source_group,
            utm_source=self.utm_source,
            utm_medium=self.utm_medium,
            utm_campaign=self.utm_campaign,
            country=self.country,
            ng_state=self.ng_state,
            city=self.city,
            device=self.device,
            browser=self.browser,
            os=self.os,
            screen_bucket=self.screen_bucket,
            duration_s=self.duration_s,
            is_entry=self.is_entry,
        )


class AnalyticsCollector:
    """Non-blocking event buffer + live-visitor tracker with batch DB flushes."""

    def __init__(
        self,
        *,
        batch_size: int = FLUSH_BATCH_SIZE,
        flush_interval: float = FLUSH_INTERVAL_SECONDS,
        redis_client: Redis | None = None,
        use_settings_redis: bool = True,
    ) -> None:
        self._batch_size = max(1, batch_size)
        self._flush_interval = max(0.5, flush_interval)
        self._explicit_redis = redis_client
        self._use_settings_redis = use_settings_redis
        self._lock = threading.Lock()
        self._buffer: deque[BufferedAnalyticsEvent] = deque()
        self._live_memory: dict[str, float] = {}
        self._seen_by_day: dict[str, set[str]] = {}
        self._flush_wake: asyncio.Event | None = None

    def _redis(self) -> Redis | None:
        if self._explicit_redis is not None:
            return self._explicit_redis
        if self._use_settings_redis:
            return get_sync_redis()
        return None

    def set_wake_event(self, event: asyncio.Event | None) -> None:
        self._flush_wake = event

    def mark_entry_if_new(self, day: str, visitor_hash: str) -> bool:
        r = self._redis()
        if r is not None:
            key = f"nlr:analytics:seen:{day}"
            try:
                added = int(r.sadd(key, visitor_hash))
                r.expire(key, 48 * 3600)
                return added > 0
            except Exception:
                pass

        with self._lock:
            seen = self._seen_by_day.setdefault(day, set())
            is_new = visitor_hash not in seen
            if is_new:
                seen.add(visitor_hash)
            if len(self._seen_by_day) > 3:
                for old_day in sorted(self._seen_by_day.keys())[:-3]:
                    self._seen_by_day.pop(old_day, None)
            return is_new

    def touch_live_visitor(self, visitor_hash: str, *, now_ts: float | None = None) -> None:
        ts = now_ts if now_ts is not None else time.time()
        cutoff = ts - LIVE_WINDOW_SECONDS
        r = self._redis()
        if r is not None:
            try:
                pipe = r.pipeline()
                pipe.zadd(LIVE_REDIS_KEY, {visitor_hash: ts})
                pipe.zremrangebyscore(LIVE_REDIS_KEY, "-inf", cutoff)
                pipe.expire(LIVE_REDIS_KEY, 600)
                pipe.execute()
                return
            except Exception:
                pass

        with self._lock:
            self._live_memory[visitor_hash] = ts
            if len(self._live_memory) > 2048:
                stale = [k for k, v in self._live_memory.items() if v < cutoff]
                for k in stale:
                    self._live_memory.pop(k, None)

    def get_live_visitors_count(self, *, now_ts: float | None = None) -> int:
        ts = now_ts if now_ts is not None else time.time()
        cutoff = ts - LIVE_WINDOW_SECONDS
        r = self._redis()
        if r is not None:
            try:
                pipe = r.pipeline()
                pipe.zremrangebyscore(LIVE_REDIS_KEY, "-inf", cutoff)
                pipe.zcard(LIVE_REDIS_KEY)
                _, count = pipe.execute()
                return int(count)
            except Exception:
                pass

        with self._lock:
            stale = [k for k, v in self._live_memory.items() if v < cutoff]
            for k in stale:
                self._live_memory.pop(k, None)
            return len(self._live_memory)

    def enqueue(self, event: BufferedAnalyticsEvent) -> int:
        if event.event_type == "pageview":
            self.touch_live_visitor(event.visitor_hash, now_ts=event.ts.timestamp())
        with self._lock:
            self._buffer.append(event)
            buf_len = len(self._buffer)
        if buf_len >= self._batch_size and self._flush_wake is not None:
            try:
                self._flush_wake.set()
            except Exception:
                pass
        return buf_len

    def pending_count(self) -> int:
        with self._lock:
            return len(self._buffer)

    def flush(self, session: Session | None = None, *, max_items: int | None = None) -> int:
        with self._lock:
            if not self._buffer:
                return 0
            count = len(self._buffer) if max_items is None else min(len(self._buffer), max_items)
            batch = [self._buffer.popleft() for _ in range(count)]

        if not batch:
            return 0

        models = [item.to_model() for item in batch]
        try:
            if session is not None:
                session.add_all(models)
                session.commit()
            else:
                engine = get_engine()
                with Session(engine) as own_session:
                    own_session.add_all(models)
                    own_session.commit()
            return len(models)
        except Exception:
            logger.exception("Failed to flush %d analytics events", len(models))
            # Re-queue up to bounded limit on transient DB failure
            with self._lock:
                if len(self._buffer) < 10_000:
                    for item in reversed(batch):
                        self._buffer.appendleft(item)
            return 0

    def reset(self) -> None:
        with self._lock:
            self._buffer.clear()
            self._live_memory.clear()
            self._seen_by_day.clear()


analytics_collector = AnalyticsCollector()


async def run_analytics_background_loop(
    stop_event: asyncio.Event,
    *,
    collector: AnalyticsCollector = analytics_collector,
) -> None:
    """Periodically flush buffered analytics events and run hourly rollup/retention."""
    from app.analytics.rollup import purge_old_raw_events, rollup_finished_days

    wake_event = asyncio.Event()
    collector.set_wake_event(wake_event)
    last_maintenance_at = 0.0

    try:
        while not stop_event.is_set():
            wake_event.clear()
            stop_task = asyncio.create_task(stop_event.wait())
            wake_task = asyncio.create_task(wake_event.wait())
            try:
                _, pending = await asyncio.wait(
                    {stop_task, wake_task},
                    timeout=collector._flush_interval,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for p in pending:
                    p.cancel()
                    with suppress(asyncio.CancelledError):
                        await p
            except asyncio.CancelledError:
                for t in (stop_task, wake_task):
                    if not t.done():
                        t.cancel()
                        with suppress(asyncio.CancelledError):
                            await t
                raise

            if collector.pending_count() > 0:
                await asyncio.to_thread(collector.flush)

            now_mono = time.monotonic()
            if now_mono - last_maintenance_at >= 3600.0:
                last_maintenance_at = now_mono

                def _maintain() -> dict[str, Any]:
                    engine = get_engine()
                    with Session(engine) as sess:
                        rolled = rollup_finished_days(sess)
                        purged = purge_old_raw_events(sess)
                        return {"rolled": rolled, "purged": purged}

                try:
                    await asyncio.to_thread(_maintain)
                except Exception:
                    logger.exception("Analytics rollup/retention maintenance error")
    finally:
        collector.set_wake_event(None)
        if collector.pending_count() > 0:
            collector.flush()


def utcnow_dt() -> datetime:
    return datetime.now(UTC)
