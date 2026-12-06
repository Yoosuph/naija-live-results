from __future__ import annotations

import argparse
import asyncio
import logging
import signal
from contextlib import suppress

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlmodel import Session

from app.brand import get_brand
from app.config import get_settings
from app.db import dispose_engines, get_engine, init_db
from app.ingest.runner import run_ingest_once
from app.observability import configure_logging


async def run_worker_scheduler(
    *,
    interval_seconds: int,
    adapter_ids: list[str] | None = None,
    run_once: bool = False,
) -> None:
    settings = get_settings()
    configure_logging(settings.LOG_LEVEL)
    logger = logging.getLogger(f"{get_brand().logger_name}.worker")

    init_db()
    engine = get_engine()

    if run_once:
        with Session(engine) as session:
            report = await run_ingest_once(
                session,
                adapter_ids=adapter_ids,
                demo_mode=True,
                actor="worker",
            )
            logger.info(
                "worker_cycle_complete",
                extra={
                    "adapters_run": report.adapters_run,
                    "skipped_open_circuit": report.adapters_skipped_circuit_open,
                    "datapoints_created": report.datapoints_created,
                    "datapoints_quarantined": report.datapoints_quarantined,
                    "datapoints_deduplicated": report.datapoints_deduplicated,
                    "errors": report.errors,
                },
            )
        dispose_engines()
        return

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        with suppress(NotImplementedError):
            loop.add_signal_handler(sig, stop_event.set)

    async def _scheduled_job() -> None:
        with Session(engine) as session:
            report = await run_ingest_once(
                session,
                adapter_ids=adapter_ids,
                demo_mode=True,
                actor="worker",
            )
            logger.info(
                "worker_cycle_complete",
                extra={
                    "adapters_run": report.adapters_run,
                    "skipped_open_circuit": report.adapters_skipped_circuit_open,
                    "datapoints_created": report.datapoints_created,
                    "datapoints_quarantined": report.datapoints_quarantined,
                    "datapoints_deduplicated": report.datapoints_deduplicated,
                    "errors": report.errors,
                },
            )

    scheduler = AsyncIOScheduler()
    scheduler.add_job(
        _scheduled_job,
        "interval",
        seconds=max(1, interval_seconds),
        max_instances=1,
        coalesce=True,
    )
    scheduler.start()
    logger.info("worker_started", extra={"interval_seconds": interval_seconds})

    try:
        # Run first cycle immediately on startup
        await _scheduled_job()
        await stop_event.wait()
    finally:
        scheduler.shutdown(wait=False)
        dispose_engines()
        logger.info("worker_stopped")


def main(argv: list[str] | None = None) -> int:
    brand = get_brand()
    settings = get_settings()
    parser = argparse.ArgumentParser(description=f"{brand.product_name} ingestion worker")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Run one scheduled ingestion cycle and exit",
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=settings.INGEST_INTERVAL_SECONDS,
        help="Polling interval in seconds",
    )
    parser.add_argument(
        "--adapter",
        action="append",
        dest="adapters",
        help="Specific adapter id(s) to run",
    )
    args = parser.parse_args(argv)

    asyncio.run(
        run_worker_scheduler(
            interval_seconds=args.interval,
            adapter_ids=args.adapters,
            run_once=args.once,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
