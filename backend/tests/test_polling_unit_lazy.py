from __future__ import annotations

import json
from pathlib import Path

import pytest
from app.cache import result_cache
from app.config import get_settings
from app.models import Candidate, DataPoint, PollingUnit, Race, ResultRow
from app.redis_client import reset_redis_clients
from app.results.service import LAZY_DEMO_NOTICE
from app.seed import _load_lga_pus_by_ward, seed_database
from fastapi.testclient import TestClient
from sqlmodel import Session, select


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


def test_lazy_pu_result_deterministic_labelled_and_never_verified(
    client: TestClient,
    db_session: Session,
) -> None:
    # Seeded minimal test DB has Lagos > Ikeja > demo-ward-01 with verified/unofficial ResultRows
    # and FCT > Abuja Municipal > demo-ward-01 with status="verified" on the ward row.
    race = db_session.exec(select(Race)).one()
    fct_ward_row = db_session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race.id,
            ResultRow.level == "ward",
            ResultRow.state_slug == "fct",
        )
    ).one()
    assert fct_ward_row.status == "verified"

    # Add an unseeded PollingUnit in FCT (where parent ward is "verified")
    unseeded_pu = PollingUnit(
        ward_id=1,
        state_slug="fct",
        lga_slug="abuja-municipal",
        ward_slug="demo-ward-01",
        code="37/06/01/999",
        inec_code="37/06/01/999",
        name="Unseeded Lazy Test PU",
        registered_voters=650,
    )
    db_session.add(unseeded_pu)
    db_session.commit()

    # 1. Seeded PU keeps its existing verified/unofficial result and is NOT marked generated
    r_seeded = client.get(
        f"/api/results/polling-unit?race={race.id}&state=lagos&lga=ikeja"
        "&ward=demo-ward-01&pu_code=PU%20002"
    )
    assert r_seeded.status_code == 200
    seeded_data = r_seeded.json()
    assert seeded_data["is_generated_demo"] is False
    assert seeded_data["demo_notice"] is None
    assert seeded_data["polling_unit"]["status"] == "verified"
    assert seeded_data["polling_unit"]["valid_votes"] == 600

    # 2. Unseeded PU generates a deterministic demo result, clearly labelled, NEVER verified
    r_lazy_1 = client.get(
        f"/api/results/polling-unit?race={race.id}&state=fct&lga=abuja-municipal"
        "&ward=demo-ward-01&pu_code=37-06-01-999"
    )
    assert r_lazy_1.status_code == 200
    lazy_1 = r_lazy_1.json()
    assert lazy_1["is_generated_demo"] is True
    assert lazy_1["demo_notice"] == LAZY_DEMO_NOTICE
    assert lazy_1["polling_unit"]["pu_code"] == "37/06/01/999"
    assert lazy_1["polling_unit"]["name"] == "Unseeded Lazy Test PU"
    assert lazy_1["polling_unit"]["status"] == "unofficial"
    assert lazy_1["polling_unit"]["status"] != "verified"
    assert lazy_1["polling_unit"]["valid_votes"] > 0

    # Clear ResultCache and request again -> exact same deterministic numbers
    result_cache.invalidate()
    r_lazy_2 = client.get(
        f"/api/results/polling-unit?race={race.id}&state=fct&lga=abuja-municipal"
        "&ward=demo-ward-01&pu_code=37/06/01/999"
    )
    assert r_lazy_2.status_code == 200
    lazy_2 = r_lazy_2.json()
    assert (
        lazy_2["polling_unit"]["votes_by_candidate"]
        == lazy_1["polling_unit"]["votes_by_candidate"]
    )
    assert lazy_2["polling_unit"]["valid_votes"] == lazy_1["polling_unit"]["valid_votes"]
    assert lazy_2["polling_unit"]["rejected_votes"] == lazy_1["polling_unit"]["rejected_votes"]

    # Unknown PU returns 404
    r_missing = client.get(
        f"/api/results/polling-unit?race={race.id}&state=fct&lga=abuja-municipal"
        "&pu_code=37-06-01-404"
    )
    assert r_missing.status_code == 404


def test_admin_verification_supersedes_lazy_demo_result(
    client: TestClient,
    db_session: Session,
    reviewer_headers: dict[str, str],
) -> None:
    race = db_session.exec(select(Race)).one()
    cands = list(db_session.exec(select(Candidate).where(Candidate.race_id == race.id)).all())

    pu = PollingUnit(
        ward_id=1,
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug="demo-ward-01",
        code="24/11/01/888",
        inec_code="24/11/01/888",
        name="Verify Flow Test PU",
        registered_voters=800,
    )
    db_session.add(pu)
    db_session.commit()

    # Before verification, lazy demo result is unofficial & labelled generated
    r_before = client.get(
        f"/api/results/polling-unit?race={race.id}&state=lagos&lga=ikeja&pu_code=24-11-01-888"
    )
    assert r_before.status_code == 200
    assert r_before.json()["is_generated_demo"] is True
    assert r_before.json()["polling_unit"]["status"] == "unofficial"

    # Submit an unofficial DataPoint and verify it via the admin review flow
    dp = DataPoint(
        race_id=race.id or 0,
        level="pu",
        state_slug="lagos",
        lga_slug="ikeja",
        ward_slug="demo-ward-01",
        pu_code="24/11/01/888",
        candidate_id=cands[0].id or 0,
        votes=212,
        source_id="inec-irev",
        source_kind="official",
        source_name="INEC IReV",
        source_url="https://www.inecelectionresults.ng",
        confidence=0.99,
        status="unofficial",
        conflict_key=f"{race.id}:pu:lagos:ikeja:demo-ward-01:24/11/01/888:{cands[0].id}",
    )
    db_session.add(dp)
    db_session.commit()

    r_verify = client.post(
        f"/api/admin/datapoints/{dp.id}/verify",
        headers=reviewer_headers,
        json={"notes": "Verified against IReV"},
    )
    assert r_verify.status_code == 200

    # After verification, endpoint returns the verified ResultRow instead of lazy generated demo
    r_after = client.get(
        f"/api/results/polling-unit?race={race.id}&state=lagos&lga=ikeja&pu_code=24-11-01-888"
    )
    assert r_after.status_code == 200
    after = r_after.json()
    assert after["is_generated_demo"] is False
    assert after["demo_notice"] is None
    assert after["polling_unit"]["status"] == "verified"
    assert after["polling_unit"]["valid_votes"] == 212


def test_lazy_pu_result_stable_with_redis_configured(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    redis_url = "redis://127.0.0.1:6380/0"
    monkeypatch.setenv("REDIS_URL", redis_url)
    get_settings.cache_clear()
    reset_redis_clients()
    result_cache.invalidate()

    from app.redis_client import get_sync_redis

    rc = get_sync_redis()
    if rc is None:
        pytest.skip("Redis not configured")
    try:
        rc.ping()
    except Exception:
        pytest.skip("Redis not reachable on 127.0.0.1:6380")

    try:
        race = db_session.exec(select(Race)).one()
        pu = PollingUnit(
            ward_id=1,
            state_slug="lagos",
            lga_slug="ikeja",
            ward_slug="demo-ward-01",
            code="24/11/01/777",
            inec_code="24/11/01/777",
            name="Redis Cache PU",
            registered_voters=700,
        )
        db_session.add(pu)
        db_session.commit()

        url = (
            f"/api/results/polling-unit?race={race.id}&state=lagos&lga=ikeja"
            "&ward=demo-ward-01&pu_code=24-11-01-777"
        )
        r1 = client.get(url)
        assert r1.status_code == 200
        result_cache.invalidate()
        r2 = client.get(url)
        assert r2.status_code == 200
        unit1, unit2 = r1.json()["polling_unit"], r2.json()["polling_unit"]
        # Deterministic: same tally on every computation, so no per-unit cache is needed
        assert unit1["votes_by_candidate"] == unit2["votes_by_candidate"]
        assert unit1["is_generated_demo"] is True
        assert unit1["demo_notice"] == LAZY_DEMO_NOTICE
        assert unit1["status"] == "unofficial"
    finally:
        reset_redis_clients()
        get_settings.cache_clear()


def test_seed_lite_seeds_all_176846_polling_units(db_session: Session) -> None:
    stats = seed_database(db_session, reset=True, profile="lite")
    assert stats["polling_units"] == 176846
    assert stats["wards"] == 8809
    assert stats["lgas"] == 774
    assert stats["states"] == 37
