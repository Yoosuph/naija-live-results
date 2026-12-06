from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import JSON, Column, UniqueConstraint
from sqlmodel import Field, SQLModel


def utcnow() -> datetime:
    return datetime.now(UTC)


class Election(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    slug: str = Field(index=True, unique=True)
    name: str
    date: str
    type: str = Field(index=True)  # presidential|governorship|senate|house_of_reps|state_assembly
    cycle: int = Field(index=True)
    status: str = Field(default="live")  # upcoming|live|completed
    is_demo: bool = Field(default=True)


class Race(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("election_id", "slug", name="uq_race_election_slug"),)

    id: int | None = Field(default=None, primary_key=True)
    election_id: int = Field(foreign_key="election.id", index=True)
    slug: str = Field(index=True)
    office: str = Field(index=True)
    name: str
    scope: str = Field(index=True)  # national|state|senatorial_district|...
    state_slug: str | None = Field(default=None, index=True)
    district_name: str | None = Field(default=None)
    status: str = Field(default="live")  # not_started|live|too_early_to_call|called|declared
    called_candidate_id: int | None = Field(default=None)
    declared_by_inec: bool = Field(default=False)
    units_expected: int = Field(default=0)
    units_reported: int = Field(default=0)
    last_updated: datetime = Field(default_factory=utcnow)


class State(SQLModel, table=True):
    slug: str = Field(primary_key=True)
    name: str = Field(index=True)
    iso: str
    registered_voters: int = Field(default=0)
    lgas_count: int = Field(default=0)
    units_expected: int = Field(default=0)


class LGA(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("state_slug", "slug", name="uq_lga_state_slug"),)

    id: int | None = Field(default=None, primary_key=True)
    state_slug: str = Field(foreign_key="state.slug", index=True)
    slug: str = Field(index=True)
    name: str = Field(index=True)
    registered_voters: int = Field(default=0)
    wards_count: int = Field(default=0)
    units_expected: int = Field(default=0)


class Ward(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("lga_id", "slug", name="uq_ward_lga_slug"),)

    id: int | None = Field(default=None, primary_key=True)
    lga_id: int = Field(foreign_key="lga.id", index=True)
    state_slug: str = Field(index=True)
    lga_slug: str = Field(index=True)
    slug: str = Field(index=True)
    name: str
    registered_voters: int = Field(default=0)
    units_expected: int = Field(default=0)


class PollingUnit(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("ward_id", "code", name="uq_pu_ward_code"),)

    id: int | None = Field(default=None, primary_key=True)
    ward_id: int = Field(foreign_key="ward.id", index=True)
    state_slug: str = Field(index=True)
    lga_slug: str = Field(index=True)
    ward_slug: str = Field(index=True)
    code: str = Field(index=True)
    name: str
    registered_voters: int = Field(default=0)


class Candidate(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    race_id: int = Field(foreign_key="race.id", index=True)
    name: str
    party: str = Field(index=True)
    initials: str
    previous_votes: int = Field(default=0)
    previous_pct: float = Field(default=0.0)
    sort_order: int = Field(default=0)


class ResultRow(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    race_id: int = Field(foreign_key="race.id", index=True)
    level: str = Field(index=True)  # national|state|lga|ward|pu
    state_slug: str | None = Field(default=None, index=True)
    lga_slug: str | None = Field(default=None, index=True)
    ward_slug: str | None = Field(default=None, index=True)
    pu_code: str | None = Field(default=None, index=True)
    unit_name: str
    registered_voters: int = Field(default=0)
    accredited_voters: int = Field(default=0)
    valid_votes: int = Field(default=0)
    rejected_votes: int = Field(default=0)
    units_reported: int = Field(default=0)
    units_expected: int = Field(default=0)
    votes_json: dict[str, int] = Field(default_factory=dict, sa_column=Column(JSON))
    status: str = Field(default="unofficial")  # unofficial|verified|conflict|no_results
    source_id: str | None = Field(default=None)
    source_name: str | None = Field(default=None)
    source_url: str | None = Field(default=None)
    confidence: float = Field(default=1.0)
    updated_at: datetime = Field(default_factory=utcnow)


class DataPoint(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    race_id: int = Field(foreign_key="race.id", index=True)
    level: str = Field(default="pu", index=True)
    state_slug: str = Field(index=True)
    lga_slug: str | None = Field(default=None, index=True)
    ward_slug: str | None = Field(default=None, index=True)
    pu_code: str | None = Field(default=None, index=True)
    candidate_id: int = Field(foreign_key="candidate.id", index=True)
    votes: int = Field(default=0)
    registered_voters: int | None = Field(default=None)
    accredited_voters: int | None = Field(default=None)
    valid_votes: int | None = Field(default=None)
    rejected_votes: int | None = Field(default=None)
    source_id: str = Field(index=True)
    source_kind: str = Field(default="partner", index=True)  # official|media|partner|llm
    source_name: str
    source_url: str
    fetched_at: datetime = Field(default_factory=utcnow, index=True)
    confidence: float = Field(default=0.8)
    status: str = Field(default="unofficial", index=True)  # unofficial|verified|rejected|conflict
    verified_by: str | None = Field(default=None)
    verified_at: datetime | None = Field(default=None)
    conflict_key: str | None = Field(default=None, index=True)
    notes: str | None = Field(default=None)


class UnmappedUnit(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    source_id: str = Field(index=True)
    raw_state: str | None = Field(default=None)
    raw_lga: str | None = Field(default=None)
    raw_ward: str | None = Field(default=None)
    raw_pu: str | None = Field(default=None)
    reason: str
    payload_json: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON))
    resolved: bool = Field(default=False, index=True)
    created_at: datetime = Field(default_factory=utcnow)


class AuditLog(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    action: str = Field(index=True)
    datapoint_id: int | None = Field(default=None, index=True)
    actor: str = Field(default="admin")
    details: str
    created_at: datetime = Field(default_factory=utcnow, index=True)
