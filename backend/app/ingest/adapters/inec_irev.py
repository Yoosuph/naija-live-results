from __future__ import annotations

import json
from datetime import UTC, datetime

from app.ingest.adapters.llm_extraction import LlmExtractor, build_llm_extractor
from app.ingest.base import FetchContext, NormalisedResult, RawDocument, SourceAdapter


class InecIrevAdapter(SourceAdapter):
    """Official INEC IReV adapter stub.

    Note: INEC IReV predominantly publishes Form EC8A polling-unit result sheet images
    rather than machine-readable tallies, so parsing an image/sheet URL routes through
    an OCR/LLM extraction step (LlmExtractor).
    """

    id = "inec-irev"
    name = "INEC IReV Portal (Stub)"
    kind = "official"
    base_url = "https://www.inecelectionresults.ng"

    def __init__(self, extractor: LlmExtractor | None = None) -> None:
        self.extractor = extractor or build_llm_extractor()

    async def fetch(self, ctx: FetchContext) -> list[RawDocument]:
        if ctx.target_urls and ctx.fetcher is not None:
            docs: list[RawDocument] = []
            for url in ctx.target_urls:
                resp = await ctx.fetcher.fetch_text(url)
                docs.append(
                    RawDocument(
                        source_id=self.id,
                        source_url=url,
                        content_type=resp.content_type,
                        content=resp.content,
                    )
                )
            return docs

        if not ctx.demo_mode:
            return []

        stub_payload = {
            "source": "inec-irev-stub",
            "note": "Demo Form EC8A result sheet stub (not real INEC data)",
            "results": [
                {
                    "election": "2027",
                    "office": "presidential",
                    "level": "pu",
                    "state": "Lagos",
                    "lga": "Ikeja",
                    "ward": "Demo Ward 01",
                    "pu": "PU 001",
                    "party_votes": {"APC": 162, "PDP": 78, "LP": 134, "NNPP": 18},
                    "registered_voters": 650,
                    "accredited_voters": 405,
                    "valid_votes": 392,
                    "rejected_votes": 13,
                    "confidence": 0.99,
                }
            ],
        }
        return [
            RawDocument(
                source_id=self.id,
                source_url=f"{self.base_url}/elections/demo-ec8a-lagos-ikeja-pu001",
                content_type="application/json",
                content=json.dumps(stub_payload),
            )
        ]

    async def parse(self, doc: RawDocument) -> list[NormalisedResult]:
        if "json" in doc.content_type or doc.content.lstrip().startswith("{"):
            data = json.loads(doc.content)
            items = data.get("results", [data]) if isinstance(data, dict) else data
            parsed: list[NormalisedResult] = []
            for item in items:
                parsed.append(
                    NormalisedResult(
                        election=str(item.get("election", "2027")),
                        office=str(item.get("office", "presidential")),
                        level=item.get("level", "pu"),
                        state=str(item["state"]),
                        lga=item.get("lga"),
                        ward=item.get("ward"),
                        pu=item.get("pu"),
                        party_votes={
                            str(k): int(v) for k, v in (item.get("party_votes") or {}).items()
                        },
                        registered_voters=item.get("registered_voters"),
                        accredited_voters=item.get("accredited_voters"),
                        valid_votes=item.get("valid_votes"),
                        rejected_votes=item.get("rejected_votes"),
                        source_id=self.id,
                        source_url=doc.source_url,
                        fetched_at=datetime.now(UTC),
                        confidence=float(item.get("confidence", 0.99)),
                    )
                )
            return parsed

        # For Form EC8A images / OCR text, delegate to LlmExtractor
        return await self.extractor.extract(
            content=doc.content,
            source_url=doc.source_url,
            source_id=self.id,
            content_type=doc.content_type,
        )
