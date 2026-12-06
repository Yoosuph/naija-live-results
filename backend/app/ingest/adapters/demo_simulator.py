from __future__ import annotations

import json
import random
from datetime import UTC, datetime

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.ingest.base import FetchContext, NormalisedResult, RawDocument, SourceAdapter
from app.models import Candidate, Election, PollingUnit, Race, ResultRow


class DemoSimulatorAdapter(SourceAdapter):
    """Drifts demo polling-unit numbers slightly so live SSE updates can be observed."""

    id = "demo-simulator"
    name = "Demo Live Simulator"
    kind = "partner"
    base_url = "internal://demo-simulator"

    def __init__(self, batch_size: int = 3, seed: int | None = None) -> None:
        self.batch_size = batch_size
        self._rng = random.Random(seed)

    async def fetch(self, ctx: FetchContext) -> list[RawDocument]:
        session: Session | None = ctx.session
        if session is None:
            return []

        race = session.exec(
            select(Race)
            .join(Election)
            .where(Race.office == "presidential")
            .order_by(Election.cycle.desc())
        ).first()
        if race is None:
            return []

        candidates = list(
            session.exec(
                select(Candidate).where(Candidate.race_id == race.id).order_by(Candidate.sort_order)
            ).all()
        )
        if not candidates:
            return []
        cand_by_id = {str(c.id): c for c in candidates if c.id is not None}

        # Pick unreported units at random across the whole race so the count keeps
        # filling in fairly; once all are in, drift existing unofficial units slightly.
        # Verified rows are never touched.
        base = select(ResultRow).where(
            ResultRow.race_id == race.id,
            ResultRow.level == "pu",
            ResultRow.status != "verified",
        )
        pool = list(
            session.exec(
                base.where(ResultRow.units_reported == 0)
                .order_by(func.random())
                .limit(self.batch_size)
            ).all()
        )
        if len(pool) < self.batch_size:
            taken = [r.id for r in pool]
            drift = base.where(ResultRow.units_reported > 0)
            if taken:
                drift = drift.where(col(ResultRow.id).not_in(taken))
            pool += list(
                session.exec(drift.order_by(func.random()).limit(self.batch_size - len(pool))).all()
            )
        if not pool:
            return []
        chosen = pool

        items = []
        for row in chosen:
            pu_obj = session.exec(
                select(PollingUnit).where(
                    PollingUnit.state_slug == row.state_slug,
                    PollingUnit.lga_slug == row.lga_slug,
                    PollingUnit.ward_slug == row.ward_slug,
                    PollingUnit.code == row.pu_code,
                )
            ).first()
            reg = pu_obj.registered_voters if pu_obj else max(450, row.registered_voters)
            party_votes: dict[str, int] = {}
            if row.votes_json:
                for cid_str, v in row.votes_json.items():
                    cand = cand_by_id.get(str(cid_str))
                    if cand:
                        party_votes[cand.party] = max(0, int(v) + self._rng.randint(1, 7))
            else:
                remaining = int(reg * self._rng.uniform(0.32, 0.55))
                for idx, cand in enumerate(candidates):
                    if idx == len(candidates) - 1:
                        party_votes[cand.party] = max(5, remaining)
                    else:
                        share = int(remaining * self._rng.uniform(0.15, 0.45))
                        party_votes[cand.party] = max(5, share)
                        remaining = max(10, remaining - share)

            valid = sum(party_votes.values())
            rejected = self._rng.randint(2, 12)
            items.append(
                {
                    "election": "2027",
                    "office": "presidential",
                    "level": "pu",
                    "state": row.state_slug,
                    "lga": row.lga_slug,
                    "ward": row.ward_slug,
                    "pu": row.pu_code,
                    "party_votes": party_votes,
                    "registered_voters": reg,
                    "accredited_voters": valid + rejected + self._rng.randint(0, 8),
                    "valid_votes": valid,
                    "rejected_votes": rejected,
                    "confidence": 0.85,
                }
            )

        return [
            RawDocument(
                source_id=self.id,
                source_url=f"{self.base_url}/tick/{int(datetime.now(UTC).timestamp())}",
                content_type="application/json",
                content=json.dumps({"items": items}),
            )
        ]

    async def parse(self, doc: RawDocument) -> list[NormalisedResult]:
        data = json.loads(doc.content)
        now = datetime.now(UTC)
        results: list[NormalisedResult] = []
        for item in data.get("items", []):
            results.append(
                NormalisedResult(
                    election=str(item.get("election", "2027")),
                    office=str(item.get("office", "presidential")),
                    level="pu",
                    state=str(item["state"]),
                    lga=item.get("lga"),
                    ward=item.get("ward"),
                    pu=item.get("pu"),
                    party_votes={str(k): int(v) for k, v in item["party_votes"].items()},
                    registered_voters=item.get("registered_voters"),
                    accredited_voters=item.get("accredited_voters"),
                    valid_votes=item.get("valid_votes"),
                    rejected_votes=item.get("rejected_votes"),
                    source_id=self.id,
                    source_url=doc.source_url,
                    fetched_at=now,
                    confidence=float(item.get("confidence", 0.85)),
                )
            )
        return results
