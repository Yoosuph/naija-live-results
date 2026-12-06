from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlmodel import Session, select

from app.brand import get_brand
from app.events import broadcaster
from app.ingest.base import FetchContext, NormalisedResult, SourceAdapter
from app.ingest.fetcher import PoliteFetcher
from app.ingest.normaliser import AdminUnitNormaliser, UnitNormalisationError
from app.ingest.registry import default_registry
from app.models import AuditLog, Candidate, DataPoint, Election, Race, UnmappedUnit
from app.results.service import apply_datapoints_for_unit

logger = logging.getLogger(f"{get_brand().logger_name}.ingest.runner")


@dataclass(slots=True)
class IngestReport:
    adapters_run: list[str] = field(default_factory=list)
    documents_fetched: int = 0
    results_parsed: int = 0
    datapoints_created: int = 0
    unmapped_logged: int = 0
    errors: list[str] = field(default_factory=list)


def ingest_normalised_results(
    session: Session,
    *,
    adapter: SourceAdapter,
    items: list[NormalisedResult],
    normaliser: AdminUnitNormaliser,
) -> tuple[int, int]:
    """Persist NormalisedResult records into DataPoints (or UnmappedUnit) and update rollups."""
    created = 0
    unmapped = 0
    affected_units: set[tuple[int, str, str, str | None, str | None, str | None]] = set()

    for item in items:
        try:
            unit = normaliser.normalise(
                state=item.state,
                lga=item.lga,
                ward=item.ward,
                pu=item.pu,
                require_lga=item.level in ("lga", "ward", "pu"),
            )
        except UnitNormalisationError as exc:
            session.add(
                UnmappedUnit(
                    source_id=adapter.id,
                    raw_state=item.state,
                    raw_lga=item.lga,
                    raw_ward=item.ward,
                    raw_pu=item.pu,
                    reason=str(exc),
                    payload_json=item.model_dump(mode="json"),
                )
            )
            unmapped += 1
            continue

        # Locate matching Race
        race = session.exec(
            select(Race)
            .join(Election)
            .where(
                Election.slug == item.election,
                Race.office == item.office,
            )
        ).first()
        if race is None:
            race = session.exec(select(Race).where(Race.office == item.office)).first()
        if race is None or race.id is None:
            session.add(
                UnmappedUnit(
                    source_id=adapter.id,
                    raw_state=item.state,
                    raw_lga=item.lga,
                    raw_ward=item.ward,
                    raw_pu=item.pu,
                    reason=(
                        f"No matching race for election={item.election!r}, office={item.office!r}"
                    ),
                    payload_json=item.model_dump(mode="json"),
                )
            )
            unmapped += 1
            continue

        candidates = list(session.exec(select(Candidate).where(Candidate.race_id == race.id)).all())
        cand_by_party = {c.party.upper(): c for c in candidates}

        for party_code, votes in item.party_votes.items():
            cand = cand_by_party.get(party_code.upper())
            if cand is None or cand.id is None:
                continue

            conflict_key = (
                f"{race.id}:{item.level}:{unit.state_slug}:"
                f"{unit.lga_slug or ''}:{unit.ward_slug or ''}:{unit.pu_code or ''}:{cand.id}"
            )
            dp = DataPoint(
                race_id=race.id,
                level=item.level,
                state_slug=unit.state_slug,
                lga_slug=unit.lga_slug,
                ward_slug=unit.ward_slug,
                pu_code=unit.pu_code,
                candidate_id=cand.id,
                votes=max(0, int(votes)),
                registered_voters=item.registered_voters,
                accredited_voters=item.accredited_voters,
                valid_votes=item.valid_votes,
                rejected_votes=item.rejected_votes,
                source_id=adapter.id,
                source_kind=adapter.kind,
                source_name=adapter.name,
                source_url=item.source_url,
                fetched_at=item.fetched_at,
                confidence=item.confidence,
                status="unofficial",
                conflict_key=conflict_key,
            )
            session.add(dp)
            created += 1
            affected_units.add(
                (race.id, item.level, unit.state_slug, unit.lga_slug, unit.ward_slug, unit.pu_code)
            )

    session.flush()
    for race_id, level, state_slug, lga_slug, ward_slug, pu_code in affected_units:
        apply_datapoints_for_unit(
            session,
            race_id=race_id,
            level=level,
            state_slug=state_slug,
            lga_slug=lga_slug,
            ward_slug=ward_slug,
            pu_code=pu_code,
        )

    return created, unmapped


async def run_ingest_once(
    session: Session,
    *,
    adapter_ids: list[str] | None = None,
    demo_mode: bool = True,
) -> IngestReport:
    report = IngestReport()
    normaliser = AdminUnitNormaliser()
    fetcher = PoliteFetcher()

    adapters = (
        [default_registry.get(aid) for aid in adapter_ids]
        if adapter_ids
        else default_registry.list()
    )

    for adapter in adapters:
        report.adapters_run.append(adapter.id)
        try:
            ctx = FetchContext(fetcher=fetcher, session=session, demo_mode=demo_mode)
            docs = await adapter.fetch(ctx)
            report.documents_fetched += len(docs)
            for doc in docs:
                parsed = await adapter.parse(doc)
                report.results_parsed += len(parsed)
                created, unmapped = ingest_normalised_results(
                    session,
                    adapter=adapter,
                    items=parsed,
                    normaliser=normaliser,
                )
                report.datapoints_created += created
                report.unmapped_logged += unmapped
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.exception("Ingest error in adapter %s", adapter.id)
            report.errors.append(f"{adapter.id}: {exc}")

    if report.datapoints_created > 0 or report.unmapped_logged > 0:
        session.add(
            AuditLog(
                action="ingest",
                actor="ingest-runner",
                details=(
                    f"Adapters={','.join(report.adapters_run)} "
                    f"datapoints={report.datapoints_created} unmapped={report.unmapped_logged}"
                ),
                created_at=datetime.now(UTC),
            )
        )
    session.commit()

    if report.datapoints_created > 0:
        await broadcaster.publish("update", {"datapoints_created": report.datapoints_created})

    return report


async def run_ingest_watch(
    engine,
    *,
    interval_seconds: int = 30,
    adapter_ids: list[str] | None = None,
    stop_event: asyncio.Event | None = None,
) -> None:
    """Periodic ingestion loop used by CLI --watch and optional FastAPI background task."""
    while stop_event is None or not stop_event.is_set():
        with Session(engine) as session:
            await run_ingest_once(session, adapter_ids=adapter_ids, demo_mode=True)
        if stop_event is not None:
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=interval_seconds)
            except TimeoutError:
                continue
        else:
            await asyncio.sleep(interval_seconds)
