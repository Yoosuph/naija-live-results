#!/usr/bin/env python3
"""Run a headless Locust load test against the FastAPI server with Postgres + Redis."""

from __future__ import annotations

import argparse
import csv
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
LOAD_DIR = REPO_ROOT / "load"


def _find_backend_python() -> str:
    venv_py = BACKEND_DIR / ".venv" / "bin" / "python"
    if venv_py.is_file():
        return str(venv_py)
    return sys.executable


def _find_locust() -> str:
    venv_locust = LOAD_DIR / ".venv" / "bin" / "locust"
    if venv_locust.is_file():
        return str(venv_locust)
    found = shutil.which("locust")
    if found:
        return found
    raise FileNotFoundError(
        "locust executable not found. Install load/requirements.txt first."
    )


def _wait_ready(url: str, timeout_s: float = 30.0) -> None:
    deadline = time.monotonic() + timeout_s
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2.0) as resp:
                if resp.status == 200:
                    return
        except Exception as exc:
            last_err = exc
        time.sleep(0.3)
    raise RuntimeError(f"Server did not become ready at {url}: {last_err}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Locust load test against API")
    parser.add_argument("--users", type=int, default=50)
    parser.add_argument("--spawn-rate", type=int, default=10)
    parser.add_argument("--duration", default="60s")
    parser.add_argument("--port", type=int, default=8200)
    parser.add_argument("--workers", type=int, default=2, help="Uvicorn workers")
    parser.add_argument(
        "--skip-seed",
        action="store_true",
        help="Skip alembic upgrade and demo lite seed if DB is already populated",
    )
    parser.add_argument(
        "--csv-prefix",
        default=str(LOAD_DIR / "last_run"),
        help="Prefix for Locust CSV output (excluded or cleaned after reading)",
    )
    args = parser.parse_args()

    db_url = os.environ.get("DATABASE_URL", "").strip()
    redis_url = os.environ.get("REDIS_URL", "").strip()
    if not db_url:
        raise RuntimeError("DATABASE_URL must be set (e.g. postgresql://...)")

    backend_py = _find_backend_python()
    locust_bin = _find_locust()

    api_env = {
        **os.environ,
        "APP_ENV": "test",
        "DATABASE_URL": db_url,
        "REDIS_URL": redis_url,
        "RATE_LIMIT_ENABLED": "false",
        "INGEST_ENABLED": "0",
        "LOG_LEVEL": "WARNING",
    }

    if not args.skip_seed:
        print("Running Alembic migrations and lite seed on target database...")
        subprocess.run([backend_py, "-m", "alembic", "upgrade", "head"], cwd=BACKEND_DIR, env=api_env, check=True)
        seed_code = (
            "from sqlmodel import Session; "
            "from app.db import get_engine; "
            "from app.seed import seed_database; "
            "s = Session(get_engine()); "
            "print(seed_database(s, profile='lite', reset=True)); "
            "s.close()"
        )
        subprocess.run([backend_py, "-c", seed_code], cwd=BACKEND_DIR, env=api_env, check=True)

    host_url = f"http://127.0.0.1:{args.port}"
    server_cmd = [
        backend_py,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(args.port),
        "--workers",
        str(args.workers),
        "--no-access-log",
    ]
    print(f"Starting API at {host_url} with {args.workers} workers...")
    server_proc = subprocess.Popen(
        server_cmd,
        cwd=BACKEND_DIR,
        env=api_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        _wait_ready(f"{host_url}/readyz", timeout_s=30.0)
        print("API /readyz OK. Starting Locust...")

        locust_cmd = [
            locust_bin,
            "-f",
            str(LOAD_DIR / "locustfile.py"),
            "--headless",
            "-H",
            host_url,
            "-u",
            str(args.users),
            "-r",
            str(args.spawn_rate),
            "-t",
            args.duration,
            "--csv",
            args.csv_prefix,
            "--only-summary",
        ]
        res = subprocess.run(locust_cmd, cwd=REPO_ROOT, check=False)

        stats_csv = Path(f"{args.csv_prefix}_stats.csv")
        if stats_csv.is_file():
            print("\n=== Parsed Locust Summary ===")
            with stats_csv.open("r", encoding="utf-8") as fh:
                for row in csv.DictReader(fh):
                    print(
                        f"{row['Name']:42s} | reqs={row['Request Count']:>6s} "
                        f"fail={row['Failure Count']:>3s} "
                        f"rps={row['Requests/s']:>7s} "
                        f"p50={row['50%']:>5s}ms p95={row['95%']:>5s}ms p99={row['99%']:>5s}ms"
                    )
        return res.returncode
    finally:
        server_proc.send_signal(signal.SIGTERM)
        try:
            server_proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server_proc.kill()
            server_proc.wait()


if __name__ == "__main__":
    raise SystemExit(main())
