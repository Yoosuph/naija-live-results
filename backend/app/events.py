from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any


class EventBroadcaster:
    """In-memory pub/sub for SSE /api/stream clients."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self.last_updated: datetime = datetime.now(UTC)

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=32)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(queue)

    async def publish(
        self, event_type: str = "update", payload: dict[str, Any] | None = None
    ) -> None:
        now = datetime.now(UTC)
        self.last_updated = now
        event = {
            "type": event_type,
            "lastUpdated": now.isoformat(),
            **(payload or {}),
        }
        for queue in list(self._subscribers):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                pass


broadcaster = EventBroadcaster()
