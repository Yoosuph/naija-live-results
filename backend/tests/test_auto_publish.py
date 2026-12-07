from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from app.config import get_settings
from app.ingest.adapters.inec_irev import InecIrevAdapter
from app.ingest.adapters.media_liveblog import MediaLiveblogAdapter
from app.ingest.adapters.partner_json import PartnerJsonFeedAdapter
from app.ingest.base import NormalisedResult
from app.ingest.normaliser import AdminUnitNormaliser
from app.ingest.runner import ingest_normalised_results
from app.models import AuditLog, Candidate, DataPoint, Race, ResultRow
from app.results.engine import Observation, select_winning_observation
from fastapi.testclient import TestClient
from sqlmodel import Session, select


def test_auto_publish_inec_irev_and_quarantine_blocks_bad_data(
    client: TestClient,
    db_session: Session,
) -> None:
    normaliser = AdminUnitNormaliser()
    irev = InecIrevAdapter()

    # Valid datapoint from inec-irev publishes immediately as Unofficial with source "INEC IReV"
    valid_item = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 001",
        party_votes={"APC": 330, "PDP": 110, "LP": 210},
        registered_voters=3500,
        accredited_voters=700,
        valid_votes=650,
        rejected_votes=10,
        source_id=irev.id,
        source_url="https://www.inecelectionresults.ng/demo/pu001",
        confidence=0.99,
    )
    # Bad datapoint (overvoting: votes > accredited) is quarantined and never shown publicly
    bad_item = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 002",
        party_votes={"APC": 900, "PDP": 200},
        registered_voters=3500,
        accredited_voters=650,
        valid_votes=1100,
        rejected_votes=0,
        source_id=irev.id,
        source_url="https://www.inecelectionresults.ng/demo/pu002-bad",
        confidence=0.99,
    )

    created, unmapped, quarantined, _, _ = ingest_normalised_results(  # type: ignore[misc]
        db_session,
        adapter=irev,
        items=[valid_item, bad_item],
        normaliser=normaliser,
        return_stats=True,
    )
    db_session.commit()

    assert created == 3
    assert unmapped == 0
    assert quarantined == 2

    # Check public LGA API immediately reflects PU 001 as Unofficial from "INEC IReV"
    r_lga = client.get("/api/results?level=lga&state=lagos&lga=ikeja")
    assert r_lga.status_code == 200
    pus = r_lga.json()["units"][0]["polling_units"]
    pu1 = next(p for p in pus if p["pu_code"] == "PU 001")
    pu2 = next(p for p in pus if p["pu_code"] == "PU 002")

    assert pu1["status"] == "unofficial"
    assert pu1["source_name"] == "INEC IReV"
    assert pu1["source_url"] == "https://www.inecelectionresults.ng/demo/pu001"
    assert pu1["votes_by_party"]["APC"] == 330
    assert pu1["votes_by_party"]["PDP"] == 110
    assert pu1["votes_by_party"]["LP"] == 210

    # PU 002 stayed untouched at its baseline 300 APC votes (bad data blocked)
    assert pu2["votes_by_party"]["APC"] == 300


def test_select_winning_observation_conflict_rule_variants() -> None:
    now = datetime.now(UTC)

    obs_media_high_conf = Observation(
        id=10,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=250,
        source_id="media-liveblog",
        source_kind="media",
        source_name="Media",
        source_url="https://media.example",
        confidence=0.95,
        status="unofficial",
        fetched_at=now + timedelta(minutes=5),
    )
    obs_official_lower_conf = Observation(
        id=20,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=310,
        source_id="inec-irev",
        source_kind="official",
        source_name="INEC IReV",
        source_url="https://inecelectionresults.ng",
        confidence=0.70,
        status="unofficial",
        fetched_at=now,
    )
    # Default rule "official,confidence,recent": official beats media despite lower conf & older
    w_default = select_winning_observation([obs_media_high_conf, obs_official_lower_conf])
    assert w_default is not None and w_default.id == 20

    # Reordered rule "confidence,official,recent": higher confidence wins
    w_conf = select_winning_observation(
        [obs_media_high_conf, obs_official_lower_conf],
        conflict_rule="confidence,official,recent",
    )
    assert w_conf is not None and w_conf.id == 10

    # Confidence tie-break among non-officials
    obs_partner = Observation(
        id=11,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=280,
        source_id="partner-json-feed",
        source_kind="partner",
        source_name="Partner",
        source_url="https://partner.example",
        confidence=0.80,
        status="unofficial",
        fetched_at=now + timedelta(minutes=10),
    )
    w_non_official = select_winning_observation([obs_media_high_conf, obs_partner])
    assert w_non_official is not None and w_non_official.id == 10

    # Recency tie-break when officialness and confidence match
    obs_partner_newer = Observation(
        id=12,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=290,
        source_id="partner-json-feed-2",
        source_kind="partner",
        source_name="Partner 2",
        source_url="https://partner2.example",
        confidence=0.80,
        status="unofficial",
        fetched_at=now + timedelta(minutes=20),
    )
    w_recent = select_winning_observation([obs_partner, obs_partner_newer])
    assert w_recent is not None and w_recent.id == 12

    # Lowest id tie-break when everything else is equal
    obs_partner_same_ts = Observation(
        id=5,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=295,
        source_id="partner-json-feed-0",
        source_kind="partner",
        source_name="Partner 0",
        source_url="https://partner0.example",
        confidence=0.80,
        status="unofficial",
        fetched_at=now + timedelta(minutes=10),
    )
    w_id = select_winning_observation([obs_partner, obs_partner_same_ts])
    assert w_id is not None and w_id.id == 5

    # Verified beats everything; rejected/quarantined/retracted/superseded never win
    obs_verified = Observation(
        id=30,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=275,
        source_id="media-liveblog",
        source_kind="media",
        source_name="Media",
        source_url="https://media.example",
        confidence=0.50,
        status="verified",
        fetched_at=now - timedelta(hours=1),
    )
    obs_retracted = Observation(
        id=1,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=999,
        source_id="inec-irev",
        source_kind="official",
        source_name="INEC IReV",
        source_url="https://inecelectionresults.ng",
        confidence=1.0,
        status="retracted",
        fetched_at=now + timedelta(hours=1),
    )
    obs_superseded = Observation(
        id=2,
        unit_key="lagos/ikeja/w/pu1",
        candidate_id="1",
        votes=888,
        source_id="inec-irev",
        source_kind="official",
        source_name="INEC IReV",
        source_url="https://inecelectionresults.ng",
        confidence=1.0,
        status="superseded",
        fetched_at=now + timedelta(hours=1),
    )
    w_verified = select_winning_observation(
        [obs_official_lower_conf, obs_verified, obs_retracted, obs_superseded]
    )
    assert w_verified is not None and w_verified.id == 30
    assert select_winning_observation([obs_retracted, obs_superseded]) is None


def test_conflict_auto_resolution_writes_audit_log_and_supersedes_loser(
    client: TestClient,
    db_session: Session,
    reviewer_headers: dict[str, str],
) -> None:
    normaliser = AdminUnitNormaliser()
    irev = InecIrevAdapter()
    media = MediaLiveblogAdapter()
    now = datetime.now(UTC)

    # Media reports 420 APC votes with high confidence on PU 002
    media_item = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 002",
        party_votes={"APC": 420},
        registered_voters=3500,
        accredited_voters=650,
        source_id=media.id,
        source_url="https://example-media.ng/pu002",
        fetched_at=now,
        confidence=0.95,
    )
    # Official INEC IReV reports 360 APC votes with lower confidence -> official still wins
    irev_item = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 002",
        party_votes={"APC": 360},
        registered_voters=3500,
        accredited_voters=650,
        source_id=irev.id,
        source_url="https://www.inecelectionresults.ng/pu002",
        fetched_at=now - timedelta(minutes=1),
        confidence=0.80,
    )

    ingest_normalised_results(
        db_session, adapter=media, items=[media_item], normaliser=normaliser
    )
    ingest_normalised_results(
        db_session, adapter=irev, items=[irev_item], normaliser=normaliser
    )
    db_session.commit()

    pu2_dps = list(
        db_session.exec(
            select(DataPoint).where(
                DataPoint.state_slug == "lagos",
                DataPoint.lga_slug == "ikeja",
                DataPoint.pu_code == "PU 002",
            )
        ).all()
    )
    by_src = {dp.source_id: dp for dp in pu2_dps}
    assert by_src["inec-irev"].status == "unofficial"
    assert by_src["media-liveblog"].status == "superseded"

    # Public result reflects official winner (360)
    r_lga = client.get("/api/results?level=lga&state=lagos&lga=ikeja")
    pu2 = next(
        p for p in r_lga.json()["units"][0]["polling_units"] if p["pu_code"] == "PU 002"
    )
    assert pu2["votes_by_party"]["APC"] == 360
    assert pu2["status"] == "unofficial"
    assert pu2["source_name"] == "INEC IReV"

    # AuditLog recorded conflict_auto_resolved with before/after json and rule
    logs = list(
        db_session.exec(
            select(AuditLog).where(AuditLog.action == "conflict_auto_resolved")
        ).all()
    )
    assert len(logs) == 1
    assert logs[0].actor == "system"
    assert logs[0].before_json is not None and logs[0].after_json is not None
    assert logs[0].after_json["rule"] == "official,confidence,recent"
    assert logs[0].after_json["winner"]["votes"] == 360
    assert logs[0].after_json["superseded"][0]["votes"] == 420

    # Dashboard health counts auto-resolved conflicts today
    r_health = client.get("/api/admin/analytics/health", headers=reviewer_headers)
    assert r_health.status_code == 200
    assert r_health.json()["ingestion"]["totals_today"]["conflicts_auto_resolved_today"] == 1


def test_admin_override_and_retract_update_public_totals_and_audit_log(
    client: TestClient,
    db_session: Session,
    reviewer_headers: dict[str, str],
    viewer_headers: dict[str, str],
) -> None:
    race = db_session.exec(select(Race).where(Race.office == "presidential")).first()
    assert race is not None and race.id is not None

    # Unauthenticated / viewer cannot override or retract
    override_payload = {
        "race_id": race.id,
        "level": "pu",
        "state_slug": "lagos",
        "lga_slug": "ikeja",
        "ward_slug": "demo-ward-01",
        "pu_code": "PU 002",
        "votes": {"APC": 500},
        "reason": "Certified EC8A correction",
    }
    assert client.post("/api/admin/results/override", json=override_payload).status_code == 401
    assert (
        client.post(
            "/api/admin/results/override", json=override_payload, headers=viewer_headers
        ).status_code
        == 403
    )

    # Reviewer overrides PU 002 APC votes from 300 -> 500
    r_ov = client.post(
        "/api/admin/results/override",
        json=override_payload,
        headers=reviewer_headers,
    )
    assert r_ov.status_code == 200
    created_ids = r_ov.json()["datapoint_ids"]
    assert len(created_ids) == 1
    ov_dp_id = created_ids[0]

    # Lagos APC total jumps from 600 -> 800
    r_st = client.get("/api/results?level=state&state=lagos")
    assert r_st.status_code == 200
    apc_card = next(c for c in r_st.json()["candidates"] if c["party"] == "APC")
    assert apc_card["votes"] == 800

    # Retract the override datapoint -> APC votes for PU 002 disappear from public totals
    assert client.post(f"/api/admin/datapoints/{ov_dp_id}/retract").status_code == 401
    r_ret = client.post(
        f"/api/admin/datapoints/{ov_dp_id}/retract",
        json={"reason": "Entered in error"},
        headers=reviewer_headers,
    )
    assert r_ret.status_code == 200
    assert r_ret.json()["status"] == "retracted"

    # Lagos APC total drops by 500 (800 -> 300 from PU 001 only, since PU 002 APC was retracted)
    r_st_after = client.get("/api/results?level=state&state=lagos")
    assert r_st_after.status_code == 200
    apc_after = next(c for c in r_st_after.json()["candidates"] if c["party"] == "APC")
    assert apc_after["votes"] == 300

    # Retracting all remaining datapoints on PU 002 zeroes PU 002 cleanly
    remaining_pu2 = list(
        db_session.exec(
            select(DataPoint).where(
                DataPoint.state_slug == "lagos",
                DataPoint.lga_slug == "ikeja",
                DataPoint.pu_code == "PU 002",
                DataPoint.status.in_(["unofficial", "verified"]),  # type: ignore[attr-defined]
            )
        ).all()
    )
    for rem in remaining_pu2:
        r_r = client.post(
            f"/api/admin/datapoints/{rem.id}/retract",
            json={"reason": "Retract unit"},
            headers=reviewer_headers,
        )
        assert r_r.status_code == 200

    pu2_row = db_session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race.id,
            ResultRow.level == "pu",
            ResultRow.state_slug == "lagos",
            ResultRow.lga_slug == "ikeja",
            ResultRow.pu_code == "PU 002",
        )
    ).first()
    assert pu2_row is not None
    assert pu2_row.valid_votes == 0
    assert pu2_row.units_reported == 0
    assert pu2_row.status == "no_results"

    # Verify AuditLog rows written for both admin_override and retract
    ov_logs = db_session.exec(
        select(AuditLog).where(AuditLog.action == "admin_override")
    ).all()
    ret_logs = db_session.exec(select(AuditLog).where(AuditLog.action == "retract")).all()
    assert len(ov_logs) == 1
    assert len(ret_logs) >= 1


def test_auto_publish_disabled_keeps_conflicts_waiting(
    client: TestClient,
    db_session: Session,
    reviewer_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AUTO_PUBLISH", "0")
    get_settings.cache_clear()
    try:
        normaliser = AdminUnitNormaliser()
        partner = PartnerJsonFeedAdapter()
        media = MediaLiveblogAdapter()
        c_apc = db_session.exec(select(Candidate).where(Candidate.party == "APC")).first()
        assert c_apc is not None

        item1 = NormalisedResult(
            state="Lagos",
            lga="Ikeja",
            ward="Demo Ward 01",
            pu="PU 002",
            party_votes={"APC": 310},
            source_id=partner.id,
            source_url="https://example-partner.org/pu2",
            confidence=0.88,
        )
        item2 = NormalisedResult(
            state="Lagos",
            lga="Ikeja",
            ward="Demo Ward 01",
            pu="PU 002",
            party_votes={"APC": 450},
            source_id=media.id,
            source_url="https://example-media.ng/pu2",
            confidence=0.75,
        )
        ingest_normalised_results(db_session, adapter=partner, items=[item1], normaliser=normaliser)
        ingest_normalised_results(db_session, adapter=media, items=[item2], normaliser=normaliser)
        db_session.commit()

        r_queue = client.get("/api/admin/review", headers=reviewer_headers)
        assert r_queue.status_code == 200
        # Pre-seeded PU 001 conflict + new PU 002 conflict both waiting
        assert len(r_queue.json()["conflicts"]) == 2
        assert (
            db_session.exec(
                select(AuditLog).where(AuditLog.action == "conflict_auto_resolved")
            ).first()
            is None
        )
    finally:
        get_settings.cache_clear()
