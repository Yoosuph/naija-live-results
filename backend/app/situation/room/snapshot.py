"""Load one election day into the room's computed view.

Everything is computed on read from append-only rows (reports, desk actions). A cheap
watermark — the newest report and desk action, the day's status and the current minute —
decides when the computed snapshot is stale, so most polls cost two indexed MAX() queries.
"""

from __future__ import annotations

import hashlib
import threading
from collections import OrderedDict, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.config import Settings
from app.models import (
    LGA,
    ConstituencyMember,
    DeskAction,
    Election,
    ElectionDay,
    PollingUnit,
    Race,
    Report,
    Ward,
)
from app.situation.ballot import OFFICE_ORDER, constituencies_covering, race_covers
from app.situation.checks import Figures
from app.situation.codes import STATE_SLUG
from app.situation.room.counting import CountedUnit, ResultReport, count_results, is_eligible
from app.situation.room.coverage import UnitCoverage, UnitEvent, unit_coverage

REVIEW_ACTIONS = ("verify", "flag", "reject", "release")
INCIDENT_STATUS_OF_ACTION = {
    "acknowledge": "acknowledged",
    "escalate": "escalated",
    "resolve": "resolved",
}
SEVERITY_RANK = {"critical": 4, "high": 3, "medium": 2, "low": 1}


@dataclass(frozen=True)
class PuInfo:
    code: str
    name: str
    lga_slug: str
    ward_slug: str
    ward_code: str


@dataclass(frozen=True)
class AreaInfo:
    code: str
    slug: str
    name: str
    lga_slug: str


@dataclass(frozen=True)
class RaceInfo:
    id: int
    name: str
    office: str
    scope_label: str
    pu_codes: frozenset[str]


@dataclass(frozen=True)
class IncidentInfo:
    uuid: str
    report_id: int
    unit_code: str
    category: str
    severity: str
    description: str
    ongoing: bool
    server_time: datetime
    status: str
    assignee: str | None
    set_aside: bool = False  # waiting for the desk: never counted, but still an alarm


@dataclass
class Snapshot:
    day: ElectionDay
    watermark: str
    pus: dict[str, PuInfo]
    lgas: list[AreaInfo]
    wards: dict[str, AreaInfo]
    races: list[RaceInfo]
    counted: dict[int, dict[str, CountedUnit]]
    coverage: dict[str, UnitCoverage]
    incidents: list[IncidentInfo]
    reports: list[Report]
    review: dict[str, str]
    actions: dict[str, list[DeskAction]] = field(default_factory=dict)

    @property
    def live(self) -> bool:
        return self.day.status == "live"

    def race(self, race_id: int | None) -> RaceInfo | None:
        if race_id is None:
            governorship = [r for r in self.races if r.office == "governorship"]
            return (governorship or self.races or [None])[0]
        return next((r for r in self.races if r.id == race_id), None)

    def set_aside(self, *, pending_only: bool = True) -> list[Report]:
        """Set-aside reports; by default only those the desk has not yet decided on."""
        return [
            r
            for r in self.reports
            if r.quarantine_reason is not None
            and (not pending_only or self.review.get(r.uuid) is None)
        ]

    def open_incidents(self) -> list[IncidentInfo]:
        return [i for i in self.incidents if i.status != "resolved"]


def pick_day(session: Session, slug: str | None) -> ElectionDay | None:
    """The requested day, else the open (rehearsal/live) day, else the latest closed day."""
    if slug:
        return session.exec(select(ElectionDay).where(ElectionDay.slug == slug)).first()
    open_day = session.exec(
        select(ElectionDay).where(col(ElectionDay.status).in_(("rehearsal", "live")))
    ).first()
    if open_day is not None:
        return open_day
    return session.exec(
        select(ElectionDay)
        .where(ElectionDay.status == "closed")
        .order_by(col(ElectionDay.date).desc(), col(ElectionDay.id).desc())
    ).first()


def watermark(session: Session, day: ElectionDay, now: datetime) -> str:
    max_report = session.exec(
        select(func.max(Report.id)).where(Report.election_day_id == day.id)
    ).one()
    max_action = session.exec(select(func.max(DeskAction.id))).one()
    raw = f"{day.id}|{day.status}|{max_report}|{max_action}|{now.strftime('%Y%m%d%H%M')}"
    return hashlib.sha256(raw.encode()).hexdigest()[:24]


def latest_review(actions: Iterable[DeskAction]) -> str | None:
    latest = None
    for a in actions:
        if a.kind == "review" and a.action in REVIEW_ACTIONS:
            latest = a.action
    return latest


def incident_state(actions: Iterable[DeskAction]) -> tuple[str, str | None]:
    """(status, assignee) from incident actions in creation order."""
    status, assignee = "open", None
    for a in actions:
        if a.kind != "incident":
            continue
        status = INCIDENT_STATUS_OF_ACTION.get(a.action, status)
        if a.action == "assign" and a.assignee:
            assignee = a.assignee
    return status, assignee


def _figures(payload: dict) -> Figures:
    return Figures(
        registered=int(payload.get("registered", 0)),
        accredited=int(payload.get("accredited", 0)),
        rejected=int(payload.get("rejected", 0)),
        total_valid=int(payload.get("total_valid", 0)),
        total_used=int(payload.get("total_used", 0)),
        votes={str(k): int(v) for k, v in dict(payload.get("votes", {})).items()},
    )


def _scope_label(race: Race) -> str:
    if race.scope in ("national", "state"):
        return "Jigawa State"
    return race.district_name or race.name


_CACHE: OrderedDict[str, Snapshot] = OrderedDict()
_CACHE_LOCK = threading.Lock()
_CACHE_SIZE = 8
_BUILDING: dict[str, threading.Lock] = {}


def clear_cache() -> None:
    with _CACHE_LOCK:
        _CACHE.clear()


def load_snapshot(
    session: Session, day: ElectionDay, *, now: datetime, settings: Settings
) -> Snapshot:
    mark = watermark(session, day, now)
    with _CACHE_LOCK:
        cached = _CACHE.get(mark)
        if cached is not None:
            _CACHE.move_to_end(mark)
            return cached
        # Single flight: screens polling at the same moment wait for one build.
        building = _BUILDING.setdefault(mark, threading.Lock())
    with building:
        with _CACHE_LOCK:
            cached = _CACHE.get(mark)
            if cached is not None:
                return cached
        try:
            snap = _build(session, day, mark, now=now, settings=settings)
        except BaseException:
            with _CACHE_LOCK:
                _BUILDING.pop(mark, None)
            raise
        # Publish and release together so no request slips in between and builds again.
        with _CACHE_LOCK:
            _CACHE[mark] = snap
            _BUILDING.pop(mark, None)
            while len(_CACHE) > _CACHE_SIZE:
                _CACHE.popitem(last=False)
    return snap


def _build(
    session: Session, day: ElectionDay, mark: str, *, now: datetime, settings: Settings
) -> Snapshot:
    lga_rows = session.exec(
        select(LGA).where(LGA.state_slug == STATE_SLUG).order_by(col(LGA.name))
    ).all()
    lgas = [AreaInfo(lg.inec_code or "", lg.slug, lg.name, lg.slug) for lg in lga_rows]
    ward_rows = session.exec(select(Ward).where(Ward.state_slug == STATE_SLUG)).all()
    wards = {
        w.inec_code: AreaInfo(w.inec_code, w.slug, w.name, w.lga_slug)
        for w in ward_rows
        if w.inec_code
    }
    ward_code_by_id = {w.id: w.inec_code or "" for w in ward_rows}
    pu_rows = session.exec(
        select(
            PollingUnit.code,
            PollingUnit.name,
            PollingUnit.lga_slug,
            PollingUnit.ward_slug,
            PollingUnit.ward_id,
        ).where(PollingUnit.state_slug == STATE_SLUG)
    ).all()
    pus = {
        code: PuInfo(code, name, lga_slug, ward_slug, ward_code_by_id.get(ward_id, ""))
        for code, name, lga_slug, ward_slug, ward_id in pu_rows
    }

    races_db = session.exec(
        select(Race)
        .join(Election, col(Race.election_id) == col(Election.id))
        .where(Election.election_day_id == day.id)
    ).all()
    members = session.exec(select(ConstituencyMember)).all()
    members_by_lga: dict[str, list[ConstituencyMember]] = defaultdict(list)
    for m in members:
        members_by_lga[m.lga_slug].append(m)
    covering_by_pu = {
        pu.code: constituencies_covering(
            members_by_lga.get(pu.lga_slug, []), lga_slug=pu.lga_slug, ward_slug=pu.ward_slug
        )
        for pu in pus.values()
    }
    order = {office: i for i, office in enumerate(OFFICE_ORDER)}
    races = [
        RaceInfo(
            id=r.id or 0,
            name=r.name,
            office=r.office,
            scope_label=_scope_label(r),
            pu_codes=frozenset(c for c, cov in covering_by_pu.items() if race_covers(r, cov)),
        )
        for r in sorted(races_db, key=lambda r: (order.get(r.office, len(order)), r.name))
    ]

    reports = list(
        session.exec(
            select(Report).where(Report.election_day_id == day.id).order_by(col(Report.id))
        ).all()
    )
    uuids = {r.uuid for r in reports}
    actions: dict[str, list[DeskAction]] = defaultdict(list)
    for a in session.exec(select(DeskAction).order_by(col(DeskAction.id))).all():
        if a.report_uuid in uuids:
            actions[a.report_uuid].append(a)
    review = {u: v for u, acts in actions.items() if (v := latest_review(acts)) is not None}

    live = day.status == "live"
    results = [
        ResultReport(
            uuid=r.uuid,
            unit_code=r.unit_code,
            lga_slug=r.lga_slug,
            ward_slug=r.ward_slug,
            race_id=r.race_id,
            server_time=r.server_time,
            supersedes_uuid=r.supersedes_uuid,
            quarantine_reason=r.quarantine_reason,
            is_rehearsal=r.is_rehearsal,
            figures=_figures(r.payload),
        )
        for r in reports
        if r.report_type == "result" and r.level == "pu" and r.race_id is not None
    ]
    counted_all = count_results(results, review, live=live)
    counted: dict[int, dict[str, CountedUnit]] = defaultdict(dict)
    for (unit_code, race_id), unit in counted_all.items():
        counted[race_id][unit_code] = unit

    incidents: list[IncidentInfo] = []
    events: dict[str, list[UnitEvent]] = defaultdict(list)
    for r in reports:
        set_aside_alarm = (
            r.report_type == "incident"
            and r.quarantine_reason is not None
            and review.get(r.uuid) not in ("reject", "release", "verify", "flag")
            and not (live and r.is_rehearsal)
        )
        # Quarantine protects totals; an incident arriving now about a unit is still news.
        if not set_aside_alarm and not is_eligible(r, review, live=live):
            continue
        status, assignee = "open", None
        if r.report_type == "incident":
            status, assignee = incident_state(actions.get(r.uuid, []))
            incidents.append(
                IncidentInfo(
                    uuid=r.uuid,
                    report_id=r.id or 0,
                    unit_code=r.unit_code,
                    category=str(r.payload.get("category", "")),
                    severity=str(r.payload.get("severity", "low")),
                    description=str(r.payload.get("description", "")),
                    ongoing=bool(r.payload.get("ongoing", False)),
                    server_time=r.server_time,
                    status=status,
                    assignee=assignee,
                    set_aside=set_aside_alarm,
                )
            )
        if r.level == "pu":
            events[r.unit_code].append(
                UnitEvent(
                    unit_code=r.unit_code,
                    report_type=r.report_type,
                    server_time=r.server_time,
                    severity=str(r.payload.get("severity"))
                    if r.report_type == "incident"
                    else None,
                    incident_open=r.report_type == "incident" and status != "resolved",
                )
            )

    hh, mm = (int(x) for x in settings.SILENCE_CHECKIN_BY.split(":", 1))
    day_date = date.fromisoformat(day.date)
    coverage = {
        code: unit_coverage(
            code,
            events.get(code, []),
            day_date=day_date,
            now=now,
            checkin_by=time(hh, mm),
            result_after_close=timedelta(minutes=settings.SILENCE_RESULT_AFTER_CLOSE_MINUTES),
        )
        for code in pus
    }
    incidents.sort(key=lambda i: (-SEVERITY_RANK.get(i.severity, 0), -i.report_id))

    return Snapshot(
        day=day,
        watermark=mark,
        pus=pus,
        lgas=lgas,
        wards=wards,
        races=races,
        counted=dict(counted),
        coverage=coverage,
        incidents=incidents,
        reports=reports,
        review=review,
        actions=dict(actions),
    )
