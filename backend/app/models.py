from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import JSON, Column, Index, UniqueConstraint
from sqlmodel import Field, SQLModel


def utcnow() -> datetime:
    return datetime.now(UTC)


class ElectionDay(SQLModel, table=True):
    """A polling day grouping the races voted on that day (situation room)."""

    __tablename__ = "election_day"

    id: int | None = Field(default=None, primary_key=True)
    slug: str = Field(index=True, unique=True)
    name: str
    date: str  # YYYY-MM-DD
    status: str = Field(default="setup", index=True)  # setup|rehearsal|live|closed
    created_at: datetime = Field(default_factory=utcnow)


class Election(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    slug: str = Field(index=True, unique=True)
    name: str
    date: str
    type: str = Field(
        index=True
    )  # presidential|governorship|senate|house_of_reps|state_assembly|general
    cycle: int = Field(index=True)
    status: str = Field(default="live")  # upcoming|live|completed
    is_demo: bool = Field(default=True)
    is_off_cycle: bool = Field(default=False, index=True)
    state_slug: str | None = Field(default=None, index=True)
    prior_election_slug: str | None = Field(default=None, index=True)
    election_day_id: int | None = Field(default=None, foreign_key="election_day.id", index=True)


class Constituency(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("office", "state_slug", "slug", name="uq_constituency_office_state_slug"),
    )

    id: int | None = Field(default=None, primary_key=True)
    slug: str = Field(index=True)
    office: str = Field(index=True)  # senate|house_of_reps|state_assembly|area_council
    state_slug: str = Field(foreign_key="state.slug", index=True)
    name: str
    code: str | None = Field(default=None, index=True)
    is_demo_mapping: bool = Field(default=True)
    mapping_note: str | None = Field(default=None)
    registered_voters: int = Field(default=0)
    units_expected: int = Field(default=0)


class ConstituencyMember(SQLModel, table=True):
    __table_args__ = (Index("ix_cm_office_state_lga", "office", "state_slug", "lga_slug"),)

    id: int | None = Field(default=None, primary_key=True)
    constituency_id: int = Field(foreign_key="constituency.id", index=True)
    office: str = Field(index=True)
    state_slug: str = Field(index=True)
    lga_slug: str = Field(index=True)
    ward_slug: str | None = Field(default=None, index=True)


class Race(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("election_id", "slug", name="uq_race_election_slug"),
        Index("ix_race_election_office_state", "election_id", "office", "state_slug"),
        Index(
            "ix_race_election_office_state_dist",
            "election_id",
            "office",
            "state_slug",
            "district_slug",
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    election_id: int = Field(foreign_key="election.id", index=True)
    slug: str = Field(index=True)
    office: str = Field(index=True)
    name: str
    scope: str = Field(
        index=True
    )  # national|state|senatorial_district|federal_constituency|state_constituency|area_council
    state_slug: str | None = Field(default=None, index=True)
    district_name: str | None = Field(default=None)
    district_slug: str | None = Field(default=None, index=True)
    constituency_id: int | None = Field(default=None, foreign_key="constituency.id", index=True)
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
    inec_code: str | None = Field(default=None, index=True)
    registered_voters: int = Field(default=0)
    wards_count: int = Field(default=0)
    units_expected: int = Field(default=0)


class Ward(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("lga_id", "slug", name="uq_ward_lga_slug"),
        Index("ix_ward_state_lga_slug", "state_slug", "lga_slug", "slug"),
    )

    id: int | None = Field(default=None, primary_key=True)
    lga_id: int = Field(foreign_key="lga.id", index=True)
    state_slug: str = Field(index=True)
    lga_slug: str = Field(index=True)
    slug: str = Field(index=True)
    name: str
    inec_code: str | None = Field(default=None, index=True)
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
    inec_code: str | None = Field(default=None, index=True)
    name: str
    registered_voters: int = Field(default=0)
    lat: float | None = Field(default=None)
    lon: float | None = Field(default=None)
    location_tier: str | None = Field(default=None)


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
    __table_args__ = (
        Index("ix_resultrow_race_level_state", "race_id", "level", "state_slug"),
        Index(
            "ix_resultrow_race_level_unit",
            "race_id",
            "level",
            "state_slug",
            "lga_slug",
            "ward_slug",
            "pu_code",
        ),
    )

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
    __table_args__ = (
        Index(
            "ix_datapoint_race_level_unit",
            "race_id",
            "level",
            "state_slug",
            "lga_slug",
            "ward_slug",
            "pu_code",
        ),
        Index("ix_datapoint_status_fetched", "status", "fetched_at"),
        Index("ix_datapoint_source_fetched", "source_id", "fetched_at"),
        UniqueConstraint("source_id", "conflict_key", "content_hash", name="uq_dp_src_key_hash"),
    )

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
    total_votes_cast: int | None = Field(default=None)
    source_id: str = Field(index=True)
    source_kind: str = Field(default="partner", index=True)  # official|media|partner|llm
    source_name: str
    source_url: str
    fetched_at: datetime = Field(default_factory=utcnow, index=True)
    confidence: float = Field(default=0.8)
    # unofficial|verified|rejected|conflict|quarantined|superseded|retracted
    status: str = Field(default="unofficial", index=True)
    verified_by: str | None = Field(default=None)
    verified_at: datetime | None = Field(default=None)
    conflict_key: str | None = Field(default=None, index=True)
    content_hash: str | None = Field(default=None, index=True)
    quarantine_reasons: list[str] = Field(default_factory=list, sa_column=Column(JSON))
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
    actor_role: str | None = Field(default=None)
    before_json: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON))
    after_json: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON))
    details: str
    request_id: str | None = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utcnow, index=True)


class AdminUser(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True, max_length=64)
    password_hash: str
    role: str = Field(default="reviewer", index=True)  # viewer|reviewer|admin
    is_active: bool = Field(default=True)
    failed_attempts: int = Field(default=0)
    locked_until: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class SourceStatus(SQLModel, table=True):
    source_id: str = Field(primary_key=True)
    source_name: str
    source_kind: str
    circuit_state: str = Field(default="closed", index=True)  # closed|open|half_open
    failure_count: int = Field(default=0)
    consecutive_successes: int = Field(default=0)
    last_failure_at: datetime | None = Field(default=None)
    opened_at: datetime | None = Field(default=None)
    next_retry_at: datetime | None = Field(default=None)
    last_success_at: datetime | None = Field(default=None)
    last_error: str | None = Field(default=None)
    total_successes: int = Field(default=0)
    total_failures: int = Field(default=0)
    total_quarantines: int = Field(default=0)
    updated_at: datetime = Field(default_factory=utcnow)


class AppMeta(SQLModel, table=True):
    """Small key/value store for app state such as the demo seed version."""

    __tablename__ = "app_meta"

    key: str = Field(primary_key=True)
    value: str
    updated_at: datetime = Field(default_factory=utcnow)


class AnalyticsEvent(SQLModel, table=True):
    """Privacy-friendly first-party pageview/leave event (no raw IP or full UA stored)."""

    __tablename__ = "analytics_event"
    __table_args__ = (
        Index("ix_analytics_event_ts", "ts"),
        Index("ix_analytics_event_day", "day"),
        Index("ix_analytics_event_day_type", "day", "event_type"),
    )

    id: int | None = Field(default=None, primary_key=True)
    ts: datetime = Field(default_factory=utcnow)
    day: str = Field(max_length=10)
    visitor_hash: str = Field(index=True, max_length=64)
    pageview_id: str = Field(index=True, max_length=64)
    event_type: str = Field(default="pageview", max_length=16)  # pageview|leave
    path: str = Field(max_length=512)
    page_kind: str = Field(default="other", max_length=32)
    election: str | None = Field(default=None, max_length=64)
    office: str | None = Field(default=None, max_length=64)
    state: str | None = Field(default=None, max_length=64)
    lga: str | None = Field(default=None, max_length=64)
    referrer_domain: str | None = Field(default=None, max_length=255)
    source_group: str = Field(default="direct", max_length=32)
    utm_source: str | None = Field(default=None, max_length=128)
    utm_medium: str | None = Field(default=None, max_length=128)
    utm_campaign: str | None = Field(default=None, max_length=128)
    country: str | None = Field(default=None, max_length=8)
    ng_state: str | None = Field(default=None, max_length=64)
    city: str | None = Field(default=None, max_length=128)
    device: str = Field(default="desktop", max_length=16)
    browser: str = Field(default="Other", max_length=64)
    os: str = Field(default="Other", max_length=64)
    screen_bucket: str = Field(default="unknown", max_length=16)
    duration_s: float | None = Field(default=None)
    is_entry: bool = Field(default=False)


class AnalyticsDaily(SQLModel, table=True):
    """Indefinitely retained daily rollups across analytics dimensions."""

    __tablename__ = "analytics_daily"
    __table_args__ = (
        UniqueConstraint("day", "dimension", "key", name="uq_analytics_daily_day_dim_key"),
        Index("ix_analytics_daily_day_dim", "day", "dimension"),
    )

    id: int | None = Field(default=None, primary_key=True)
    day: str = Field(index=True, max_length=10)
    dimension: str = Field(index=True, max_length=32)
    key: str = Field(max_length=255)
    pageviews: int = Field(default=0)
    visitors: int = Field(default=0)
    total_duration_s: float = Field(default=0.0)
    duration_count: int = Field(default=0)


class Agent(SQLModel, table=True):
    """A field agent (polling unit, ward or LGA) who reports from the agent app."""

    __tablename__ = "agent"

    id: int | None = Field(default=None, primary_key=True)
    full_name: str
    phone: str = Field(index=True, unique=True)  # E.164, e.g. +2348031234567
    pin_hash: str
    role: str = Field(index=True)  # pu|ward|lga
    assignment_code: str = Field(index=True)  # PU, ward or LGA INEC code
    lga_slug: str = Field(index=True)
    ward_slug: str | None = Field(default=None, index=True)
    is_reserve: bool = Field(default=False)
    is_active: bool = Field(default=True, index=True)
    device_id: str | None = Field(default=None)
    token_version: int = Field(default=1)
    failed_attempts: int = Field(default=0)
    lockout_count: int = Field(default=0)
    locked_until: datetime | None = Field(default=None)
    last_seen_at: datetime | None = Field(default=None)
    created_at: datetime = Field(default_factory=utcnow)


class Report(SQLModel, table=True):
    """Append-only agent report. Corrections are new rows pointing at `supersedes_uuid`."""

    __tablename__ = "report"

    id: int | None = Field(default=None, primary_key=True)
    uuid: str = Field(index=True, unique=True)
    agent_id: int = Field(foreign_key="agent.id", index=True)
    entered_by_agent_id: int | None = Field(default=None, foreign_key="agent.id")
    election_day_id: int = Field(foreign_key="election_day.id", index=True)
    level: str = Field(index=True)  # pu|ward|lga
    unit_code: str = Field(index=True)
    lga_slug: str = Field(index=True)
    ward_slug: str | None = Field(default=None, index=True)
    # checkin|opening|accreditation|incident|close|result|collation
    report_type: str = Field(index=True)
    race_id: int | None = Field(default=None, foreign_key="race.id", index=True)
    payload: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON))
    flags: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    device_time: datetime
    server_time: datetime = Field(default_factory=utcnow, index=True)
    lat: float | None = Field(default=None)
    lon: float | None = Field(default=None)
    accuracy_m: float | None = Field(default=None)
    supersedes_uuid: str | None = Field(default=None, index=True)
    review_status: str = Field(default="new", index=True)  # new|verified|flagged|rejected
    is_rehearsal: bool = Field(default=False, index=True)
    # Set when the report arrived for the wrong day (day_closed|other_day|made_in_rehearsal):
    # kept, never counted until the desk releases it.
    quarantine_reason: str | None = Field(default=None, index=True)


class DeskAction(SQLModel, table=True):
    """Append-only desk decision on a report: review (verify/flag/reject/release/note) or
    incident progress (acknowledge/assign/escalate/resolve/note). Never updated or deleted."""

    __tablename__ = "desk_action"

    id: int | None = Field(default=None, primary_key=True)
    report_uuid: str = Field(index=True)
    kind: str = Field(index=True)  # review|incident
    action: str
    assignee: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=1000)
    actor: str
    actor_role: str
    created_at: datetime = Field(default_factory=utcnow, index=True)


class Evidence(SQLModel, table=True):
    """A photo, video or voice note attached to a report; bytes hashed on arrival."""

    __tablename__ = "evidence"

    id: int | None = Field(default=None, primary_key=True)
    uuid: str = Field(index=True, unique=True)
    report_uuid: str = Field(index=True)
    kind: str  # photo|video|audio
    variant: str  # original|preview
    storage_key: str = Field(unique=True)
    sha256: str = Field(index=True)
    size_bytes: int
    content_type: str
    capture_time: datetime | None = Field(default=None)
    server_time: datetime = Field(default_factory=utcnow)
    uploaded_by_agent_id: int = Field(foreign_key="agent.id")
