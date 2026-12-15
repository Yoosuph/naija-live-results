from __future__ import annotations

import ipaddress
import json
import threading
import time
from collections.abc import Callable
from typing import Any

from fastapi import Request
from redis import Redis
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import Settings, get_settings


class BodyTooLargeError(Exception):
    """Raised when an incoming request body exceeds MAX_REQUEST_BODY_BYTES."""


class RateLimiter:
    """Sliding/fixed window rate limiter backed by Redis when available, else in-process memory."""

    def __init__(
        self,
        *,
        redis_client: Redis | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self._redis = redis_client
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        # key -> (window_start, count)
        self._buckets: dict[str, tuple[int, int]] = {}

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check(self, key: str, *, limit: int, window_seconds: int = 60) -> tuple[bool, int, int]:
        if limit <= 0:
            return (True, 0, 0)

        now = self._clock()
        window_id = int(now // window_seconds)
        retry_after = max(1, int((window_id + 1) * window_seconds - now))

        if self._redis is not None:
            redis_key = f"nlr:rl:{key}:{window_id}"
            try:
                pipe = self._redis.pipeline()
                pipe.incr(redis_key, 1)
                pipe.expire(redis_key, window_seconds + 2)
                count, _ = pipe.execute()
                count_int = int(count)
                allowed = count_int <= limit
                remaining = max(0, limit - count_int)
                return (allowed, remaining, 0 if allowed else retry_after)
            except Exception:
                # Fall back to in-memory limiter if Redis transiently fails
                pass

        with self._lock:
            prev_win, prev_count = self._buckets.get(key, (-1, 0))
            count_int = (prev_count + 1) if prev_win == window_id else 1
            self._buckets[key] = (window_id, count_int)
            # Prune stale keys occasionally
            if len(self._buckets) > 4096:
                stale = [k for k, (w, _) in self._buckets.items() if w < window_id]
                for k in stale:
                    self._buckets.pop(k, None)

        allowed = count_int <= limit
        remaining = max(0, limit - count_int)
        return (allowed, remaining, 0 if allowed else retry_after)


def _valid_ip(candidate: str) -> str | None:
    cleaned = candidate.strip()
    if not cleaned:
        return None
    try:
        return str(ipaddress.ip_address(cleaned))
    except ValueError:
        return None


def resolve_client_ip(
    headers: dict[str, str],
    client_host: str | None = None,
    *,
    trusted_proxy_hops: int | None = None,
) -> str:
    """Resolve real client IP safely behind Cloudflare + Render proxies.

    Precedence:
      1. CF-Connecting-IP
      2. True-Client-IP
      3. X-Forwarded-For entry `TRUSTED_PROXY_HOPS` (default 2) from the right
      4. Direct socket client host
    """
    lowered = {k.lower(): v for k, v in headers.items()}

    for hdr in ("cf-connecting-ip", "true-client-ip"):
        raw = lowered.get(hdr, "")
        valid = _valid_ip(raw)
        if valid:
            return valid

    xff_raw = lowered.get("x-forwarded-for", "")
    if xff_raw:
        hops = (
            trusted_proxy_hops
            if trusted_proxy_hops is not None
            else get_settings().TRUSTED_PROXY_HOPS
        )
        hops = max(1, hops)
        parts = [p.strip() for p in xff_raw.split(",") if p.strip()]
        if parts:
            idx = max(0, len(parts) - hops)
            # Walk toward the right if an entry at idx is malformed
            for pos in range(idx, len(parts)):
                valid = _valid_ip(parts[pos])
                if valid:
                    return valid

    if client_host:
        valid_host = _valid_ip(client_host)
        if valid_host:
            return valid_host
        return str(client_host)
    return "unknown"


def resolve_client_ip_from_scope(scope: Scope) -> str:
    headers: dict[str, str] = {}
    for raw_name, raw_val in scope.get("headers", []):
        name = raw_name.decode("latin-1").lower()
        val = raw_val.decode("latin-1")
        if name in headers:
            headers[name] = f"{headers[name]}, {val}"
        else:
            headers[name] = val
    client = scope.get("client")
    client_host = str(client[0]) if isinstance(client, tuple) and client else None
    return resolve_client_ip(headers, client_host)


def resolve_client_ip_from_request(request: Request) -> str:
    headers = dict(request.headers.items())
    client_host = request.client.host if request.client else None
    return resolve_client_ip(headers, client_host)


def _client_ip(scope: Scope) -> str:
    return resolve_client_ip_from_scope(scope)


def _agent_rate_subject(scope: Scope) -> str | None:
    """Agent id from a valid agent bearer token, so agents behind one NAT IP are limited apart."""
    from app.situation.agent_auth import agent_rate_subject

    for raw_name, raw_val in scope.get("headers", []):
        if raw_name.lower() == b"authorization":
            return agent_rate_subject(raw_val.decode("latin-1"))
    return None


def _staff_rate_subject(scope: Scope) -> str | None:
    """Username from a valid staff bearer token, so room screens on one office IP are limited
    per person rather than sharing the public per-IP budget."""
    from jwt import InvalidTokenError

    from app.auth import decode_access_token

    for raw_name, raw_val in scope.get("headers", []):
        if raw_name.lower() == b"authorization":
            value = raw_val.decode("latin-1")
            if not value.lower().startswith("bearer "):
                return None
            try:
                claims = decode_access_token(value[7:].strip())
            except (InvalidTokenError, KeyError, TypeError, ValueError):
                return None
            username = claims.get("username")
            return str(username) if username else None
    return None


def _security_headers_for_path(path: str, settings: Settings) -> list[tuple[bytes, bytes]]:
    if path.startswith("/docs") or path.startswith("/redoc"):
        csp = "frame-ancestors 'none'"
    else:
        csp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"

    headers: list[tuple[bytes, bytes]] = [
        (b"x-content-type-options", b"nosniff"),
        (b"referrer-policy", b"strict-origin-when-cross-origin"),
        (b"x-frame-options", b"DENY"),
        (b"x-robots-tag", b"noindex, nofollow"),
        (b"content-security-policy", csp.encode("latin-1")),
    ]
    if settings.is_production:
        headers.append(
            (b"strict-transport-security", b"max-age=31536000; includeSubDomains"),
        )
    return headers


async def _send_json_error(
    send: Send,
    *,
    status_code: int,
    detail: str,
    security_headers: list[tuple[bytes, bytes]],
    extra_headers: list[tuple[bytes, bytes]] | None = None,
) -> None:
    body = json.dumps({"detail": detail}).encode("utf-8")
    headers: list[tuple[bytes, bytes]] = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode("latin-1")),
        *security_headers,
        *(extra_headers or []),
    ]
    await send({"type": "http.response.start", "status": status_code, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class SecurityMiddleware:
    """Pure ASGI middleware enforcing security headers, body size limits, and rate limits."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        rate_limiter: RateLimiter | None = None,
    ) -> None:
        self.app = app
        self._rate_limiter = rate_limiter

    def set_rate_limiter(self, limiter: RateLimiter) -> None:
        self._rate_limiter = limiter

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        settings = get_settings()
        path = str(scope.get("path", "/"))
        method = str(scope.get("method", "GET")).upper()
        sec_headers = _security_headers_for_path(path, settings)

        # 1. Request body size limit via Content-Length header
        max_bytes = max(
            1024,
            settings.EVIDENCE_MAX_BYTES
            if path.startswith("/api/agent/evidence/")
            else settings.MAX_REQUEST_BODY_BYTES,
        )
        for raw_name, raw_val in scope.get("headers", []):
            if raw_name.lower() == b"content-length":
                try:
                    content_length = int(raw_val.decode("latin-1").strip())
                except ValueError:
                    await _send_json_error(
                        send,
                        status_code=400,
                        detail="Invalid Content-Length header",
                        security_headers=sec_headers,
                    )
                    return
                if content_length > max_bytes:
                    await _send_json_error(
                        send,
                        status_code=413,
                        detail=f"Request body exceeds maximum allowed size ({max_bytes} bytes)",
                        security_headers=sec_headers,
                    )
                    return

        # 2. Rate limiting (skip OPTIONS preflight & health/metrics probes)
        if (
            settings.RATE_LIMIT_ENABLED
            and self._rate_limiter is not None
            and method != "OPTIONS"
            and path not in ("/healthz", "/readyz", "/metrics")
        ):
            ip = _client_ip(scope)
            agent_sub = (
                _agent_rate_subject(scope)
                if path.startswith("/api/agent/") and path != "/api/agent/login"
                else None
            )
            if path == "/api/auth/login":
                allowed, _, retry_after = self._rate_limiter.check(
                    f"login:{ip}",
                    limit=settings.RATE_LIMIT_LOGIN_PER_MINUTE,
                    window_seconds=60,
                )
            elif path == "/api/agent/login":
                # Many agents share carrier NAT IPs; per-phone lockout guards the PINs.
                allowed, _, retry_after = self._rate_limiter.check(
                    f"agent-login:{ip}",
                    limit=settings.RATE_LIMIT_AGENT_LOGIN_PER_MINUTE,
                    window_seconds=60,
                )
            elif path.startswith("/api/room/") and (staff := _staff_rate_subject(scope)):
                allowed, _, retry_after = self._rate_limiter.check(
                    f"staff:{staff}",
                    limit=settings.RATE_LIMIT_ROOM_PER_MINUTE,
                    window_seconds=60,
                )
            elif agent_sub is not None:
                allowed, _, retry_after = self._rate_limiter.check(
                    f"agent:{agent_sub}",
                    limit=settings.RATE_LIMIT_AGENT_PER_MINUTE,
                    window_seconds=60,
                )
            else:
                allowed, _, retry_after = self._rate_limiter.check(
                    f"public:{ip}",
                    limit=settings.RATE_LIMIT_PUBLIC_PER_MINUTE,
                    window_seconds=60,
                )
            if not allowed:
                await _send_json_error(
                    send,
                    status_code=429,
                    detail="Too many requests. Please slow down and try again.",
                    security_headers=sec_headers,
                    extra_headers=[(b"retry-after", str(retry_after).encode("latin-1"))],
                )
                return

        # 3. Streaming body size enforcement (for chunked/un-lengthed payloads)
        received_bytes = 0
        response_started = False

        async def guarded_receive() -> dict[str, Any]:
            nonlocal received_bytes
            message = await receive()
            if message["type"] == "http.request":
                body_chunk = message.get("body", b"")
                received_bytes += len(body_chunk)
                if received_bytes > max_bytes:
                    raise BodyTooLargeError()
            return message

        async def send_with_security_headers(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                existing = list(message.get("headers", []))
                sec_names = {k for k, _ in sec_headers}
                filtered = [(k, v) for k, v in existing if k.lower() not in sec_names]
                message = {**message, "headers": [*filtered, *sec_headers]}
            await send(message)

        try:
            await self.app(scope, guarded_receive, send_with_security_headers)
        except BodyTooLargeError:
            if not response_started:
                await _send_json_error(
                    send,
                    status_code=413,
                    detail=f"Request body exceeds maximum allowed size ({max_bytes} bytes)",
                    security_headers=sec_headers,
                )
