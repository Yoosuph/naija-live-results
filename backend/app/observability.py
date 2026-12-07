from __future__ import annotations

import json
import logging
import math
import re
import threading
import time
import uuid
from collections import deque
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram, generate_latest
from sqlmodel import Session, select
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.brand import get_brand

request_id_ctx: ContextVar[str | None] = ContextVar("request_id", default=None)

_VALID_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

METRICS_REGISTRY = CollectorRegistry()

HTTP_REQUESTS_TOTAL = Counter(
    "http_requests_total",
    "Total HTTP requests processed",
    ["method", "path", "status"],
    registry=METRICS_REGISTRY,
)
HTTP_REQUEST_LATENCY_SECONDS = Histogram(
    "http_request_duration_seconds",
    "HTTP request latency in seconds",
    ["method", "path"],
    registry=METRICS_REGISTRY,
)
CACHE_HITS_TOTAL = Counter(
    "cache_hits_total",
    "Total cache hits",
    ["endpoint", "freshness"],
    registry=METRICS_REGISTRY,
)
CACHE_MISSES_TOTAL = Counter(
    "cache_misses_total",
    "Total cache misses",
    ["endpoint"],
    registry=METRICS_REGISTRY,
)
INGEST_SUCCESS_TOTAL = Counter(
    "ingest_success_total",
    "Total successful ingestion runs per source",
    ["source_id"],
    registry=METRICS_REGISTRY,
)
INGEST_FAILURE_TOTAL = Counter(
    "ingest_failure_total",
    "Total failed ingestion runs per source",
    ["source_id"],
    registry=METRICS_REGISTRY,
)
INGEST_QUARANTINE_TOTAL = Counter(
    "ingest_quarantine_total",
    "Total quarantined datapoints per source and reason",
    ["source_id", "reason"],
    registry=METRICS_REGISTRY,
)
INGEST_CIRCUIT_STATE = Gauge(
    "ingest_circuit_state",
    "Circuit breaker state per source (0=closed, 1=half_open, 2=open)",
    ["source_id"],
    registry=METRICS_REGISTRY,
)
SSE_CONNECTED_CLIENTS = Gauge(
    "sse_connected_clients",
    "Number of currently connected SSE clients",
    registry=METRICS_REGISTRY,
)

CIRCUIT_STATE_NUMERIC = {
    "closed": 0,
    "half_open": 1,
    "open": 2,
}


class ApiHealthWindow:
    """Thread-safe rolling 15-minute window of HTTP request status and latency."""

    def __init__(self, max_age_seconds: float = 900.0, maxlen: int = 20_000) -> None:
        self._max_age = max_age_seconds
        self._lock = threading.Lock()
        self._samples: deque[tuple[float, int, float]] = deque(maxlen=maxlen)

    def record(self, status_code: int, latency_ms: float, *, now: float | None = None) -> None:
        ts = now if now is not None else time.monotonic()
        cutoff = ts - self._max_age
        with self._lock:
            while self._samples and self._samples[0][0] < cutoff:
                self._samples.popleft()
            self._samples.append((ts, status_code, latency_ms))

    def snapshot(self, *, now: float | None = None) -> dict[str, Any]:
        ts = now if now is not None else time.monotonic()
        cutoff_15m = ts - 900.0
        cutoff_5m = ts - 300.0
        with self._lock:
            while self._samples and self._samples[0][0] < cutoff_15m:
                self._samples.popleft()
            items = list(self._samples)

        total_15m = len(items)
        items_5m = [s for s in items if s[0] >= cutoff_5m]
        total_5m = len(items_5m)
        errors_5xx_15m = sum(1 for _, st, _ in items if st >= 500)
        errors_5xx_5m = sum(1 for _, st, _ in items_5m if st >= 500)

        latencies = sorted(lat for _, _, lat in items)
        if latencies:
            idx = max(0, min(len(latencies) - 1, math.ceil(0.95 * len(latencies)) - 1))
            p95_ms = round(latencies[idx], 2)
        else:
            p95_ms = 0.0

        return {
            "requests_5m": total_5m,
            "requests_15m": total_15m,
            "rpm_5m": round(total_5m / 5.0, 2),
            "rpm_15m": round(total_15m / 15.0, 2),
            "error_rate_5xx_5m_pct": round((errors_5xx_5m / total_5m) * 100.0, 2)
            if total_5m > 0
            else 0.0,
            "error_rate_5xx_15m_pct": round((errors_5xx_15m / total_15m) * 100.0, 2)
            if total_15m > 0
            else 0.0,
            "p95_latency_ms": p95_ms,
        }

    def reset(self) -> None:
        with self._lock:
            self._samples.clear()


api_health_window = ApiHealthWindow()


class JsonLogFormatter(logging.Formatter):
    """Formats Python log records as single-line structured JSON."""

    _RESERVED = frozenset(
        {
            "name",
            "msg",
            "args",
            "levelname",
            "levelno",
            "pathname",
            "filename",
            "module",
            "exc_info",
            "exc_text",
            "stack_info",
            "lineno",
            "funcName",
            "created",
            "msecs",
            "relativeCreated",
            "thread",
            "threadName",
            "processName",
            "process",
            "message",
            "taskName",
        }
    )

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        req_id = getattr(record, "request_id", None) or request_id_ctx.get()
        if req_id:
            payload["request_id"] = req_id

        for key, value in record.__dict__.items():
            if key not in self._RESERVED and not key.startswith("_") and key not in payload:
                payload[key] = value

        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)

        return json.dumps(payload, default=str)


def configure_logging(level: str = "INFO") -> None:
    numeric_level = getattr(logging, level.upper(), logging.INFO)
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())

    brand_logger = logging.getLogger(get_brand().logger_name)
    brand_logger.handlers.clear()
    brand_logger.addHandler(handler)
    brand_logger.setLevel(numeric_level)
    brand_logger.propagate = True


def _extract_or_generate_request_id(headers: list[tuple[bytes, bytes]]) -> str:
    for raw_name, raw_val in headers:
        if raw_name.lower() == b"x-request-id":
            candidate = raw_val.decode("latin-1").strip()
            if _VALID_REQUEST_ID_RE.match(candidate):
                return candidate
            break
    return uuid.uuid4().hex


def _route_template(scope: Scope) -> str:
    route = scope.get("route")
    path_format = getattr(route, "path", None)
    if isinstance(path_format, str) and path_format:
        return path_format
    return str(scope.get("path", "/"))


class RequestIdObservabilityMiddleware:
    """Pure ASGI middleware for X-Request-ID, JSON access logs, and Prometheus metrics."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self._logger = logging.getLogger(f"{get_brand().logger_name}.access")

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        req_id = _extract_or_generate_request_id(scope.get("headers", []))
        state = scope.setdefault("state", {})
        state["request_id"] = req_id
        token = request_id_ctx.set(req_id)

        method = str(scope.get("method", "GET"))
        raw_path = str(scope.get("path", "/"))
        start = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                headers = list(message.get("headers", []))
                headers = [(k, v) for k, v in headers if k.lower() != b"x-request-id"]
                headers.append((b"x-request-id", req_id.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            latency_sec = max(0.0, time.perf_counter() - start)
            latency_ms = round(latency_sec * 1000.0, 2)
            route_label = _route_template(scope)

            if raw_path != "/metrics":
                HTTP_REQUESTS_TOTAL.labels(
                    method=method,
                    path=route_label,
                    status=str(status_code),
                ).inc()
                HTTP_REQUEST_LATENCY_SECONDS.labels(
                    method=method,
                    path=route_label,
                ).observe(latency_sec)
                api_health_window.record(status_code, latency_ms)

            self._logger.info(
                "http_request",
                extra={
                    "request_id": req_id,
                    "method": method,
                    "path": raw_path,
                    "route": route_label,
                    "status": status_code,
                    "latency_ms": latency_ms,
                },
            )
            request_id_ctx.reset(token)


def sync_circuit_metrics_from_db(session: Session) -> None:
    from app.models import SourceStatus

    rows = session.exec(select(SourceStatus)).all()
    for row in rows:
        INGEST_CIRCUIT_STATE.labels(source_id=row.source_id).set(
            CIRCUIT_STATE_NUMERIC.get(row.circuit_state, 0)
        )


def render_metrics() -> bytes:
    return generate_latest(METRICS_REGISTRY)
