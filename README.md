# <!-- brand:name -->Naija Live<!-- /brand:name -->

> **<!-- brand:tagline -->Nigeria election results, live<!-- /brand:tagline -->** (`<!-- brand:domain -->naijalive.example<!-- /brand:domain -->` — placeholder domain)

A Nigerian live election results platform modelled on major real-time election dashboards, built with a **Python 3.13 / FastAPI** backend and a **Next.js 15 App Router / TypeScript / Tailwind CSS v4 / d3-geo** frontend.

> **Demo Disclaimer:** All seeded data on this platform is **simulated demonstration data** (`Demo data – not real election results`). In real Nigerian elections, only the **Independent National Electoral Commission (INEC)** is legally empowered to collate and declare official election results.

---

## Screenshots

_Add screenshots after running locally:_

- National Dashboard (`/` — 37-unit choropleth, candidate cards, Constitution s.134(2) 25% rule tracker)
- State Drill-down (`/[election]/[office]/state/[stateSlug]` — LGA choropleth & sortable table)
- LGA & Ward Expansion (`/.../lga/[lgaSlug]` — expandable ward → polling unit Form EC8A tallies)
- Editorial Admin Review (`/admin/review` — side-by-side conflict resolution & audit log)

---

## Architecture

```text
+-------------------------------------------------------------------+
|  Next.js 15 Frontend (frontend/, port 3000)                       |
|  - App Router (/, /[election]/[office], state, lga, /admin/review)|
|  - d3-geo SVG Choropleths (/geo/nigeria-states.geojson & states/) |
|  - Live SSE Client (/api/stream) with 30s polling fallback        |
|  - Client fuzzy search over 37 states + 774 LGAs                  |
+----------------------------------+--------------------------------+
                                   | HTTP JSON + Server-Sent Events
                                   v
+-------------------------------------------------------------------+
|  FastAPI Backend (backend/, port 8000)                            |
|  - REST API: /api/elections, /api/races, /api/results, /api/stream|
|  - Admin API: /api/admin/review, verify, reject (ADMIN_TOKEN)     |
|  - Pure Results Engine: aggregation, margins, 25% rule, conflicts |
|  - SQLModel + Alembic (SQLite default, Postgres-ready)            |
+----------------------------------+--------------------------------+
                                   ^
                                   |
+----------------------------------+--------------------------------+
|  Ingestion Pipeline (backend/app/ingest/)                         |
|  - SourceAdapter ABC + PoliteFetcher (robots.txt, rate limit,ETag)|
|  - Normaliser (37 states / 774 LGAs fuzzy alias matching)         |
|  - Adapters: inec-irev, media-liveblog, partner-json-feed,        |
|              llm-extraction, demo-simulator                       |
+-------------------------------------------------------------------+
```

---

## Getting Started

### Prerequisites

- **Python 3.13** (`backend/.venv`)
- **Node.js 22+** and **npm**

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

Optional ingestion CLI:

```bash
cd backend
.venv/bin/python -m app.ingest --once
.venv/bin/python -m app.ingest --watch
```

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

3. Run `python -m app.ingest --once` to verify normalisation, conflict detection, and database rollups. Unknown state/LGA strings are logged to `UnmappedUnit` for editorial review.

---

## `robots.txt`, Terms of Service & Legal Notice

- **Polite Crawling:** `backend/app/ingest/fetcher.py` checks `robots.txt` before fetching remote URLs, sends an explicit `User-Agent`, enforces per-host rate limiting, and caches responses via `ETag` / `If-None-Match`. Always verify a target site's Terms of Service before enabling live scraping outside demo mode.
- **Official Declaration:** Under Nigerian electoral law, **only INEC declares official election results** (Form EC8A–EC8E and the [INEC Result Viewing Portal (IReV)](https://www.inecelectionresults.ng)).
- **Unofficial Labelling:** All non-INEC datapoints are displayed with an **Unofficial** badge and source link until an authorised reviewer verifies them against INEC IReV in `/admin/review`.

---

## Data Licences & Party Colours

- **Administrative Boundaries:** State (ADM1, 37 units) and LGA (ADM2, 774 units) GeoJSON files in `frontend/public/geo/` are sourced from **geoBoundaries gbOpen NGA** (derived from **GRID3**), licensed under **Creative Commons Attribution 4.0 (CC BY 4.0)**.
- **Party Colours:** Party colours defined in `backend/app/parties.py` (exposed at `GET /api/parties`) are development placeholders chosen to remain colour-blind friendly and visually distinct from brand primary red (`#E0221E`). Confirm official party colour guidelines prior to production release.

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///./data/results.db` | SQLAlchemy database connection URL (Postgres-ready) |
| `ADMIN_TOKEN` | `dev-admin-token` | Shared-secret Bearer token protecting `/api/admin/*` and `/api/ingest/run` |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed frontend origins |
| `INGEST_ENABLED` | `0` | Set to `1` to run background ingestion watch loop inside FastAPI |
| `INGEST_INTERVAL_SECONDS` | `30` | Polling interval for background ingestion loop |
| `LLM_API_KEY` | _(unset)_ | Optional API key for `llm-extraction` adapter (deterministic mock when unset) |
| `LLM_BASE_URL` | _(unset)_ | Optional OpenAI-compatible base URL for `llm-extraction` |
| `LLM_MODEL` | _(unset)_ | Optional model identifier for `llm-extraction` |

### Frontend (`frontend/.env.local`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Base URL of the FastAPI backend |

---

## How to rename the product

All product branding—name, short wordmark, tagline, domain, contact email, accent colour (`<!-- brand:accentColour -->#E0221E<!-- /brand:accentColour -->`), Open Graph metadata, and footer attribution—lives in a **single source of truth**: [`brand.config.json`](brand.config.json) (validated against [`brand.schema.json`](brand.schema.json) in both Python and TypeScript).

1. Edit [`brand.config.json`](brand.config.json) (and replace the placeholder `domain` / `contactEmail` when deploying).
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

> **Note on Docker / OCI labels:** When adding `Dockerfile` or `compose.yaml` in a future deployment milestone, read `productName`, `tagline`, and `credits` from `brand.config.json` (or sync marked `<!-- brand:... -->` comments / build args) rather than hardcoding image titles.

---

## Verification Commands

```bash
make lint   # Ruff (backend) + ESLint & tsc --noEmit (frontend)
make test   # Pytest (backend) + Vitest (frontend)
```
