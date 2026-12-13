# Situation Room — Plan 2: The Room (live map, coverage, results, incidents, Principal view)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff open a private, live situation room for Jigawa. It has:
- a map of the 27 LGAs and all 4,522 polling units, coloured by what our agents report;
- a feed of the latest updates;
- the governorship tally with coverage beside every number, and the 18-of-27 LGA tracker;
- an incident queue the desk can work;
- a unit timeline with photos;
- a big-screen Principal view for the candidate.

Reports that arrive for the wrong day are set aside for review, never lost.

**Architecture:**
- **Backend.** A new package `backend/app/situation/room/` computes everything **on read** from the append-only `Report` rows plus a new append-only `DeskAction` table, using pure functions (counting, aggregation, coverage). These are wrapped by a snapshot loader with a cheap DB watermark.
- **Room API.** `/api/room/*` answers `304 Not Modified` when nothing changed.
- **Live updates.** The frontend **polls** with ETags instead of SSE: Vercel functions are capped at 60 s, and without Redis there is no fan-out between instances.
- **Frontend.** A new `/room` area inside the `(site)` layout and a full-screen `/principal` page. Both share one lean `JigawaMap` (d3-geo) and one `useRoomPoll` hook. `/` redirects to `/room`.
- **Cleanup.** Inherited national endpoints and admin tabs are removed at the end.

**Tech Stack:**
- Backend: Python 3.13, FastAPI, SQLModel, Alembic, pytest.
- Frontend: Next.js 15 App Router, React 19, TypeScript, Tailwind v4, d3-geo (already a dependency), Vitest + Testing Library, Playwright.
- No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-jigawa-situation-room-design.md`, sections:
- §2 anti-goals;
- §3 geography and the 18-of-27 rule;
- §5 roles;
- §7.1–7.3 room parts: rules, silence, scoping;
- §8 the dashboard;
- §11 security.

Out of scope, for later plans:
- **P3:** the collation discrepancy tables (EC8B/EC8C vs our sum), IReV manual entry, the real State Assembly delimitation.
- **P4:** the rehearsal simulator.
- **P5:** evidence packs (ZIP/PDF) and hardening.

## Global Constraints

- **Where to work.** Work only in `pdp-jigawa-situation-room`, in the worktree made at Setup; never in `naija-live-results`.
- **Never** push, add remotes, deploy, or merge to `main` without the user's explicit yes.
- **Never commit** `.env`, keys, `*.db`, or `backend/data/evidence/`.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Jigawa only.** INEC state code `17`, slug `jigawa`; 27 LGAs, 287 wards, 4,522 PUs.
  - Code formats: PU `17/LL/WW/PPP`, ward `17/LL/WW`, LGA `17/LL`.
- **No invented numbers.**
  - Every total comes from counted agent reports.
  - A figure with no reports shows "—", never 0%.
  - No seed or demo results.
- **Labels.**
  - Every room screen shows **"PDP agent reports — unofficial"**.
  - A rehearsal day shows **"REHEARSAL — simulated data"**.
  - Every result total shows **"% of PUs reported"** beside it.
- **Times.** Shown in WAT with a "WAT" label; stored in UTC.
  - Day-relative rules (09:00 check-in, close + 2 h) are computed in `Africa/Lagos`.
- **Append-only.**
  - No endpoint updates or deletes a `Report`, `Evidence` or `DeskAction`.
  - Review, quarantine release and incident progress are new `DeskAction` rows.
- **Roles.** Staff roles are `principal` (read-only), `desk` and `admin`. `reviewer` and `viewer` remain as legacy aliases.
  - Principal responses contain **no agent name, phone, PIN or device id**.
- **Copy.** UI copy in British English. Agent-app strings live in `frontend/src/agent/i18n/en.ts`.
- **Hosting.** Vercel Hobby today: a 4.4 MB evidence cap and no cron. Nothing may depend on Redis or a background worker; Redis is optional.
- **Quality gates** (all must pass at the end of every task that touches them):
  - backend: `ruff check .`, `pytest`;
  - frontend: `npm run lint`, `npm run typecheck`, `npm test`;
  - `npm run build` and `npx playwright test`: run in the worktree only, never in the main checkout while its dev server runs.
- **Test command environment:**
  - frontend tests need `NODE_OPTIONS=--no-experimental-webstorage`;
  - Playwright needs `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$HOME/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell`.

## Review Focus

1. **Many room screens behind one office IP** (one NAT) polling every 15 s must not hit the per-IP public limit. Room requests are limited per signed-in staff user.
   - Test: Task 4, `test_room_screens_sharing_ip_are_limited_per_user`.
2. **The Principal must never receive agent personal data.**
   - Test: Task 4, `test_principal_payloads_contain_no_agent_pii`. It asserts on the raw JSON text of every room endpoint.
3. **A quarantined, rejected or rehearsal-tagged report never moves a live total.**
   - Tests: Task 2, `test_quarantined_rejected_and_rehearsal_reports_are_not_counted`; Task 1, `test_quarantined_report_is_stored_and_excluded`.
4. **Two agents sending different results for the same PU and race are never summed.** One counts, and the unit is marked `conflict`.
   - Test: Task 2, `test_conflicting_heads_count_once_and_flag_conflict`.
5. **The big screen's sign-in expires mid-session.** The last data stays on screen with a "Signed out — sign in again" bar, not a blank or crashed page.
   - Test: Task 5, `keeps last data and shows sign-in bar on 401`.

## Setup (before Task 1)

1. **Make the worktree:**
   ```
   cd /home/consigliere/Desktop/PDP_situation_room/pdp-jigawa-situation-room
   grep -qx '.worktrees/' .gitignore || (echo '.worktrees/' >> .gitignore && git add .gitignore && git commit -m "gitignore worktrees" )
   git worktree add .worktrees/p2-room -b p2-situation-room jigawa-only
   ```
2. **Install dependencies:**
   - in `.worktrees/p2-room/frontend`, run `npm ci`;
   - in `.worktrees/p2-room/backend`, run `python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt -r requirements-dev.txt`. If there is no `requirements-dev.txt`, install `pytest ruff` too.
3. **Baseline:** backend `pytest` passes (188 passed, 2 skipped) and frontend `npm test` passes (164).

---

### Task 1: Set aside, never refuse, reports for the wrong day

**Files:**
- Modify:
  - `backend/app/models.py`
  - `backend/app/situation/reports.py`
  - `backend/app/situation/agent_api.py`
  - `frontend/src/agent/outbox.ts`
  - `frontend/src/agent/components/MyReportsList.tsx`
  - `frontend/src/agent/i18n/en.ts`
  - `frontend/src/agent/types.ts`
- Create:
  - `backend/alembic/versions/d4e1a7c9b2f0_room_quarantine_and_desk_actions.py` (adds `report.quarantine_reason` and the `desk_action` table used from Task 7)
- Test:
  - `backend/tests/situation/test_reports.py`
  - `frontend/src/agent/__tests__/outbox.test.ts`

**Interfaces:**
- **Produces:**
  - `Report.quarantine_reason: str | None` (indexed). Values: `"day_closed" | "other_day" | "made_in_rehearsal"`.
  - The response of `POST /api/agent/reports` gains `"quarantined": bool` and `"quarantine_reason": str | None`.
  - Table `desk_action`, model `DeskAction`:
    - `id`;
    - `report_uuid` (indexed);
    - `kind` (`"review" | "incident"`);
    - `action`: `verify|flag|reject|release|note` for review, `acknowledge|assign|escalate|resolve|note` for incident;
    - `assignee: str | None`;
    - `note: str | None` (max 1000);
    - `actor` (username);
    - `actor_role`;
    - `created_at` (indexed).
  - No update or delete paths.
- **Consumes:**
  - `open_day(session)` and `ElectionDay.status` from `app/situation/ballot.py`.

**Rules:**

| Today's refusal | New outcome |
|---|---|
| No open day, stamp names a **closed** day | **201**, attached to the stamped day, `quarantine_reason="day_closed"` |
| Open day, stamp names **another existing** day | **201**, attached to the open day, `"other_day"` |
| `rehearsal=true` arriving on a **live** day | **201**, attached to the live day, `is_rehearsal=False`, `"made_in_rehearsal"` |
| No open day and no usable stamp (no stamp, or an unknown slug) | stays **409** "Reporting is not open" |

- The outbox keeps the report pending when it gets the 409, as today. Nothing is dropped.
- Validation still runs on quarantined reports: 422 rules apply unchanged.
- The same uuid is still idempotent: resending it returns the stored report and its quarantine fields.

**Steps:**

- [ ] **Step 1: Write failing backend tests** in `test_reports.py`:
  - `test_report_for_closed_day_is_stored_quarantined`: 201, `quarantined is True`, the row has `quarantine_reason == "day_closed"` and `election_day_id ==` the closed day's id.
  - `test_report_for_other_day_is_stored_quarantined`
  - `test_rehearsal_report_on_live_day_is_stored_quarantined`: `is_rehearsal is False`.
  - `test_no_open_day_and_no_stamp_still_409`
  - `test_quarantined_resend_is_idempotent`: the second POST returns 200, has the same `quarantine_reason`, and the row count stays 1.
  - Replace the three P1 tests that expected 409 for these cases. They are the ones whose names contain `not_counted`, `different election day` and `closed`.
- [ ] **Step 2: Run them.**
  - Run: `cd backend && .venv/bin/pytest tests/situation/test_reports.py -q`
  - Expected: the new tests FAIL with 409 responses.
- [ ] **Step 3: Implement.**
  - Write the migration (down-revision = current head, from `alembic heads`) and add the `DeskAction` model.
  - Branch `submit_report` per the table above, and return the new fields from `agent_api`.
- [ ] **Step 4: Write a failing frontend test** in `outbox.test.ts`: `marks a 201 with quarantined=true as sent and held for review`. The stored item gets `heldForReview: true`.
- [ ] **Step 5: Implement the agent app side.**
  - `MyReportsList` shows `t("reports.heldForReview")`.
  - Add the string to `en.ts`: `"reports.heldForReview": "Received — the desk will check it"`.
- [ ] **Step 6: Run the gates.**
  - Run: `cd backend && .venv/bin/ruff check . && .venv/bin/pytest -q`
  - Run: `cd frontend && NODE_OPTIONS=--no-experimental-webstorage npm test && npm run lint && npm run typecheck`
  - Expected: all pass.
- [ ] **Step 7: Commit** with the message `situation: set aside wrong-day reports for review instead of refusing them`.

---

### Task 2: Counting and aggregation (pure)

**Files:**
- Create:
  - `backend/app/situation/room/__init__.py`
  - `backend/app/situation/room/counting.py`
  - `backend/app/situation/room/aggregate.py`
- Test:
  - `backend/tests/situation/room/test_counting.py`
  - `backend/tests/situation/room/test_aggregate.py`

**Interfaces:**
- **Produces:**
  - Dataclass `ResultReport(uuid, unit_code, lga_slug, ward_slug, race_id, server_time, supersedes_uuid, quarantine_reason, is_rehearsal, figures: Figures)`. `Figures` is the existing dataclass in `app/situation/checks.py`.
  - Dataclass `CountedUnit(unit_code, lga_slug, ward_slug, race_id, report_uuid, figures, state: Literal["ok","conflict"], other_uuids: tuple[str, ...])`.
  - `count_results(reports: Sequence[ResultReport], review: Mapping[str, str], *, live: bool) -> dict[tuple[str, int], CountedUnit]`. `review` maps a report uuid to its **latest** review action.
  - Dataclass `Totals(pus_reported, pus_expected, registered, accredited, rejected, total_valid, total_used, votes: dict[str,int])`. Properties:
    - `reported_share: float | None` (None when `pus_expected == 0`);
    - `turnout: float | None` (accredited / registered over reporting units; None when registered == 0);
    - `leader: str | None` (None when no votes; `"tie"` when the top two are equal).
  - `totals(units: Iterable[CountedUnit], *, pus_expected: int) -> Totals`
  - `by_lga(units, expected_by_lga: Mapping[str,int]) -> dict[str, Totals]`, and `by_ward(...)` in the same shape.
  - Dataclass `LgaRuleRow(lga_slug, share: float | None, met: bool | None, provisional: bool)`.
  - `lga_rule(lga_totals: Mapping[str, Totals], party: str, *, lgas: Sequence[str], provisional_below: float = 0.5) -> LgaRule`.
    - `LgaRule(rows, met_count, provisional_met_count, needed=18, total_lgas=27)`.
    - `share = votes[party] / total_valid`; `met = share >= 0.25`.
    - `provisional = reported_share < provisional_below`.
    - An LGA with no reports has `share=None, met=None`.
- **Consumes:** nothing new.

**Counting rule** (implement exactly; write it as the module docstring):
1. Drop a report if any of these is true:
   - it has a `quarantine_reason` (unless its latest review is `release`);
   - its latest review is `reject`;
   - `live` is true and the report `is_rehearsal`.
2. Among the rest, a report is a **head** unless another remaining report supersedes it. Because rejected and quarantined corrections were dropped in step 1, the version they replaced becomes the head again.
3. Group heads by `(unit_code, race_id)`.
   - **One head:** it counts.
   - **Several heads:**
     - the most recent head whose latest review is `verify` counts; otherwise the most recent head by `server_time` counts;
     - `state="conflict"` if any other head's figures differ from the counted one's, else `"ok"`;
     - `other_uuids` lists the others.
   - Heads are **never summed**.

**Steps:**

- [ ] **Step 1: Write failing tests** in `test_counting.py`:
  - `test_single_report_counts`
  - `test_correction_replaces_original`
  - `test_rejected_correction_restores_previous_version`
  - `test_quarantined_rejected_and_rehearsal_reports_are_not_counted`
  - `test_released_quarantined_report_counts`
  - `test_conflicting_heads_count_once_and_flag_conflict`: two agents report 300 and 450 PDP votes for one PU. The totals show 450 (the later one), not 750, and the unit is `conflict`.
  - `test_identical_duplicate_heads_are_ok_not_conflict`
  - `test_verified_head_wins_over_newer_head`
- [ ] **Step 2: Write failing tests** in `test_aggregate.py`:
  - `test_totals_sum_counted_units_and_report_share`
  - `test_no_reports_gives_none_not_zero`
  - `test_leader_and_tie`
  - `test_turnout_uses_reporting_units_only`
  - `test_lga_rule_counts_lgas_at_or_above_25_percent_of_valid_votes`: 25.0% meets the rule; 24.99% does not.
  - `test_lga_rule_marks_low_coverage_lgas_provisional`
  - `test_lga_rule_needs_18_of_27`
- [ ] **Step 3: Run them.**
  - Run: `cd backend && .venv/bin/pytest tests/situation/room -q`
  - Expected: FAIL, with an import error for `app.situation.room`.
- [ ] **Step 4: Implement** `counting.py` and `aggregate.py` with the signatures above. Use the standard library only.
- [ ] **Step 5: Run the gates.**
  - Run: `cd backend && .venv/bin/pytest tests/situation/room -q && .venv/bin/ruff check .`
  - Expected: PASS.
- [ ] **Step 6: Commit** with the message `room: counting rule and aggregation`.

---

### Task 3: Coverage and silence (pure)

**Files:**
- Create: `backend/app/situation/room/coverage.py`
- Modify: `backend/app/config.py`
- Test: `backend/tests/situation/room/test_coverage.py`

**Interfaces:**
- **Produces:**
  - New settings:
    - `SILENCE_CHECKIN_BY: str = "09:00"`;
    - `SILENCE_RESULT_AFTER_CLOSE_MINUTES: int = 120`;
    - `LGA_PROVISIONAL_BELOW: float = 0.5`;
    - `OUR_PARTY: str = "PDP"`.
  - Dataclass `UnitEvent(unit_code, report_type, server_time, severity: str | None, incident_open: bool)`.
  - `Stage = Literal["none","checked_in","opened","closed","result_in"]`
  - Dataclass `UnitCoverage(unit_code, stage: Stage, silent: bool, incident: Literal["critical","high","medium","low"] | None, last_report_at: datetime | None)`.
  - `unit_coverage(events: Sequence[UnitEvent], *, day_date: date, now: datetime, checkin_by: time, result_after_close: timedelta) -> UnitCoverage`
    - `stage` is the furthest stage reached. Accreditation reports do not change the stage.
    - `incident` is the highest severity among **open** incidents.
    - `silent` is true when either:
      - `now` in Africa/Lagos is at or after `day_date` + `checkin_by` and there is no check-in; or
      - there is a close report, no result, and `now >= close.server_time + result_after_close`.
  - `coverage_counts(units: Iterable[UnitCoverage]) -> dict[str, int]`. Keys: `none`, `checked_in`, `opened`, `closed`, `result_in`, `silent`, `incident`.
  - `map_status(u: UnitCoverage) -> str`. Precedence: incident critical/high → `"incident"`; silent → `"silent"`; otherwise the stage.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `test_stage_is_furthest_reached`
  - `test_silent_when_no_checkin_by_0900_wat`: at 07:59 UTC (08:59 WAT) not silent; at 08:00 UTC silent.
  - `test_silent_when_no_result_two_hours_after_close`
  - `test_resolved_incident_does_not_mark_unit`
  - `test_map_status_precedence`
  - `test_counts_cover_all_4522_units_including_none`. Build 4,522 units with no events: the counts total 4,522.
- [ ] **Step 2: Run them.**
  - Run: `cd backend && .venv/bin/pytest tests/situation/room/test_coverage.py -q`
  - Expected: FAIL.
- [ ] **Step 3: Implement** with `zoneinfo.ZoneInfo("Africa/Lagos")`, with `now` injected by the caller.
- [ ] **Step 4: Run the gates.** Same commands as Task 2. Expected: PASS.
- [ ] **Step 5: Commit** with the message `room: polling-unit coverage and silence`.

---

### Task 4: Room read API, snapshot, ETag polling, per-user limits, long Principal sessions

**Files:**
- Create:
  - `backend/app/situation/room/snapshot.py`
  - `backend/app/situation/room/api.py`
- Modify:
  - `backend/app/main.py`, to include the router
  - `backend/app/security.py`
  - `backend/app/auth.py`
  - `backend/app/config.py`
- Test:
  - `backend/tests/situation/room/test_room_api.py`
  - `backend/tests/test_security.py` (or the existing rate-limit test file)

**Interfaces:**
- **Consumes:** Task 2 and Task 3 functions, `DeskAction`, `open_day`, `races_for_unit`, and `get_evidence_store()`.
- **Produces.** All routes are under `/api/room`, and every one needs a staff token at role level ≥ 1: principal, desk or admin. A role gate in brackets means a higher role is needed.

  | Route | Returns |
  |---|---|
  | `GET /day` | `{day: {slug, name, date, status} \| null, races: [{id, name, office, scope_label, pus_expected}]}`. Without `?day=` the day is the open day, otherwise the most recent closed day. |
  | `GET /overview?day=&race_id=` | `{day, race, totals, by_lga: {slug: Totals}, lga_rule, coverage_counts, incidents_open: {critical, high, medium, low}, latest_critical: [≤3 incident summaries], conflicts: int, set_aside: int, watermark}`. `race_id` defaults to the governorship race. |
  | `GET /coverage?day=` | `{units: [[code, map_status, stage, silent, incident]], by_lga: {slug: counts}, watermark}` as compact arrays, about 4,522 rows. |
  | `GET /results?day=&race_id=&level=state\|lga\|ward&code=` | the totals for the children of the given unit: LGAs of the state, wards of an LGA, or PUs of a ward. For PUs: the counted figures, `state` (ok/conflict) and flags. |
  | `GET /feed?day=&after_id=` | up to 50 newest reports. Each has `{id, uuid, type, unit_code, unit_name, lga_name, server_time, severity, quarantined, summary}`. The newest-first `id` is used as the cursor. No agent fields. |
  | `GET /units/{code:path}?day=` | the timeline: every report (all versions, set-aside included), its flags, its desk actions, and evidence `{uuid, kind, content_type, size_bytes, sha256}`. The `agent` field `{name, phone}` is present **only** for desk and admin. |
  | `GET /evidence/{uuid}` | streams the original bytes with the stored content type. `Cache-Control: private, no-store`. |

- **Snapshot and polling:**
  - `snapshot.watermark(session, day) -> str` is the hash of `(day.id, day.status, max(report.id), max(desk_action.id), current UTC minute)`. The minute keeps silence moving.
  - Every GET sends `ETag: W/"<watermark>-<route-args>"` and answers 304 on `If-None-Match`.
  - The snapshot is cached in-process, keyed by the watermark, using the existing `ResultCache`.
- **Rate limits:**
  - `security.py`: paths under `/api/room/` with a valid staff token are limited under `staff:{username}` at `RATE_LIMIT_ROOM_PER_MINUTE: int = 600`.
  - Without a token, the request falls back to the public per-IP bucket.
- **Sessions:**
  - `auth.create_access_token` gives `principal` tokens `PRINCIPAL_JWT_EXPIRE_HOURS: int = 16`.
  - Other roles keep `JWT_EXPIRE_MINUTES`.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `test_overview_counts_only_counted_reports_and_shows_coverage`
  - `test_overview_without_reports_returns_nulls_not_zeros`
  - `test_coverage_lists_all_jigawa_units`: uses the test geography fixture's PU count.
  - `test_results_drilldown_state_lga_ward_pu`
  - `test_feed_returns_newest_first_and_after_id`
  - `test_unit_timeline_includes_versions_and_set_aside_reports`
  - `test_evidence_stream_requires_staff_and_returns_bytes`
  - `test_unchanged_poll_returns_304`, then `test_new_report_changes_etag`
  - `test_principal_payloads_contain_no_agent_pii`: for each endpoint above, called as a principal, the JSON text contains neither the agent's full name nor the phone digits.
  - `test_desk_sees_agent_contact_on_unit_timeline`
  - `test_room_requires_staff_token` (401 without one)
  - `test_room_screens_sharing_ip_are_limited_per_user`: two users from one IP each get 130 requests a minute without a 429.
  - `test_principal_token_lasts_16_hours`
- [ ] **Step 2: Run them.**
  - Run: `cd backend && .venv/bin/pytest tests/situation/room/test_room_api.py -q`
  - Expected: FAIL (404s).
- [ ] **Step 3: Implement** `snapshot.py`.
  - Load the day's reports in **one query per table**: reports, desk_actions, evidence metadata.
  - Build the inputs for Tasks 2 and 3, then `pus_expected` per race. Governorship = all Jigawa PUs; constituency races = the PUs in their `ConstituencyMember` LGAs/wards. Reuse `races_for_unit`'s matching rule; don't copy it.
- [ ] **Step 4: Implement** `api.py`, the rate-limit bucket and the token lifetime.
- [ ] **Step 5: Run the gates.**
  - Run: `cd backend && .venv/bin/ruff check . && .venv/bin/pytest -q`
  - Expected: all pass.
- [ ] **Step 6: Commit** with the message `room: read API with ETag polling, per-user limits, PII-free principal views`.

---

### Task 5: Room shell, polling hook, banners, and `/` → room

**Files:**
- Create:
  - `frontend/src/room/api.ts`
  - `frontend/src/room/useRoomPoll.ts`
  - `frontend/src/room/RoomShell.tsx`
  - `frontend/src/room/types.ts`
  - `frontend/src/app/(site)/room/layout.tsx`
  - `frontend/src/app/(site)/room/page.tsx` (a placeholder until Task 7)
- Modify:
  - `frontend/src/app/(site)/page.tsx`: becomes `redirect("/room")`
  - `frontend/src/components/SiteHeader.tsx`: links Room, Agent app, Desk
  - `frontend/src/components/AdminAuthShell.tsx`
- Test:
  - `frontend/src/room/__tests__/useRoomPoll.test.tsx`
  - `frontend/src/room/__tests__/RoomShell.test.tsx`
  - `frontend/src/components/__tests__/SiteChrome.test.tsx`
  - `frontend/src/app/(site)/__tests__/HomePage.test.tsx`: replace it with a redirect test

**Interfaces:**
- **Consumes:** the Task 4 routes, and the staff session keys in `AdminAuthShell` (`ADMIN_SESSION_TOKEN_KEY`).
- **Produces:**
  - `useRoomPoll<T>(path: string | null, opts?: {intervalMs?: number}) -> {data: T | null, error: string | null, signedOut: boolean, updatedAt: Date | null, loading: boolean}`.
    - Polls every `NEXT_PUBLIC_ROOM_POLL_MS` (default `15000`) and sends `If-None-Match`; on 304 it keeps `data`.
    - Pauses while `document.hidden` and refetches immediately on `visibilitychange`.
    - On 401 it sets `signedOut` and **keeps `data`**.
  - `RoomShell({active, children: (ctx: {token, role, canAct}) => ReactNode})`.
    - Uses `AdminAuthShell`'s sign-in.
    - Tabs: Overview `/room`, Coverage `/room/coverage`, Results `/room/results`, Incidents `/room/incidents`, plus a Principal view link `/principal`.
    - Shows the "PDP agent reports — unofficial" bar, the rehearsal banner when `day.status === "rehearsal"`, and the critical banner (filled in Task 10).
    - Shows the "Updated 12 s ago · WAT" indicator, with a pulsing `status-dot` while fetching.
  - In `AdminAuthShell`: `canMutate` becomes true for `desk`, `reviewer` and `admin`. The login card gets a link "Agent? Open the agent app" → `/agent`.

**Steps:**

- [ ] **Step 1: Write failing tests** in `useRoomPoll.test.tsx`, using fake timers and a stubbed fetch:
  - `polls on interval and sends If-None-Match`
  - `keeps data on 304`
  - `pauses while hidden and refetches on visible`
  - `keeps last data and shows sign-in bar on 401` (assert this one through `RoomShell`)
- [ ] **Step 2: Write failing tests** in `RoomShell.test.tsx`:
  - `shows unofficial label and rehearsal banner on rehearsal day`
  - `desk can act, principal cannot`
- [ ] **Step 3: Run them.** Expected: FAIL, with missing modules.
- [ ] **Step 4: Implement**, and update the header, home page and `AdminAuthShell` tests.
- [ ] **Step 5: Run the frontend gates.** Expected: PASS.
- [ ] **Step 6: Commit** with the message `room: shell, ETag polling hook, banners; / opens the room`.

---

### Task 6: `JigawaMap`

**Ruling: write a new lean map rather than adapting `ChoroplethMap`.**
- `ChoroplethMap` is 1,900 lines, and its props are national `UnitResult` vote shapes.
- The room needs fills by status *or* leader, plus about 4,522 dots.
- Reuse `rewindGeoJsonForD3` (`lib/geo.ts`) and `placeTooltip` (`lib/tooltip-position.ts`).

**Files:**
- Create:
  - `frontend/src/room/JigawaMap.tsx`
  - `frontend/src/room/jigawa-geo.ts`
- Test: `frontend/src/room/__tests__/JigawaMap.test.tsx`

**Interfaces:**
- **Produces:**
  - `loadLgaShapes(): Promise<FeatureCollection>` reads `/geo/states/jigawa.geojson`. Feature `properties.slug` is the LGA slug; there are 27 features.
  - `loadPuPoints(lgaSlugs: string[]): Promise<PuPoint[]>` reads `/geo/pus/jigawa/<slug>.json`, whose rows are `[code, name, ward_code, lat, lon, tier, src]`.
    - `PuPoint = {code, name, lat, lon}`; rows with no coordinates are skipped.
  - `JigawaMap(props)`. Props:
    - `lgaFill(slug) => string`
    - `lgaLabel?(slug) => string`
    - `points?: {code, lat, lon, color}[]`
    - `onSelectLga?(slug)`
    - `onSelectPoint?(code)`
    - `selectedLga?: string | null`
    - `height?: number`
    - `legend?: {label, color}[]`
    - `ariaLabel: string`
  - Rendering:
    - SVG with `geoMercator().fitSize`;
    - LGA paths are focusable buttons (`role="button"`, `aria-label` = LGA name and label);
    - dots are drawn as one `<path>` per colour group, for speed with about 4,500 dots;
    - there is a hover tooltip;
    - `map-fade-in` on load.
  - `STATUS_COLOURS: Record<"none"|"checked_in"|"opened"|"closed"|"result_in"|"silent"|"incident", string>`:
    - none `#CCCCCC`
    - checked_in `#9DC3E6`
    - opened `#4774CC`
    - closed `#8A5A00`
    - result_in `#007A33`
    - silent `#333333`
    - incident `#E0221E`

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `renders 27 LGA shapes with names` (stub fetch with the real `public/geo/states/jigawa.geojson` read from disk)
  - `fills each LGA from lgaFill`
  - `clicking or pressing Enter on an LGA calls onSelectLga`
  - `draws points grouped by colour`
  - `shows the legend`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the frontend gates.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `room: JigawaMap (27 LGAs, polling-unit dots)`.

---

### Task 7: Overview — the map and the live feed

This is the first thing the user sees. Do it before the other pages.

**Files:**
- Create:
  - `frontend/src/room/OverviewView.tsx`
  - `frontend/src/room/LiveFeed.tsx`
  - `frontend/src/room/Headline.tsx`
- Modify: `frontend/src/app/(site)/room/page.tsx`
- Test: `frontend/src/room/__tests__/OverviewView.test.tsx`

**Interfaces:**
- **Consumes:** `useRoomPoll` with `/api/room/overview`, `/api/room/coverage` and `/api/room/feed`, plus `JigawaMap`.
- **Produces:**
  - **The page:**
    - a race switcher (governorship first);
    - the headline: leader, our party's votes and %, "% of PUs reported", turnout, open incidents by severity, conflicts, set-aside count;
    - the map, with a toggle **Coverage | Leader**:
      - Coverage fills each LGA by its result-in share, in 5 steps of PDP green;
      - Leader fills each LGA by leading party colour from `/api/parties`, grey when there are no reports;
      - PU dots are coloured with `STATUS_COLOURS`;
    - a table of the 27 LGAs: reported / expected, leader, PDP %, incidents;
    - `LiveFeed`.
  - `LiveFeed`:
    - newest first;
    - new items slide in with `notice-enter`;
    - each item shows time (WAT), type, unit name, LGA, and severity for incidents;
    - set-aside items are tagged "Set aside";
    - clicking an item opens `/room/units/<code>` (Task 8).
  - Every figure without data shows "—".
  - `Skeleton` blocks show while loading.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `shows % of PUs reported beside every total`
  - `shows — when no reports`
  - `toggles map between coverage and leader`
  - `new feed items appear at the top`
  - `race switcher changes the race_id polled`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the frontend gates.** Expected: PASS.
- [ ] **Step 5: Check visually.** Start the worktree's API and web on spare ports (8010/3010), sign in as desk, take a screenshot at 1280 px and at 390 px, and look at it.
- [ ] **Step 6: Commit** with the message `room: overview with Jigawa map and live updates feed`.

---

### Task 8: Coverage page and unit timeline

**Files:**
- Create:
  - `frontend/src/room/CoverageView.tsx`
  - `frontend/src/room/UnitTimeline.tsx`
  - `frontend/src/app/(site)/room/coverage/page.tsx`
  - `frontend/src/app/(site)/room/units/[...code]/page.tsx`
- Test:
  - `frontend/src/room/__tests__/CoverageView.test.tsx`
  - `frontend/src/room/__tests__/UnitTimeline.test.tsx`

**Interfaces:**
- **Consumes:** `/api/room/coverage`, `/api/room/units/{code}` and `/api/room/evidence/{uuid}`.
  - Evidence is fetched with the bearer token and shown through `URL.createObjectURL`; images, video and audio get matching players.
- **Produces:**
  - **Coverage:**
    - all PU dots, coloured by status;
    - per-LGA counts (not checked in, checked in, opened, closed, result in, silent, incident), sortable;
    - filter chips by status;
    - clicking an LGA zooms the dots to that LGA and lists its silent units first.
  - **Unit timeline:**
    - every report in server-time order (WAT), with device time shown when it is more than 10 minutes off;
    - version chains, with a "Superseded" label on older versions;
    - flags, set-aside reason and desk actions;
    - evidence thumbnails, with the SHA-256 shown;
    - the agent's name and phone with a `tel:` link, **only when `agent` is present** (desk);
    - an IReV link built from the PU code.
  - **Find unit** (spec §8 "Evidence — search by unit"):
    - `UnitSearch` in `RoomShell` matches a PU, ward or LGA code, or a PU name, using `loadPuPoints` data;
    - it opens the unit timeline;
    - files: create `frontend/src/room/UnitSearch.tsx`;
    - test: `finds a unit by code or name and opens its timeline`.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `lists silent units first when an LGA is selected`
  - `filter chips hide other statuses`
  - `timeline marks superseded versions and set-aside reports`
  - `shows agent phone only when present`
  - `shows device time when far off`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the frontend gates.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `room: coverage map and unit timeline with evidence`.

---

### Task 9: Desk actions API (review, set-aside release, incidents)

**Files:**
- Create: `backend/app/situation/room/desk.py`
- Modify:
  - `backend/app/situation/room/api.py`
  - `backend/app/situation/room/snapshot.py`
- Test: `backend/tests/situation/room/test_desk_actions.py`

**Interfaces:**
- **Consumes:** `DeskAction` (Task 1) and the snapshot (Task 4).
- **Produces:**
  - `POST /api/room/reports/{uuid}/review` with body `{action: "verify"|"flag"|"reject"|"release"|"note", note?: str}`.
    - Desk and admin only; principal gets 403.
    - `release` only applies to set-aside reports (409 otherwise).
    - Returns the new action.
  - `POST /api/room/incidents/{uuid}/actions` with body `{action: "acknowledge"|"assign"|"escalate"|"resolve"|"note", assignee?: str, note?: str}`.
    - `assign` requires `assignee`.
    - `escalate` requires `note` naming legal or security.
  - `GET /api/room/incidents?day=&status=open|all`: incidents sorted by severity (critical first), then time, newest first.
    - Each has `{uuid, unit_code, unit_name, lga_name, category, severity, description, server_time, status: open|acknowledged|escalated|resolved, assignee, actions: [...]}`.
    - `status` is the latest status-changing action.
  - `GET /api/room/set-aside?day=`: set-aside reports, each with its reason and latest review.
  - Every action writes an `AuditLog` row through `app/situation/audit.py::record` (actor, role, uuid, action), and moves the watermark.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `test_desk_can_verify_flag_reject_and_counting_follows`: a rejected result leaves the overview totals.
  - `test_release_counts_set_aside_report`
  - `test_release_only_for_set_aside`
  - `test_principal_cannot_act`
  - `test_incident_lifecycle_and_sort_order`
  - `test_assign_requires_assignee`
  - `test_actions_are_append_only_and_audited`: there is no PUT or DELETE route, and the audit row exists.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the backend gates.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `room: desk actions for review, set-aside release and incidents`.

---

### Task 10: Incidents queue, critical banner, and review buttons

**Files:**
- Create:
  - `frontend/src/room/IncidentsView.tsx`
  - `frontend/src/room/CriticalBanner.tsx`
  - `frontend/src/room/ReviewBar.tsx`
  - `frontend/src/app/(site)/room/incidents/page.tsx`
- Modify:
  - `frontend/src/room/RoomShell.tsx`
  - `frontend/src/room/UnitTimeline.tsx`
- Test: `frontend/src/room/__tests__/IncidentsView.test.tsx`

**Interfaces:**
- **Consumes:** the Task 9 routes, and `latest_critical` and `incidents_open` from the overview.
- **Produces:**
  - **The queue:**
    - severity colours (critical `#E0221E`, high `#B5443B`, medium `#8A5A00`, low `#666666`);
    - an Open / All filter;
    - action buttons Acknowledge, Assign…, Escalate…, Resolve and Note, shown only when `canAct`;
    - a notes thread.
  - **`CriticalBanner`, on every room screen:**
    - "N critical incidents open", plus the latest unit and LGA, linking to the queue;
    - appears with `notice-enter` and is static under reduced motion;
    - hidden when there are none.
  - **`ReviewBar`, on result reports in the unit timeline:** Verify / Flag / Reject / Release (for set-aside reports) and a note. Shown only when `canAct`.
  - The Overview also gets a **"Set aside"** list (`/api/room/set-aside`) with Release / Reject.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `sorts critical first`
  - `principal sees no action buttons`
  - `assign asks for a name`
  - `critical banner shows on every room page and hides when none`
  - `release sends release action`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the frontend gates.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `room: incidents queue, critical banner, review and release`.

---

### Task 11: Results drill-down and the Principal view

**Ruling: the Principal view lives at `/principal` instead of the spec's `/room/principal`.** It needs full-screen chrome without the site header; under `(site)/room` it would inherit the site layout.

**Files:**
- Create:
  - `frontend/src/room/ResultsView.tsx`
  - `frontend/src/room/LgaRuleTracker.tsx`
  - `frontend/src/room/PrincipalView.tsx`
  - `frontend/src/app/(site)/room/results/page.tsx`
  - `frontend/src/app/principal/layout.tsx`
  - `frontend/src/app/principal/page.tsx`
- Test:
  - `frontend/src/room/__tests__/ResultsView.test.tsx`
  - `frontend/src/room/__tests__/PrincipalView.test.tsx`

**Interfaces:**
- **Consumes:** `/api/room/results`, `/api/room/overview`, `JigawaMap` and `RoomShell`'s sign-in. The Principal page uses the same sign-in with a full-screen layout.
- **Produces:**
  - **Results** (Jigawa → LGA → ward → PU, with breadcrumbs, `?race_id=&level=&code=` in the URL):
    - a party bar per level;
    - "% of PUs reported" beside every total;
    - a map at the state and LGA levels;
    - a PU table with conflict and flag badges linking to the unit timeline.
  - **`LgaRuleTracker`:**
    - "PDP ≥ 25% in **X** of 27 LGAs · needs 18";
    - a 27-cell grid (met / not met / no reports / provisional, hatched);
    - provisional LGAs are counted separately ("+Y provisional").
  - **`PrincipalView`:**
    - large type (headline numbers ≥ 48 px);
    - the governorship leader board (PDP first, then the others by votes), each with votes and %;
    - % of PUs reported and turnout;
    - the LGA map by leader;
    - `LgaRuleTracker`;
    - the count of open critical incidents and the latest 3;
    - conflicts and set-aside counts;
    - a race switcher;
    - auto refresh through `useRoomPoll`;
    - no links to agent data.
    - On 401 the last figures stay visible with the sign-in bar.

**Steps:**

- [ ] **Step 1: Write failing tests:**
  - `drills from state to LGA to ward to PU and keeps race`
  - `tracker counts met and provisional separately and shows needs 18`
  - `principal shows unofficial label, coverage beside totals, and no phone numbers` (on a fixture containing a desk-only field)
  - `principal keeps figures and shows sign-in bar on 401`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the frontend gates.** Expected: PASS.
- [ ] **Step 5: Check visually.** Take a Principal screenshot at 1920×1080.
- [ ] **Step 6: Commit** with the message `room: results drill-down, 18-of-27 tracker, Principal view`.

---

### Task 12: Retire the national leftovers, plus room e2e

**Files:**
- Modify:
  - `backend/app/main.py`
  - `frontend/src/components/AdminAuthShell.tsx` (tabs: Election days, Agents, Room ↗)
  - `frontend/src/app/(site)/admin/page.tsx` (redirect to `/admin/election-days`)
  - `backend/scripts/e2e_setup.py` (adds `desk` and `principal` staff users and an open rehearsal day)
  - `frontend/playwright.config.ts`, if it needs the new env vars
- Delete:
  - **Backend routes:** `/api/elections`, `/api/races`, `/api/chamber`, `/api/constituency-results`, `/api/states/{state_slug}/history`, `/api/results`, `/api/results/polling-units`, `/api/results/polling-units/summary`, `/api/results/polling-unit`, `/api/stream`, `/api/admin/review`, `/api/admin/quarantine`, `/api/admin/sources*`, `/api/admin/datapoints/*`, `/api/admin/results/override`, `/api/analytics/collect`, `/api/admin/analytics/*`, `/api/ingest/run`.
    - Delete the tests that exercise only these routes.
    - Keep `/healthz`, `/readyz`, `/metrics`, `/api/health`, `/api/brand`, `/api/parties`, `/api/geo/admin-units`, `/api/auth/*`, `/api/admin/users*`, `/api/admin/audit-logs`, and everything in the situation routers.
    - `app/ingest/` code stays but is unreachable: the spec says ingestion adapters are kept but disabled. `app/analytics/` and its tests go.
  - **Frontend:**
    - `app/(site)/admin/data-health`, `app/(site)/admin/review`, and the analytics dashboard behind `/admin`;
    - the components only those pages and the national pages used: every file under `src/components` and `src/lib` no longer imported from `src/app`, `src/room` or `src/agent` (find them with `grep`), plus their tests;
    - `e2e/admin-review.spec.ts`.
- Create:
  - `frontend/e2e/room.spec.ts`
  - `backend/tests/test_retired_routes.py`

**Steps:**

- [ ] **Step 1: Write failing tests.**
  - `test_retired_routes.py`: a parametrised `test_national_route_is_gone` (404 for each retired path), and `test_kept_routes_still_answer`.
  - `room.spec.ts`:
    - `desk sees an agent check-in appear on the map and in the feed`: the agent posts through the API with the fixture token, and the desk waits at most 20 s;
    - `principal view shows tracker and no phone numbers`;
    - `critical incident raises the banner`.
- [ ] **Step 2: Run them.**
  - Run: `cd backend && .venv/bin/pytest tests/test_retired_routes.py -q`
  - Expected: FAIL.
- [ ] **Step 3: Delete the routes, pages and components.** Fix the imports. Run `npx tsc --noEmit` until it is clean (ignore stale `.next/types`: delete `.next` in the worktree).
- [ ] **Step 4: Run all the gates in the worktree.**
  - Backend: `ruff check .` and `pytest`.
  - Frontend: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, then `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=… npx playwright test`.
  - Expected: all pass, including `agent-offline.spec.ts` and `room.spec.ts`.
- [ ] **Step 5: Update docs.**
  - README: the situation room section (routes, roles, polling, `NEXT_PUBLIC_ROOM_POLL_MS`, the new settings), with the public results sections removed.
  - `docs/deploy-vercel.md`: add the new env vars.
- [ ] **Step 6: Commit** with the message `retire national pages, endpoints and analytics; room e2e`.

---

## After the plan

- **Report to the user:**
  - the branch `p2-situation-room` and the worktree path;
  - screenshots of the Overview, Coverage and Principal views;
  - the rulings;
  - that nothing is deployed or merged.
- **Ask separately:**
  - whether to deploy to the existing Vercel projects;
  - whether to merge the branch chain into `main`.
- **Remind the user** that constant polling keeps the Neon database awake. Check the free tier's monthly compute before rehearsals at scale (Plan 4).
