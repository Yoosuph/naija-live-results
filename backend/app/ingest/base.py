from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

SourceKind = Literal["official", "media", "partner", "llm"]


class RawDocument(BaseModel):
    source_id: str
    source_url: str
    fetched_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    content_type: str = "text/plain"
    content: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class NormalisedResult(BaseModel):
    election: str = "2027"
    office: str = "presidential"
    level: Literal["pu", "ward", "lga", "state"] = "pu"
    state: str
    lga: str | None = None
    ward: str | None = None
    pu: str | None = None
    party_votes: dict[str, int] = Field(default_factory=dict)
    candidate: str | None = None
    party: str | None = None
    votes: int | None = None
    registered_voters: int | None = None
    accredited_voters: int | None = None
    valid_votes: int | None = None
    rejected_votes: int | None = None
    source_id: str
    source_url: str
    fetched_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _merge_single_party_vote(self) -> NormalisedResult:
        if not self.party_votes and self.party and self.votes is not None:
            self.party_votes = {self.party: self.votes}
        return self


class FetchContext(BaseModel):
    model_config = {"arbitrary_types_allowed": True}

    fetcher: Any = None
    session: Any = None
    demo_mode: bool = True
    target_urls: list[str] = Field(default_factory=list)


class SourceAdapter(ABC):
    id: str
    name: str
    kind: SourceKind
    base_url: str

    @abstractmethod
    async def fetch(self, ctx: FetchContext) -> list[RawDocument]:
        """Fetch raw documents from the configured source."""

    @abstractmethod
    async def parse(self, doc: RawDocument) -> list[NormalisedResult]:
        """Parse a single raw document into NormalisedResult records."""
