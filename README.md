# <!-- brand:name -->Naija Live<!-- /brand:name -->

> **<!-- brand:tagline -->Nigeria election results, live<!-- /brand:tagline -->** (`<!-- brand:domain -->naijalive.example<!-- /brand:domain -->` — placeholder domain)

A Nigerian live election results platform modelled on major real-time election dashboards, built with a **Python 3.13 / FastAPI** backend and a **Next.js 15 App Router / TypeScript / Tailwind CSS v4 / d3-geo** frontend.

> **Demo Disclaimer:** All seeded data on this platform is **simulated demonstration data** (`Demo data – not real election results`). In real Nigerian elections, only the **Independent National Electoral Commission (INEC)** is legally empowered to collate and declare official election results.

---

## Situation room (Jigawa)

This repository is the **PDP Jigawa situation room**, built on the platform described below. PDP party agents at every polling unit in Jigawa State (27 LGAs, 287 wards, 4,522 polling units) report from a phone app; ward supervisors and LGA coordinators report collation and can enter reports for their team. Every figure is labelled **"PDP agent reports — unofficial"** (rehearsal data: **"REHEARSAL — simulated data"**). Only INEC declares official results. The whole site is private: `noindex` on every page and API response, and `robots.txt` disallows everything.

Plan 1 (this branch) covers field reporting: the agent app, the reporting API, evidence storage and the admin pages. The candidate's dashboard, IReV comparison, rehearsal simulator, evidence packs and AWS hardening follow in later plans (see `docs/superpowers/`).

### 1. Prepare the database

```bash
cd backend
.venv/bin/alembic upgrade head
.venv/bin/python -m app.bootstrap            # loads Jigawa LGAs, wards, polling units and constituencies
.venv/bin/python -m app.admin create-user --username coordinator --role admin
.venv/bin/python -m app.admin create-user --username deskofficer --role desk   # can reset PINs and release phones
```

Demo data is off by default (`SEED_DEMO_IF_EMPTY=0`); bootstrap warns if demo elections are present.

### 2. Set up the election day — `/admin/election-days`

1. **Create a day** (slug such as `gov-2027`, name, date).
2. **Add races**: office, candidates as party code + name (PDP first is not required; the app always shows PDP first). Senate, House of Reps and State Assembly races need the constituency slug (for example `jigawa-north-east`).
3. **Start rehearsal** for training: reports are tagged rehearsal and shown as "REHEARSAL — simulated data".
4. **Wipe rehearsal data** (type the day's slug to confirm), then **Go live**. Going live is refused while rehearsal reports exist. Only one day can be open at a time.
5. **Close day** when collation ends; agents can no longer send.

### 3. Import agents — `/admin/agents`

Paste or choose a CSV with exactly this header:

```csv
full_name,phone,role,assignment_code,is_reserve
Aisha Bello,08030000001,pu,17/06/01/003,no
Musa Garba,08030000002,ward,17/06/01,no
Hauwa Idris,08030000003,lga,17/06,no
```

`role` is `pu` (polling unit `17/LL/WW/PPP`), `ward` (`17/LL/WW`) or `lga` (`17/LL`); `is_reserve` is yes/no. Large files are sent in batches of 500 rows; errors are listed by line number. **Each agent's 6-digit PIN is shown once** — download the PIN sheet immediately and hand PINs out privately. The roster can reset a PIN, release a phone (so the agent can sign in on another phone) and deactivate an agent.

### 4. Install the agent app (Android)

1. On the agent's phone, open **Chrome** at `https://<your-domain>/agent`.
2. Sign in **once while online** with phone number and PIN. The account is then bound to that phone.
3. Chrome menu (⋮) → **Add to Home screen** / **Install app**. It opens as "PDP Agent".

### Offline behaviour

- After the first online sign-in, the whole app — every form, including ones never opened — works without network.
- Every report and file is saved on the phone first. The bar at the top shows **"3 waiting to send"**; the phone retries every 30 s, immediately when signal returns, and when the agent taps **Send now**. Re-sending is always safe (each item has its own ID).
- Photos are sent as a small preview first, then the untouched original; the server records each file's SHA-256 on arrival and never overwrites it. The EC8A/EC8B/EC8C sheet photo is required for result and collation reports.
- Accepted files: photos JPEG/PNG/WebP, video MP4/WebM, voice notes WebM/MP4/MP3, up to 15 MB each.
- Figures that do not add up (over-voting, party votes ≠ total valid, …) are flagged for the agent to re-check but are **never blocked**: the sheet is sent as written.
- Signing out keeps unsent reports on the phone but clears the profile and the team list.

### Evidence storage

Files are written once: in development under `EVIDENCE_DIR` (default `backend/data/evidence/`, git-ignored); in production in a **private Vercel Blob store** (`EVIDENCE_STORE=vercel-blob`). Either way the server records each file's SHA-256 on arrival.

### Hosting

Production runs on **Vercel**: the API and the website are two Vercel projects from this repo, with Neon Postgres, a private Blob store and (recommended) Upstash Redis. Step by step: [docs/deploy-vercel.md](docs/deploy-vercel.md).

---

## Screenshots

_Add screenshots after running locally:_

- National Dashboard (`/` — 37-unit choropleth, candidate cards, Constitution s.134(2) 25% rule tracker)
- State Drill-down (`/[election]/[office]/state/[stateSlug]` — LGA choropleth & sortable table)
- LGA & Ward Expansion (`/.../lga/[lgaSlug]` — expandable ward → polling unit Form EC8A tallies)
- Admin Analytics & Data Health (`/admin` — privacy-friendly visit metrics, traffic sources, DB-IP geolocation, API & ingestion health; `/admin/data-health` — anomaly quarantine, auto-resolved conflicts, source circuit breakers, override/retract controls & audit log)

---

## Architecture

```text
+-------------------------------------------------------------------+
|  Next.js 15 Frontend (frontend/, port 3000)                       |
|  - App Router (/, /[election]/[office], state, lga, /admin, /admin/data-health)|
|  - d3-geo SVG Choropleths (/geo/nigeria-states.geojson & states/) |
|  - Live SSE Client (/api/stream) with 30s polling fallback        |
|  - Client fuzzy search over 37 states + 774 LGAs                  |
+----------------------------------+--------------------------------+
                                   | HTTP JSON + Server-Sent Events
                                   v
+-------------------------------------------------------------------+
|  FastAPI Backend (backend/, port 8000)                            |
|  - Public REST API: /api/elections, /api/races, /api/results,     |
|    /api/results/polling-units, /api/stream (SSE + Last-Event-ID)  |
|  - Auth & RBAC: /api/auth/login (JWT HS256, Argon2, lockout)      |
|  - Admin API: /api/admin/analytics/*, /api/admin/review, quarantine,   |
|    override, retract, verify/reject/release, sources, audit-logs    |
|    /api/admin/sources, /api/admin/audit-logs, /api/admin/users    |
|  - Caching & Edge: Redis/in-memory TTL + stampede lock + ETag/304 |
|  - Security: headers (CSP/HSTS), rate limiting, body size limits  |
|  - Observability: /healthz, /readyz, /metrics, JSON logs, X-Req-ID|
|  - SQLModel + Alembic (SQLite dev default, Postgres psycopg 3)    |
+----------------------------------+--------------------------------+
                                   ^
                                   | Redis pub/sub + DB
+----------------------------------+--------------------------------+
|  Separate Ingestion Worker (`python -m app.worker`)               |
|  - APScheduler loop running SourceAdapters with per-source        |
|    timeouts, exponential backoff + jitter, & circuit breakers     |
|  - Strict Pydantic validation, anomaly checks -> Quarantine       |
|  - Idempotent upserts (source+unit+candidate+race+content_hash)   |
+-------------------------------------------------------------------+
```

---

## Getting Started

### Prerequisites

- **Python 3.13** (`backend/.venv`)
- **Node.js 22+** and **npm**
- Optional for production/multi-worker: **PostgreSQL 17** (`psycopg` 3) and **Redis**

### Quick Start via Makefile

```bash
# 1. Install backend & frontend dependencies and run migrations
make setup

# 2. Seed demo 2027 races, 2023 baseline, 37 states, 774 LGAs, wards & PUs
make seed

# 3. Start FastAPI (:8000) and Next.js (:3000) together
make dev
```

### Manual Backend Setup

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
cp .env.example .env
.venv/bin/alembic upgrade head
.venv/bin/python -m app.seed
.venv/bin/uvicorn app.main:app --reload --port 8000
```

API docs are available at `http://localhost:8000/docs`.

### Admin Authentication & Creating Users

Admin endpoints require a short-lived HS256 JWT issued by `POST /api/auth/login` (roles: `viewer`, `reviewer`, `admin`).

- Create an admin/reviewer/viewer account using the CLI:

```bash
cd backend
.venv/bin/python -m app.admin create-user --username editor --role reviewer
```

- When `APP_ENV=development`, `python -m app.seed` automatically provisions a local development `admin` user (configured via `DEV_ADMIN_USERNAME` / `DEV_ADMIN_PASSWORD`, default `admin` / `dev-password-change-me`) and never prints credentials to logs. In `APP_ENV=production`, no default user is seeded and the API refuses to start unless `SECRET_KEY` is set to a strong secret (>= 32 characters).

### Separate Ingestion Worker

Run the standalone ingestion scheduler in its own process:

```bash
cd backend
# Continuous scheduled polling (default interval from INGEST_INTERVAL_SECONDS)
.venv/bin/python -m app.worker

# Single cycle and exit
.venv/bin/python -m app.worker --once
```

Legacy one-shot CLI (`python -m app.ingest --once|--watch`) also remains available.

### Manual Frontend Setup

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

---

## Adding a Python Ingestion Adapter

All ingestion sources implement `SourceAdapter` in `backend/app/ingest/base.py`:

1. Create a new module in `backend/app/ingest/adapters/my_source.py`:

```python
from app.ingest.base import FetchContext, NormalisedResult, RawDocument, SourceAdapter


class MySourceAdapter(SourceAdapter):
    id = "my-source"
    name = "My Election Source"
    kind = "partner"  # "official" | "media" | "partner" | "llm"
    base_url = "https://example.org"

    async def fetch(self, ctx: FetchContext) -> list[RawDocument]:
        # Use ctx.fetcher (PoliteFetcher) for robots.txt-compliant HTTP requests
        return []

    async def parse(self, doc: RawDocument) -> list[NormalisedResult]:
        # Return NormalisedResult records with state/lga/ward/pu and party_votes
        return []
```

2. Register the adapter in `backend/app/ingest/registry.py` inside `build_default_registry()`:

```python
from app.ingest.adapters.my_source import MySourceAdapter
...
registry.register(MySourceAdapter())
```

3. Run `python -m app.worker --once` to verify normalisation, anomaly quarantine, idempotent upserts, and circuit-breaker tracking. Unknown state/LGA strings are logged to `UnmappedUnit`; anomalous tallies (e.g. overvoting, votes > accredited, accredited > registered, sum mismatches, sudden negative drops, percentages > 100.5%, or unknown hierarchy units) are placed in `quarantined` status for editorial review and never displayed publicly.

---

## `robots.txt`, Terms of Service & Legal Notice

- **Polite Crawling:** `backend/app/ingest/fetcher.py` checks `robots.txt` before fetching remote URLs, sends an explicit `User-Agent`, enforces per-host rate limiting, and caches responses via `ETag` / `If-None-Match`. Always verify a target site's Terms of Service before enabling live scraping outside demo mode.
- **Official Declaration:** Under Nigerian electoral law, **only INEC declares official election results** (Form EC8A–EC8E and the [INEC Result Viewing Portal (IReV)](https://www.inecelectionresults.ng)).
- **Auto-Publish & Unofficial Labelling:** Results from monitored sources publish automatically after automatic anomaly checks (`AUTO_PUBLISH=true`), labelled **Unofficial** with their source name, link, and fetch time until INEC declares. Bad data is quarantined automatically, and source conflicts are resolved automatically by a fixed deterministic rule (`CONFLICT_RULE=official,confidence,recent`) and logged to `AuditLog`. Authorised admins retain optional Verify, Override, Retract, and Quarantine release/reject controls under `/admin/data-health`.

---

## Data Licences & Party Colours

- **Administrative Boundaries (States & LGAs):** State (ADM1, 37 units) and LGA (ADM2, 774 units) GeoJSON files in `frontend/public/geo/` are sourced from **geoBoundaries gbOpen NGA** (derived from **GRID3**), licensed under **Creative Commons Attribution 4.0 (CC BY 4.0)**.
- **Ward Boundaries:** Per-LGA ward polygons in `frontend/public/geo/wards/` are derived from **GRID3 NGA Operational Wards v4.0** (CIESIN, Columbia University, 2026), matched to INEC registration areas across four passes (allowing one ward to own multiple polygons), and licensed under **Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)**.
- **Polling Units & Ward Registry:** Official INEC ward and polling unit names and codes (`backend/app/data/inec-wards.json`, `frontend/public/geo/pus/`) are sourced from the INEC register via [`nigeria-inec-geo`](https://github.com/saidiadegoke/nigeria-inec-geo) (public INEC administrative data; scripts MIT).
- **Polling Unit Coordinates & Precision Tiers:** All 176,846 INEC polling units have a position tagged with a precision tier (`verified`, `corrected`, `place`, `ward`, or `lga`) and documented in `frontend/public/geo/pus/coverage.json`:
  - **INEC PU locator** via [`mykeels/inec-polling-units`](https://github.com/mykeels/inec-polling-units) (**MIT**) — `verified` and `corrected` coordinates checked against LGA boundaries.
  - **Nigeria education facilities** (GRID3 / NMIS via HDX, **CC BY 4.0**) — `place` estimates (`src: "school"`).
  - **GRID3 NGA Health Facilities v3.0** (**CC BY 4.0**) — `place` estimates (`src: "health"`).
  - **OpenStreetMap contributors** (**ODbL 1.0**, `"© OpenStreetMap contributors"`) — `place` estimates (`src: "osm"`).
- **Senate & House of Reps Constituencies:** The real senatorial district (109) and federal constituency (360) of every one of the 176,846 polling units comes from [`Emeka-Onwuepe/Polling_Units_in_Nigeria`](https://github.com/Emeka-Onwuepe/Polling_Units_in_Nigeria) (scraped from INEC IReV, commit `4e1b9d7`). **No licence stated; used with Yusuf's approval, pending confirmation.** Built into `backend/app/data/delimitation-federal.csv` (import report in `delimitation-federal-report.json`) by `scripts/delimitation/build_federal_delimitation.py`; the 5 LGAs split between federal constituencies (Lagos Island, Mushin, Surulere, Oshodi/Isolo, Port Harcourt) are drawn from ward polygons in `frontend/public/geo/districts/` by `scripts/delimitation/build_district_geo.py`. State Assembly constituencies remain demo groupings.
- **IP Geolocation:** IP geolocation by [DB-IP](https://db-ip.com), licensed under **CC BY 4.0** (`backend/app/data/geoip/dbip-country-lite.mmdb.gz` and `dbip-city-lite-ng.csv.gz`).
- **Party Colours:** Party colours defined in `backend/app/parties.py` (exposed at `GET /api/parties`) are development placeholders chosen to remain colour-blind friendly and visually distinct from brand primary red (`#E0221E`). Confirm official party colour guidelines prior to production release.

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_ENV` | `development` | `development` or `production` (enforces strong `SECRET_KEY` and HSTS in production) |
| `LOG_LEVEL` | `INFO` | Structured JSON log level |
| `DATABASE_URL` | `sqlite:///./data/results.db` | SQLAlchemy DB URL (`sqlite:///...` or `postgresql://...` / `postgresql+psycopg://...`) |
| `DB_POOL_SIZE` | `10` | SQLAlchemy connection pool size (non-SQLite) |
| `DB_MAX_OVERFLOW` | `20` | SQLAlchemy max overflow connections (non-SQLite) |
| `DB_POOL_PRE_PING` | `true` | Enable `pool_pre_ping` liveness check on pooled connections |
| `DB_POOL_RECYCLE` | `1800` | Seconds before recycling pooled DB connections |
| `REDIS_URL` | _(unset)_ | Optional Redis URL (`redis://127.0.0.1:6379/0`) for cache, rate limits, and SSE pub/sub |
| `SECRET_KEY` | _(dev placeholder)_ | JWT HS256 signing secret (required >=32 chars in production) |
| `JWT_EXPIRE_MINUTES` | `30` | Access token lifetime in minutes |
| `LOGIN_MAX_FAILED_ATTEMPTS` | `5` | Consecutive failed logins before temporary account lockout |
| `LOGIN_LOCKOUT_SECONDS` | `300` | Account lockout duration in seconds |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed frontend origins |
| `RATE_LIMIT_ENABLED` | `true` | Enable token-bucket rate limiting on API endpoints |
| `RATE_LIMIT_PUBLIC_PER_MINUTE` | `120` | Per-IP requests/minute limit for public endpoints |
| `RATE_LIMIT_LOGIN_PER_MINUTE` | `10` | Per-IP login attempts/minute limit on `/api/auth/login` |
| `MAX_REQUEST_BODY_BYTES` | `1048576` | Maximum request payload size in bytes (`413` when exceeded) |
| `CACHE_TTL_SECONDS` | `8` | Fresh cache TTL for public result endpoints |
| `CACHE_STALE_TTL_SECONDS` | `30` | Stale-while-revalidate window for stampede protection |
| `INGEST_ENABLED` | `0` | Set to `1` to also run ingestion loop inside FastAPI lifespan |
| `INGEST_INTERVAL_SECONDS` | `30` | Polling interval for ingestion scheduler |
| `INGEST_SOURCE_TIMEOUT_SECONDS` | `10.0` | Per-source fetch/parse timeout in seconds |
| `INGEST_MAX_RETRIES` | `3` | Retry attempts per source on transient failures |
| `INGEST_BACKOFF_BASE_SECONDS` | `0.5` | Base delay for exponential backoff with jitter |
| `INGEST_BACKOFF_MAX_SECONDS` | `10.0` | Maximum backoff delay between retries |
| `CIRCUIT_FAILURE_THRESHOLD` | `3` | Consecutive failures before opening source circuit breaker |
| `CIRCUIT_RECOVERY_TIMEOUT_SECONDS` | `60.0` | Cooldown before open circuit transitions to half-open probe |
| `AUTO_PUBLISH` | `true` | Auto-publish ingested results that pass anomaly checks and auto-resolve conflicts |
| `CONFLICT_RULE` | `official,confidence,recent` | Deterministic conflict resolution order (`official`, `confidence`, `recent`, then lowest datapoint id) |
| `ANALYTICS_RESPECT_DNT` | `true` | Skip analytics collection when `DoNotTrack=1` or `GlobalPrivacyControl=true` |
| `ANALYTICS_RAW_RETENTION_DAYS` | `30` | Days to retain raw `analytics_event` rows before pruning (daily rollups kept indefinitely) |
| `TRUSTED_PROXY_HOPS` | `2` | Hops from the right in `X-Forwarded-For` when `CF-Connecting-IP` / `True-Client-IP` are absent |
| `ANALYTICS_INTERNAL_HOSTS` | `results-web-um9l.onrender.com` | Comma-separated internal frontend hosts treated as direct traffic instead of external referrers |
| `LLM_API_KEY` | _(unset)_ | Optional API key for `llm-extraction` adapter (deterministic mock when unset) |
| `LLM_BASE_URL` | _(unset)_ | Optional OpenAI-compatible base URL for `llm-extraction` |
| `LLM_MODEL` | _(unset)_ | Optional model identifier for `llm-extraction` |
| `SEED_DEMO_IF_EMPTY` | `0` | Seed the old demo dataset into an empty database (keep `0` for the situation room) |
| `AGENT_TOKEN_HOURS` | `168` | Agent app sign-in lifetime in hours |
| `AGENT_MAX_FAILED_PINS` | `5` | Wrong PINs before an agent is locked out |
| `AGENT_LOCKOUT_BASE_SECONDS` | `900` | First lockout length; doubles on each further lockout |
| `AGENT_LOCKOUT_MAX_SECONDS` | `14400` | Longest lockout |
| `RATE_LIMIT_AGENT_LOGIN_PER_MINUTE` | `300` | Agent sign-ins per minute per IP (high: many agents share carrier IPs) |
| `RATE_LIMIT_AGENT_PER_MINUTE` | `60` | Agent API requests per minute per signed-in agent |
| `EVIDENCE_STORE` | `local` | `local` (files under `EVIDENCE_DIR`) or `vercel-blob` (private Vercel Blob store, required on Vercel) |
| `EVIDENCE_DIR` | `backend/data/evidence` | Where uploaded evidence files are written (write-once) |
| `BLOB_READ_WRITE_TOKEN` | _(unset)_ | Vercel Blob credentials when not connected through the Vercel project (e.g. running locally against the real store) |
| `MIGRATE_ON_BUILD` | `1` | On a Vercel production deploy, run migrations and the Jigawa seed during the build (`0` to skip) |
| `EVIDENCE_MAX_BYTES` | `15728640` | Largest evidence file accepted (15 MB) |
| `TURNOUT_FLAG_THRESHOLD` | `0.9` | Turnout (accredited ÷ registered) above which a result sheet is flagged |
| `CHECKIN_FAR_METRES` | `1000` | Check-in distance from a verified polling-unit location that raises a flag |

### Frontend (`frontend/.env.local`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Base URL of the FastAPI backend |
| `NEXT_PUBLIC_EVIDENCE_MAX_BYTES` | `15728640` | Largest file the agent app will queue; keep equal to the backend's `EVIDENCE_MAX_BYTES` |

---

## Backups & Point-in-Time Recovery (Production Postgres)

For production deployments backed by PostgreSQL:

- **Scheduled `pg_dump` snapshots:** Run compressed logical backups via cron or a systemd timer every 6 hours (and hourly during active election collation windows), retaining daily archives off-host:
  ```bash
  pg_dump --format=custom --no-owner --file="backup_$(date -u +%Y%m%dT%H%M%SZ).dump" "$DATABASE_URL"
  ```
- **Point-in-Time Recovery (PITR):** Enable PostgreSQL `archive_mode = on` with continuous WAL archiving (`archive_command` shipping segments to encrypted object storage such as S3/GCS or `pgBackRest`), paired with weekly base backups (`pg_basebackup`), so the database can be restored to any second prior to accidental corruption or operator error. Test restore procedures before election day.

---

## How to rename the product

All product branding—name, short wordmark, tagline, domain, contact email, accent colour (`<!-- brand:accentColour -->#E0221E<!-- /brand:accentColour -->`), Open Graph metadata, and footer attribution—lives in a **single source of truth**: [`brand.config.json`](brand.config.json) (validated against [`brand.schema.json`](brand.schema.json) in both Python and TypeScript).

1. Edit [`brand.config.json`](brand.config.json) (and replace the placeholder `domain` / `contactEmail` when deploying).
   Then copy it (and `brand.schema.json`, if changed) into `backend/` — Vercel bundles the API from
   `backend/` alone, and `tests/test_vercel_deploy.py` fails if the copies differ:
   `cp brand.config.json brand.schema.json backend/`
2. Sync marked documentation blocks in `README.md` (and any `docs/*.md`):

   ```bash
   python3 scripts/sync-brand.py
   ```

3. Run the brand guard to verify no hardcoded product name or slug leaked into source files:

   ```bash
   ./scripts/check-brand.sh
   ```

4. Rebuild and test both stacks:

   ```bash
   make lint && make test
   cd frontend && npm run build
   ```

> **Note on Docker / OCI labels:** Both `backend/Dockerfile` and `frontend/Dockerfile` read `brand.config.json` and `brand.schema.json` from the repository root build context rather than hardcoding image titles.

---

## Run with Docker

The root [`docker-compose.yml`](docker-compose.yml) runs the full five-service stack (`postgres:17`, `redis:7`, `api`, `worker`, and `web`):

```bash
cp .env.example .env
# Edit .env before production use (set strong SECRET_KEY and ADMIN_BOOTSTRAP_PASSWORD)
docker compose up --build
```

- `api` (`backend/Dockerfile`, `python:3.13-slim`, non-root user) runs Alembic migrations, seeds demo data if empty (`SEED_PROFILE=lite`), ensures the bootstrap admin user, serves FastAPI on port `8000`, and exposes `/healthz`.
- `worker` runs `python -m app.worker` against Postgres + Redis using the same backend image (`INGEST_ENABLED=0` on `api` so ingestion runs in its dedicated container).
- `web` (`frontend/Dockerfile`, `node:22-alpine` multi-stage Next.js standalone build, non-root user) serves the Next.js app on port `3000`.
- Validate Compose syntax and Dockerfile invariants without Docker installed via `backend/.venv/bin/pytest tests/test_containers.py -v`.

---

## E2E

End-to-end tests live in [`frontend/e2e/`](frontend/e2e/) using `@playwright/test` and [`frontend/playwright.config.ts`](frontend/playwright.config.ts).

```bash
cd frontend
# In a fresh environment / CI, install Chromium once:
# npx playwright install chromium --with-deps

npm run e2e
```

Playwright automatically boots an isolated FastAPI server (`APP_ENV=test`, SQLite, `SEED_PROFILE=lite`, ephemeral test admin credentials via env vars) and the production Next.js server, covering:

- National 37-unit map → Kano 44-LGA map → Bebeji ward map → matched ward polling unit table drill-down
- Anchored hover tooltip placement beside hovered states
- Mobile `390px` touch tap flow and layout overflow checks
- Auto-published `Unofficial` fixture visibility without manual approval, the `/admin` dashboard rendering (the situation room has no public pageview tracker), and `/admin/data-health` override updating the public ward page
- Race selector office switching, footer credit link (`Crafted and Designed by InnovaTech`), `/elections` index, and constituency pages
- Agent app offline flow: sign in at `/agent`, go offline, open the incident form for the first time, submit, reload offline, come back online and see the report synced (`agent-offline.spec.ts`; the e2e setup seeds Jigawa, a live governorship day and one agent whose PIN is generated per run as `E2E_AGENT_PIN`)

---

## Load testing

Public read endpoints and `/api/stream` SSE connections can be benchmarked with [Locust](load/locustfile.py) and [`load/run_load.py`](load/run_load.py):

```bash
python3 -m venv load/.venv
load/.venv/bin/pip install -r load/requirements.txt

DATABASE_URL="postgresql://nlr@127.0.0.1:5433/elections" \
REDIS_URL="redis://127.0.0.1:6380/0" \
  python3 load/run_load.py --duration 60s --users 50 --spawn-rate 10
```

See [`load/RESULTS.md`](load/RESULTS.md) for the recorded 60-second / 50-user benchmark results against PostgreSQL 17 and Redis, and the hot-spot optimizations applied.

---

## CI

[`ci/github-actions-ci.yml`](ci/github-actions-ci.yml) is the CI workflow. It is staged outside `.github/workflows/` because the current GitHub token lacks the `workflow` scope; move it to `.github/workflows/ci.yml` to enable it. It runs on every `push` and `pull_request` with no secrets required:

- **`brand`**: executes `scripts/check-brand.sh` to enforce `brand.config.json` single-source branding
- **`backend`**: Python 3.13, pip cache, `ruff check .`, and `pytest` on SQLite
- **`backend-postgres-redis`**: PostgreSQL 17 + Redis 7 services, `alembic upgrade head`, and `pytest --postgres`
- **`frontend`**: Node 22, `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`
- **`e2e`**: installs Playwright Chromium and runs `npm run e2e` (uploading `playwright-report/` and `test-results/` on failure)

---

## Verification Commands

```bash
make lint   # Ruff (backend) + ESLint & tsc --noEmit (frontend)
make test   # Pytest (SQLite default) + Vitest (frontend)
cd frontend && npm run build && npm run e2e

# Run backend tests against PostgreSQL & Redis:
cd backend
TEST_DATABASE_URL="postgresql://nlr@127.0.0.1:5433/elections" \
TEST_REDIS_URL="redis://127.0.0.1:6380/0" \
  .venv/bin/pytest --postgres -v
```
