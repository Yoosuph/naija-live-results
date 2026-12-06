from __future__ import annotations

import hashlib
import json
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from redis import Redis

from app.config import get_settings
from app.observability import CACHE_HITS_TOTAL, CACHE_MISSES_TOTAL
from app.redis_client import get_sync_redis

PUBLIC_CACHE_CONTROL = "public, max-age=5, stale-while-revalidate=30"
ADMIN_CACHE_CONTROL = "no-store"

_GEN_KEY = "nlr:cache:gen"


def compute_strong_etag(body: bytes) -> str:
    digest = hashlib.sha256(body).hexdigest()[:32]
    return f'"{digest}"'


def etag_matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    cleaned = if_none_match.strip()
    if cleaned == "*":
        return True
    candidates = [item.strip() for item in cleaned.split(",") if item.strip()]
    return etag in candidates


@dataclass(slots=True)
class CacheEntry:
    body: str
    etag: str
    fresh_until: float
    stale_until: float


class ResultCache:
    """TTL cache with stampede protection (single-flight lock + serve-stale) and Redis support."""

    def __init__(
        self,
        *,
        redis_client: Redis | None = None,
        clock: Callable[[], float] | None = None,
        use_settings_redis: bool = True,
    ) -> None:
        self._explicit_redis = redis_client
        self._use_settings_redis = use_settings_redis
        self._clock = clock or time.time
        self._local_lock = threading.Lock()
        self._local_store: dict[str, CacheEntry] = {}
        self._local_gen = 1
        self._key_locks: dict[str, threading.Lock] = {}
        self._key_locks_guard = threading.Lock()

    def _redis(self) -> Redis | None:
        if self._explicit_redis is not None:
            return self._explicit_redis
        if self._use_settings_redis:
            return get_sync_redis()
        return None

    def _get_key_lock(self, full_key: str) -> threading.Lock:
        with self._key_locks_guard:
            lock = self._key_locks.get(full_key)
            if lock is None:
                lock = threading.Lock()
                self._key_locks[full_key] = lock
            return lock

    def _get_generation(self) -> int:
        r = self._redis()
        if r is not None:
            try:
                val = r.get(_GEN_KEY)
                if val is None:
                    r.set(_GEN_KEY, "1", nx=True)
                    return 1
                return int(val)
            except Exception:
                pass
        with self._local_lock:
            return self._local_gen

    def invalidate(self) -> None:
        with self._local_lock:
            self._local_gen += 1
            self._local_store.clear()
        r = self._redis()
        if r is not None:
            try:
                r.incr(_GEN_KEY)
            except Exception:
                pass

    def _read_entry(self, full_key: str) -> CacheEntry | None:
        r = self._redis()
        if r is not None:
            try:
                raw = r.get(full_key)
                if raw:
                    parsed = json.loads(raw)
                    return CacheEntry(
                        body=str(parsed["body"]),
                        etag=str(parsed["etag"]),
                        fresh_until=float(parsed["fresh_until"]),
                        stale_until=float(parsed["stale_until"]),
                    )
            except Exception:
                pass
        with self._local_lock:
            return self._local_store.get(full_key)

    def _write_entry(self, full_key: str, entry: CacheEntry, total_ttl: int) -> None:
        with self._local_lock:
            if len(self._local_store) > 2048:
                self._local_store.clear()
            self._local_store[full_key] = entry
        r = self._redis()
        if r is not None:
            try:
                payload = json.dumps(
                    {
                        "body": entry.body,
                        "etag": entry.etag,
                        "fresh_until": entry.fresh_until,
                        "stale_until": entry.stale_until,
                    }
                )
                r.set(full_key, payload, ex=max(1, total_ttl))
            except Exception:
                pass

    def _try_acquire_distributed_lock(self, lock_key: str, ttl_seconds: int = 10) -> bool:
        r = self._redis()
        if r is None:
            return True
        try:
            return bool(r.set(lock_key, "1", nx=True, ex=ttl_seconds))
        except Exception:
            return True

    def _release_distributed_lock(self, lock_key: str) -> None:
        r = self._redis()
        if r is None:
            return
        try:
            r.delete(lock_key)
        except Exception:
            pass

    def get_or_compute(
        self,
        key: str,
        *,
        endpoint: str,
        loader: Callable[[], dict[str, Any]],
        ttl_seconds: int | None = None,
        stale_ttl_seconds: int | None = None,
    ) -> tuple[bytes, str, str]:
        """Return (json_bytes, strong_etag, cache_status) with stampede protection."""
        settings = get_settings()
        ttl = ttl_seconds if ttl_seconds is not None else max(1, settings.CACHE_TTL_SECONDS)
        stale_ttl = (
            stale_ttl_seconds
            if stale_ttl_seconds is not None
            else max(0, settings.CACHE_STALE_TTL_SECONDS)
        )

        gen = self._get_generation()
        full_key = f"nlr:cache:g{gen}:{key}"
        dist_lock_key = f"{full_key}:lock"
        now = self._clock()

        entry = self._read_entry(full_key)
        if entry is not None and now < entry.fresh_until:
            CACHE_HITS_TOTAL.labels(endpoint=endpoint, freshness="fresh").inc()
            return entry.body.encode("utf-8"), entry.etag, "HIT"

        local_lock = self._get_key_lock(full_key)

        # Serve-stale while single-flight recomputing if within stale window
        if entry is not None and now < entry.stale_until:
            acquired_local = local_lock.acquire(blocking=False)
            if not acquired_local:
                CACHE_HITS_TOTAL.labels(endpoint=endpoint, freshness="stale").inc()
                return entry.body.encode("utf-8"), entry.etag, "STALE"

            try:
                if not self._try_acquire_distributed_lock(dist_lock_key):
                    CACHE_HITS_TOTAL.labels(endpoint=endpoint, freshness="stale").inc()
                    return entry.body.encode("utf-8"), entry.etag, "STALE"
                try:
                    return self._compute_and_store(
                        full_key, endpoint=endpoint, loader=loader, ttl=ttl, stale_ttl=stale_ttl
                    )
                except Exception:
                    CACHE_HITS_TOTAL.labels(endpoint=endpoint, freshness="stale").inc()
                    return entry.body.encode("utf-8"), entry.etag, "STALE"
                finally:
                    self._release_distributed_lock(dist_lock_key)
            finally:
                local_lock.release()

        # Cold miss or past stale window: single-flight lock so only one worker queries DB
        with local_lock:
            now = self._clock()
            entry_after = self._read_entry(full_key)
            if entry_after is not None and now < entry_after.fresh_until:
                CACHE_HITS_TOTAL.labels(endpoint=endpoint, freshness="fresh").inc()
                return entry_after.body.encode("utf-8"), entry_after.etag, "HIT"

            if self._redis() is not None:
                got_dist = self._try_acquire_distributed_lock(dist_lock_key)
                if not got_dist:
                    # Wait briefly for remote worker to populate cache
                    for _ in range(25):
                        time.sleep(0.02)
                        remote = self._read_entry(full_key)
                        if remote is not None and self._clock() < remote.fresh_until:
                            CACHE_HITS_TOTAL.labels(endpoint=endpoint, freshness="fresh").inc()
                            return remote.body.encode("utf-8"), remote.etag, "HIT"
                try:
                    return self._compute_and_store(
                        full_key, endpoint=endpoint, loader=loader, ttl=ttl, stale_ttl=stale_ttl
                    )
                finally:
                    if got_dist:
                        self._release_distributed_lock(dist_lock_key)

            return self._compute_and_store(
                full_key, endpoint=endpoint, loader=loader, ttl=ttl, stale_ttl=stale_ttl
            )

    def _compute_and_store(
        self,
        full_key: str,
        *,
        endpoint: str,
        loader: Callable[[], dict[str, Any]],
        ttl: int,
        stale_ttl: int,
    ) -> tuple[bytes, str, str]:
        CACHE_MISSES_TOTAL.labels(endpoint=endpoint).inc()
        payload = loader()
        body_str = json.dumps(payload, separators=(",", ":"), ensure_ascii=False, default=str)
        body_bytes = body_str.encode("utf-8")
        etag = compute_strong_etag(body_bytes)
        now = self._clock()
        entry = CacheEntry(
            body=body_str,
            etag=etag,
            fresh_until=now + ttl,
            stale_until=now + ttl + stale_ttl,
        )
        self._write_entry(full_key, entry, total_ttl=max(1, ttl + stale_ttl))
        return body_bytes, etag, "MISS"


result_cache = ResultCache()
