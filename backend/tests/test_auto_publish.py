from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.results.engine import Observation, select_winning_observation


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

