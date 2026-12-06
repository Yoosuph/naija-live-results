from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime

from bs4 import BeautifulSoup

from app.ingest.base import FetchContext, NormalisedResult, RawDocument, SourceAdapter


@dataclass(frozen=True, slots=True)
class LiveblogSelectors:
    entry_selector: str = "article.liveblog-entry"
    unit_selector: str = ".unit-meta"
    tally_selector: str = ".party-tally"
    party_attr: str = "data-party"


class MediaLiveblogAdapter(SourceAdapter):
    """Generic HTML liveblog parser with configurable CSS selectors."""

    id = "media-liveblog"
    name = "Nigerian Media Liveblog"
    kind = "media"
    base_url = "https://example-media.ng/elections/2027/live"

    def __init__(self, selectors: LiveblogSelectors | None = None) -> None:
        self.selectors = selectors or LiveblogSelectors()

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

        sample_html = """
        <html><body>
          <article class="liveblog-entry" data-election="2027" data-office="presidential">
            <div class="unit-meta" data-state="Kano" data-lga="Kano Municipal"
                 data-ward="Demo Ward 01" data-pu="PU 001"></div>
            <ul class="tallies">
              <li class="party-tally" data-party="NNPP">215</li>
              <li class="party-tally" data-party="APC">142</li>
              <li class="party-tally" data-party="PDP">38</li>
              <li class="party-tally" data-party="LP">19</li>
            </ul>
          </article>
        </body></html>
        """
        return [
            RawDocument(
                source_id=self.id,
                source_url=self.base_url,
                content_type="text/html",
                content=sample_html,
            )
        ]

    async def parse(self, doc: RawDocument) -> list[NormalisedResult]:
        soup = BeautifulSoup(doc.content, "html.parser")
        entries = soup.select(self.selectors.entry_selector)
        results: list[NormalisedResult] = []
        now = datetime.now(UTC)

        for entry in entries:
            unit_el = entry.select_one(self.selectors.unit_selector)
            if unit_el is None:
                continue
            state = str(unit_el.get("data-state") or "").strip()
            lga = unit_el.get("data-lga")
            ward = unit_el.get("data-ward")
            pu = unit_el.get("data-pu")
            if not state:
                continue

            party_votes: dict[str, int] = {}
            for tally_el in entry.select(self.selectors.tally_selector):
                party = str(tally_el.get(self.selectors.party_attr) or "").strip()
                raw_num = re.sub(r"[^\d]", "", tally_el.get_text(strip=True))
                if party and raw_num:
                    party_votes[party] = int(raw_num)

            if not party_votes:
                continue

            results.append(
                NormalisedResult(
                    election=str(entry.get("data-election") or "2027"),
                    office=str(entry.get("data-office") or "presidential"),
                    level="pu" if pu else ("ward" if ward else ("lga" if lga else "state")),
                    state=state,
                    lga=str(lga).strip() if lga else None,
                    ward=str(ward).strip() if ward else None,
                    pu=str(pu).strip() if pu else None,
                    party_votes=party_votes,
                    valid_votes=sum(party_votes.values()),
                    source_id=self.id,
                    source_url=doc.source_url,
                    fetched_at=now,
                    confidence=0.78,
                )
            )
        return results
