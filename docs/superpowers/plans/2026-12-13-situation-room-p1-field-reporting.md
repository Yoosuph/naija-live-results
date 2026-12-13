# Situation Room — Plan 1: Field Reporting Foundation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents in Jigawa can be imported, log in on their phones, and send every election-day report (check-in, opening, accreditation, incidents, close, EC8A result, EC8B/EC8C collation) with photo/video/voice evidence — offline-first, append-only, hashed — so training can start.

**Architecture:** New backend package `backend/app/situation/` (FastAPI `APIRouter`s included from `app/main.py`, SQLModel tables in `app/models.py`, one Alembic revision). The agent app is an installable PWA under `/agent` in the existing Next.js frontend, with an IndexedDB outbox. Existing public pages move into a `(site)` route group so the agent app has its own chrome; the situation-room dashboard that replaces them is Plan 2.

**Tech Stack:** Python 3.13, FastAPI, SQLModel, Alembic, PyJWT, argon2-cffi, pytest · Next.js 15 App Router, React 19, TypeScript, Tailwind v4, Vitest + Testing Library, `fake-indexeddb` (new dev dep), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-jigawa-situation-room-design.md` (§3, §5, §6, §7.1–7.3 agent/admin parts, §11 security). Later plans: **P2** situation room dashboard (results aggregation, coverage, incidents queue, Principal view, room SSE, room auth gate); **P3** collation discrepancies + IReV manual entry + real State Assembly delimitation; **P4** rehearsal simulator + load test; **P5** evidence packs, S3 store, hardening.

## Global Constraints

- Work only in the separate repo `pdp-jigawa-situation-room` (no remote). Never touch `naija-live-results`. Never push, add remotes, or deploy. Never commit `.env`, keys, `*.db`, `backend/data/evidence/`.
- Jigawa only: state slug `jigawa`, INEC state code `17`; 27 LGAs, 287 wards, 4,522 PUs. PU code `17/LL/WW/PPP`, ward code `17/LL/WW`, LGA code `17/LL`.
- No invented numbers: the Jigawa seed loads geography only (`registered_voters = 0`); no `ResultRow`/`DataPoint` rows are created on this branch's bootstrap.
- Label: every situation-room page shows **"PDP agent reports — unofficial"**; rehearsal shows **"REHEARSAL — simulated data"**. All times displayed in WAT with a "WAT" label; stored in UTC.
- Reports are append-only: no update/delete endpoint for `Report` or `Evidence`, except the rehearsal wipe (logged).
- Agent tokens write only to the agent's own assignment; scope is taken from the token's agent, never from the request body.
- Agent personal data (names, phones, PINs) never appears in logs; PINs are returned exactly once (import / reset response).
- UI copy in British English. Agent UI is English only; every agent string lives in `frontend/src/agent/i18n/en.ts` so a translation can be added later. No SMS channel. Production hosting is AWS (S3 evidence store arrives in P5; keep storage behind `EvidenceStore`).
- Footer credit `Crafted and Designed by InnovaTech` stays on site pages. Pages are `noindex`.
- Quality gates (all must pass at the end of every task that touches them): backend `ruff check .` and `pytest`; frontend `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

## Review Focus

1. **Shared mobile IPs (carrier NAT).** Thousands of agents reach the API from a handful of carrier IPs; authenticated agent requests must be rate-limited per agent, not per IP → test in Task 5 (`test_agents_sharing_ip_are_limited_separately`).
2. **Response lost after the server stored the report.** The phone re-sends the same UUID; exactly one report must exist and the retry must succeed → Task 7 (`test_resend_same_uuid_is_idempotent`) and Task 8 (`test_reupload_same_evidence_is_idempotent`).
3. **Phone clock wrong.** Cheap phones often have the wrong date; reports must be accepted and ordered by server time, device time kept only as recorded → Task 7 (`test_device_time_far_off_is_accepted`).
4. **Phone numbers written differently** in the import sheet and at login (`0803…`, `234803…`, `+234 803 …`) must match the same agent → Task 5 (`test_normalise_phone_variants`) and Task 6 (`test_import_duplicate_phone_in_other_format_rejected`).
5. **Token expired while reports are queued offline.** Queued reports must stay queued (not fail) and the app must ask the agent to log in again → Task 11 (`flush keeps items pending and reports authRequired on 401`).

---

### Task 1: Situation data model, migration and staff roles

**Files:**
- Modify: `backend/app/models.py`, `backend/app/auth.py`
- Create: `backend/alembic/versions/c3d9e5f2a1b7_situation_room_core.py`, `backend/tests/situation/__init__.py`, `backend/tests/situation/test_models.py`

**Interfaces:**
- Produces (in `app/models.py`):

```python
class ElectionDay(SQLModel, table=True):
    __tablename__ = "election_day"
    id: int | None = Field(default=None, primary_key=True)
    slug: str = Field(index=True, unique=True)
    name: str
    date: str  # YYYY-MM-DD
    status: str = Field(default="setup", index=True)  # setup|rehearsal|live|closed
    created_at: datetime = Field(default_factory=utcnow)

class Agent(SQLModel, table=True):
    __tablename__ = "agent"
    id: int | None = Field(default=None, primary_key=True)
    full_name: str
    phone: str = Field(index=True, unique=True)  # E.164, e.g. +2348031234567
    pin_hash: str
    role: str = Field(index=True)  # pu|ward|lga
    assignment_code: str = Field(index=True)  # PU, ward or LGA INEC code
    lga_slug: str = Field(index=True)
    ward_slug: str | None = Field(default=None, index=True)
    is_reserve: bool = Field(default=False)
    is_active: bool = Field(default=True, index=True)
    device_id: str | None = Field(default=None)
    token_version: int = Field(default=1)
    failed_attempts: int = Field(default=0)
    lockout_count: int = Field(default=0)
    locked_until: datetime | None = Field(default=None)
    last_seen_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=utcnow)

class Report(SQLModel, table=True):
    __tablename__ = "report"
    id: int | None = Field(default=None, primary_key=True)
    uuid: str = Field(index=True, unique=True)
    agent_id: int = Field(foreign_key="agent.id", index=True)
    entered_by_agent_id: int | None = Field(default=None, foreign_key="agent.id")
    election_day_id: int = Field(foreign_key="election_day.id", index=True)
    level: str = Field(index=True)  # pu|ward|lga
    unit_code: str = Field(index=True)
    lga_slug: str = Field(index=True)
    ward_slug: str | None = Field(default=None, index=True)
    report_type: str = Field(index=True)  # checkin|opening|accreditation|incident|close|result|collation
    race_id: int | None = Field(default=None, foreign_key="race.id", index=True)
    payload: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON))
    flags: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    device_time: datetime
    server_time: datetime = Field(default_factory=utcnow, index=True)
    lat: float | None = None
    lon: float | None = None
    accuracy_m: float | None = None
    supersedes_uuid: str | None = Field(default=None, index=True)
    review_status: str = Field(default="new", index=True)  # new|verified|flagged|rejected
    is_rehearsal: bool = Field(default=False, index=True)

class Evidence(SQLModel, table=True):
    __tablename__ = "evidence"
    id: int | None = Field(default=None, primary_key=True)
    uuid: str = Field(index=True, unique=True)
    report_uuid: str = Field(index=True)
    kind: str  # photo|video|audio
    variant: str  # original|preview
    storage_key: str = Field(unique=True)
    sha256: str = Field(index=True)
    size_bytes: int
    content_type: str
    capture_time: datetime | None = None
    server_time: datetime = Field(default_factory=utcnow)
    uploaded_by_agent_id: int = Field(foreign_key="agent.id")
```

  Added columns: `Election.election_day_id: int | None` (FK `election_day.id`, indexed); `LGA.inec_code: str | None` (indexed); `PollingUnit.lat: float | None`, `PollingUnit.lon: float | None`, `PollingUnit.location_tier: str | None`.
- Produces (in `app/auth.py`): `VALID_ROLES = ("viewer", "principal", "reviewer", "desk", "admin")`, `ROLE_LEVELS = {"viewer": 1, "principal": 1, "reviewer": 2, "desk": 2, "admin": 3}`.

- [ ] **Step 1: Set up the environment and confirm the baseline is green**

Run: `cd backend && python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt -r requirements-dev.txt && .venv/bin/ruff check . && .venv/bin/pytest -q` then `cd ../frontend && npm ci && npm run typecheck && npm test`
Expected: all pass. If anything fails on the untouched branch, stop and report it before changing code.

- [ ] **Step 2: Write failing tests** in `backend/tests/situation/test_models.py`:
  - `test_report_round_trip`: insert `ElectionDay(slug="gov-2027", name="Governorship 2027", date="2027-03-06")`, an `Agent` (`role="pu"`, `assignment_code="17/06/01/003"`, `lga_slug="dutse"`), a `Report` with `payload={"category": "violence"}`, `flags=["x"]`; re-read; assert payload/flags equal, `review_status == "new"`, `is_rehearsal is False`.
  - `test_staff_roles_principal_and_desk`: `create_admin_user(..., role="principal")` and `role="desk"` succeed; `ROLE_LEVELS["principal"] == 1`, `ROLE_LEVELS["desk"] == 2`.
  - `test_agent_phone_unique`: second `Agent` with same phone raises `IntegrityError` on commit.

- [ ] **Step 3: Run** `cd backend && .venv/bin/pytest tests/situation/test_models.py -v` — Expected: FAIL (ImportError `ElectionDay`).

- [ ] **Step 4: Add the models, columns and roles above.** Write the Alembic revision `c3d9e5f2a1b7` with `down_revision = "b2c8d4e1f9a0"` creating the four tables and adding the five columns (use `op.batch_alter_table` for SQLite column adds), and a matching `downgrade()`.

- [ ] **Step 5: Verify tests and migration drift**

Run: `.venv/bin/pytest tests/situation/test_models.py -v` → PASS. Then `DATABASE_URL=sqlite:////tmp/claude-mig.db .venv/bin/alembic upgrade head && DATABASE_URL=sqlite:////tmp/claude-mig.db .venv/bin/alembic check` → "No new upgrade operations detected." Delete the temp DB. Then full `.venv/bin/pytest -q` and `ruff check .` → PASS.

- [ ] **Step 6: Commit** — `git add backend/app/models.py backend/app/auth.py backend/alembic/versions/c3d9e5f2a1b7_situation_room_core.py backend/tests/situation && git commit -m "situation: core tables, migration, principal/desk staff roles"`

---

### Task 2: Jigawa geography seed, unit codes and bootstrap

**Files:**
- Create: `backend/app/situation/__init__.py`, `backend/app/situation/codes.py`, `backend/app/situation/geo_seed.py`, `backend/tests/situation/conftest.py`, `backend/tests/situation/test_geo_seed.py`
- Modify: `backend/app/bootstrap.py`

**Interfaces:**
- Consumes: Task 1 models.
- Produces:
  - `codes.level_of(code: str) -> Literal["lga", "ward", "pu"]` — by segment count 2/3/4 of a `17/..` code; raises `ValueError` otherwise.
  - `codes.lga_code_of(code: str) -> str`, `codes.ward_code_of(code: str) -> str` (ward of a PU code).
  - `codes.REPORT_TYPES_BY_ROLE: dict[str, tuple[str, ...]] = {"pu": ("checkin", "opening", "accreditation", "incident", "close", "result"), "ward": ("checkin", "incident", "collation"), "lga": ("checkin", "incident", "collation")}` (ordered; used by Tasks 5 and 7).
  - `@dataclass(frozen=True) class UnitRef: level: str; code: str; name: str; lga_slug: str; lga_name: str; ward_slug: str | None; ward_name: str | None; lat: float | None; lon: float | None; location_tier: str | None`
  - `codes.resolve_unit(session: Session, code: str) -> UnitRef | None` — PU by `PollingUnit.code` (state `jigawa`), ward by `Ward.inec_code`, LGA by `LGA.inec_code`. For an LGA/ward `name` is the LGA/ward name.
  - `geo_seed.seed_jigawa(session: Session, *, only_lgas: set[str] | None = None) -> dict[str, int]` returning `{"lgas": n, "wards": n, "pus": n, "senate": n, "house_of_reps": n}`. Upsert semantics: existing rows (matched by state+LGA slug, LGA+ward slug, PU code) get `inec_code`/`lat`/`lon`/`location_tier` filled; missing rows inserted with `registered_voters=0`. Sources: `app/data/admin-units.json` (LGA names, state ISO `NG-JI`), `app/data/inec-wards.json["jigawa"]` (wards, codes; LGA code = first two segments of its wards' codes), `frontend/public/geo/pus/jigawa/<lga>.json` (fields `code,name,ward_code,lat,lon,tier,src`; ward matched by `<lga code>/<ward_code>`), `app/data/delimitation-federal.csv` rows with `state_slug == "jigawa"` → `Constituency` (`is_demo_mapping=False`) + `ConstituencyMember` (LGA-level). Sets `State.units_expected`, `LGA.units_expected`, `Ward.units_expected` to PU counts. **Purges invented numbers for Jigawa on every run:** sets `registered_voters = 0` on the Jigawa `State`, its LGAs, wards and PUs, and deletes `ResultRow` and `DataPoint` rows with `state_slug == "jigawa"` (a database previously demo-seeded must not show Jigawa demo figures). Returned dict also has `"purged_result_rows": n`.
  - `tests/situation/conftest.py` fixture `jigawa_session(db_session) -> Session` that runs `seed_jigawa(db_session, only_lgas={"dutse", "hadejia"})`.

- [ ] **Step 1: Write failing tests** in `test_geo_seed.py`:
  - `test_codes`: `level_of("17/06") == "lga"`, `level_of("17/06/01") == "ward"`, `level_of("17/06/01/003") == "pu"`, `level_of("24/01/01/001")` raises, `ward_code_of("17/06/01/003") == "17/06/01"`.
  - `test_full_seed_counts` (full state): counts `{"lgas": 27, "wards": 287, "pus": 4522, "senate": 3, "house_of_reps": 11}`; `State jigawa.units_expected == 4522`; no `ResultRow` rows for `state_slug="jigawa"`; every Jigawa PU has `registered_voters == 0`.
  - `test_seed_is_idempotent`: running twice yields the same row counts.
  - `test_seed_purges_existing_demo_numbers`: insert a Jigawa `State(registered_voters=999)` and a `ResultRow(state_slug="jigawa", …)` before seeding → after `seed_jigawa`, `registered_voters == 0` and no Jigawa `ResultRow` remains; the Lagos rows from the base fixture are untouched.
  - `test_resolve_unit` (on `jigawa_session`): `resolve_unit(s, "17/06/01/003")` → `level "pu"`, `name "Dagwaje Pri. School"`, `lga_slug "dutse"`, `lat == 11.91604`; `resolve_unit(s, "17/06")` → `level "lga"`, `name "Dutse"`; unknown `"17/99/01/001"` → `None`.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_geo_seed.py -v` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `codes.py` and `geo_seed.py`** per Interfaces. Bulk-insert PUs with `session.execute(insert(PollingUnit), rows)` in chunks of 2000, as `app/seed.py` does.

- [ ] **Step 4: Change `bootstrap.main()`**: `SEED_DEMO_IF_EMPTY` default becomes `"0"`; after migrations always run `seed_jigawa(session)` and log its counts. Keep `ensure_demo_seed` callable (e2e still uses the demo seed until Plan 2); if any `Election.is_demo` rows exist, log a WARNING "Demo elections present — remove before go-live". Update `tests/test_bootstrap.py` only where it asserts the old default.

- [ ] **Step 5: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.

- [ ] **Step 6: Commit** — `git commit -m "situation: Jigawa geography seed (no demo numbers), unit codes, bootstrap"` (add the files listed above).

---

### Task 3: Result and check-in checks (pure functions)

**Files:**
- Create: `backend/app/situation/checks.py`, `backend/tests/situation/test_checks.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class Figures: registered: int; accredited: int; rejected: int; total_valid: int; total_used: int; votes: dict[str, int]`
  - `result_flags(f: Figures, *, turnout_threshold: float = 0.9) -> list[str]` — codes in this order when they apply: `"over_voting"` (total_used > accredited), `"accredited_exceeds_registered"` (registered > 0 and accredited > registered), `"party_sum_mismatch"` (sum(votes) != total_valid), `"total_mismatch"` (total_valid + rejected != total_used), `"high_turnout"` (registered > 0 and accredited / registered > threshold).
  - `haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float`
  - `checkin_flags(lat: float | None, lon: float | None, unit: UnitRef, *, far_metres: float = 1000) -> list[str]` — `["no_gps"]` if lat/lon missing; `["far_from_unit"]` only when `unit.location_tier in {"verified", "corrected"}` and distance > far_metres; else `[]`.
  - Settings (in `app/config.py`): `TURNOUT_FLAG_THRESHOLD: float = 0.9`, `CHECKIN_FAR_METRES: float = 1000.0`.

- [ ] **Step 1: Write failing tests** with base `Figures(registered=500, accredited=300, rejected=5, total_valid=290, total_used=295, votes={"PDP": 150, "APC": 140})`:
  - clean → `[]`
  - `total_used=310, rejected=20` → contains `"over_voting"`, not `"total_mismatch"`
  - `accredited=520` → `["accredited_exceeds_registered", "high_turnout"]`
  - `votes={"PDP": 150, "APC": 130}` → `["party_sum_mismatch"]`
  - `rejected=9` → `["total_mismatch"]`
  - `registered=0` → no `"high_turnout"`, no `"accredited_exceeds_registered"`
  - `accredited=460, total_used=295` → `["high_turnout"]` (0.92 > 0.9)
  - `haversine_m(11.69861, 9.34974, 11.69142, 9.34625)` ≈ 884 ± 10
  - `checkin_flags(None, None, unit)` → `["no_gps"]`; 5 km away with tier `"verified"` → `["far_from_unit"]`; same with tier `"ward"` → `[]`.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_checks.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: result arithmetic and check-in distance checks"`

---

### Task 4: Election days and ballot configuration

**Files:**
- Create: `backend/app/situation/ballot.py`, `backend/app/situation/admin_api.py`, `backend/tests/situation/test_ballot.py`
- Modify: `backend/app/main.py` (include router; add `"PUT"` to CORS methods and `"X-Device-ID"`, `"X-Capture-Time"` to CORS headers)

**Interfaces:**
- Consumes: Task 1 models, Task 2 `UnitRef`, `seed_jigawa`; `app.auth.require_role`; `AuditLog`.
- Produces:
  - `OFFICE_SCOPE = {"presidential": "national", "governorship": "state", "senate": "senatorial_district", "house_of_reps": "federal_constituency", "state_assembly": "state_constituency"}`; `OFFICE_ORDER = ["presidential", "senate", "house_of_reps", "governorship", "state_assembly"]`.
  - `ballot.open_day(session) -> ElectionDay | None` — the single day with status `rehearsal` or `live`.
  - `ballot.races_for_unit(session, *, day: ElectionDay, lga_slug: str, ward_slug: str | None) -> list[Race]` — races of elections with `election_day_id == day.id`: `national`/`state` scope always; constituency races when a `ConstituencyMember` matches `lga_slug` and (`member.ward_slug is None` or `ward_slug is None` or equal). Sorted by `OFFICE_ORDER`, then `Race.name`.
  - `ballot.race_payload(session, race: Race) -> dict` → `{"id", "office", "name", "candidates": [{"id", "party", "name"}]}` ordered by `sort_order`.
  - `admin_api.router = APIRouter(prefix="/api/admin")` with:
    - `POST /election-days` `{slug, name, date}` → 201 day JSON `{slug, name, date, status, races: []}` (admin). 409 on duplicate slug.
    - `GET /election-days` → list of day JSON with `races` (desk+).
    - `PATCH /election-days/{slug}` `{status}` (admin). Allowed: setup→rehearsal, rehearsal→setup, setup→live, rehearsal→live, live→closed. 409 `"Another election day is already open"` if moving to rehearsal/live while another is open; 409 `"Wipe rehearsal data first"` moving to live while rehearsal reports exist for the day; 422 on other transitions.
    - `POST /election-days/{slug}/races` `{office, constituency_slug: str | None, name, candidates: [{party, name}]}` (admin) → 201 race payload. Creates/reuses `Election(slug=f"{day.slug}-{office}", type=office, cycle=int(date[:4]), is_demo=False, state_slug="jigawa", election_day_id=day.id, date=day.date, name=f"{day.name} – {office}")`; `Race(scope=OFFICE_SCOPE[office], state_slug="jigawa", constituency_id=…)`. Constituency required (422) for senate/house_of_reps/state_assembly and must exist for Jigawa (422 `"Unknown constituency"`). Party codes upper-cased, must match `^[A-Z]{1,6}$`, unique within the race. Candidates get `initials` from name and `sort_order` in given order. 409 if the day is `live` or `closed`.
    - `POST /election-days/{slug}/wipe-rehearsal` (admin) — implemented in Task 8 (needs evidence store); register the route there.
  - Every admin mutation writes an `AuditLog(action="situation.<verb>", actor=user.username, actor_role=user.role, details=…)`.

- [ ] **Step 1: Write failing tests** in `test_ballot.py` (use `jigawa_session`, `client`, `admin_headers`, `reviewer_headers`):
  - `test_create_day_and_governorship_race`: create day `gov-2027`; add `governorship` race with candidates `[{"party": "pdp", "name": "Candidate One"}, {"party": "APC", "name": "Candidate Two"}]` → 201, parties `["PDP", "APC"]`.
  - `test_senate_race_requires_known_constituency`: `office="senate", constituency_slug=None` → 422; `"jigawa-north-east"` → 201.
  - `test_races_for_unit_dutse`: day with governorship + senate `jigawa-south-west` (contains Dutse) + senate `jigawa-north-east` (contains Hadejia) + house_of_reps `jigawa-dutse-kiyawa` → `races_for_unit(lga_slug="dutse", ward_slug=None)` returns `[senate jigawa-south-west, house_of_reps jigawa-dutse-kiyawa, governorship]`; for `hadejia` returns `[senate jigawa-north-east, governorship]`.
  - `test_status_transitions`: setup→rehearsal 200; a second day →rehearsal 409; rehearsal→live with a rehearsal `Report` present → 409 `"Wipe rehearsal data first"`; live→setup 422.
  - `test_desk_cannot_create_days`: `reviewer_headers` POST → 403.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_ballot.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** `ballot.py`, `admin_api.py`; `app.include_router(admin_api.router)` in `main.py`.
- [ ] **Step 4: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: election days, races and candidates admin API"`

---

### Task 5: Agent authentication, login and profile

**Files:**
- Create: `backend/app/situation/agent_auth.py`, `backend/app/situation/agent_api.py`, `backend/tests/situation/test_agent_auth.py`
- Modify: `backend/app/config.py`, `backend/app/security.py`, `backend/app/main.py`, `backend/tests/situation/conftest.py`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - Settings: `AGENT_TOKEN_HOURS: int = 168`, `AGENT_MAX_FAILED_PINS: int = 5`, `AGENT_LOCKOUT_BASE_SECONDS: int = 900`, `AGENT_LOCKOUT_MAX_SECONDS: int = 14400`, `RATE_LIMIT_AGENT_LOGIN_PER_MINUTE: int = 300`, `RATE_LIMIT_AGENT_PER_MINUTE: int = 60`.
  - `normalise_phone(raw: str) -> str` — strips spaces/dashes/brackets; accepts `0XXXXXXXXXX` (11 digits), `234XXXXXXXXXX`, `+234XXXXXXXXXX`; returns `+234` + 10 digits whose first digit is 7, 8 or 9; else `ValueError`.
  - `generate_pin() -> str` — 6 digits via `secrets`; rejects all-same-digit and strictly ascending/descending runs (`123456`, `987654`).
  - `hash_pin(pin) -> str`, `verify_pin(pin, pin_hash) -> bool` (argon2, reuse `app.auth` hasher).
  - `class DeviceMismatchError(AuthenticationError)`.
  - `authenticate_agent(session, *, phone: str, pin: str, device_id: str, now: datetime | None = None, settings: Settings | None = None) -> Agent` — raises `InvalidCredentialsError` (unknown phone, inactive, wrong PIN), `AccountLockedError(retry_after_seconds)`; on the Nth failure (N = `AGENT_MAX_FAILED_PINS`) increments `lockout_count`, locks for `min(base * 2**(lockout_count-1), max)` seconds and resets `failed_attempts`. Device check happens only after a correct PIN: unbound → bind `device_id`; bound to another → `DeviceMismatchError` (and an `AuditLog` `situation.device_mismatch`). Success resets `failed_attempts` and `lockout_count`, sets `last_seen_at`. Every attempt writes an `AuditLog` (`situation.agent_login` with outcome `ok|bad_pin|locked|device_mismatch|unknown`, agent id when known; never the phone or PIN).
  - `create_agent_token(agent: Agent) -> tuple[str, int]` — claims `sub=str(id)`, `kind="agent"`, `role`, `unit=assignment_code`, `tv=token_version`, `dev=device_id`, `iat`, `exp`, `jti`. No `username` claim (so staff auth rejects it).
  - `get_current_agent(authorization=Header(None), x_device_id=Header(None, alias="X-Device-ID"), session=Depends(get_session)) -> Agent` — 401 if missing/invalid/`kind != "agent"`/inactive/`tv` mismatch; 403 if `dev` or the agent's `device_id` differs from `X-Device-ID`; updates `last_seen_at` at most once per minute.
  - `agent_api.router = APIRouter(prefix="/api/agent")`:
    - `POST /login` `{phone, pin, device_id}` → `{access_token, token_type: "bearer", expires_in, me}`; 401 invalid, 423 + `Retry-After` locked, 403 `{"detail": "This account is linked to another phone. Ask your coordinator to release it."}`.
    - `GET /me` → `me` JSON: `{"agent": {id, full_name, role, assignment_code, is_reserve}, "unit": {level, code, name, lga_slug, lga_name, ward_slug, ward_name, lat, lon}, "election_day": {slug, name, date, status} | null, "races": [race_payload…], "report_types": [...]}` where `report_types` is `["checkin","opening","accreditation","incident","close","result"]` for `pu` and `["checkin","incident","collation"]` for `ward`/`lga`. `races` empty when no day is open; `report_types = list(REPORT_TYPES_BY_ROLE[agent.role])`.
  - `security.py`: `/api/agent/login` limited by IP with `RATE_LIMIT_AGENT_LOGIN_PER_MINUTE` (key `agent-login:{ip}`); any other `/api/agent/` path keyed `agent:{sub}` when the bearer token decodes with `kind == "agent"` (signature + expiry verified), limit `RATE_LIMIT_AGENT_PER_MINUTE`; otherwise falls back to the existing public IP limiter.
  - conftest fixture `make_agent(jigawa_session) -> Callable[..., tuple[Agent, str, dict[str, str]]]` — `make_agent(role="pu", code="17/06/01/003", phone="+2348030000001")` creates the agent with a known PIN `"482916"`, logs in via `create_agent_token` after binding `device_id="dev-1"`, and returns `(agent, pin, headers)` where headers carry `Authorization` and `X-Device-ID`.

- [ ] **Step 1: Write failing tests** in `test_agent_auth.py`:
  - `test_normalise_phone_variants`: `"08031234567"`, `"2348031234567"`, `"+234 803 123 4567"`, `"0803-123-4567"` → `"+2348031234567"`; `"0603123456"` and `"12345"` raise.
  - `test_generate_pin_shape`: 200 PINs all 6 digits, none in `{"000000","111111","123456","654321"}`.
  - `test_login_binds_device_then_rejects_other_device`: first login `device_id="A"` 200; second login same PIN `device_id="B"` → 403 with the detail above.
  - `test_wrong_pin_lockout_escalates`: 5 wrong → 423 with `Retry-After: 900`; advance `now` past lock; 5 wrong again → lock 1800.
  - `test_correct_pin_while_locked_is_423`.
  - `test_agent_token_rejected_by_staff_endpoint`: agent token on `GET /api/auth/me` → 401.
  - `test_staff_token_rejected_by_agent_endpoint`: `admin_headers` on `GET /api/agent/me` → 401.
  - `test_token_version_bump_revokes`: increment `agent.token_version` → `GET /api/agent/me` 401.
  - `test_me_shows_unit_and_open_day_races`: open day (status `live`) with governorship race → `me.unit.name == "Dagwaje Pri. School"`, `len(me.races) == 1`, `me.report_types[0] == "checkin"`.
  - `test_agents_sharing_ip_are_limited_separately`: with `RATE_LIMIT_AGENT_PER_MINUTE=5` and `RATE_LIMIT_PUBLIC_PER_MINUTE=5`, two agents each call `GET /api/agent/me` 5 times from the TestClient IP → all 200; a 6th call by agent one → 429.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_agent_auth.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** settings, `agent_auth.py`, `agent_api.py`, the middleware change, include the router.
- [ ] **Step 4: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: agent phone+PIN login, device binding, lockout, per-agent rate limits"`

---

### Task 6: Agent administration (import, list, PIN reset, device release)

**Files:**
- Create: `backend/app/situation/admin_agents.py`, `backend/tests/situation/test_admin_agents.py`
- Modify: `backend/app/situation/admin_api.py` (mount routes)

**Interfaces:**
- Consumes: Task 2 `resolve_unit`, `level_of`; Task 5 `normalise_phone`, `generate_pin`, `hash_pin`.
- Produces (routes on `admin_api.router`):
  - `POST /agents/import` (admin) body `{"csv": str}`; header row exactly `full_name,phone,role,assignment_code,is_reserve` (`is_reserve` blank/`no`/`yes`/`true`/`false`). Per row: phone normalised and unique (in DB and within file), role in `pu|ward|lga`, `level_of(assignment_code)` equals role, `resolve_unit` finds it. Valid rows created; invalid rows reported. Response `{"created": [{id, full_name, phone, role, assignment_code, is_reserve, pin}], "errors": [{"line": int, "error": str}]}` (line numbers 1-based including header). Max 500 data rows per request (422 above — argon2 hashing of thousands of PINs in one request would time out); optional `line_offset: int = 0` in the body is added to reported line numbers so a client sending batches reports lines of the original file. One `AuditLog` `situation.agents_import` with counts only.
  - `GET /agents?lga=&role=&q=&page=1&page_size=50` (desk+) → `{"items": [{id, full_name, phone, role, assignment_code, unit_name, lga_slug, ward_slug, is_reserve, is_active, device_bound: bool, last_seen_at}], "total": int}`; `q` matches name, phone or code.
  - `POST /agents/{id}/reset-pin` (desk+) → `{"pin": str}`; clears lockout, `token_version += 1`.
  - `POST /agents/{id}/release-device` (desk+) → 204; `device_id = None`, `token_version += 1`.
  - `PATCH /agents/{id}` (admin) `{is_active?, assignment_code?, is_reserve?}` → agent item; assignment change re-validated against role and bumps `token_version`.
  - Every mutation audited (`situation.agent_reset_pin`, etc.) with agent id, never the PIN or phone.

- [ ] **Step 1: Write failing tests** in `test_admin_agents.py`:
  - `test_import_creates_agents_and_returns_pins_once`: 3 valid rows (one each pu/ward/lga in Dutse) → 3 created with 6-digit pins; `GET /agents` items have no `pin` key.
  - `test_import_reports_row_errors`: rows with unknown PU code, role/code level mismatch, bad phone → each in `errors` with correct `line`; valid rows still created.
  - `test_import_duplicate_phone_in_other_format_rejected`: existing `+2348031234567`; row phone `0803 123 4567` → error `"Phone already registered"`.
  - `test_reset_pin_revokes_old_token`: old agent token → `/api/agent/me` 401 after reset; login with new PIN 200.
  - `test_release_device_allows_new_phone`.
  - `test_audit_log_has_no_pin_or_phone`: after import + reset, no `AuditLog.details` contains the PIN or phone digits.
  - `test_viewer_cannot_list_agents`: `viewer_headers` → 403.
  - `test_import_over_500_rows_422` and `test_import_line_offset`: `line_offset=500` with a bad first data row → error `line == 502`.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_admin_agents.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (parse with `csv.DictReader(io.StringIO(...))`).
- [ ] **Step 4: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: agent import, roster, PIN reset and device release"`

---

### Task 7: Report submission

**Files:**
- Create: `backend/app/situation/report_schemas.py`, `backend/app/situation/reports.py`, `backend/tests/situation/test_reports.py`
- Modify: `backend/app/situation/agent_api.py`

**Interfaces:**
- Consumes: Task 3 checks, Task 4 `open_day`/`races_for_unit`, Task 5 `get_current_agent`, `make_agent`.
- Produces:
  - `report_schemas.py` (Pydantic v2, `extra="forbid"`; `HHMM = Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]`):
    - `INCIDENT_CATEGORIES = ("violence", "ballot_snatching", "vote_buying", "intimidation", "bvas_failure", "materials_late", "officials_absent", "agent_denied", "underage_voting", "multiple_voting", "names_missing", "pu_relocated", "result_not_announced", "result_sheet_altered", "security_misconduct", "other")`; `SEVERITIES = ("critical", "high", "medium", "low")`.
    - `CheckinPayload()`; `OpeningPayload(officials_arrived_at: HHMM | None, materials_arrived_at: HHMM | None, bvas_present: bool, bvas_working: bool, accreditation_started_at: HHMM | None, security_present: bool, ec8a_forms_present: bool, other_agents_present: list[str] = [], notes: str | None (≤500))`; `AccreditationPayload(accredited_so_far: int ≥0, queue: Literal["none","short","long"] | None)`; `IncidentPayload(category, severity, description: str 1–1000, ongoing: bool)`; `ClosePayload(voting_ended_at: HHMM, queue_at_close: int ≥0)`; `FiguresPayload(registered, accredited, rejected, total_valid, total_used: int ≥0, votes: dict[str, int≥0] min 1)`; `ResultPayload(FiguresPayload) + announced, posted_ec60e, agent_signed, irev_upload_witnessed: bool`; `CollationPayload(FiguresPayload) + announced, agent_signed: bool`.
    - `PAYLOAD_MODELS: dict[str, type[BaseModel]]` keyed by report type.
    - `ReportIn(uuid: UUID, type: Literal[...7 types], race_id: int | None = None, device_time: AwareDatetime, lat: float | None (−90..90), lon: float | None (−180..180), accuracy_m: float | None ≥0, supersedes_uuid: UUID | None = None, payload: dict[str, Any])`.
  - `class ReportError(Exception): status_code: int; detail: str`.
  - `reports.submit_report(session, *, agent: Agent, body: ReportIn, entered_by: Agent | None = None, now: datetime | None = None, settings: Settings | None = None) -> tuple[Report, bool]` — returns `(report, created)`. Order of rules: existing uuid → same `agent_id` returns `(existing, False)`, else `ReportError(409)`; no open day → 409 `"Reporting is not open"`; type not in `REPORT_TYPES_BY_ROLE[agent.role]` → 422; payload validated with `PAYLOAD_MODELS` (422 with pydantic message); `result`/`collation` need `race_id` in `races_for_unit` for the agent's unit (422 `"Race not on this unit's ballot"`) and `votes` keys exactly equal to that race's candidate parties (422 `"Votes must list exactly: PDP, APC, …"`); other types must have `race_id is None` (422); `supersedes_uuid` must name a report with the same `agent_id`, `report_type` and `race_id` (422). Unit/level/lga/ward from `resolve_unit(agent.assignment_code)`. Flags: result/collation → `result_flags(..., turnout_threshold=settings.TURNOUT_FLAG_THRESHOLD)`; checkin → `checkin_flags`. `is_rehearsal = day.status == "rehearsal"`; `server_time = now`; `device_time` stored as given (converted to UTC). **Race-safe idempotency:** if the insert hits `IntegrityError` on `uuid` (a concurrent retry won), roll back, re-read by uuid and apply the same-agent rule (return `(existing, False)` or 409) — never a 500.
  - Routes on `agent_api.router`: `POST /reports` → 201 `{uuid, flags, server_time, created: true}` or 200 `{…, created: false}`; `GET /reports?limit=100` → own reports (`agent_id == me` or `entered_by_agent_id == me`) newest first: `[{uuid, type, race_id, unit_code, server_time, flags, supersedes_uuid, evidence_count, entered_by_agent_id}]`.

- [ ] **Step 1: Write failing tests** in `test_reports.py` (fixture: day `live` with governorship race `PDP, APC`; PU agent `17/06/01/003`):
  - `test_submit_incident_201` — category `violence`, severity `critical` → 201, `flags == []`, row `level == "pu"`, `unit_code == "17/06/01/003"`, `lga_slug == "dutse"`.
  - `test_resend_same_uuid_is_idempotent` — second POST same body → 200 `created: false`; exactly one `Report` row.
  - `test_same_uuid_other_agent_409`.
  - `test_result_flags_over_voting` — figures `registered=500, accredited=300, rejected=5, total_valid=300, total_used=305, votes={"PDP":160,"APC":140}` → flags include `"over_voting"`.
  - `test_result_votes_must_match_ballot` — votes `{"PDP": 1}` → 422; `{"PDP":1,"APC":1,"LP":0}` → 422.
  - `test_result_race_not_on_ballot_422`.
  - `test_ward_agent_cannot_send_result` — ward agent type `result` → 422.
  - `test_reporting_closed_409` — day `setup` → 409 `"Reporting is not open"`.
  - `test_rehearsal_reports_are_tagged` — day `rehearsal` → `is_rehearsal is True`.
  - `test_supersedes_must_match_type_and_agent` — correction of own result → 201; superseding an incident with a result → 422.
  - `test_device_time_far_off_is_accepted` — `device_time` = 2019-01-01T08:00+01:00 → 201; stored `device_time` equals it in UTC; `server_time` within 5 s of now.
  - `test_list_reports_newest_first`.
  - `test_concurrent_duplicate_insert_returns_existing`: monkeypatch the pre-insert lookup to miss once while a row with that uuid already exists → `submit_report` returns `(existing, False)`, no exception.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_reports.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces; router maps `ReportError` to `HTTPException(status_code, detail)`.
- [ ] **Step 4: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: append-only idempotent agent reports with arithmetic flags"`

---

### Task 8: Evidence upload, integrity and rehearsal wipe

**Files:**
- Create: `backend/app/situation/evidence.py`, `backend/tests/situation/test_evidence.py`
- Modify: `backend/app/config.py`, `backend/app/security.py`, `backend/app/situation/agent_api.py`, `backend/app/situation/admin_api.py`, `.gitignore`, `backend/.env.example`

**Interfaces:**
- Consumes: Task 7 `Report`; Task 4 admin router.
- Produces:
  - Settings: `EVIDENCE_DIR: str = str(BACKEND_DIR / "data" / "evidence")`, `EVIDENCE_MAX_BYTES: int = 15_728_640`.
  - `class EvidenceStore(Protocol): def put(self, key: str, data: bytes) -> None; def delete(self, key: str) -> None; def open(self, key: str) -> bytes`
  - `class LocalEvidenceStore(EvidenceStore)` with `__init__(self, root: Path)`; `put` writes with mode `"xb"` (raises `FileExistsError`), creating parent dirs; rejects keys resolving outside `root` (`ValueError`).
  - `get_evidence_store() -> EvidenceStore` (FastAPI dependency; tests override with a `tmp_path` store).
  - `ALLOWED_CONTENT_TYPES = {"photo": {"image/jpeg", "image/png", "image/webp"}, "video": {"video/mp4", "video/webm"}, "audio": {"audio/webm", "audio/mp4", "audio/mpeg"}}`.
  - `sniff_content_type(data: bytes) -> str | None` — JPEG `FF D8 FF`; PNG `89 50 4E 47`; WEBP `RIFF....WEBP`; MP4/M4A `ftyp` at offset 4 (→ `"video/mp4"`, accepted for `audio/mp4` too); WEBM `1A 45 DF A3` (→ `"video/webm"`, accepted for `audio/webm`); MPEG audio `ID3` or `FF FB`/`FF F3`.
  - `save_evidence(session, store, *, uploader: Agent, evidence_uuid: UUID, report_uuid: UUID, kind: str, variant: Literal["original","preview"], content_type: str, data: bytes, capture_time: datetime | None, now: datetime | None = None) -> tuple[Evidence, bool]` — report must exist and `uploader.id` equal its `agent_id` or `entered_by_agent_id` (403); type allowed for kind and consistent with the sniffed bytes (415); same uuid + same sha256 → `(existing, False)`; same uuid + different sha256 → 409. A concurrent duplicate (`IntegrityError` on insert or `FileExistsError` from the store) is resolved the same way by re-reading — never a 500. Key `f"{day.slug}/{unit_code.replace('/', '-')}/{report_uuid}/{evidence_uuid}-{variant}{ext}"`; sha256 computed over the received bytes before storing.
  - Route `PUT /api/agent/evidence/{evidence_uuid}?report_uuid=&kind=&variant=` raw body, header `Content-Type`, optional `X-Capture-Time` (ISO 8601) → 201/200 `{uuid, sha256, size_bytes, created}`.
  - Route `POST /api/admin/election-days/{slug}/wipe-rehearsal` (admin) → `{"reports": n, "evidence": n}`; deletes only `is_rehearsal` reports of that day, their `Evidence` rows and stored files; 409 if the day is `live` or `closed`; audited.
  - `security.py`: requests whose path starts with `/api/agent/evidence/` use `EVIDENCE_MAX_BYTES` instead of `MAX_REQUEST_BODY_BYTES`.
  - `.gitignore` adds `backend/data/evidence/`.
  - Not in P1: chunked/resumable upload (spec §7.3) is deferred to P5; the mitigation here is previews sent before originals and per-file retry.

- [ ] **Step 1: Write failing tests** in `test_evidence.py` (minimal valid JPEG bytes: `b"\xff\xd8\xff\xe0" + b"0" * 2000`):
  - `test_upload_photo_hash_matches` — response `sha256 == hashlib.sha256(body).hexdigest()`; file exists under the store root at the expected key; bytes identical.
  - `test_reupload_same_evidence_is_idempotent` — 200 `created: false`, one row.
  - `test_same_uuid_different_bytes_409`.
  - `test_mislabelled_type_415` — PNG bytes sent as `image/jpeg` → 415; text sent as `image/jpeg` → 415.
  - `test_other_agents_report_403`.
  - `test_body_over_limit_413` — `EVIDENCE_MAX_BYTES=4096`, 5000-byte body → 413; 3 MB body accepted at default limit (proves the 1 MB global limit is lifted for this path).
  - `test_concurrent_duplicate_upload_resolves` — file already stored and row present but pre-check monkeypatched to miss → 200 `created: false`.
  - `test_store_is_write_once` — `LocalEvidenceStore.put` twice same key raises `FileExistsError`; key `"../x"` raises `ValueError`.
  - `test_wipe_rehearsal_removes_only_rehearsal` — one rehearsal and one live report (different days) with evidence; wipe the rehearsal day → counts `{reports: 1, evidence: 1}`; live report and file remain.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_evidence.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (read the raw body with `await request.body()`).
- [ ] **Step 4: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: hashed write-once evidence uploads and rehearsal wipe"`

---

### Task 9: Supervisor team view and proxy reporting

**Files:**
- Create: `backend/tests/situation/test_proxy.py`
- Modify: `backend/app/situation/agent_api.py`

**Interfaces:**
- Consumes: Task 7 `submit_report`, Task 4 `races_for_unit`, `race_payload`.
- Produces:
  - `supervises(supervisor: Agent, target: Agent) -> bool` — supervisor role `ward` and target `pu` with `ward_code_of(target.assignment_code) == supervisor.assignment_code`; or supervisor `lga` and target `pu`/`ward` with `lga_code_of(target.assignment_code) == supervisor.assignment_code`.
  - `GET /api/agent/team` (ward/lga agents; PU agents 403) → `[{id, full_name, phone, role, assignment_code, unit_name, is_reserve, last_report_type, last_report_at, has_result: bool}]` for active agents they supervise, ordered by code.
  - `GET /api/agent/proxy/{agent_id}/ballot` → `{"unit": …, "races": [...], "report_types": [...]}` for the target (403 if not supervised).
  - `POST /api/agent/proxy/{agent_id}/reports` (body `ReportIn`) → `submit_report(agent=target, entered_by=supervisor)`; 403 if not supervised. Evidence for a proxy report may be uploaded by the supervisor (already allowed by Task 8's `entered_by_agent_id` rule).

- [ ] **Step 1: Write failing tests** in `test_proxy.py`:
  - `test_ward_supervisor_sees_only_own_ward` — PU agents in `17/06/01` and `17/06/02`; ward agent `17/06/01` → team lists only the first.
  - `test_lga_supervisor_sees_lga` — LGA agent `17/06` sees both.
  - `test_proxy_report_records_entered_by` — ward supervisor submits incident for its PU agent → 201; `report.agent_id == target.id`, `entered_by_agent_id == supervisor.id`, `unit_code == target.assignment_code`.
  - `test_proxy_outside_scope_403` and `test_pu_agent_cannot_use_team_403`.
  - `test_supervisor_uploads_evidence_for_proxy_report`.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/situation/test_proxy.py -v` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `.venv/bin/pytest -q && .venv/bin/ruff check .` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "situation: supervisor team view and proxy reporting"`

---

### Task 10: Private app shell (route groups, noindex, label, brand)

**Files:**
- Move: `frontend/src/app/{page.tsx,loading.tsx,error.tsx,[election],about,admin,elections}` → `frontend/src/app/(site)/` (use `git mv`)
- Create: `frontend/src/app/(site)/layout.tsx`, `frontend/src/app/robots.ts`, `frontend/src/components/UnofficialBanner.tsx`, `frontend/src/components/__tests__/UnofficialBanner.test.tsx`
- Modify: `frontend/src/app/layout.tsx`, `brand.config.json`, `backend/app/security.py` (header), `frontend/public/sw.js` (precache list only)
- Delete: `frontend/src/app/opengraph-image.tsx`, `frontend/src/app/twitter-image.tsx`, `frontend/src/components/DemoBanner.tsx`

**Interfaces:**
- Produces: root layout = `<html>`, font, `<body>` with `ServiceWorkerRegistrar` only; metadata `robots: { index: false, follow: false }`, no `openGraph`/`twitter`. `(site)/layout.tsx` renders `UnofficialBanner`, `SiteHeader`, `<main>`, `SiteFooter` (the old body chrome minus `AnalyticsTracker`). `UnofficialBanner({ rehearsal = false }: { rehearsal?: boolean })` renders "PDP agent reports — unofficial", or "REHEARSAL — simulated data" when `rehearsal`, in the existing DemoBanner style (#F4F4F4 strip, 13px #333, bold label). `robots.ts` → `{ rules: { userAgent: "*", disallow: "/" } }`. Backend adds `X-Robots-Tag: noindex, nofollow` to every response. `brand.config.json`: `productName "PDP Jigawa Situation Room"`, `shortName "Situation Room"`, `tagline "Jigawa election-day reports"`, `defaultTitle "{productName}"`, `description "Private PDP situation room for Jigawa State."`, `domain`/`contactEmail` unchanged placeholders, `credits` unchanged.

- [ ] **Step 1: Write failing test** `UnofficialBanner.test.tsx`: default renders text `PDP agent reports — unofficial`; `rehearsal` renders `REHEARSAL — simulated data`.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/components/__tests__/UnofficialBanner.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** the moves, layouts, banner, robots, brand and backend header; remove `/2027/presidential` from `sw.js` `PRECACHE_URLS`. Fix any imports broken by the move (`@/` aliases need no change).
- [ ] **Step 4: Verify** `npm run lint && npm run typecheck && npm test && npm run build` → PASS; `curl -sI` against a running backend shows `x-robots-tag: noindex, nofollow`; backend `pytest -q` PASS.
- [ ] **Step 5: Commit** — `git commit -m "frontend: private app shell, unofficial label, noindex, situation-room brand"`

---

### Task 11: Agent client libraries (session, API, i18n, checks, outbox)

**Files:**
- Create: `frontend/src/agent/types.ts`, `session.ts`, `agent-api.ts`, `i18n/en.ts`, `i18n/index.ts`, `checks.ts`, `image.ts`, `outbox.ts`, and tests `frontend/src/agent/__tests__/{i18n,checks,image,outbox,agent-api}.test.ts`
- Modify: `frontend/package.json` (dev dep `fake-indexeddb`)

**Interfaces:**
- Consumes: backend JSON from Tasks 5, 7, 8, 9.
- Produces:
  - `types.ts`: `AgentMe`, `RaceBallot`, `ReportType`, `ReportIn`, `ReportAck`, `MyReport`, `TeamMember` mirroring the backend shapes exactly (snake_case keys as sent).
  - `session.ts`: `requestPersistentStorage(): Promise<boolean>` (calls `navigator.storage.persist()` when available; called after login so Chrome does not evict queued evidence); `getDeviceId(): string` (localStorage `pdp-agent-device-id`, created with `crypto.randomUUID()` once); `getToken()/setToken(t)/clearToken()` (`pdp-agent-token`); `getCachedMe()/setCachedMe(me)` (`pdp-agent-me`).
  - `agent-api.ts`: `class AgentApiError extends Error { status: number; isNetwork: boolean }`; `login(phone, pin) → { access_token, me }`; `fetchMe()`; `postReport(body: ReportIn, proxyAgentId?: number) → ReportAck`; `putEvidence(meta: {uuid, reportUuid, kind, variant, contentType, captureTime?}, blob: Blob)`; `listMyReports()`; `fetchTeam()`; `fetchProxyBallot(agentId)`. All send `Authorization` and `X-Device-ID`; base URL from `getApiBaseUrl()` in `@/lib/api`.
  - `i18n`: `type MessageKey = keyof typeof en`; `t(key: MessageKey, vars?: Record<string, string | number>): string` with `{name}` interpolation. No language switch.
  - `checks.ts`: `resultFlags(f: { registered, accredited, rejected, total_valid, total_used, votes: Record<string, number> }, turnoutThreshold = 0.9): string[]` — same codes and order as backend Task 3.
  - `image.ts`: `fitWithin(w: number, h: number, max: number): { width: number; height: number }`; `compressImage(file: Blob, max = 1600, quality = 0.7): Promise<Blob>` (canvas → `image/jpeg`).
  - `outbox.ts` (IndexedDB db `pdp-agent-outbox` v1, stores `reports` and `evidence` keyed by `uuid`):
    - `enqueueReport(body: ReportIn, proxyAgentId?: number): Promise<void>`; `enqueueEvidence(meta, blob): Promise<void>`
    - `listOutbox(): Promise<{ reports: OutboxReport[]; evidence: OutboxEvidence[] }>`; `pendingCount(): Promise<number>`
    - `flush(api = { postReport, putEvidence }, now = Date.now()): Promise<{ sent: number; failed: number; pending: number; authRequired: boolean }>` — sends due reports first, then previews, then originals; evidence only after its report is `sent`. Item states `pending | sent | failed`. Network error, 5xx, 429 and `409` whose detail is `"Reporting is not open"` → stop the flush, item stays pending with `attempts += 1`, `nextAttemptAt = now + max(retryAfterMs, min(300_000, 5_000 * 2 ** attempts))` (`retryAfterMs` from the `Retry-After` header on 429, else 0). 401 → stop, everything stays pending, `authRequired: true`. 413/415/422/403 and any other 409 → that item `failed` with the server `detail`, continue. 2xx → `sent`. **Single-flight:** concurrent `flush()` calls share the one in-progress promise.
    - `useOutbox()` React hook (in `outbox.ts` or `useOutbox.ts`) exposing `{ pending, failed, flushing, flushNow }`, flushing on mount, on the `online` event, every 30 s and after each enqueue.

- [ ] **Step 1: Write failing tests:**
  - `i18n.test.ts`: no empty values in `en`; `t("outbox.waiting", { n: 3 })` returns `"3 waiting to send"`; a missing var leaves `{n}` visible rather than throwing.
  - `checks.test.ts`: the same seven `Figures` cases as backend Task 3 give identical arrays.
  - `image.test.ts`: `fitWithin(4000, 3000, 1600)` → `{1600, 1200}`; `fitWithin(800, 600, 1600)` → unchanged; `fitWithin(3000, 4000, 1600)` → `{1200, 1600}`.
  - `outbox.test.ts` (`import "fake-indexeddb/auto"`, fake api):
    - `sends reports before evidence and evidence after its report`
    - `network error keeps item pending with backoff`
    - `flush keeps items pending and reports authRequired on 401`
    - `413 on an original marks only that item failed and continues`
    - `queued items survive re-opening the database` (close and reopen db, items still listed)
    - `5xx and 429 keep items pending; 429 honours Retry-After`
    - `409 Reporting is not open stays pending; other 409 fails`
    - `concurrent flush calls send each item once`
  - `agent-api.test.ts`: `postReport` sends `X-Device-ID` and bearer token; a `fetch` rejection becomes `AgentApiError` with `isNetwork: true`.
- [ ] **Step 2: Run** `npx vitest run src/agent` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (`npm i -D fake-indexeddb`).
- [ ] **Step 4: Run** `npx vitest run src/agent && npm run typecheck && npm run lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "agent: session, API client, string dictionary, checks and offline outbox"`

---

### Task 12: Agent app — login, home and simple reports

**Files:**
- Create: `frontend/src/app/agent/layout.tsx`, `frontend/src/app/agent/page.tsx`, `frontend/src/agent/route.ts`, `frontend/src/agent/AgentApp.tsx`, `frontend/src/agent/components/{AgentShell,LoginView,HomeView,OutboxBar,ReportForm,CheckinForm,OpeningForm,AccreditationForm,CloseForm}.tsx`, tests `frontend/src/agent/__tests__/route.test.ts`, `frontend/src/agent/components/__tests__/{OutboxBar,OpeningForm,CheckinForm}.test.tsx`

**Interfaces:**
- Consumes: Task 11 libs.
- Produces:
  - **The whole agent app is one route, `/agent`** (static, `dynamic = "force-static"`), so a single cached page plus its chunks works fully offline — including forms never opened before. Screens are switched client-side by the URL hash, never by Next navigation: `route.ts` exports `type AgentRoute = { view: "login" } | { view: "home" } | { view: "report"; type: ReportType; proxy?: number } | { view: "reports" } | { view: "team" }`, `parseRoute(hash: string): AgentRoute` (`""`/`"#/"` → home; `"#/report/incident?proxy=12"` → report incident proxy 12; unknown → home) and `routeHref(r: AgentRoute): string`; `AgentApp` listens to `hashchange`. Form components are imported statically (no `next/dynamic`/lazy) so all code arrives with the first online visit. No site header/footer, mobile-first at 360 px, tap targets ≥ 44 px, numeric inputs `inputMode="numeric"`, labels via `t()`.
  - `AgentShell`: top bar ("PDP Situation Room · Agent"), `UnofficialBanner` (`rehearsal` when `me.election_day.status === "rehearsal"`), `OutboxBar`. Shows the login view when no token.
  - `OutboxBar({ pending, failed, onRetry })`: "All sent" / "{n} waiting to send" / "{n} could not be sent — tap to see why".
  - Login: phone + 6-digit PIN; shows the server messages for 401/423 (with minutes remaining) and 403 device mismatch; on success stores token and `me`, calls `requestPersistentStorage()`, goes to home.
  - Home: unit card (`name`, code, ward, LGA), election day + status, checklist of `me.report_types` with a ✓ and WAT time for the latest submitted of each type (from `listMyReports` merged with outbox), "Report an incident" always prominent; for ward/lga agents a "My team" link. When `me.election_day` is null: "Reporting is not open yet".
  - `ReportForm` wrapper: builds `ReportIn` (`uuid = crypto.randomUUID()`, `device_time = new Date().toISOString()`, GPS via `navigator.geolocation.getCurrentPosition` with 10 s timeout, nulls on failure), calls `enqueueReport`, then `flushNow`, then shows "Saved — will send when there is signal" and returns home.
  - `CheckinForm`, `OpeningForm`, `AccreditationForm`, `CloseForm` produce the payloads of backend Task 7 exactly.

- [ ] **Step 1: Write failing tests:**
  - `route.test.ts`: `parseRoute("")` → home; `parseRoute("#/report/incident?proxy=12")` → `{view:"report", type:"incident", proxy:12}`; `parseRoute("#/report/bogus")` → home; `parseRoute(routeHref(r))` round-trips for every view.
  - `OutboxBar.test.tsx`: `pending=3` shows "3 waiting to send"; `pending=0, failed=0` shows "All sent"; `failed=1` shows the retry text.
  - `OpeningForm.test.tsx`: fill BVAS present/working and times → `onSubmit` receives `{ officials_arrived_at: "07:45", bvas_present: true, bvas_working: false, … }` with only backend keys.
  - `CheckinForm.test.tsx`: with geolocation mocked to fail, submitting enqueues a report with `lat: null, lon: null`.
- [ ] **Step 2: Run** `npx vitest run src/agent/components` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces, reusing the site's type scale and colours (no new design language).
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test && npm run build` — Expected: PASS; build output lists `/agent` as static (○).
- [ ] **Step 5: Commit** — `git commit -m "agent: login, home checklist and opening/accreditation/close/check-in reports"`

---

### Task 13: Agent app — incidents with media, EC8A results, collation

**Files:**
- Create: `frontend/src/agent/components/{IncidentForm,MediaCapture,FiguresForm,ResultForm,CollationForm}.tsx`, tests `frontend/src/agent/components/__tests__/{IncidentForm,ResultForm}.test.tsx`

**Interfaces:**
- Consumes: Task 11 `enqueueEvidence`, `compressImage`, `resultFlags`; Task 12 `ReportForm`.
- Produces:
  - `MediaCapture({ kind, required, onChange, maxBytes = Number(process.env.NEXT_PUBLIC_EVIDENCE_MAX_BYTES ?? 15728640) })` — refuses (with a plain message) any file larger than `maxBytes` so it never sits failing with 413; `<input type="file" accept="image/*" capture="environment">` for photos; `accept="video/*"`/`audio/*` with `capture` for video/voice; shows thumbnails / file sizes; returns `File[]`.
  - On save, for each photo: enqueue `preview` (`compressImage`) and `original` (the untouched `File`), both with the same `reportUuid` and `captureTime = file.lastModified` ISO; video/audio enqueue `original` only.
  - `IncidentForm`: category list (16, labelled via i18n), severity preselected `critical` for `violence` and `ballot_snatching`, else `high`; description; ongoing toggle; optional media (photo/video/voice).
  - `FiguresForm({ parties, value, onChange })`: registered, accredited, rejected, total valid, total used, then one row per ballot party (PDP first if present, then ballot order), all default empty; live warnings from `resultFlags` in plain words (e.g. "More votes used than voters accredited — check the sheet"), never blocking.
  - `ResultForm`: race picker when `me.races.length > 1` (one EC8A per race; races already sent show ✓); `FiguresForm`; announced / EC60E posted / agent signed / IReV upload witnessed (Yes/No); **EC8A photo required** — Save disabled until a photo is attached. `CollationForm`: same for EC8B (ward) / EC8C (LGA) with announced + agent signed.
  - A result/collation already sent for that race opens as "Send a correction", setting `supersedes_uuid` to the latest sent uuid.

- [ ] **Step 1: Write failing tests:**
  - `IncidentForm.test.tsx`: choosing `violence` preselects `critical`; submit payload keys are exactly `category, severity, description, ongoing`.
  - `ResultForm.test.tsx`: Save disabled without photo; with photo and figures `accredited=300, total_used=305` shows the over-voting warning and still submits; payload `votes` has every ballot party (empty fields sent as 0); two evidence items enqueued (`preview`, `original`) for one photo; correction mode sets `supersedes_uuid`.
- [ ] **Step 2: Run** `npx vitest run src/agent/components` — Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test && npm run build` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "agent: incident reports with media, EC8A results with required sheet photo, collation"`

---

### Task 14: Agent app — my reports, team and proxy entry

**Files:**
- Create: `frontend/src/agent/components/{MyReportsView,TeamView,MyReportsList,TeamList}.tsx` (views wired into `AgentApp` for `#/reports` and `#/team`), tests `frontend/src/agent/components/__tests__/{MyReportsList,TeamList}.test.tsx`

**Interfaces:**
- Consumes: Task 11 `listMyReports`, `listOutbox`, `fetchTeam`, `fetchProxyBallot`; Task 12/13 forms via `routeHref({ view: "report", type, proxy: id })`.
- Produces:
  - `MyReportsList({ server: MyReport[], outbox })`: one list merging sent and queued items, newest first, each with type label, race name, WAT time, status ("Sent", "Waiting", "Could not send: <detail>"), flags in plain words, evidence count; proxy entries labelled "Entered by your supervisor".
  - `TeamList({ members })`: each PU agent with unit name/code, tap-to-call `tel:` link, last report type + WAT time, "No result yet" highlighted, and "Report for this agent" → `#/report/<type>?proxy=<id>`. In proxy mode the form header reads "Entering for {name} — {unit}" and uses `fetchProxyBallot` for races/types.
- [ ] **Step 1: Write failing tests:** `MyReportsList` shows a failed outbox item's detail and orders newest first; `TeamList` renders `tel:+2348…` and marks members with `has_result: false` as "No result yet".
- [ ] **Step 2: Run** `npx vitest run src/agent/components` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test && npm run build` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "agent: my reports, supervisor team view and proxy entry"`

---

### Task 15: Admin pages — agents and election days

**Files:**
- Create: `frontend/src/app/(site)/admin/agents/page.tsx`, `frontend/src/app/(site)/admin/election-days/page.tsx`, `frontend/src/components/{AdminAgentsClient,AdminElectionDaysClient}.tsx`, `frontend/src/lib/situation-admin-api.ts`, tests `frontend/src/components/__tests__/AdminAgentsClient.test.tsx`
- Modify: admin navigation in the existing admin shell (link the two pages)

**Interfaces:**
- Consumes: Tasks 4, 6, 8 admin endpoints; existing `AdminAuthShell` and staff token handling in `@/lib/api`.
- Produces:
  - `situation-admin-api.ts`: `importAgents(csv)`, `listAgents(params)`, `resetPin(id)`, `releaseDevice(id)`, `patchAgent(id, body)`, `listElectionDays()`, `createElectionDay(body)`, `setDayStatus(slug, status)`, `addRace(slug, body)`, `wipeRehearsal(slug)`.
  - Agents page: paste CSV or pick a `.csv` file → split into batches of 500 data rows (header repeated, `line_offset` set) sent one after another with a progress line ("Batch 3 of 10") → merged result: table of created agents with PINs and a **"Download PIN sheet (CSV)"** button (shown once, warning that PINs cannot be shown again) plus the errors list with line numbers; roster table with filters (LGA, role, search), paging, and row actions Reset PIN (shows new PIN in a dialog), Release phone, Deactivate.
  - Election days page: list days with status and races; create day; add race (office, constituency for senate/reps, candidates as party + name rows); status buttons following the allowed transitions; "Wipe rehearsal data" with a typed confirmation of the day slug.
  - Plain tables and text buttons with 1 px #333 border per DESIGN-V2; no new visual language.
- [ ] **Step 1: Write failing test** `AdminAgentsClient.test.tsx`: after a mocked import returning 2 created + 1 error, the PIN table shows both PINs, the error shows "Line 3", and the download button produces CSV text `full_name,phone,role,assignment_code,pin` with 2 data rows; a 1,200-row CSV is sent as 3 calls with `line_offset` 0, 500, 1000.
- [ ] **Step 2: Run** `npx vitest run src/components/__tests__/AdminAgentsClient.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test && npm run build` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "admin: agent import/roster and election-day setup pages"`

---

### Task 16: Installable offline agent app, end-to-end test and docs

**Files:**
- Create: `frontend/public/agent.webmanifest`, `frontend/e2e/agent-offline.spec.ts`
- Modify: `frontend/public/sw.js`, `frontend/src/app/agent/layout.tsx` (metadata `manifest: "/agent.webmanifest"`, `themeColor`), `backend/scripts/e2e_setup.py`, `README.md`, `backend/.env.example`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `agent.webmanifest`: `name "PDP Situation Room — Agent"`, `short_name "PDP Agent"`, `start_url "/agent"`, `scope "/agent"`, `display "standalone"`, icons from `/icon`.
  - `sw.js`: `CACHE_VERSION = "pdp-shell-v2"`; precache `/agent` and `/agent.webmanifest`; `/_next/static/` chunks are already cache-first (so the agent page's chunks are cached on the first online visit); navigation fallback for any `/agent*` URL → cached `/agent` (not `/`); `/api/` still never cached.
  - `e2e_setup.py`: after the existing demo seed, run `seed_jigawa`, create live day `e2e-gov` with a governorship race (`PDP`, `APC`), create PU agent `+2348030000099` on `17/06/01/003` with PIN from env `E2E_AGENT_PIN` (generated in `playwright.config.ts` like the admin password), and write `agentPhone`/`agentPin` into the fixture JSON.
  - `agent-offline.spec.ts` — `agent reports an incident offline and it syncs when back online`: log in at `/agent` (login view) → home shows "Dagwaje Pri. School"; `context.setOffline(true)`; only now open the incident form (proves forms work offline without having been opened online) and submit an incident (`violence`, description "E2E test"); outbox bar shows "1 waiting to send"; reload the page while offline → home still renders from cache and still shows "1 waiting to send"; `setOffline(false)`; within 40 s the bar shows "All sent"; `GET /api/agent/reports` with the agent token returns one incident.
  - README: new "Situation room (Jigawa)" section — what the branch is, how to seed (`python -m app.bootstrap`), create a day, import agents (CSV header), install the agent app on Android (open `/agent` in Chrome → "Add to Home screen"), offline behaviour, rehearsal wipe, new env vars. `.env.example`: the new settings with defaults.
- [ ] **Step 1: Write the e2e spec** above.
- [ ] **Step 2: Run** `cd frontend && npx playwright test e2e/agent-offline.spec.ts` — Expected: FAIL (manifest/precache/fixture missing).
- [ ] **Step 3: Implement** manifest, SW, setup script, docs.
- [ ] **Step 4: Run** `npx playwright test e2e/agent-offline.spec.ts` → PASS; then the full gates: backend `ruff check . && pytest -q`; frontend `npm run lint && npm run typecheck && npm test && npm run build`. Run the other existing e2e specs and record which, if any, fail because of the `(site)` move — fix those that are route/selector breakage; list any remaining in the commit message for Plan 2.
- [ ] **Step 5: Commit** — `git commit -m "agent: installable offline PWA, end-to-end offline sync test, situation-room docs"`
