# PDP Jigawa Situation Room — design

Date: 2026-12-13 · Repo: `pdp-jigawa-situation-room` — a separate repository derived from `naija-live-results`, which stays untouched

## 1. Intent

The PDP governorship candidate in Jigawa wants his own source of truth on election day, independent of the
news and of INEC's collation. A party agent at every one of Jigawa's **4,522 polling units** reports everything
that happens there through a phone app — arrival of officials and materials, accreditation, incidents such as
violence and vote buying, the final EC8A result with a photo of the sheet — and ward/LGA collation agents report
the collated EC8B/EC8C figures. A private situation room shows it live: who is leading on our agents' figures,
where trouble is, which units have gone silent, and where INEC's collated figures differ from what our agents saw
at the polling units. Every report is kept as tamper-evident evidence for a possible tribunal petition.

Success looks like: on election night the candidate can see, from his own agents, the result in every LGA with
known coverage, every critical incident within minutes of it being reported, and a list of collation
discrepancies backed by photographed result sheets.

## 2. Goals, non-goals, anti-goals

**Goals**
- Agent app for polling-unit, ward and LGA agents: works on cheap Android phones, offline-first, English only.
- Full election-day timeline per polling unit: check-in → opening → accreditation → incidents → close → EC8A result.
- Collation monitoring: EC8B (ward), EC8C (LGA), EC8D (state) figures compared against the sum of our EC8As.
- Situation room dashboard in this platform's existing design, Jigawa only, with a big-screen **Principal view** for the candidate.
- Evidence vault: original photos hashed and never altered; reports append-only; exportable evidence pack per unit/ward/LGA.
- Rehearsal mode: simulate all 4,522 agents for training and load testing, wiped cleanly before the real day.

**Non-goals (v1)**
- Anything public. No public pages, no SEO, no public results.
- Other states. National results, the presidential 25%-in-24-states tracker, public analytics.
- Automatic reading of INEC IReV result-sheet images (see §9 — manual entry in v1, OCR is a stretch goal).
- SMS reporting — decided against: all reporting goes through the platform (no-data fallback is supervisor proxy entry, §6.6).
- Hausa or other languages (decided: English only; all agent strings live in one dictionary so a translation, e.g. via Google Translate, can be added later).
- Native Play Store app.

**Anti-goals — failure even if it works**
- A dashboard that looks confident when coverage is thin. Every result figure carries "% of PUs reported" beside it.
- Any number that can be silently changed. Corrections are new versions; the original stays visible to staff.
- Rehearsal/simulated data appearing on election day, or real data mixed with simulated data.
- Agents able to see or edit other units' reports; leaked agent phone numbers; a guessable login.
- Presenting agent figures as official. Labelled "PDP agent reports — unofficial" everywhere.

## 3. Constraints and facts

- Geography (already in repo, real INEC codes): 27 LGAs, 287 wards, 4,522 PUs (`backend/app/data/inec-wards.json`,
  `frontend/public/geo/pus/jigawa/*.json`, ward polygons in `frontend/public/geo/wards/jigawa/`). PU code format `17/LL/WW/PPP`.
  The PU count is the coverage denominator.
- Constituencies: Jigawa's 3 Senatorial Districts and 11 Federal Constituencies are mapped to LGAs from real delimitation data
  (`delimitation-federal.csv`). The 30 **State Assembly constituencies are demo-generated** in this repo — the real INEC
  list (constituency → LGA/wards) must be loaded before governorship day. Until then PU agents still report the
  State Assembly EC8A; only the per-constituency roll-up waits.
- No invented numbers on this branch: the seed loads real geography only. Per-PU registered voters are not in the dataset;
  agents enter them from the EC8A (pre-filled only if a real INEC per-PU register is loaded later).
- Elections are data, not code. Presidential + National Assembly and Governorship + State Assembly fall on
  different days; an **Election Day** groups the races voted on that day. Agents report on all races on the ballot that day,
  one EC8A per race. Governorship is the race given pride of place.
- Governorship winner rule (Constitution s.179(2)): most votes **and** ≥25% of votes cast in at least two-thirds of
  LGAs = **18 of 27**. Otherwise a further election (s.179(3)–(4)). The tracker replaces the presidential 24-of-37 tracker.
- Connectivity: rural Jigawa has patchy 2G/3G. The app must save everything locally and send when signal returns.
- Peak load: ~4,500 results with photos arriving roughly 15:00–20:00 WAT, plus incidents all day.
- Data protection: agent names/phone numbers are personal data (Nigeria Data Protection Act 2023): staff-only, minimal, deletable after the cycle.
- Elections are early 2027 — agent recruitment and training must happen on a working system weeks before, so the agent app and admin ship first.

### Changes to SPEC.md hard rules on this branch
| Rule on `main` | On this branch |
|---|---|
| "Demo data – not real election results" banner on every page | Replaced by a persistent label **"PDP agent reports — unofficial"**; in rehearsal mode a distinct **"REHEARSAL — simulated data"** banner. |
| Never present invented numbers as real results | Holds: simulated data exists only in rehearsal mode, flagged in the DB and wiped before go-live. |
| Public site, footer with InnovaTech credit | Whole app behind login, `noindex`, no sitemap/OG images. InnovaTech credit stays in the footer. |
| Results auto-published from monitored web sources | Data comes from authenticated agents; web ingestion adapters are kept but disabled. |

## 4. Approaches (decided)

- **A. Convert this platform on a branch (chosen).** Reuses the FastAPI backend, auth, SSE live updates, cache,
  results engine, anomaly checks, maps and the full Jigawa PU dataset; adds agents, reports and evidence. One system to run.
- B. New project copying only the look — cleaner, but rebuilds maps, drill-down, auth and live updates; too slow for 2027.
- C. Off-the-shelf collection (KoboToolbox/ODK) feeding this dashboard — strong offline forms, but weak control
  of agent↔PU assignment, supervisor review and evidence integrity.
- Agent app is an installable **PWA** inside the same Next.js frontend (`/agent`) — no Play Store, one deploy. (My call.)

## 5. People and roles

| Role | Count (approx.) | Can do |
|---|---|---|
| PU agent | 4,522 (+ reserves) | Report for their one assigned PU only. See their own submissions. |
| Ward supervisor / collation agent | 287 | Report EC8B for their ward; see and review their ward's PU reports; enter on behalf of an agent ("proxy", labelled). |
| LGA coordinator / collation agent | 27 | Report EC8C; see their LGA; review; proxy entry. |
| Situation room desk | ~10–30 | See everything; triage incidents; verify/flag results; enter IReV figures; call agents. |
| Principal | a few | Read-only Principal view and drill-down. No agent phone numbers. |
| Admin | 1–3 | Import/assign agents, reset PINs, configure election days/races/parties, rehearsal on/off, exports. |

Existing `AdminUser` roles (viewer|reviewer|admin) become staff roles (principal|desk|admin). Field agents and
supervisors are a separate `Agent` table with a scoped assignment (PU, ward or LGA).

## 6. Agent app (`/agent`, PWA)

### 6.1 Login and device
- Phone number + 6-digit PIN issued by admin. Lockout after 5 failures per phone (15 min, escalating); rate limit per IP.
- Account binds to the first device that logs in (device id in local storage + token claim); admin can release the binding.
- Long-lived agent token (election-day duration) so agents are not logged out offline; scope = their assignment. Revocable.
- Home screen shows the assigned unit: "PU 17/06/01/003 — Dagwaje Pri. School, Ward 01, Dutse" and the task checklist for today.

### 6.2 Polling-unit agent reports (all timestamped on device + server, GPS attached when available)
1. **Check-in** — "I am at my polling unit". GPS distance from the PU's location recorded (not blocking: many PU locations are approximate).
2. **Opening** — times INEC officials and materials arrived; BVAS present and working (Y/N); accreditation start time; security present; other party agents present; result sheets (EC8A) present.
3. **Accreditation updates** — optional mid-day counts (voters accredited so far), queue size.
4. **Incident** — any time, any number. Category, severity, short description, optional photo/video/voice note, "still ongoing?" Categories:
   violence/thuggery · ballot box snatching · vote buying · voter intimidation · BVAS failure/bypass · late/missing materials ·
   officials absent/late · agent denied access/expelled · underage voting · multiple voting · voters' names missing ·
   PU relocated without notice · result not announced/posted · result sheet altered · security misconduct · other.
   Severity: Critical (life/ballot at risk) · High · Medium · Low. Some categories default to Critical (violence, box snatching).
5. **Close** — voting ended time; people still in queue at close.
6. **Result (EC8A), one per race on the ballot** — registered voters (as printed on the EC8A), accredited (BVAS),
   rejected, total valid, total used; votes per party (parties on ballot for that race, PDP first);
   **photo of the signed EC8A required**; was result announced and posted (EC60E)? did the agent sign? was it uploaded to IReV in your presence?
   On-device arithmetic checks warn before sending (party votes must sum to total valid, etc.) but never block — a wrong sheet is itself evidence.

### 6.3 Collation agents
- Ward: EC8B per race (party totals, accredited, rejected, valid) + photo. LGA: EC8C. State: EC8D (entered by desk/admin).
- Same incident reporting as PU agents (collation centres are where most disputes happen).

### 6.4 Offline and sync
- Every report gets a UUID on the device (idempotency key); the server treats re-sends of the same UUID as one report.
- Reports and photos queue in IndexedDB; a visible outbox ("3 waiting to send") retries with backoff whenever online.
- Photos compressed on the device to ~1600px for the preview **and** the original is sent separately when bandwidth allows;
  the preview's hash and the original's hash are both recorded. The original is what goes into evidence packs.
- App shell cached by the service worker so the app opens with no signal. (The current `ServiceWorkerRegistrar` only registers in production builds — offline testing must use a production build.)

### 6.5 Language and usability
- English only (decided 2026-12-13). All agent UI strings in one dictionary file so a translation can be added later without touching screens.
- Large tap targets, numeric keypads, one task per screen, works on Android 8+ Chrome at 360px width.

### 6.6 No-data fallback
- Agent calls their ward supervisor, who enters the report as **proxy** (marked "entered by supervisor X on behalf of agent Y").
  Photo follows when the agent gets signal. No SMS channel (decided).

## 7. Backend

### 7.1 New data (SQLModel + Alembic, Postgres in production)
- `ElectionDay` (date, name, status: setup|rehearsal|live|closed) and existing `Race` linked to it; `Party`/candidate list per race.
- `Agent` (name, phone, PIN hash, role: pu|ward|lga, assignment code, device binding, active, reserve flag).
- `Report` (uuid, agent, unit code, level pu|ward|lga|state, type checkin|opening|accreditation|incident|close|result,
  election_day, race (for results), payload JSON validated by a per-type Pydantic schema, device_time, server_time, GPS,
  entered_by (proxy), supersedes (previous version uuid), review status: new|verified|flagged|rejected, is_simulated).
- `ResultFigures` — normalised numbers from result reports (per party) for fast aggregation; one current row per (unit, race), history via `Report.supersedes`.
- `Incident` view/table — status open|acknowledged|escalated|resolved, assignee, notes thread, linked report.
- `Evidence` (report, kind photo|video|audio, storage key, sha256, bytes, original filename, EXIF capture time, preview key).
- `IrevFigures` — desk-entered INEC/IReV numbers per unit and race, with who entered them.
- `AuditLog` (exists) — extended to every staff action and every agent login.

### 7.2 Rules
- **Append-only.** No report is ever updated or deleted; a correction is a new report with `supersedes`. Staff see the history.
- **Evidence integrity.** SHA-256 of the received bytes computed on arrival, stored with server time; originals in
  object storage (private Vercel Blob in production, local disk in dev) with write-once keys; previews separate.
- **Checks producing flags (reuse `ingest/anomalies.py` / `results/engine.py` style pure functions):**
  over-voting (total used > accredited), accredited > registered, party votes ≠ total valid, valid + rejected ≠ total used,
  turnout above a configurable threshold (default 90%), result from a PU with an open Critical incident,
  check-in far from PU location, EC8B ward total ≠ sum of our EC8As in that ward (beyond tolerance, with % of PUs we have),
  EC8C ≠ sum of EC8Bs/EC8As, our figures ≠ IReV figures where entered.
- **Silence detection.** A PU with no check-in by 09:00 WAT, or no result by 2 hours after its close report (configurable), shows as "silent".
- **Scoping.** Agent tokens may only write to their assignment; supervisor tokens read only their ward/LGA; enforced server-side.

### 7.3 API (additions)
- `/api/agent/login`, `/api/agent/me`, `POST /api/agent/reports` (idempotent), `POST /api/agent/evidence` (chunked/resumable upload).
- `/api/room/overview`, `/api/room/results?race=&level=&code=`, `/api/room/coverage`, `/api/room/incidents`, `/api/room/discrepancies`,
  `/api/room/units/{code}` (timeline + evidence), `/api/room/stream` (SSE: report, incident, flag events).
- `/api/admin/agents` (CSV import/export, assign, reset PIN, release device), `/api/admin/election-days`, `/api/admin/rehearsal` (start, wipe),
  `/api/admin/evidence-pack?level=&code=` (ZIP: PDF summary + originals + manifest of hashes).

## 8. Situation room dashboard (staff login, existing NPR-style design)

- **Principal view** (`/room/principal`, big screen, auto-refresh, large type, no clutter): governorship leader board on our figures (PDP vs others: votes, %),
  "% of PUs reported", LGA map of Jigawa coloured by leader, 18-of-27 LGA rule tracker (LGAs where PDP ≥25%),
  count of open Critical incidents with the latest three, collation discrepancies count, turnout. Race switcher for other races.
- **Results** — Jigawa → LGA → ward → PU drill-down (reusing state/LGA/ward/PU pages and maps). Each PU shows our EC8A with the photo,
  flags, version history, IReV figures if entered, and an IReV link by PU code.
- **Coverage** — map of all 4,522 PUs as dots: not checked in / checked in / opened / result in / silent / incident. Counts per LGA. Click → unit timeline and agent phone (desk only).
- **Incidents** — live queue sorted by severity then time; acknowledge, assign, escalate (legal / security liaison), resolve, notes. Critical incidents also flash a banner on every room screen.
- **Collation** — ward and LGA tables: our sum of EC8As vs their EC8B/EC8C, difference, coverage behind our sum, photo of their sheet.
- **Agents** (admin/desk) — roster, assignment, last seen, device, PIN reset, import.
- **Evidence** — search by unit; download evidence pack.
- Everything carries "PDP agent reports — unofficial", times in WAT, and coverage beside every total.

## 9. INEC IReV comparison
IReV publishes PU result **images**; the existing `inec_irev` adapter is a stub. v1: desk staff open the IReV link
for disputed units and type the figures into `IrevFigures`, which then drives mismatch flags. Stretch: run the existing
`llm_extraction` adapter over IReV images to pre-fill figures for staff to confirm. No automatic IReV alerts are promised in v1.

## 10. Rehearsal mode
- Admin switches an election day to rehearsal: a simulator (built on `demo_simulator`) creates synthetic agents' reports across all 4,522 PUs over compressed time,
  including incidents and planted discrepancies, so the desk can train and the system can be load-tested.
- Real agents can also submit in rehearsal (training day); all rehearsal rows are `is_simulated`/rehearsal-tagged and removed by "wipe rehearsal", which is logged.
- Switching to live requires the wipe; a live day refuses simulated writes.

## 11. Security and operations
- All routes behind auth; `noindex`; strict CORS; existing security headers, rate limits and body limits; uploads type/size checked.
- Hosted on **Vercel** (decided 2026-12-13, replacing AWS): the API (FastAPI) and the website (Next.js) are two Vercel projects; Postgres on Neon, evidence in a private Vercel Blob store (write-once keys, SHA-256 recorded on arrival), Redis on Upstash (shared rate limits, pub/sub for live updates across function instances). Pro plan for 15 MB evidence uploads. Setup: `docs/deploy-vercel.md`. Backups are part of phase 7.
- Daily DB backup and evidence bucket replication during the election window.
- Remove public analytics tracker and public pages from this branch.

## 12. Build order (phases)
1. **Foundation** — Jigawa-only scope (real geography seed, no demo numbers), private app shell, staff roles, `ElectionDay`/race/party config, Postgres readiness.
2. **Agents and agent app** — agent model, CSV import + assignment, login/device binding, PWA with offline outbox, all PU report types, English. (Needed first for training.)
3. **Evidence** — uploads, hashing, storage, previews.
4. **Situation room** — results aggregation + flags, coverage, incidents queue, Principal view, live stream.
5. **Collation** — ward/LGA agent reports, discrepancy tables, IReV manual entry.
6. **Rehearsal** — simulator, wipe, load test at full scale.
7. **Evidence packs and hardening** — ZIP/PDF export, audit review, security pass.

## 13. Calls I made (check these)
- Work in the separate repo `pdp-jigawa-situation-room`; `naija-live-results` stays untouched.
- PWA, not a Play Store app.
- Both election days supported; governorship is the headline race.
- English only; no SMS — decided by you on 2026-12-13. Hosting: AWS at first, then changed by you the same day to Vercel.
- Principal view shows no agent personal data.
- IReV comparison is manual entry in v1.
- Registered voters per PU entered by agents from the EC8A, not pre-filled from demo data.

## 14. Left to the builder
Exact screen layouts within the existing design system, table/column naming, storage library, PDF generation library,
upload chunk size, silence thresholds' defaults (configurable), simulator details, and test strategy (pytest + Vitest + Playwright, as today).
