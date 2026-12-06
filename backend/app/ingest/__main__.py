from __future__ import annotations

import argparse
import asyncio
import logging

from sqlmodel import Session

from app.brand import get_brand
from app.config import get_settings
from app.db import get_engine, init_db
from app.ingest.runner import run_ingest_once, run_ingest_watch

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")


def main() -> None:
    brand = get_brand()
    parser = argparse.ArgumentParser(description=f"{brand.product_name} ingestion runner")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--once", action="store_true", help="Run all adapters once and exit")
    mode.add_argument("--watch", action="store_true", help="Run adapters on a repeating interval")
    parser.add_argument("--interval", type=int, default=get_settings().INGEST_INTERVAL_SECONDS)
    parser.add_argument(
        "--adapter", action="append", dest="adapters", help="Specific adapter id(s)"
    )
    args = parser.parse_args()

    init_db()
    engine = get_engine()

    if args.once:
        with Session(engine) as session:
            report = asyncio.run(run_ingest_once(session, adapter_ids=args.adapters))
            print(
                f"Ingest complete: adapters={report.adapters_run} "
                f"docs={report.documents_fetched} parsed={report.results_parsed} "
                f"datapoints={report.datapoints_created} unmapped={report.unmapped_logged} "
                f"errors={report.errors}"
            )
    else:
        asyncio.run(
            run_ingest_watch(
                engine,
                interval_seconds=args.interval,
                adapter_ids=args.adapters,
            )
        )


if __name__ == "__main__":
    main()
