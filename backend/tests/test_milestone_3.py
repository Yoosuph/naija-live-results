from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import pytest
from app.config import APP_DATA_DIR
from app.db import dispose_engines, get_engine, get_session, init_db
from app.delimitation import (
    export_delimitation_csv,
    generate_demo_constituencies,
    import_delimitation_csv,
    load_constituency_counts,
)
from app.main import app
from app.models import Constituency
from app.results.engine import DistrictOutcome, compute_majority_threshold, compute_seat_tally
from app.seed import OFF_CYCLE_GOV_SPECS, seed_database
from fastapi.testclient import TestClient
from sqlmodel import Session, select


def test_constituency_counts_json_totals_and_per_state() -> None:
    data = load_constituency_counts()
    totals = data["totals"]
    states = data["states"]

    assert len(states) == 37
    assert totals["senate"] == 109
    assert totals["house"] == 360
    assert totals["assembly_statutory"] == 991
    assert totals["assembly_contested_2023"] == 993
    assert totals["assembly_court_added_unallocated"] == 2

    assert sum(v["senate"] for v in states.values()) == 109
    assert sum(v["house"] for v in states.values()) == 360
    assert sum(v["assembly"] for v in states.values()) == 991
    assert states["fct"] == {"senate": 1, "house": 2, "assembly": 0}
    for st, vals in states.items():
        if st != "fct":
            assert vals["senate"] == 3
            assert vals["assembly"] >= 24


def test_demo_constituency_grouping_coverage_and_counts() -> None:
    admin_units = json.loads((APP_DATA_DIR / "admin-units.json").read_text(encoding="utf-8"))
    inec_wards = json.loads((APP_DATA_DIR / "inec-wards.json").read_text(encoding="utf-8"))
    counts = load_constituency_counts()

    specs = generate_demo_constituencies(admin_units, inec_wards, counts)
    by_office = Counter(s.office for s in specs)
    assert by_office["senate"] == 109
    assert by_office["house_of_reps"] == 360
    assert by_office["state_assembly"] == 991
    assert by_office["area_council"] == 6
    assert all(s.is_demo_mapping for s in specs)

    # Verify per-state counts match constituency_counts.json exactly
    for st_slug, expected in counts["states"].items():
        assert (
            sum(1 for s in specs if s.office == "senate" and s.state_slug == st_slug)
            == expected["senate"]
        )
        assert (
            sum(1 for s in specs if s.office == "house_of_reps" and s.state_slug == st_slug)
            == expected["house"]
        )
        assert (
            sum(1 for s in specs if s.office == "state_assembly" and s.state_slug == st_slug)
            == expected["assembly"]
        )

    # Every LGA in Nigeria (774) appears in exactly 1 senatorial district
    sen_lga_hits: Counter[tuple[str, str]] = Counter()
    for s in specs:
        if s.office == "senate":
            for lga_slug, ward_slug in s.members:
                assert ward_slug is None
                sen_lga_hits[(s.state_slug, lga_slug)] += 1
    assert len(sen_lga_hits) == 774
    assert set(sen_lga_hits.values()) == {1}

    # Every LGA in every non-Lagos state is in exactly 1 federal constituency (whole-LGA),
    # and in Lagos (20 LGAs -> 24 seats) every LGA is 100% covered with every split ward in 1 seat.
    house_whole: Counter[tuple[str, str]] = Counter()
    house_wards: Counter[tuple[str, str, str]] = Counter()
    for s in specs:
        if s.office == "house_of_reps":
            for lga_slug, ward_slug in s.members:
                if ward_slug is None:
                    house_whole[(s.state_slug, lga_slug)] += 1
                else:
                    house_wards[(s.state_slug, lga_slug, ward_slug)] += 1

    for st_slug, st_info in admin_units.items():
        for lga in st_info["lgas"]:
            l_slug = lga["slug"]
            if st_slug != "lagos":
                assert house_whole[(st_slug, l_slug)] == 1
            else:
                if house_whole[(st_slug, l_slug)] == 1:
                    continue
                assert house_whole[(st_slug, l_slug)] == 0
                expected_w = {w["slug"] for w in inec_wards["lagos"][l_slug]}
                got_w = {
                    w
                    for (st, lga_k, w), cnt in house_wards.items()
                    if st == "lagos" and lga_k == l_slug and cnt == 1
                }
                assert got_w == expected_w

    # State Assembly: 100% LGA/ward coverage across all 36 states, 0 in FCT
    asm_whole: Counter[tuple[str, str]] = Counter()
    asm_wards: Counter[tuple[str, str, str]] = Counter()
    for s in specs:
        if s.office == "state_assembly":
            assert s.state_slug != "fct"
            for lga_slug, ward_slug in s.members:
                if ward_slug is None:
                    asm_whole[(s.state_slug, lga_slug)] += 1
                else:
                    asm_wards[(s.state_slug, lga_slug, ward_slug)] += 1

    for st_slug, st_info in admin_units.items():
        if st_slug == "fct":
            continue
        for lga in st_info["lgas"]:
            l_slug = lga["slug"]
            if asm_whole[(st_slug, l_slug)] == 1:
                continue
            assert asm_whole[(st_slug, l_slug)] == 0
            expected_w = {w["slug"] for w in inec_wards[st_slug][l_slug]}
            got_w = {
                w
                for (st, lga_k, w), cnt in asm_wards.items()
                if st == st_slug and lga_k == l_slug and cnt == 1
            }
            assert got_w == expected_w


def test_seat_tally_maths() -> None:
    assert compute_majority_threshold(109) == 55
    assert compute_majority_threshold(360) == 181
    assert compute_majority_threshold(40) == 21
    assert compute_majority_threshold(0) is None

    outcomes = [
        *[DistrictOutcome(f"s-{i}", "APC", "called") for i in range(45)],
        *[DistrictOutcome(f"sd-{i}", "APC", "declared") for i in range(12)],
        *[DistrictOutcome(f"sl-{i}", "APC", "leading") for i in range(5)],
        *[DistrictOutcome(f"p-{i}", "PDP", "called") for i in range(25)],
        *[DistrictOutcome(f"pl-{i}", "PDP", "leading") for i in range(10)],
        *[DistrictOutcome(f"l-{i}", "LP", "called") for i in range(6)],
        DistrictOutcome("early-1", "NNPP", "too_early_to_call"),
        DistrictOutcome("tie-1", "LP", "leading", is_tie=True),
        DistrictOutcome("none-1", None, "no_results"),
        *[DistrictOutcome(f"none-{i}", None, "no_results") for i in range(3)],
    ]
    assert len(outcomes) == 109
    tally = compute_seat_tally(outcomes, total_seats=109, include_majority=True)
    assert tally.total_seats == 109
    assert tally.majority_threshold == 55
    assert tally.won_total == 45 + 12 + 25 + 6
    assert tally.leading_total == 5 + 10
    assert tally.uncalled_total == 6
    assert tally.majority_party == "APC"

    by_party = {p.party: p for p in tally.parties}
    assert by_party["APC"].won == 57
    assert by_party["APC"].leading == 5
    assert by_party["APC"].total == 62
    assert by_party["PDP"].won == 25
    assert by_party["PDP"].leading == 10
    assert by_party["PDP"].total == 35
    assert by_party["LP"].won == 6


def test_delimitation_csv_import_export_roundtrip(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = tmp_path / "delim_test.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    init_db(db_url)
    eng = get_engine(db_url)

    with Session(eng) as session:
        seed_database(session, reset=True, profile="lite")
        out_csv = tmp_path / "exported_delim.csv"
        exported_rows = export_delimitation_csv(session, out_csv)
        assert exported_rows > 0

        # Create a custom CSV for FCT Senate replacing demo mapping
        custom_csv = tmp_path / "fct_senate_official.csv"
        custom_csv.write_text(
            "\n".join(
                [
                    "office,state_slug,constituency_slug,constituency_name,lga_slug,ward_slug,code",
                    "senate,fct,fct-official,FCT Senatorial District,abaji,,SEN-FC-01",
                    "senate,fct,fct-official,FCT Senatorial District,bwari,,SEN-FC-01",
                    "senate,fct,fct-official,FCT Senatorial District,gwagwalada,,SEN-FC-01",
                    "senate,fct,fct-official,FCT Senatorial District,kuje,,SEN-FC-01",
                    "senate,fct,fct-official,FCT Senatorial District,kwali,,SEN-FC-01",
                    "senate,fct,fct-official,FCT Senatorial District,"
                    "municipal-area-council,,SEN-FC-01",
                ]
            ),
            encoding="utf-8",
        )
        stats = import_delimitation_csv(session, custom_csv)
        assert stats == {"constituencies": 1, "members": 6, "scopes": 1}

        fct_const = session.exec(
            select(Constituency).where(
                Constituency.office == "senate",
                Constituency.state_slug == "fct",
            )
        ).one()
        assert fct_const.is_demo_mapping is False
        assert fct_const.name == "FCT Senatorial District"

        # Invalid LGA raises ValueError
        bad_csv = tmp_path / "bad.csv"
        bad_csv.write_text(
            "office,state_slug,constituency_slug,constituency_name,lga_slug,ward_slug,code\n"
            "senate,fct,fct-x,Test,nonexistent-lga,,X\n",
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="unknown lga_slug"):
            import_delimitation_csv(session, bad_csv)

    dispose_engines()


def test_milestone_3_seeded_apis_chamber_constituency_and_history(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = tmp_path / "m3_full.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    init_db(db_url)
    eng = get_engine(db_url)

    with Session(eng) as session:
        stats = seed_database(session, reset=True, profile="lite")
        assert stats["constituencies"] == 1466

        def _override_session():
            yield session

        app.dependency_overrides[get_session] = _override_session
        try:
            with TestClient(app) as tc:
                # 1. /api/elections includes 2027, 2023, 2019, 2015 and all 8 off-cycle govs
                r_el = tc.get("/api/elections")
                assert r_el.status_code == 200
                elections = r_el.json()["elections"]
                el_slugs = {e["slug"] for e in elections}
                assert {"2027", "2023", "2019", "2015"}.issubset(el_slugs)
                for cfg in OFF_CYCLE_GOV_SPECS.values():
                    assert cfg["slug"] in el_slugs

                # 2. National Senate chamber (109, majority 55)
                r_sen = tc.get("/api/chamber?election=2027&office=senate")
                assert r_sen.status_code == 200
                sen = r_sen.json()
                assert sen["seat_tally"]["total_seats"] == 109
                assert sen["seat_tally"]["majority_threshold"] == 55
                assert len(sen["states"]) == 37
                assert sum(s["seats_total"] for s in sen["states"]) == 109

                # 3. National House chamber (360, majority 181)
                r_house = tc.get("/api/chamber?election=2027&office=house_of_reps")
                assert r_house.status_code == 200
                house = r_house.json()
                assert house["seat_tally"]["total_seats"] == 360
                assert house["seat_tally"]["majority_threshold"] == 181
                assert sum(s["seats_total"] for s in house["states"]) == 360

                # 4. National State Assembly chamber (991 statutory, 993 note)
                r_asm = tc.get("/api/chamber?election=2027&office=state_assembly")
                assert r_asm.status_code == 200
                asm = r_asm.json()
                assert asm["seat_tally"]["total_seats"] == 991
                assert asm["counts_meta"]["assembly_contested_2023"] == 993
                assert any("993" in note for note in asm["notes"])

                # 5. Kano State Assembly (40 seats, majority 21)
                r_kano_asm = tc.get("/api/chamber?election=2027&office=state_assembly&state=kano")
                assert r_kano_asm.status_code == 200
                k_asm = r_kano_asm.json()
                assert k_asm["seat_tally"]["total_seats"] == 40
                assert k_asm["seat_tally"]["majority_threshold"] == 21
                assert len(k_asm["constituencies"]) == 40

                # 6. FCT State Assembly shows 0 seats + note
                r_fct_asm = tc.get("/api/chamber?election=2027&office=state_assembly&state=fct")
                assert r_fct_asm.status_code == 200
                assert r_fct_asm.json()["seat_tally"]["total_seats"] == 0
                assert any("Area Council" in note for note in r_fct_asm.json()["notes"])

                # 7. National Governorship marks off-cycle states
                r_gov = tc.get("/api/chamber?election=2027&office=governorship")
                assert r_gov.status_code == 200
                gov_states = {s["slug"]: s for s in r_gov.json()["states"]}
                assert gov_states["edo"]["is_off_cycle"] is True
                assert gov_states["edo"]["election_slug"] == "2024-edo"
                assert gov_states["lagos"]["is_off_cycle"] is False

                # 8. Constituency detail endpoint for a Kano federal constituency
                r_kh = tc.get("/api/chamber?election=2027&office=house_of_reps&state=kano")
                assert r_kh.status_code == 200
                first_dist = r_kh.json()["constituencies"][0]
                r_const = tc.get(
                    f"/api/constituency-results?election=2027&office=house_of_reps"
                    f"&state=kano&district={first_dist['slug']}"
                )
                assert r_const.status_code == 200
                const_payload = r_const.json()
                assert const_payload["constituency"]["slug"] == first_dist["slug"]
                # Real federal constituencies (Emeka-Onwuepe PU dataset), not demo groupings
                assert const_payload["constituency"]["is_demo_mapping"] is False
                assert "Emeka-Onwuepe" in const_payload["constituency"]["mapping_note"]
                assert len(const_payload["units"]) >= 1

                # 9. Off-cycle Edo 2024 uses 2020 baseline for swing vs previous
                r_edo_race = tc.get("/api/races?election=2024-edo&office=governorship&state=edo")
                assert r_edo_race.status_code == 200
                edo_race_id = r_edo_race.json()["races"][0]["id"]
                r_edo_res = tc.get(f"/api/results?race={edo_race_id}&level=state&state=edo")
                assert r_edo_res.status_code == 200
                assert r_edo_res.json()["race"]["baseline_label"] == "vs 2020"

                # 10. State results history (Edo & Kano)
                r_hist = tc.get("/api/states/edo/history")
                assert r_hist.status_code == 200
                hist = r_hist.json()
                assert [item["cycle"] for item in hist["presidential"]] == [2027, 2023, 2019, 2015]
                assert [item["cycle"] for item in hist["governorship"]] == [2024, 2020]
                assert hist["governorship"][0]["prior_cycle"] == 2020
                assert hist["governorship"][0]["swing_vs_prior_pct"] is not None
        finally:
            app.dependency_overrides.clear()

    dispose_engines()
