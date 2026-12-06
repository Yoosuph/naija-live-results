from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime

from pydantic import ValidationError
from sqlmodel import Session, select

from app.brand import get_brand
from app.cache import result_cache
from app.config import get_settings
from app.events import broadcaster
from app.ingest.anomalies import check_result_anomalies
from app.ingest.base import FetchContext, NormalisedResult, SourceAdapter
from app.ingest.circuit_breaker import SourceCircuitBreaker, execute_with_retry
from app.ingest.fetcher import PoliteFetcher
from app.ingest.normaliser import AdminUnitNormaliser, UnitNormalisationError
from app.ingest.registry import default_registry
from app.models import AuditLog, Candidate, DataPoint, Election, Race, UnmappedUnit
from app.results.service import apply_datapoints_for_unit

logger = logging.getLogger(f"{get_brand().logger_name}.ingest.runner")


@dataclass(slots=True)
class IngestReport:
    adapters_run: list[str] = field(default_factory=list)
    adapters_skipped_circuit_open: list[str] = field(default_factory=list)
    documents_fetched: int = 0
    results_parsed: int = 0
    datapoints_created: int = 0
    datapoints_quarantined: int = 0
    datapoints_deduplicated: int = 0
    unmapped_logged: int = 0
    errors: list[str] = field(default_factory=list)


def compute_datapoint_content_hash(
    *,
    race_id: int,
    level: str,
    state_slug: str,
    lga_slug: str | None,
    ward_slug: str | None,
    pu_code: str | None,
    candidate_id: int,
    source_id: str,
    votes: int,
    registered_voters: int | None,
    accredited_voters: int | None,
    valid_votes: int | None,
    rejected_votes: int | None,
    total_votes_cast: int | None,
) -> str:
    canonical = {
        "race_id": race_id,
        "level": level,
        "state_slug": state_slug,
        "lga_slug": lga_slug,
        "ward_slug": ward_slug,
        "pu_code": pu_code,
        "candidate_id": candidate_id,
        "source_id": source_id,
        "votes": votes,
        "registered_voters": registered_voters,
        "accredited_voters": accredited_voters,
        "valid_votes": valid_votes,
        "rejected_votes": rejected_votes,
        "total_votes_cast": total_votes_cast,
    }
    raw = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def ingest_normalised_results(
    session: Session,
    *,
    adapter: SourceAdapter,
    items: list[NormalisedResult],
    normaliser: AdminUnitNormaliser,
    return_stats: bool = False,
) -> tuple[int, int] | tuple[int, int, int, int, list[str]]:
    """Persist validated NormalisedResult records with anomaly quarantine, dedup, and rollups."""
    created = 0
    unmapped = 0
    quarantined = 0
    deduplicated = 0
    quarantine_reason_list: list[str] = []
    affected_units: set[tuple[int, str, str, str | None, str | None, str | None]] = set()
    seen_hashes: set[tuple[str, str, str]] = set()

    for raw_item in items:
        try:
            item = (
                raw_item
                if isinstance(raw_item, NormalisedResult)
                else NormalisedResult.model_validate(raw_item)
            )
        except ValidationError as exc:
            session.add(
                UnmappedUnit(
                    source_id=adapter.id,
                    reason=f"schema_validation_failed: {exc}",
                    payload_json={"raw": str(raw_item)},
                )
            )
            unmapped += 1
            continue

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
        cand_by_party = {c.party.upper(): c for c in candidates if c.id is not None}
        cand_id_by_party = {party: c.id for party, c in cand_by_party.items() if c.id is not None}

        anomaly_report = check_result_anomalies(
            session,
            race_id=race.id,
            unit=unit,
            item=item,
            cand_id_by_party=cand_id_by_party,
            source_id=adapter.id,
        )
        is_quarantined = anomaly_report.has_anomalies
        if is_quarantined:
            quarantine_reason_list.extend(anomaly_report.reasons)

        for party_code, votes in item.party_votes.items():
            cand = cand_by_party.get(party_code.upper())
            if cand is None or cand.id is None:
                continue

            clean_votes = max(0, int(votes))
            conflict_key = (
                f"{race.id}:{item.level}:{unit.state_slug}:"
                f"{unit.lga_slug or ''}:{unit.ward_slug or ''}:{unit.pu_code or ''}:{cand.id}"
            )
            content_hash = compute_datapoint_content_hash(
                race_id=race.id,
                level=item.level,
                state_slug=unit.state_slug,
                lga_slug=unit.lga_slug,
                ward_slug=unit.ward_slug,
                pu_code=unit.pu_code,
                candidate_id=cand.id,
                source_id=adapter.id,
                votes=clean_votes,
                registered_voters=item.registered_voters,
                accredited_voters=item.accredited_voters,
                valid_votes=item.valid_votes,
                rejected_votes=item.rejected_votes,
                total_votes_cast=item.total_votes_cast,
            )

            dedup_tuple = (adapter.id, conflict_key, content_hash)
            if dedup_tuple in seen_hashes:
                deduplicated += 1
                continue

            existing_dp = session.exec(
                select(DataPoint).where(
                    DataPoint.source_id == adapter.id,
                    DataPoint.conflict_key == conflict_key,
                    DataPoint.content_hash == content_hash,
                )
            ).first()
            if existing_dp is not None:
                seen_hashes.add(dedup_tuple)
                deduplicated += 1
                continue

            seen_hashes.add(dedup_tuple)
            dp_status = "quarantined" if is_quarantined else "unofficial"
            dp = DataPoint(
                race_id=race.id,
                level=item.level,
                state_slug=unit.state_slug,
                lga_slug=unit.lga_slug,
                ward_slug=unit.ward_slug,
                pu_code=unit.pu_code,
                candidate_id=cand.id,
                votes=clean_votes,
                registered_voters=item.registered_voters,
                accredited_voters=item.accredited_voters,
                valid_votes=item.valid_votes,
                rejected_votes=item.rejected_votes,
                total_votes_cast=item.total_votes_cast,
                source_id=adapter.id,
                source_kind=adapter.kind,
                source_name=adapter.name,
                source_url=item.source_url,
                fetched_at=item.fetched_at,
                confidence=item.confidence,
                status=dp_status,
                conflict_key=conflict_key,
                content_hash=content_hash,
                quarantine_reasons=list(anomaly_report.reasons) if is_quarantined else [],
            )
            session.add(dp)
            session.flush()

            if is_quarantined:
                quarantined += 1
                session.add(
                    AuditLog(
                        action="quarantine",
                        datapoint_id=dp.id,
                        actor=f"ingest:{adapter.id}",
                        actor_role="system",
                        before_json=None,
                        after_json={
                            "status": "quarantined",
                            "votes": dp.votes,
                            "reasons": anomaly_report.reasons,
                        },
                        details=(
                            f"Quarantined datapoint #{dp.id} from {adapter.id}: "
                            + "; ".join(anomaly_report.reasons)
                        ),
                        created_at=datetime.now(UTC),
                    )
                )
            else:
                created += 1
                affected_units.add(
                    (
                        race.id,
                        item.level,
                        unit.state_slug,
                        unit.lga_slug,
                        unit.ward_slug,
                        unit.pu_code,
                    )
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

    if return_stats:
        return created, unmapped, quarantined, deduplicated, quarantine_reason_list
    return created, unmapped


async def run_ingest_once(
    session: Session,
    *,
    adapter_ids: list[str] | None = None,
    demo_mode: bool = True,
    circuit_breaker: SourceCircuitBreaker | None = None,
    fetcher: PoliteFetcher | None = None,
    actor: str = "ingest-runner",
) -> IngestReport:
    settings = get_settings()
    report = IngestReport()
    normaliser = AdminUnitNormaliser()
    active_fetcher = fetcher or PoliteFetcher(
        timeout_seconds=settings.INGEST_SOURCE_TIMEOUT_SECONDS
    )
    breaker = circuit_breaker or SourceCircuitBreaker()

    adapters = (
        [default_registry.get(aid) for aid in adapter_ids]
        if adapter_ids
        else default_registry.list()
    )

    for adapter in adapters:
        can_run, circuit_state = breaker.can_execute(
            session,
            source_id=adapter.id,
            source_name=adapter.name,
            source_kind=adapter.kind,
        )
        if not can_run:
            report.adapters_skipped_circuit_open.append(adapter.id)
            logger.warning(
                "Skipping source with open circuit breaker",
                extra={"source_id": adapter.id, "circuit_state": circuit_state},
            )
            continue

        report.adapters_run.append(adapter.id)
        try:
            ctx = FetchContext(fetcher=active_fetcher, session=session, demo_mode=demo_mode)

            async def _fetch_and_parse(
                ad: SourceAdapter = adapter, fctx: FetchContext = ctx
            ) -> tuple[int, list[NormalisedResult]]:
                docs = await ad.fetch(fctx)
                parsed_all: list[NormalisedResult] = []
                for doc in docs:
                    parsed_items = await ad.parse(doc)
                    parsed_all.extend(parsed_items)
                return len(docs), parsed_all

            doc_count, parsed = await execute_with_retry(
                _fetch_and_parse,
                timeout_seconds=settings.INGEST_SOURCE_TIMEOUT_SECONDS,
                max_retries=settings.INGEST_MAX_RETRIES,
                backoff_base_seconds=settings.INGEST_BACKOFF_BASE_SECONDS,
                backoff_max_seconds=settings.INGEST_BACKOFF_MAX_SECONDS,
            )
            report.documents_fetched += doc_count
            report.results_parsed += len(parsed)

            created, unmapped, quarantined, deduped, q_reasons = ingest_normalised_results(  # type: ignore[misc]
                session,
                adapter=adapter,
                items=parsed,
                normaliser=normaliser,
                return_stats=True,
            )
            report.datapoints_created += created
            report.unmapped_logged += unmapped
            report.datapoints_quarantined += quarantined
            report.datapoints_deduplicated += deduped

            breaker.record_success(
                session,
                source_id=adapter.id,
                source_name=adapter.name,
                source_kind=adapter.kind,
                quarantined_count=quarantined,
                quarantine_reasons=q_reasons,
            )
        except Exception as exc:
            logger.exception("Ingest error in adapter %s", adapter.id)
            report.errors.append(f"{adapter.id}: {exc}")
            breaker.record_failure(
                session,
                source_id=adapter.id,
                source_name=adapter.name,
                source_kind=adapter.kind,
                error_message=str(exc),
            )

    if (
        report.datapoints_created > 0
        or report.datapoints_quarantined > 0
        or report.unmapped_logged > 0
    ):
        session.add(
            AuditLog(
                action="ingest",
                actor=actor,
                actor_role="system",
                before_json=None,
                after_json={
                    "adapters": report.adapters_run,
                    "datapoints_created": report.datapoints_created,
                    "datapoints_quarantined": report.datapoints_quarantined,
                    "datapoints_deduplicated": report.datapoints_deduplicated,
                    "unmapped_logged": report.unmapped_logged,
                    "errors": report.errors,
                },
                details=(
                    f"Adapters={','.join(report.adapters_run)} "
                    f"datapoints={report.datapoints_created} "
                    f"quarantined={report.datapoints_quarantined} "
                    f"deduped={report.datapoints_deduplicated} "
                    f"unmapped={report.unmapped_logged}"
                ),
                created_at=datetime.now(UTC),
            )
        )
    session.commit()

    if report.datapoints_created > 0:
        result_cache.invalidate()
        await broadcaster.publish("update", {"datapoints_created": report.datapoints_created})

    return report


async def run_ingest_watch(
    engine,
    *,
    interval_seconds: int = 30,
    adapter_ids: list[str] | None = None,
    stop_event: asyncio.Event | None = None,
) -> None:
    """Periodic ingestion loop used by worker and CLI --watch."""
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
