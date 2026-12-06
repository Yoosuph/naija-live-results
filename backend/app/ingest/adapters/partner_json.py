from __future__ import annotations

import json
from datetime import UTC, datetime

from app.ingest.base import FetchContext, NormalisedResult, RawDocument, SourceAdapter


class PartnerJsonFeedAdapter(SourceAdapter):
    """Partner JSON feed adapter for civic/observer parallel vote tabulations."""

    id = "partner-json-feed"
    name = "Civic Partner JSON Feed"
    kind = "partner"
    base_url = "https://example-partner.org/api/v1/results.json"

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

        payload = {
            "feed": "civic-pvt-demo",
            "generated_at": datetime.now(UTC).isoformat(),
            "items": [
                {
                    "election": "2027",
                    "office": "presidential",
                    "level": "pu",
                    "state": "Rivers",
                    "lga": "Port Harcourt",
                    "ward": "Demo Ward 01",
                    "pu": "PU 001",
                    "party_votes": {"LP": 148, "APC": 112, "PDP": 94, "NNPP": 14},
                    "registered_voters": 610,
                    "accredited_voters": 376,
                    "valid_votes": 368,
                    "rejected_votes": 8,
                    "confidence": 0.88,
                }
            ],
        }
        return [
            RawDocument(
                source_id=self.id,
                source_url=self.base_url,
                content_type="application/json",
                content=json.dumps(payload),
            )
        ]

    async def parse(self, doc: RawDocument) -> list[NormalisedResult]:
        data = json.loads(doc.content)
        items = data.get("items", data.get("results", [])) if isinstance(data, dict) else data
        results: list[NormalisedResult] = []
        now = datetime.now(UTC)

        for item in items:
            if not isinstance(item, dict) or "state" not in item:
                continue
            party_votes = {str(k): int(v) for k, v in (item.get("party_votes") or {}).items()}
            results.append(
                NormalisedResult(
                    election=str(item.get("election", "2027")),
                    office=str(item.get("office", "presidential")),
                    level=item.get("level", "pu"),
                    state=str(item["state"]),
                    lga=item.get("lga"),
                    ward=item.get("ward"),
                    pu=item.get("pu"),
                    party_votes=party_votes,
                    registered_voters=item.get("registered_voters"),
                    accredited_voters=item.get("accredited_voters"),
                    valid_votes=item.get("valid_votes") or sum(party_votes.values()),
                    rejected_votes=item.get("rejected_votes"),
                    source_id=self.id,
                    source_url=str(item.get("source_url") or doc.source_url),
                    fetched_at=now,
                    confidence=float(item.get("confidence", 0.88)),
                )
            )
        return results
