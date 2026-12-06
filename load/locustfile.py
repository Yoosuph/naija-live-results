"""Locust load test covering public read endpoints and SSE stream connects."""

from __future__ import annotations

import json
import random

from locust import HttpUser, between, task


class PublicReaderUser(HttpUser):
    """Simulates public dashboard visitors polling results, chambers, and SSE."""

    wait_time = between(0.1, 0.4)

    def on_start(self) -> None:
        self.states = ["kano", "lagos", "rivers", "kaduna", "fct", "oyo", "anambra"]
        self.lga_pairs = [
            ("kano", "bebeji"),
            ("kano", "kano-municipal"),
            ("lagos", "ikeja"),
            ("fct", "abuja-municipal"),
        ]
        self.district_slug = "kano-central"
        self.ward_pairs: list[tuple[str, str, str]] = [("kano", "bebeji", "bebeji")]

        with self.client.get(
            "/api/chamber?office=senate&state=kano",
            name="/api/chamber?office=senate&state=kano (init)",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                try:
                    data = resp.json()
                    consts = data.get("constituencies") or []
                    if consts and consts[0].get("slug"):
                        self.district_slug = str(consts[0]["slug"])
                except Exception:
                    pass

        with self.client.get(
            "/api/results?level=lga&state=kano&lga=bebeji",
            name="/api/results?level=lga (init)",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                try:
                    units = resp.json().get("units") or []
                    discovered = [
                        ("kano", "bebeji", str(u["slug"]))
                        for u in units[:5]
                        if u.get("slug")
                    ]
                    if discovered:
                        self.ward_pairs = discovered
                except Exception:
                    pass

    @task(5)
    def get_national_results(self) -> None:
        self.client.get("/api/results?level=national", name="/api/results?level=national")

    @task(3)
    def get_state_results(self) -> None:
        st = random.choice(self.states)
        self.client.get(
            f"/api/results?level=state&state={st}",
            name="/api/results?level=state",
        )

    @task(2)
    def get_lga_results(self) -> None:
        st, lga = random.choice(self.lga_pairs)
        self.client.get(
            f"/api/results?level=lga&state={st}&lga={lga}",
            name="/api/results?level=lga",
        )

    @task(2)
    def get_ward_and_polling_units(self) -> None:
        st, lga, ward = random.choice(self.ward_pairs)
        self.client.get(
            f"/api/results?level=ward&state={st}&lga={lga}&ward={ward}",
            name="/api/results?level=ward",
        )
        self.client.get(
            f"/api/results/polling-units?state={st}&lga={lga}&limit=50",
            name="/api/results/polling-units",
        )

    @task(2)
    def get_elections_and_races(self) -> None:
        self.client.get("/api/elections", name="/api/elections")
        self.client.get("/api/races?election=2027&limit=50", name="/api/races")

    @task(2)
    def get_chamber_and_constituency(self) -> None:
        office = random.choice(["governorship", "senate", "house_of_reps"])
        self.client.get(f"/api/chamber?office={office}", name="/api/chamber")
        self.client.get(
            f"/api/constituency-results?office=senate&state=kano&district={self.district_slug}",
            name="/api/constituency-results",
        )

    @task(1)
    def get_state_history_and_static(self) -> None:
        st = random.choice(self.states)
        self.client.get(
            f"/api/states/{st}/history",
            name="/api/states/{state}/history",
        )
        self.client.get("/api/parties", name="/api/parties")
        self.client.get("/api/geo/admin-units", name="/api/geo/admin-units")

    @task(2)
    def connect_sse_stream(self) -> None:
        with self.client.get(
            "/api/stream",
            name="/api/stream (SSE connect)",
            headers={"Accept": "text/event-stream"},
            stream=True,
            timeout=10,
            catch_response=True,
        ) as resp:
            if resp.status_code != 200:
                resp.failure(f"SSE returned {resp.status_code}")
                return
            try:
                got_data = False
                for raw_line in resp.iter_lines(decode_unicode=True):
                    if not raw_line:
                        if got_data:
                            break
                        continue
                    if raw_line.startswith("data:"):
                        payload = json.loads(raw_line.removeprefix("data:").strip())
                        if "lastUpdated" in payload:
                            got_data = True
                            break
                if not got_data:
                    resp.failure("SSE stream ended before initial update payload")
                else:
                    resp.success()
            except Exception as exc:
                resp.failure(f"SSE error: {exc}")
