from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx

DEFAULT_USER_AGENT = (
    "NaijaLiveResultsBot/0.1 (+https://innovatech-ng.com; election-results-aggregator)"
)


@dataclass(slots=True)
class CachedResponse:
    etag: str | None
    content: str
    status_code: int
    content_type: str


class RobotsDisallowedError(PermissionError):
    """Raised when robots.txt disallows fetching a target URL."""


class PoliteFetcher:
    """Async HTTP fetcher that checks robots.txt, rate-limits per host, and caches ETags."""

    def __init__(
        self,
        *,
        user_agent: str = DEFAULT_USER_AGENT,
        min_interval_seconds: float = 1.0,
        timeout_seconds: float = 10.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.user_agent = user_agent
        self.min_interval_seconds = min_interval_seconds
        self.timeout_seconds = timeout_seconds
        self._external_client = client
        self._last_request_by_host: dict[str, float] = {}
        self._robots_cache: dict[str, RobotFileParser | None] = {}
        self._etag_cache: dict[str, CachedResponse] = {}
        self._host_locks: dict[str, asyncio.Lock] = {}

    async def _get_client(self) -> tuple[httpx.AsyncClient, bool]:
        if self._external_client is not None:
            return self._external_client, False
        client = httpx.AsyncClient(
            timeout=self.timeout_seconds,
            headers={"User-Agent": self.user_agent},
            follow_redirects=True,
        )
        return client, True

    async def _respect_rate_limit(self, host: str) -> None:
        lock = self._host_locks.setdefault(host, asyncio.Lock())
        async with lock:
            now = time.monotonic()
            last = self._last_request_by_host.get(host)
            if last is not None:
                wait = self.min_interval_seconds - (now - last)
                if wait > 0:
                    await asyncio.sleep(wait)
            self._last_request_by_host[host] = time.monotonic()

    async def is_allowed(self, url: str) -> bool:
        parsed = urlparse(url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin not in self._robots_cache:
            robots_url = f"{origin}/robots.txt"
            client, should_close = await self._get_client()
            rp = RobotFileParser()
            rp.set_url(robots_url)
            try:
                resp = await client.get(robots_url, headers={"User-Agent": self.user_agent})
                if resp.status_code == 200:
                    rp.parse(resp.text.splitlines())
                    self._robots_cache[origin] = rp
                else:
                    # Missing or inaccessible robots.txt defaults to allowed
                    self._robots_cache[origin] = None
            except httpx.HTTPError:
                self._robots_cache[origin] = None
            finally:
                if should_close:
                    await client.aclose()

        cached_rp = self._robots_cache[origin]
        if cached_rp is None:
            return True
        return cached_rp.can_fetch(self.user_agent, url)

    async def fetch_text(self, url: str) -> CachedResponse:
        if not await self.is_allowed(url):
            raise RobotsDisallowedError(f"robots.txt disallows fetching {url}")

        parsed = urlparse(url)
        await self._respect_rate_limit(parsed.netloc)

        headers = {"User-Agent": self.user_agent}
        cached = self._etag_cache.get(url)
        if cached and cached.etag:
            headers["If-None-Match"] = cached.etag

        client, should_close = await self._get_client()
        try:
            resp = await client.get(url, headers=headers)
            if resp.status_code == 304 and cached is not None:
                return cached
            resp.raise_for_status()
            result = CachedResponse(
                etag=resp.headers.get("ETag"),
                content=resp.text,
                status_code=resp.status_code,
                content_type=resp.headers.get("Content-Type", "text/plain"),
            )
            if result.etag:
                self._etag_cache[url] = result
            return result
        finally:
            if should_close:
                await client.aclose()
