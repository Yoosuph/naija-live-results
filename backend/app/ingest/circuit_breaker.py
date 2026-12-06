from __future__ import annotations

import asyncio
import random
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

import httpx
from sqlmodel import Session

from app.auth import ensure_utc
from app.config import get_settings
from app.models import SourceStatus
from app.observability import (
    CIRCUIT_STATE_NUMERIC,
    INGEST_CIRCUIT_STATE,
    INGEST_FAILURE_TOTAL,
    INGEST_QUARANTINE_TOTAL,
    INGEST_SUCCESS_TOTAL,
)


class CircuitOpenError(RuntimeError):
    """Raised when a source's circuit breaker is open and cooldown has not elapsed."""


class SourceCircuitBreaker:
    """Per-source circuit breaker persisted in SourceStatus for worker/API visibility."""

    def __init__(
        self,
        *,
        failure_threshold: int | None = None,
        recovery_timeout_seconds: float | None = None,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        settings = get_settings()
        self.failure_threshold = (
            failure_threshold
            if failure_threshold is not None
            else max(1, settings.CIRCUIT_FAILURE_THRESHOLD)
        )
        self.recovery_timeout_seconds = (
            recovery_timeout_seconds
            if recovery_timeout_seconds is not None
            else max(1.0, settings.CIRCUIT_RECOVERY_TIMEOUT_SECONDS)
        )
        self._now = now_fn or (lambda: datetime.now(UTC))

    def get_or_create_status(
        self,
        session: Session,
        *,
        source_id: str,
        source_name: str,
        source_kind: str,
    ) -> SourceStatus:
        row = session.get(SourceStatus, source_id)
        if row is None:
            row = SourceStatus(
                source_id=source_id,
                source_name=source_name,
                source_kind=source_kind,
                circuit_state="closed",
                updated_at=self._now(),
            )
            session.add(row)
            session.flush()
        else:
            row.source_name = source_name
            row.source_kind = source_kind
        return row

    def can_execute(
        self,
        session: Session,
        *,
        source_id: str,
        source_name: str,
        source_kind: str,
    ) -> tuple[bool, str]:
        row = self.get_or_create_status(
            session,
            source_id=source_id,
            source_name=source_name,
            source_kind=source_kind,
        )
        now = ensure_utc(self._now()) or datetime.now(UTC)

        if row.circuit_state == "open":
            next_retry = ensure_utc(row.next_retry_at)
            if next_retry is not None and now < next_retry:
                INGEST_CIRCUIT_STATE.labels(source_id=source_id).set(
                    CIRCUIT_STATE_NUMERIC["open"]
                )
                return False, "open"
            row.circuit_state = "half_open"
            row.updated_at = now
            session.add(row)
            session.flush()

        INGEST_CIRCUIT_STATE.labels(source_id=source_id).set(
            CIRCUIT_STATE_NUMERIC.get(row.circuit_state, 0)
        )
        return True, row.circuit_state

    def record_success(
        self,
        session: Session,
        *,
        source_id: str,
        source_name: str,
        source_kind: str,
        quarantined_count: int = 0,
        quarantine_reasons: list[str] | None = None,
    ) -> SourceStatus:
        row = self.get_or_create_status(
            session,
            source_id=source_id,
            source_name=source_name,
            source_kind=source_kind,
        )
        now = ensure_utc(self._now()) or datetime.now(UTC)
        row.circuit_state = "closed"
        row.failure_count = 0
        row.consecutive_successes += 1
        row.opened_at = None
        row.next_retry_at = None
        row.last_success_at = now
        row.last_error = None
        row.total_successes += 1
        row.total_quarantines += max(0, quarantined_count)
        row.updated_at = now
        session.add(row)
        session.flush()

        INGEST_SUCCESS_TOTAL.labels(source_id=source_id).inc()
        INGEST_CIRCUIT_STATE.labels(source_id=source_id).set(CIRCUIT_STATE_NUMERIC["closed"])
        for reason in quarantine_reasons or []:
            code = reason.split(":", 1)[0]
            INGEST_QUARANTINE_TOTAL.labels(source_id=source_id, reason=code).inc()
        return row

    def record_failure(
        self,
        session: Session,
        *,
        source_id: str,
        source_name: str,
        source_kind: str,
        error_message: str,
    ) -> SourceStatus:
        row = self.get_or_create_status(
            session,
            source_id=source_id,
            source_name=source_name,
            source_kind=source_kind,
        )
        now = ensure_utc(self._now()) or datetime.now(UTC)
        was_half_open = row.circuit_state == "half_open"
        row.failure_count += 1
        row.consecutive_successes = 0
        row.last_failure_at = now
        row.last_error = error_message[:500]
        row.total_failures += 1
        row.updated_at = now

        if was_half_open or row.failure_count >= self.failure_threshold:
            row.circuit_state = "open"
            row.opened_at = now
            row.next_retry_at = now + timedelta(seconds=self.recovery_timeout_seconds)

        session.add(row)
        session.flush()

        INGEST_FAILURE_TOTAL.labels(source_id=source_id).inc()
        INGEST_CIRCUIT_STATE.labels(source_id=source_id).set(
            CIRCUIT_STATE_NUMERIC.get(row.circuit_state, 0)
        )
        return row

    def reset_circuit(self, session: Session, *, source_id: str) -> SourceStatus | None:
        row = session.get(SourceStatus, source_id)
        if row is None:
            return None
        now = ensure_utc(self._now()) or datetime.now(UTC)
        row.circuit_state = "closed"
        row.failure_count = 0
        row.opened_at = None
        row.next_retry_at = None
        row.last_error = None
        row.updated_at = now
        session.add(row)
        session.flush()
        INGEST_CIRCUIT_STATE.labels(source_id=source_id).set(CIRCUIT_STATE_NUMERIC["closed"])
        return row


async def execute_with_retry[T](
    operation: Callable[[], Awaitable[T]],
    *,
    timeout_seconds: float,
    max_retries: int,
    backoff_base_seconds: float,
    backoff_max_seconds: float,
    sleep_fn: Callable[[float], Awaitable[None]] = asyncio.sleep,
    rng: random.Random | None = None,
    retryable_exceptions: tuple[type[BaseException], ...] = (
        TimeoutError,
        httpx.HTTPError,
        OSError,
    ),
) -> T:
    """Execute an async operation with per-attempt timeout and exponential backoff + jitter."""
    random_gen = rng or random
    attempts = max(1, max_retries)
    last_exc: BaseException | None = None

    for attempt in range(attempts):
        try:
            return await asyncio.wait_for(operation(), timeout=timeout_seconds)
        except retryable_exceptions as exc:
            last_exc = exc
            if attempt >= attempts - 1:
                break
            base_delay = min(backoff_max_seconds, backoff_base_seconds * (2**attempt))
            jitter = random_gen.uniform(0.0, base_delay * 0.5)
            await sleep_fn(base_delay + jitter)

    assert last_exc is not None
    raise last_exc
