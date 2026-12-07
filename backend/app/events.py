from __future__ import annotations

import asyncio
import json
import logging
from collections import deque
from contextlib import suppress
from datetime import UTC, datetime
from typing import Any

from app.brand import get_brand
from app.observability import SSE_CONNECTED_CLIENTS
from app.redis_client import create_async_redis, get_sync_redis

logger = logging.getLogger(f"{get_brand().logger_name}.events")

SSE_CHANNEL = "nlr:events:pubsub"
SSE_SEQ_KEY = "nlr:events:seq"
SSE_HISTORY_KEY = "nlr:events:history"
SSE_HISTORY_MAX = 200
SSE_HEARTBEAT_SECONDS = 15.0
SSE_RETRY_MS = 5000


class EventBroadcaster:
    """Pub/sub broadcaster for SSE /api/stream with event IDs, resume, and Redis fan-out."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self.last_updated: datetime = datetime.now(UTC)
        self._local_seq: int = 0
        self._history: deque[dict[str, Any]] = deque(maxlen=SSE_HISTORY_MAX)
        self._listener_task: asyncio.Task[None] | None = None
        self._listener_stop: asyncio.Event | None = None
        self._redis_listener_active: bool = False

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=64)
        self._subscribers.add(queue)
        SSE_CONNECTED_CLIENTS.set(len(self._subscribers))
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(queue)
        SSE_CONNECTED_CLIENTS.set(len(self._subscribers))

    def _next_event_id(self) -> int:
        r = get_sync_redis()
        if r is not None:
            try:
                return int(r.incr(SSE_SEQ_KEY))
            except Exception:
                pass
        self._local_seq += 1
        return self._local_seq

    def _record_history(self, event: dict[str, Any]) -> None:
        self._history.append(event)
        r = get_sync_redis()
        if r is not None:
            try:
                pipe = r.pipeline()
                pipe.lpush(SSE_HISTORY_KEY, json.dumps(event))
                pipe.ltrim(SSE_HISTORY_KEY, 0, SSE_HISTORY_MAX - 1)
                pipe.execute()
            except Exception:
                pass

    def get_events_after(self, last_event_id: str | None) -> list[dict[str, Any]]:
        if not last_event_id:
            return []
        try:
            last_id = int(str(last_event_id).strip())
        except ValueError:
            return []

        events: list[dict[str, Any]] = []
        r = get_sync_redis()
        if r is not None:
            try:
                raw_items = r.lrange(SSE_HISTORY_KEY, 0, SSE_HISTORY_MAX - 1)
                for raw in raw_items:
                    parsed = json.loads(raw)
                    if int(parsed.get("id", 0)) > last_id:
                        events.append(parsed)
                events.sort(key=lambda e: int(e.get("id", 0)))
                return events
            except Exception:
                pass

        for item in self._history:
            if int(item.get("id", 0)) > last_id:
                events.append(item)
        events.sort(key=lambda e: int(e.get("id", 0)))
        return events

    def current_event_id(self) -> int:
        r = get_sync_redis()
        if r is not None:
            try:
                val = r.get(SSE_SEQ_KEY)
                if val is not None:
                    return int(val)
            except Exception:
                pass
        return self._local_seq

    def _deliver_local(self, event: dict[str, Any]) -> None:
        raw_ts = event.get("lastUpdated")
        if isinstance(raw_ts, str):
            with suppress(ValueError):
                self.last_updated = datetime.fromisoformat(raw_ts)

        for queue in list(self._subscribers):
            if queue.full():
                with suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    async def start_redis_listener(self) -> None:
        client = create_async_redis()
        if client is None:
            return
        if self._listener_task is not None and not self._listener_task.done():
            await client.aclose()
            return

        stop_event = asyncio.Event()
        self._listener_stop = stop_event

        async def _listen() -> None:
            pubsub = client.pubsub()
            try:
                await pubsub.subscribe(SSE_CHANNEL)
                self._redis_listener_active = True
                while not stop_event.is_set():
                    try:
                        msg = await pubsub.get_message(
                            ignore_subscribe_messages=True,
                            timeout=1.0,
                        )
                        if msg and msg.get("type") == "message":
                            raw = msg.get("data")
                            if isinstance(raw, str):
                                evt = json.loads(raw)
                                self._deliver_local(evt)
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        await asyncio.sleep(0.5)
            finally:
                self._redis_listener_active = False
                with suppress(Exception):
                    await pubsub.unsubscribe(SSE_CHANNEL)
                    await pubsub.aclose()
                with suppress(Exception):
                    await client.aclose()

        self._listener_task = asyncio.create_task(_listen())

    async def stop_redis_listener(self) -> None:
        if self._listener_stop is not None:
            self._listener_stop.set()
        if self._listener_task is not None:
            self._listener_task.cancel()
            # A listener that already died (e.g. Redis timeout) must not fail shutdown.
            with suppress(asyncio.CancelledError, Exception):
                await self._listener_task
            self._listener_task = None
        self._redis_listener_active = False

    async def publish(
        self, event_type: str = "update", payload: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        now = datetime.now(UTC)
        self.last_updated = now
        event_id = self._next_event_id()
        event = {
            "id": event_id,
            "type": event_type,
            "lastUpdated": now.isoformat(),
            **(payload or {}),
        }
        self._record_history(event)

        published_via_redis = False
        r = get_sync_redis()
        if r is not None:
            try:
                r.publish(SSE_CHANNEL, json.dumps(event))
                published_via_redis = True
            except Exception:
                published_via_redis = False

        if not (published_via_redis and self._redis_listener_active):
            self._deliver_local(event)

        return event


broadcaster = EventBroadcaster()
