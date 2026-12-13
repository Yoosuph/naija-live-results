"""Shapes of the reports agents send. Every payload rejects unknown fields."""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

HHMM = Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]
Count = Annotated[int, Field(ge=0, le=10_000_000)]

INCIDENT_CATEGORIES = (
    "violence",
    "ballot_snatching",
    "vote_buying",
    "intimidation",
    "bvas_failure",
    "materials_late",
    "officials_absent",
    "agent_denied",
    "underage_voting",
    "multiple_voting",
    "names_missing",
    "pu_relocated",
    "result_not_announced",
    "result_sheet_altered",
    "security_misconduct",
    "other",
)
SEVERITIES = ("critical", "high", "medium", "low")
REPORT_TYPES = ("checkin", "opening", "accreditation", "incident", "close", "result", "collation")
FIGURE_TYPES = frozenset({"result", "collation"})


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CheckinPayload(_Strict):
    pass


class OpeningPayload(_Strict):
    officials_arrived_at: HHMM | None = None
    materials_arrived_at: HHMM | None = None
    bvas_present: bool
    bvas_working: bool
    accreditation_started_at: HHMM | None = None
    security_present: bool
    ec8a_forms_present: bool
    other_agents_present: list[Annotated[str, StringConstraints(max_length=8)]] = Field(
        default_factory=list, max_length=40
    )
    notes: Annotated[str, StringConstraints(max_length=500)] | None = None


class AccreditationPayload(_Strict):
    accredited_so_far: Count
    queue: Literal["none", "short", "long"] | None = None


class IncidentPayload(_Strict):
    category: Literal[INCIDENT_CATEGORIES]  # type: ignore[valid-type]
    severity: Literal[SEVERITIES]  # type: ignore[valid-type]
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]
    ongoing: bool


class ClosePayload(_Strict):
    voting_ended_at: HHMM
    queue_at_close: Count


class FiguresPayload(_Strict):
    registered: Count
    accredited: Count
    rejected: Count
    total_valid: Count
    total_used: Count
    votes: dict[Annotated[str, StringConstraints(max_length=8)], Count] = Field(min_length=1)


class ResultPayload(FiguresPayload):
    """EC8A (polling unit result sheet)."""

    announced: bool
    posted_ec60e: bool
    agent_signed: bool
    irev_upload_witnessed: bool


class CollationPayload(FiguresPayload):
    """EC8B (ward) or EC8C (LGA) collation sheet."""

    announced: bool
    agent_signed: bool


PAYLOAD_MODELS: dict[str, type[BaseModel]] = {
    "checkin": CheckinPayload,
    "opening": OpeningPayload,
    "accreditation": AccreditationPayload,
    "incident": IncidentPayload,
    "close": ClosePayload,
    "result": ResultPayload,
    "collation": CollationPayload,
}


class ReportIn(BaseModel):
    uuid: UUID
    type: Literal[REPORT_TYPES]  # type: ignore[valid-type]
    race_id: int | None = None
    device_time: AwareDatetime
    lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    lon: Annotated[float, Field(ge=-180, le=180)] | None = None
    accuracy_m: Annotated[float, Field(ge=0)] | None = None
    supersedes_uuid: UUID | None = None
    payload: dict[str, Any]
    # What the phone believed when the report was made. A report queued offline during
    # rehearsal, or for an earlier day, must not be counted in the day that is open now.
    election_day: Annotated[str, StringConstraints(max_length=64)] | None = None
    rehearsal: bool | None = None
