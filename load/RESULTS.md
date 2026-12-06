# Load Test Results

- **Date:** 2026-12-06 (15:15–15:16 WAT)
- **Target:** FastAPI backend (`uvicorn app.main:app --workers 2`), `SEED_PROFILE=lite` (37 states, 774 LGAs, 8,809 wards, 17,508 polling units, 1,466 constituencies, 1,598 races, 39,959 result rows)
- **Backing services:** PostgreSQL 17.12 (`127.0.0.1:5433`, psycopg 3) + Redis 8.0.2 (`127.0.0.1:6380/0`)
- **Machine:** Linux x86_64, 8 vCPUs, 15 GiB RAM (12 GiB available), Python 3.13.5, Locust 2.48.0
- **Workload:** 50 concurrent `PublicReaderUser` virtual users, spawn rate 10 users/s, 60s duration, `wait_time = between(0.1, 0.4)`, `RATE_LIMIT_ENABLED=false` (to measure server & cache throughput from a single generator IP without triggering per-IP 429 limits)

## Hot Spots Identified & Fixed

Before the 60s run, a 15s baseline profile (50 users, 3,894 requests, p50 4 ms / p95 12 ms / p99 47 ms) highlighted four unnecessary bottlenecks:

1. **Pre-cache database round-trips on cached endpoints** (`backend/app/main.py`): `/api/results`, `/api/results/polling-units`, `/api/constituency-results`, `/api/chamber`, and `/api/states/{state_slug}/history` executed `resolve_race` or `State`/`Race` queries *before* checking `result_cache`. Moving those lookups inside the cache `loader` reduced cache-hit DB round-trips to zero.
2. **Disk/JSON/SHA-256 re-computation on static endpoints** (`backend/app/main.py`): `/api/geo/admin-units`, `/api/parties`, and `/api/brand` re-read/re-dumped JSON and re-hashed ETags on every call. Pre-serializing and caching `(bytes, etag)` via `functools.lru_cache` cut `/api/geo/admin-units` p50 from 3 ms to 1 ms.
3. **Full ORM scan in `_collect_sources`** (`backend/app/results/service.py`): On cache misses, `_collect_sources` loaded all matching `DataPoint` rows into Python to count statuses. Replaced with a SQL `GROUP BY` aggregate query (`COUNT` + `MAX(fetched_at)`).
4. **Composite query indexes** (`backend/app/models.py`, Alembic revision `ceed4a4785e4`): Added `ix_race_election_office_state`, `ix_race_election_office_state_dist` on `race`, and `ix_ward_state_lga_slug` on `ward`. Cold-miss `/api/chamber?office=senate&state=kano` p50 dropped from 32 ms to 13 ms (p95 120 ms → 67 ms).

## 60-Second Run Results (50 Concurrent Users)

- **Total requests:** 16,326
- **Total failures:** 0 (0.00%)
- **Aggregate throughput:** 272.83 req/s
- **Aggregate latency:** p50 = **3 ms**, p95 = **6 ms**, p99 = **17 ms**, max = 108 ms

| Endpoint | Requests | Failures | RPS | p50 (ms) | p95 (ms) | p99 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `GET /api/results?level=national` | 3,020 | 0 | 50.47 | 3 | 6 | 15 |
| `GET /api/results?level=state` | 1,723 | 0 | 28.79 | 3 | 8 | 21 |
| `GET /api/results?level=lga` | 1,172 | 0 | 19.59 | 3 | 6 | 22 |
| `GET /api/results?level=ward` | 1,240 | 0 | 20.72 | 3 | 8 | 18 |
| `GET /api/results/polling-units` | 1,240 | 0 | 20.72 | 2 | 5 | 9 |
| `GET /api/elections` | 1,218 | 0 | 20.35 | 3 | 6 | 16 |
| `GET /api/races` | 1,218 | 0 | 20.35 | 2 | 5 | 9 |
| `GET /api/chamber` | 1,197 | 0 | 20.00 | 3 | 6 | 39 |
| `GET /api/constituency-results` | 1,197 | 0 | 20.00 | 2 | 5 | 9 |
| `GET /api/states/{state}/history` | 614 | 0 | 10.26 | 3 | 13 | 16 |
| `GET /api/geo/admin-units` | 614 | 0 | 10.26 | 1 | 3 | 4 |
| `GET /api/parties` | 614 | 0 | 10.26 | 1 | 3 | 4 |
| `GET /api/stream (SSE connect)` | 1,159 | 0 | 19.37 | 2 | 3 | 5 |
| `GET /api/chamber?office=senate&state=kano (init)` | 50 | 0 | 0.84 | 13 | 67 | 72 |
| `GET /api/results?level=lga (init)` | 50 | 0 | 0.84 | 12 | 31 | 33 |
| **Aggregated** | **16,326** | **0 (0.00%)** | **272.83** | **3** | **6** | **17** |

## How to Reproduce

```bash
python3 -m venv load/.venv
load/.venv/bin/pip install -r load/requirements.txt

DATABASE_URL="postgresql://nlr@127.0.0.1:5433/elections" \
REDIS_URL="redis://127.0.0.1:6380/0" \
  python3 load/run_load.py --duration 60s --users 50 --spawn-rate 10
```
