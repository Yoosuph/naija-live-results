# Live demo, agents-away layer, party logos — plan

Branch: `p4-demo-agents-logos`. User asked (2026-12-14):

- show agents who are away from their polling unit on the map, with a button to hide them;
- PDP leading in the demo data;
- party logos (small PNGs) beside every party, PDP's on the board;
- a "Live demo" button that has demo agents send reports at random times so live updates show.

## Global constraints

- Demo works only on a day in `rehearsal`: 409 otherwise. Demo agents: full name starts `TEST ` and phone starts `+234700000`; skip device-bound agents (someone logged in as them), inactive and reserve agents.
- Every demo report goes through `submit_report` with `rehearsal=True` and the day slug.
- Vercel: no background loop. The browser that pressed "Live demo" calls a tick endpoint every 3–8 s; it stops on Stop, page close, or after 30 min.
- Agent positions and names: desk only (403 for principal); never on /principal.
- No invented numbers outside rehearsal; rehearsal labels stay.
- Wiping production rehearsal data needs the user's explicit yes.

## Tasks

1. **Party logos** — `frontend/public/parties/<code>.png` (13, from inecnigeria.org); `PartyLogo` (falls back to colour swatch). Used in Principal leader board, Headline PDP stat, Results party list and PU table, UnitTimeline votes, agent ResultForm. Added to `sw.js` precache. DATA-LICENSES row.
2. **Agents away** — backend `GET /api/room/agents-away` (desk): each agent's latest report with a position on the day; listed when the unit's location tier is verified/corrected and distance > `CHECKIN_FAR_METRES`. Returns agent name, role, unit code/name, lga, unit lat/lon, agent lat/lon, distance_m, report type, time. Frontend: JigawaMap `agents` layer (hollow triangle + dashed line to unit, tooltip); Overview toggle button "Hide agents (N)" / "Show agents (N)"; Coverage list; friendly flag text in UnitTimeline.
3. **Demo engine** — `backend/app/situation/demo.py` `demo_step(session, day, rng, n)`: advance n random demo agents one stage (checkin → opening → accreditation → close → result per race; occasional incident; ~5% away check-ins at precise units). PDP-leaning votes with per-LGA lean (a couple of LGAs close/APC). Endpoint `POST /api/admin/election-days/{slug}/demo-tick` (desk) `{count}` → `{sent, remaining}`.
4. **Live demo button** — room header (desk, rehearsal only): Start/Stop; jittered ticks; room polls faster in that tab while running.
5. Verify (full suites, e2e, screenshots), then ask: deploy both + wipe gov-2027 rehearsal reports + reseed PDP-leading.
