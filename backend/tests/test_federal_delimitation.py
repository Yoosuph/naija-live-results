"""Real Senate and House of Reps constituencies from the committed delimitation CSV."""

from __future__ import annotations

import json
from collections import Counter

from app.config import APP_DATA_DIR
from app.delimitation import (
    build_constituency_specs,
    load_constituency_counts,
    load_federal_delimitation_specs,
)


def test_federal_specs_match_inec_counts_per_state() -> None:
    specs = load_federal_delimitation_specs()
    counts = load_constituency_counts()
    by = Counter((s.office, s.state_slug) for s in specs)
    assert sum(v for (o, _), v in by.items() if o == "senate") == 109
    assert sum(v for (o, _), v in by.items() if o == "house_of_reps") == 360
    for st, c in counts["states"].items():
        assert by[("senate", st)] == c["senate"], st
        assert by[("house_of_reps", st)] == c["house"], st
    assert all(not s.is_demo_mapping for s in specs)
    assert all("Emeka-Onwuepe" in s.mapping_note for s in specs)


def test_every_lga_and_ward_covered_once_per_office() -> None:
    specs = load_federal_delimitation_specs()
    wards = json.loads((APP_DATA_DIR / "inec-wards.json").read_text(encoding="utf-8"))
    for office in ("senate", "house_of_reps"):
        whole: set[tuple[str, str]] = set()
        split: Counter = Counter()
        for s in specs:
            if s.office != office:
                continue
            for lga, ward in s.members:
                if ward is None:
                    assert (s.state_slug, lga) not in whole
                    whole.add((s.state_slug, lga))
                else:
                    split[(s.state_slug, lga, ward)] += 1
        assert all(n == 1 for n in split.values())
        for st, lgas in wards.items():
            for lga, ward_list in lgas.items():
                if (st, lga) in whole:
                    continue
                for w in ward_list:
                    assert (st, lga, w["slug"]) in split, (office, st, lga, w["slug"])


def test_report_has_all_polling_units_and_known_splits() -> None:
    report = json.loads(
        (APP_DATA_DIR / "delimitation-federal-report.json").read_text(encoding="utf-8")
    )
    assert report["rows"]["rows"] == 176846
    assert report["rows"]["matched_ward"] == 176846
    assert report["mismatches"] == []
    assert report["split_counts"] == {"senate": 0, "house_of_reps": 5}


def test_build_specs_keeps_state_assembly_demo() -> None:
    admin = json.loads((APP_DATA_DIR / "admin-units.json").read_text(encoding="utf-8"))
    wards = json.loads((APP_DATA_DIR / "inec-wards.json").read_text(encoding="utf-8"))
    specs = build_constituency_specs(admin, wards)
    by = Counter((s.office, s.is_demo_mapping) for s in specs)
    assert by[("senate", False)] == 109 and by[("senate", True)] == 0
    assert by[("house_of_reps", False)] == 360 and by[("house_of_reps", True)] == 0
    assert by[("state_assembly", True)] == 991


def test_chamber_notes_credit_real_federal_mapping(db_session) -> None:
    from app.delimitation import DEMO_MAPPING_NOTE, FEDERAL_MAPPING_NOTE
    from app.models import Constituency
    from app.results.service import build_chamber_payload

    db_session.add(
        Constituency(
            office="house_of_reps",
            state_slug="lagos",
            slug="ikeja",
            name="Ikeja Federal Constituency",
            is_demo_mapping=False,
            mapping_note=FEDERAL_MAPPING_NOTE,
        )
    )
    db_session.commit()
    payload = build_chamber_payload(db_session, election_slug="2027", office="house_of_reps")
    assert FEDERAL_MAPPING_NOTE in payload["notes"]
    assert DEMO_MAPPING_NOTE not in payload["notes"]
