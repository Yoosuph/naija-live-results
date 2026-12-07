from __future__ import annotations

import json

import httpx
import pytest
from app.config import get_settings
from app.ingest.adapters.demo_simulator import DemoSimulatorAdapter
from app.ingest.adapters.inec_irev import InecIrevAdapter
from app.ingest.adapters.llm_extraction import (
    DeterministicMockLlmExtractor,
    LlmExtractionAdapter,
    OpenAICompatibleLlmExtractor,
    build_llm_extractor,
)
from app.ingest.adapters.media_liveblog import LiveblogSelectors, MediaLiveblogAdapter
from app.ingest.adapters.partner_json import PartnerJsonFeedAdapter
from app.ingest.base import FetchContext, NormalisedResult, RawDocument
from app.ingest.fetcher import PoliteFetcher, RobotsDisallowedError
from app.ingest.normaliser import AdminUnitNormaliser
from app.ingest.runner import ingest_normalised_results
from app.models import DataPoint, ResultRow, UnmappedUnit
from sqlmodel import Session, select


@pytest.mark.asyncio
async def test_media_liveblog_adapter_parses_html_and_custom_selectors() -> None:
    adapter = MediaLiveblogAdapter()
    docs = await adapter.fetch(FetchContext(demo_mode=True))
    assert len(docs) == 1
    results = await adapter.parse(docs[0])
    assert len(results) == 1
    assert results[0].state == "Kano"
    assert results[0].party_votes["NNPP"] == 215

    custom_html = """
    <div class="post" data-election="2027" data-office="presidential">
      <span class="loc" data-state="Abuja" data-lga="AMAC"
            data-ward="Demo Ward 01" data-pu="PU 003"></span>
      <b class="vote" data-p="LP">175</b>
      <b class="vote" data-p="APC">110</b>
    </div>
    """
    custom_adapter = MediaLiveblogAdapter(
        selectors=LiveblogSelectors(
            entry_selector="div.post",
            unit_selector=".loc",
            tally_selector=".vote",
            party_attr="data-p",
        )
    )
    parsed = await custom_adapter.parse(
        RawDocument(
            source_id="media-liveblog",
            source_url="https://example-media.ng/custom",
            content_type="text/html",
            content=custom_html,
        )
    )
    assert len(parsed) == 1
    assert parsed[0].state == "Abuja"
    assert parsed[0].party_votes == {"LP": 175, "APC": 110}


@pytest.mark.asyncio
async def test_partner_json_and_inec_irev_adapters() -> None:
    partner = PartnerJsonFeedAdapter()
    p_docs = await partner.fetch(FetchContext(demo_mode=True))
    p_res = await partner.parse(p_docs[0])
    assert len(p_res) == 1
    assert p_res[0].state == "Rivers"
    assert p_res[0].party_votes["LP"] == 148

    irev = InecIrevAdapter()
    i_docs = await irev.fetch(FetchContext(demo_mode=True))
    i_res = await irev.parse(i_docs[0])
    assert len(i_res) == 1
    assert i_res[0].source_id == "inec-irev"
    assert i_res[0].party_votes["APC"] == 162

    # EC8A OCR text fallback via LlmExtractor
    ec8a_doc = RawDocument(
        source_id="inec-irev",
        source_url="https://www.inecelectionresults.ng/ec8a/sample.jpg",
        content_type="text/plain",
        content=(
            "State: Oyo | LGA: Ibadan North | Ward: Demo Ward 01 | PU: PU 004 | APC: 190, PDP: 120"
        ),
    )
    ocr_res = await irev.parse(ec8a_doc)
    assert len(ocr_res) == 1
    assert ocr_res[0].state == "Oyo"
    assert ocr_res[0].party_votes == {"APC": 190, "PDP": 120}


@pytest.mark.asyncio
async def test_llm_extractor_env_selection_and_mock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("LLM_BASE_URL", raising=False)
    from app.config import Settings

    assert isinstance(build_llm_extractor(Settings()), DeterministicMockLlmExtractor)

    cfg = Settings(
        LLM_API_KEY="placeholder-key",
        LLM_BASE_URL="https://llm.example.com/v1",
        LLM_MODEL="demo-model",
    )
    assert isinstance(build_llm_extractor(cfg), OpenAICompatibleLlmExtractor)

    adapter = LlmExtractionAdapter(extractor=DeterministicMockLlmExtractor())
    docs = await adapter.fetch(FetchContext(demo_mode=True))
    parsed = await adapter.parse(docs[0])
    assert len(parsed) == 1
    assert parsed[0].state == "FCT Abuja"
    assert parsed[0].party_votes["LP"] == 142


@pytest.mark.asyncio
async def test_demo_simulator_adapter_generates_results(db_session: Session) -> None:
    adapter = DemoSimulatorAdapter(batch_size=2, seed=42)
    docs = await adapter.fetch(FetchContext(session=db_session, demo_mode=True))
    assert len(docs) == 1
    parsed = await adapter.parse(docs[0])
    # The fixture has one non-verified unit; verified units are never touched.
    verified_codes = {
        (r.state_slug, r.pu_code)
        for r in db_session.exec(
            select(ResultRow).where(ResultRow.level == "pu", ResultRow.status == "verified")
        )
    }
    assert 1 <= len(parsed) <= 2
    assert all((p.state, p.pu) not in verified_codes for p in parsed)


@pytest.mark.asyncio
async def test_polite_fetcher_robots_and_etag() -> None:
    calls: list[tuple[str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((str(request.url), request.headers.get("If-None-Match")))
        if request.url.path == "/robots.txt":
            return httpx.Response(
                200,
                text="User-agent: *\nDisallow: /private/\nAllow: /public/\n",
            )
        if request.url.path == "/public/feed.json":
            if request.headers.get("If-None-Match") == '"v1"':
                return httpx.Response(304)
            return httpx.Response(
                200,
                text=json.dumps({"ok": True}),
                headers={"ETag": '"v1"', "Content-Type": "application/json"},
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        fetcher = PoliteFetcher(min_interval_seconds=0.0, client=client)

        with pytest.raises(RobotsDisallowedError):
            await fetcher.fetch_text("https://example.org/private/secret.json")

        first = await fetcher.fetch_text("https://example.org/public/feed.json")
        assert first.etag == '"v1"'
        assert json.loads(first.content) == {"ok": True}

        second = await fetcher.fetch_text("https://example.org/public/feed.json")
        assert second.content == first.content
        assert calls[-1][1] == '"v1"'


def test_ingest_logs_unmapped_and_detects_conflicts(db_session: Session) -> None:
    normaliser = AdminUnitNormaliser()
    partner = PartnerJsonFeedAdapter()
    media = MediaLiveblogAdapter()

    # 1. Unknown unit goes to UnmappedUnit
    bad_item = NormalisedResult(
        state="Unknownland",
        lga="Nowhere",
        party_votes={"APC": 10},
        source_id=partner.id,
        source_url="https://example.org/bad",
    )
    created, unmapped = ingest_normalised_results(
        db_session,
        adapter=partner,
        items=[bad_item],
        normaliser=normaliser,
    )
    assert created == 0
    assert unmapped == 1
    assert len(db_session.exec(select(UnmappedUnit)).all()) == 1

    # 2. With AUTO_PUBLISH=1 (default), conflicting votes on PU 002 auto-resolve cleanly
    item_p = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 002",
        party_votes={"APC": 310},
        source_id=partner.id,
        source_url="https://example-partner.org/feed.json",
        confidence=0.88,
    )
    item_m = NormalisedResult(
        state="Lagos",
        lga="Ikeja",
        ward="Demo Ward 01",
        pu="PU 002",
        party_votes={"APC": 450},
        source_id=media.id,
        source_url="https://example-media.ng/live",
        confidence=0.75,
    )
    ingest_normalised_results(db_session, adapter=partner, items=[item_p], normaliser=normaliser)
    ingest_normalised_results(db_session, adapter=media, items=[item_m], normaliser=normaliser)

    pu2_dps = db_session.exec(
        select(DataPoint).where(
            DataPoint.state_slug == "lagos",
            DataPoint.lga_slug == "ikeja",
            DataPoint.pu_code == "PU 002",
        )
    ).all()
    assert len(pu2_dps) == 2
    by_src = {dp.source_id: dp for dp in pu2_dps}
    assert by_src[partner.id].status == "unofficial"
    assert by_src[media.id].status == "superseded"


def test_ingest_conflicts_wait_when_auto_publish_disabled(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AUTO_PUBLISH", "0")
    get_settings.cache_clear()
    try:
        normaliser = AdminUnitNormaliser()
        partner = PartnerJsonFeedAdapter()
        media = MediaLiveblogAdapter()
        item_p = NormalisedResult(
            state="Lagos",
            lga="Ikeja",
            ward="Demo Ward 01",
            pu="PU 002",
            party_votes={"APC": 310},
            source_id=partner.id,
            source_url="https://example-partner.org/feed.json",
            confidence=0.88,
        )
        item_m = NormalisedResult(
            state="Lagos",
            lga="Ikeja",
            ward="Demo Ward 01",
            pu="PU 002",
            party_votes={"APC": 450},
            source_id=media.id,
            source_url="https://example-media.ng/live",
            confidence=0.75,
        )
        ingest_normalised_results(
            db_session, adapter=partner, items=[item_p], normaliser=normaliser
        )
        ingest_normalised_results(
            db_session, adapter=media, items=[item_m], normaliser=normaliser
        )
        pu2_dps = db_session.exec(
            select(DataPoint).where(
                DataPoint.state_slug == "lagos",
                DataPoint.lga_slug == "ikeja",
                DataPoint.pu_code == "PU 002",
            )
        ).all()
        assert len(pu2_dps) == 2
        assert all(dp.status == "conflict" for dp in pu2_dps)
    finally:
        get_settings.cache_clear()
