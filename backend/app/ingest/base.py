from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SourceKind = Literal["official", "media", "partner", "llm"]


class RawDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_id: str = Field(min_length=1, max_length=100)
    source_url: str = Field(min_length=1, max_length=2048)
    fetched_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    content_type: str = Field(default="text/plain", min_length=1, max_length=128)
    content: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class NormalisedResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    election: str = Field(default="2027", min_length=1, max_length=64)
    office: str = Field(default="presidential", min_length=1, max_length=64)
    level: Literal["pu", "ward", "lga", "state"] = "pu"
    state: str = Field(min_length=1, max_length=128)
    lga: str | None = Field(default=None, max_length=128)
    ward: str | None = Field(default=None, max_length=128)
    pu: str | None = Field(default=None, max_length=128)
    party_votes: dict[str, int] = Field(default_factory=dict)
    party_percentages: dict[str, float] | None = None
    candidate: str | None = Field(default=None, max_length=160)
    party: str | None = Field(default=None, max_length=32)
    votes: int | None = Field(default=None, ge=0)
    registered_voters: int | None = Field(default=None, ge=0)
    accredited_voters: int | None = Field(default=None, ge=0)
    valid_votes: int | None = Field(default=None, ge=0)
    rejected_votes: int | None = Field(default=None, ge=0)
    total_votes_cast: int | None = Field(default=None, ge=0)
    source_id: str = Field(min_length=1, max_length=100)
    source_url: str = Field(min_length=1, max_length=2048)
    fetched_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)

    @field_validator("state", "source_id", "source_url", "election", "office")
    @classmethod
    def _strip_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be blank")
        return cleaned

    @field_validator("party_votes", mode="before")
    @classmethod
    def _validate_party_votes(cls, value: Any) -> dict[str, int]:
        if not isinstance(value, dict):
            raise ValueError("party_votes must be a mapping")
        cleaned: dict[str, int] = {}
        for k, v in value.items():
            party_code = str(k).strip()
            if not party_code:
                raise ValueError("Party code in party_votes must not be blank")
            if isinstance(v, bool) or not isinstance(v, int):
                raise ValueError(f"Vote count for {party_code} must be an integer")
            if v < 0:
                raise ValueError(f"Vote count for {party_code} must be non-negative")
            cleaned[party_code] = v
        return cleaned

    @field_validator("party_percentages")
    @classmethod
    def _validate_party_percentages(
        cls, value: dict[str, float] | None
    ) -> dict[str, float] | None:
        if value is None:
            return None
        cleaned: dict[str, float] = {}
        for k, v in value.items():
            party_code = str(k).strip()
            if not party_code:
                raise ValueError("Party code in party_percentages must not be blank")
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise ValueError(f"Percentage for {party_code} must be numeric")
            if v < 0.0:
                raise ValueError(f"Percentage for {party_code} must be non-negative")
            cleaned[party_code] = float(v)
        return cleaned

    @model_validator(mode="after")
    def _merge_single_party_vote(self) -> NormalisedResult:
        if not self.party_votes and self.party and self.votes is not None:
            self.party_votes = {self.party.strip(): self.votes}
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
