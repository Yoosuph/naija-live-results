from __future__ import annotations

import logging
from typing import Any

import redis
import redis.asyncio as aioredis

from app.brand import get_brand
from app.config import Settings, get_settings

logger = logging.getLogger(f"{get_brand().logger_name}.redis")

_sync_clients: dict[str, redis.Redis] = {}


def get_sync_redis(settings: Settings | None = None) -> redis.Redis | None:
    cfg = settings or get_settings()
    url = cfg.resolved_redis_url
    if not url:
        return None
    client = _sync_clients.get(url)
    if client is None:
        client = redis.Redis.from_url(
            url,
            decode_responses=True,
            socket_connect_timeout=1.5,
            socket_timeout=1.5,
        )
        _sync_clients[url] = client
    return client


def create_async_redis(settings: Settings | None = None) -> aioredis.Redis | None:
    cfg = settings or get_settings()
    url = cfg.resolved_redis_url
    if not url:
        return None
    return aioredis.Redis.from_url(
        url,
        decode_responses=True,
        socket_connect_timeout=1.5,
        socket_timeout=5.0,
    )


def check_redis_ready(settings: Settings | None = None) -> str:
    """Return 'not_configured', 'ok', or 'error'."""
    client = get_sync_redis(settings)
    if client is None:
        return "not_configured"
    try:
        pong: Any = client.ping()
        return "ok" if pong else "error"
    except Exception:
        return "error"


def reset_redis_clients() -> None:
    for client in _sync_clients.values():
        try:
            client.close()
        except Exception:
            pass
    _sync_clients.clear()
