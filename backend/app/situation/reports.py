"""Accepting agent reports: append-only, idempotent by client UUID, flagged not blocked."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import cast

from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.auth import ensure_utc
from app.config import Settings, get_settings
from app.models import Agent, Candidate, ElectionDay, Report
from app.situation.ballot import open_day, races_for_unit
from app.situation.checks import Figures, checkin_flags, result_flags
from app.situation.codes import REPORT_TYPES_BY_ROLE, resolve_unit
from app.situation.report_schemas import FIGURE_TYPES, PAYLOAD_MODELS, FiguresPayload, ReportIn


class ReportError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _find_by_uuid(session: Session, report_uuid: str) -> Report | None:
    return session.exec(select(Report).where(Report.uuid == report_uuid)).first()


def _same_agent_or_conflict(existing: Report, agent: Agent) -> tuple[Report, bool]:
    if existing.agent_id != agent.id:
        raise ReportError(409, "This report ID was already used by another agent")
    return existing, False


def _day_for(session: Session, body: ReportIn) -> tuple[ElectionDay, str | None]:
    """The day a report is stored against, and why it is set aside (None when it counts).

    A report made for the wrong day is kept for the desk to review rather than refused, so a
    real result sent late or from a stale phone is never lost. Only when there is no day to
    attach it to does it stay on the phone ("Reporting is not open").
    """
    day = open_day(session)
    stamped = body.election_day
    if day is None:
        stamped_day = (
            session.exec(select(ElectionDay).where(ElectionDay.slug == stamped)).first()
            if stamped is not None
            else None
        )
        if stamped_day is not None and stamped_day.status == "closed":
            return stamped_day, "day_closed"
        raise ReportError(409, "Reporting is not open")
    if stamped is not None and stamped != day.slug:
        return day, "other_day"
    if body.rehearsal is True and day.status == "live":
        return day, "made_in_rehearsal"
    return day, None


def _validation_detail(exc: ValidationError) -> str:
    parts = []
    for err in exc.errors():
        where = ".".join(str(p) for p in err.get("loc", ()))
        parts.append(f"payload.{where}: {err.get('msg')}" if where else str(err.get("msg")))
    return "; ".join(parts)


def submit_report(
    session: Session,
    *,
    agent: Agent,
    body: ReportIn,
    entered_by: Agent | None = None,
    now: datetime | None = None,
    settings: Settings | None = None,
) -> tuple[Report, bool]:
    """Store one report for `agent` (entered by `entered_by` when a supervisor proxies)."""
    cfg = settings or get_settings()
    server_time = ensure_utc(now) or datetime.now(UTC)
    report_uuid = str(body.uuid)

    existing = _find_by_uuid(session, report_uuid)
    if existing is not None:
        return _same_agent_or_conflict(existing, agent)

    day, quarantine_reason = _day_for(session, body)
    if body.type not in REPORT_TYPES_BY_ROLE[agent.role]:
        raise ReportError(422, f"A {agent.role} agent cannot send a {body.type} report")

    try:
        payload_model = PAYLOAD_MODELS[body.type].model_validate(body.payload)
    except ValidationError as exc:
        raise ReportError(422, _validation_detail(exc)) from exc

    unit = resolve_unit(session, agent.assignment_code)
    if unit is None:
        raise ReportError(409, "Your assigned unit was not found. Contact your coordinator.")

    flags: list[str] = []
    if body.type in FIGURE_TYPES:
        if body.race_id is None:
            raise ReportError(422, "Choose the race for this result")
        ballot = races_for_unit(
            session, day=day, lga_slug=agent.lga_slug, ward_slug=agent.ward_slug
        )
        if body.race_id not in {r.id for r in ballot}:
            raise ReportError(422, "Race not on this unit's ballot")
        parties = list(
            session.exec(
                select(Candidate.party)
                .where(Candidate.race_id == body.race_id)
                .order_by(col(Candidate.sort_order))
            ).all()
        )
        figures = cast(FiguresPayload, payload_model)
        if set(figures.votes) != set(parties):
            raise ReportError(422, f"Votes must list exactly: {', '.join(parties)}")
        flags = result_flags(
            Figures(
                registered=figures.registered,
                accredited=figures.accredited,
                rejected=figures.rejected,
                total_valid=figures.total_valid,
                total_used=figures.total_used,
                votes=dict(figures.votes),
            ),
            turnout_threshold=cfg.TURNOUT_FLAG_THRESHOLD,
        )
    elif body.race_id is not None:
        raise ReportError(422, "Only result and collation reports name a race")

    if body.type == "checkin":
        flags = checkin_flags(body.lat, body.lon, unit, far_metres=cfg.CHECKIN_FAR_METRES)

    supersedes = str(body.supersedes_uuid) if body.supersedes_uuid else None
    if supersedes is not None:
        previous = _find_by_uuid(session, supersedes)
        if (
            previous is None
            or previous.agent_id != agent.id
            or previous.report_type != body.type
            or previous.race_id != body.race_id
        ):
            raise ReportError(
                422, "A correction must replace your own earlier report of the same kind"
            )

    report = Report(
        uuid=report_uuid,
        agent_id=agent.id or 0,
        entered_by_agent_id=entered_by.id if entered_by is not None else None,
        election_day_id=day.id or 0,
        level=unit.level,
        unit_code=unit.code,
        lga_slug=unit.lga_slug,
        ward_slug=unit.ward_slug,
        report_type=body.type,
        race_id=body.race_id,
        payload=payload_model.model_dump(mode="json"),
        flags=flags,
        device_time=body.device_time.astimezone(UTC),
        server_time=server_time,
        lat=body.lat,
        lon=body.lon,
        accuracy_m=body.accuracy_m,
        supersedes_uuid=supersedes,
        is_rehearsal=day.status == "rehearsal",
        quarantine_reason=quarantine_reason,
    )
    session.add(report)
    try:
        session.commit()
    except IntegrityError:
        # A concurrent retry with the same UUID won the insert.
        session.rollback()
        winner = _find_by_uuid(session, report_uuid)
        if winner is None:
            raise
        return _same_agent_or_conflict(winner, agent)
    session.refresh(report)
    return report, True
