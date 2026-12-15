from __future__ import annotations

import json
from pathlib import Path

from app.seed import _load_lga_pus_by_ward, seed_database
from sqlmodel import Session


def test_load_lga_pus_by_ward_reads_v2_fields_and_legacy_loc(tmp_path: Path) -> None:
    # Real v2 file with [code, name, ward_code, lat, lon, tier, src]
    v2_dir = tmp_path / "v2" / "kano"
    v2_dir.mkdir(parents=True)
    (v2_dir / "bebeji.json").write_text(
        json.dumps(
            {
                "fields": ["code", "name", "ward_code", "lat", "lon", "tier", "src"],
                "rows": [
                    ["19/04/01/001", "Anadariya I", "01", 11.46, 8.31, "verified", "inec"],
                    ["19/04/01/002", "Anadariya II", "01", 11.47, 8.32, "place", "school"],
                ],
            }
        ),
        encoding="utf-8",
    )
    by_ward_v2 = _load_lga_pus_by_ward(tmp_path / "v2", "kano", "bebeji")
    assert by_ward_v2 == {"01": [("19/04/01/001", "Anadariya I"), ("19/04/01/002", "Anadariya II")]}

    # Legacy file with [code, name, ward_code, lat, lon, loc]
    leg_dir = tmp_path / "leg" / "kano"
    leg_dir.mkdir(parents=True)
    (leg_dir / "bebeji.json").write_text(
        json.dumps(
            {
                "fields": ["code", "name", "ward_code", "lat", "lon", "loc"],
                "rows": [["19/04/01/003", "Tashar Mara", "01", 11.45, 8.31, "ward"]],
            }
        ),
        encoding="utf-8",
    )
    by_ward_leg = _load_lga_pus_by_ward(tmp_path / "leg", "kano", "bebeji")
    assert by_ward_leg == {"01": [("19/04/01/003", "Tashar Mara")]}


def test_seed_lite_seeds_all_176846_polling_units(db_session: Session) -> None:
    stats = seed_database(db_session, reset=True, profile="lite")
    assert stats["polling_units"] == 176846
    assert stats["wards"] == 8809
    assert stats["lgas"] == 774
    assert stats["states"] == 37
