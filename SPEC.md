# Naija Live Results – build spec

Product: a Nigerian live election results web platform modelled on US live results sites (AP, NYT, CNN, Decision Desk HQ). Owner: Yusuf Lawan Nuhu. UI copy in British English. All times shown in WAT (Africa/Lagos) with a "WAT" label.

## Hard rules
- Never commit .env files, keys, tokens, node_modules, .venv, *.db.
- Work only inside /workspace/naija-live-results. Do NOT git push, add remotes, create GitHub repos, deploy, or touch anything outside this folder. Never print secrets.
- Never present invented numbers as real results. All seeded data is DEMO data: a persistent, prominent banner "Demo data – not real election results" on every page.
- Footer on every page must contain exactly the text `Crafted and Designed by InnovaTech`, with the line linking to https://innovatech-ng.com (target _blank, rel noopener). Show the small InnovaTech logo `frontend/public/brand/logo.webp` (served at `/brand/logo.webp`) beside it.
- Results from monitored sources publish automatically after automatic anomaly checks, labelled "Unofficial" with their source name, link, and fetch time until INEC declares; bad data is quarantined automatically and conflicts are resolved by a fixed deterministic rule (`CONFLICT_RULE`) and logged.

## Stack (already decided – monorepo)
- `backend/` – **Python 3.13** API: FastAPI + SQLModel (SQLAlchemy 2) + Pydantic v2, Alembic migrations, SQLite by default via `DATABASE_URL` (Postgres-ready). Ingestion agents/adapters also in Python (httpx async client, APScheduler or asyncio loop). Tooling: `uv` or `python -m venv .venv` + `requirements.txt`/`pyproject.toml`; pytest; ruff (lint + format); mypy optional. Entry: `uvicorn app.main:app --port 8000`. CLI: `python -m app.seed`, `python -m app.ingest --once|--watch`.
- `frontend/` – Next.js 15 App Router + TypeScript (strict) + Tailwind CSS v4, talks to the Python API via `NEXT_PUBLIC_API_URL` (default http://localhost:8000). Font: Poppins (next/font/google), fallback system sans. ESLint, `tsc --noEmit`, Vitest for pure TS utils.
- Root `README.md` and a `Makefile` (or root package.json scripts) with `make dev` running both.
- Maps: d3-geo SVG rendering (geoMercator fitted to features) of the GeoJSON already in `frontend/public/geo/` (no tile server). Files:
  - `frontend/public/geo/nigeria-states.geojson`: 37 features, properties {name, iso, slug} (FCT named "FCT", slug "fct").
  - `frontend/public/geo/states/<state-slug>.geojson`: LGAs for that state, properties {name, state, slug}. 774 total.
  - `backend/app/data/admin-units.json` (copy to frontend at build time or serve via `GET /api/geo/admin-units`): { stateSlug: {name, iso, lgas:[{name,slug}]} }.
  Source: geoBoundaries gbOpen NGA ADM1/ADM2 (from GRID3), CC BY 4.0 – attribute in footer/about and README.
- DB: SQLModel models in `backend/app/models.py`, file `backend/data/results.db` (gitignored). Alembic migration for the initial schema. Seed: `python -m app.seed`.

## Branding (from innovatech-ng.com)
- Primary red `#E0221E`; deep navy `#0E1F35`, navy `#162A45`, darkest `#0C1B2E`; off‑white background `#F9F8FA`; success emerald `#10B981`; slate greys for text. Poppins, bold uppercase small eyebrow labels (e.g. "01 · LIVE RESULTS", tracking-wide, 10–11px), rounded‑2xl cards, navy header/footer bands, clean, confident, friendly tone. Support light mode primarily; navy header.
- Party colours must stay distinguishable from brand red usage: use placeholders configurable in `backend/app/parties.py` and exposed via `GET /api/parties`: APC #1F6FB2 (blue), PDP #2E9E44 (green), LP #C0392B (red‑brown), NNPP #E67E22 (orange), ADC #7D3C98, APGA #F1C40F, SDP #16A085, YPP #34495E, Others #95A5A6. Note in README that these are placeholders to be confirmed. Use text initials badges, not real party logos or candidate photos (use initials avatars; candidate names in demo data must be obviously fictional, e.g. "Demo Candidate A (APC)").
- Colour-blind friendly: shading intensity by margin (lighter = narrower lead), plus pattern/hatch or outline for "too early to call", grey for no results. Legend always visible.

## Domain model
- Election (id, name, date, type: presidential|governorship|senate|house_of_reps|state_assembly, cycle e.g. 2027, status).
- Race (election, office, geography scope: national | state | senatorial district | federal constituency | state constituency; for demo: presidential national; governorship per selected states; senate per state as one district each is acceptable for demo with a note).
- Hierarchy: State > LGA > Ward (Registration Area) > Polling Unit. Collation levels: PU → Ward → LGA → State → National (form EC8A/B/C/D/E references in UI copy).
- Candidates (race, name, party), Results rows at each level with registered voters, accredited voters, valid votes, rejected votes, votes per candidate, units reported/expected.
- DataPoint provenance: every ingested number stored with source_id, source_url, fetched_at (UTC stored, WAT displayed), confidence (0–1), status: unofficial | verified | rejected | conflict, verified_by, verified_at.
- Seeded demo: 2027 Presidential (demo) with 4–6 candidates across all 37 units and all 774 LGAs; each LGA has 6–12 generated wards ("Demo Ward 01"…) each with 3–8 polling units ("PU 001"…). Registered voters realistic order of magnitude (state totals 1–7 million, sum ~93m). Varying reporting % so map shows a mix of leading, called, and no‑results states. 2–3 governorship demo races for some states. Previous election (demo "2023 baseline") numbers to support "change vs previous".

## Pages & features (mirror US platforms)
1. `/` national dashboard (default presidential race):
   - Race selector (election + office), shareable URLs: `/[election]/[office]` and query for race id where needed.
   - Big candidate summary bar (stacked bar of national votes %), candidate cards (initials avatar, party chip, votes, %, change vs previous), "Projected winner"/"Declared by INEC" badges, "Too early to call".
   - National choropleth of 37 units coloured by leader with margin shading; hover tooltip (state, leader, votes, %, margin, % reporting); click → state page. Keyboard accessible (tab + enter) and an accessible table alternative.
   - Presidential win-rule tracker: candidate needs most votes AND ≥25% in at least 24 of 37 units (36 states + FCT – note INEC/legal interpretation of FCT as stated in Constitution s.134(2)); show for each candidate count of states with ≥25%, progress bar to 24, and a toggleable map layer highlighting states where a chosen candidate has ≥25%. Show "Runoff possible" if no one satisfies it.
   - Reporting/collation progress (% PUs reported, states collated/declared), turnout, total valid & rejected votes.
   - Key races list, "Last updated HH:MM:SS WAT", live auto‑refresh via SSE endpoint `/api/stream` (fallback polling every 30 s) with a "Live" pulsing indicator and pause toggle.
   - Search box for state/LGA (client fuzzy search over admin-units) → navigates.
2. `/[election]/[office]/state/[stateSlug]`: breadcrumbs (Nigeria › State), back button, state summary, state LGA choropleth (all LGAs), tooltip + click → LGA page, LGA results table sortable, sources panel listing contributing sources with Unofficial/Verified badges.
3. `/[election]/[office]/state/[stateSlug]/lga/[lgaSlug]`: breadcrumbs (Nigeria › State › LGA), LGA summary, wards table (expand row → polling units table), each row shows source + status badge. Note: ward geometries not included (GRID3 ward boundaries could be added later), so wards/PUs are tables.
4. `/admin` (JWT login): privacy-friendly first-party visit analytics dashboard (live visitors, sources, UTM, DB-IP geolocation, pages, devices, API & ingestion health); `/admin/data-health` (`/admin/review` redirects here): quarantined items with release/reject, auto-resolved conflicts list, audit log, optional verify/override/retract controls.
5. `/about`: methodology, sources, disclaimer that only INEC declares results, IReV link https://www.inecelectionresults.ng, data licences.
6. Mobile responsive: map then cards stacked; sticky race selector.

## Ingestion ("AI agents")
- `backend/app/ingest/` with an abstract `SourceAdapter` base class (Python ABC / Protocol): attributes `id, name, kind ('official'|'media'|'partner'|'llm'), base_url`; async `fetch(ctx) -> list[RawDocument]`, async `parse(doc) -> list[NormalisedResult]`, registered via a simple registry/entry in `app/ingest/registry.py`; `NormalisedResult` is a Pydantic model keyed by election/office/state/lga/ward/pu + candidate/party votes + registered/accredited + sourceUrl + fetchedAt + confidence.
- Normaliser: fuzzy-match state/LGA names (handle aliases like "Abuja"/"FCT", "Akwa-Ibom", "Nasarawa/Nassarawa", "Ifelodun" duplicates across states) to slugs; reject unknown units into a "needs mapping" list.
- Adapters (stubs): `inec-irev` (official; note IReV mainly publishes PU result sheet images → OCR/LLM extraction step), `media-liveblog` (generic HTML live blog parser with CSS selectors config), `partner-json-feed` (JSON feed), `llm-extraction` (interface `LlmExtractor` that takes HTML/text/image URL and returns NormalisedResult[]; reads `LLM_API_KEY`/`LLM_BASE_URL`/`LLM_MODEL` from env if present, otherwise a deterministic mock). Plus a `demo-simulator` adapter that drifts demo numbers so the live refresh can be seen.
- Scheduler/runner: `python -m app.ingest --once` and `python -m app.ingest --watch` (interval; optionally started inside FastAPI lifespan when `INGEST_ENABLED=1`); polite fetch helper that checks robots.txt, sets a descriptive User-Agent, rate-limits per host, caches with ETag. Conflict detection when two sources disagree beyond tolerance → status conflict.
- Merge rule for display: verified INEC > verified other > highest-confidence unofficial (badged Unofficial + source).

## API (FastAPI, OpenAPI docs at /docs, CORS for the frontend origin)
- `GET /api/elections`, `GET /api/races`, `GET /api/results?race=&level=national|state|lga&state=&lga=`, `GET /api/stream` (SSE, emits `update` with lastUpdated), `POST /api/admin/datapoints/:id/verify|reject` (ADMIN_TOKEN).

## Quality
- Pure functions in `backend/app/results/` for aggregation, leader/margin, reporting %, 25% rule, conflict detection, merge rule – with pytest tests. Tests for normaliser aliases, adapter parsing and API endpoints (FastAPI TestClient).
- Must all pass: backend `ruff check .` and `pytest`; frontend `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- README.md: overview, screenshots section placeholder, architecture diagram (text), run steps, adding an adapter, robots.txt/ToS and legal note (only INEC declares; label unofficial), data licences (geoBoundaries/GRID3 CC BY 4.0), env vars.
