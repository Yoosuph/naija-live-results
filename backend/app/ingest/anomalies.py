from __future__ import annotations

from dataclasses import dataclass, field

from sqlmodel import Session, select

from app.ingest.base import NormalisedResult
from app.ingest.normaliser import NormalisedUnit
from app.models import LGA, DataPoint, PollingUnit, ResultRow, State, Ward


@dataclass(slots=True)
class AnomalyReport:
    reasons: list[str] = field(default_factory=list)

    @property
    def has_anomalies(self) -> bool:
        return bool(self.reasons)

    @property
    def primary_reason_code(self) -> str:
        if not self.reasons:
            return "none"
        return self.reasons[0].split(":", 1)[0]


def verify_unit_in_hierarchy(
    session: Session,
    *,
    unit: NormalisedUnit,
    level: str,
) -> tuple[bool, int | None, str | None]:
    """Verify state/LGA/ward/PU exist in the database hierarchy and return registered_voters."""
    st = session.get(State, unit.state_slug)
    if st is None:
        return False, None, f"unit_not_in_hierarchy: state {unit.state_slug!r} not found"

    reg_voters: int | None = st.registered_voters or None

    if level in ("lga", "ward", "pu") or unit.lga_slug:
        if not unit.lga_slug:
            return False, reg_voters, "unit_not_in_hierarchy: missing LGA"
        lga = session.exec(
            select(LGA).where(
                LGA.state_slug == unit.state_slug,
                LGA.slug == unit.lga_slug,
            )
        ).first()
        if lga is None:
            return (
                False,
                reg_voters,
                f"unit_not_in_hierarchy: LGA {unit.state_slug}/{unit.lga_slug} not found",
            )
        reg_voters = lga.registered_voters or reg_voters

    if level in ("ward", "pu") or unit.ward_slug:
        if not unit.ward_slug or not unit.lga_slug:
            return False, reg_voters, "unit_not_in_hierarchy: missing ward"
        ward = session.exec(
            select(Ward).where(
                Ward.state_slug == unit.state_slug,
                Ward.lga_slug == unit.lga_slug,
                Ward.slug == unit.ward_slug,
            )
        ).first()
        if ward is None:
            return (
                False,
                reg_voters,
                f"unit_not_in_hierarchy: ward "
                f"{unit.state_slug}/{unit.lga_slug}/{unit.ward_slug} not found",
            )
        reg_voters = ward.registered_voters or reg_voters

    if level == "pu" or unit.pu_code:
        if not unit.pu_code or not unit.ward_slug or not unit.lga_slug:
            return False, reg_voters, "unit_not_in_hierarchy: missing polling unit"
        pu = session.exec(
            select(PollingUnit).where(
                PollingUnit.state_slug == unit.state_slug,
                PollingUnit.lga_slug == unit.lga_slug,
                PollingUnit.ward_slug == unit.ward_slug,
                PollingUnit.code == unit.pu_code,
            )
        ).first()
        if pu is None:
            return (
                False,
                reg_voters,
                f"unit_not_in_hierarchy: PU "
                f"{unit.state_slug}/{unit.lga_slug}/{unit.ward_slug}/{unit.pu_code} not found",
            )
        reg_voters = pu.registered_voters or reg_voters

    return True, reg_voters, None


def check_result_anomalies(
    session: Session,
    *,
    race_id: int,
    unit: NormalisedUnit,
    item: NormalisedResult,
    cand_id_by_party: dict[str, int],
    source_id: str,
    tally_abs_tolerance: int = 2,
    tally_rel_tolerance: float = 0.01,
) -> AnomalyReport:
    """Run election integrity anomaly checks on a NormalisedResult before public display."""
    reasons: list[str] = []

    # 1. Unit must exist in seeded administrative hierarchy
    in_hierarchy, db_registered, hierarchy_err = verify_unit_in_hierarchy(
        session, unit=unit, level=item.level
    )
    if not in_hierarchy and hierarchy_err:
        reasons.append(hierarchy_err)

    effective_registered = (
        item.registered_voters
        if (item.registered_voters is not None and item.registered_voters > 0)
        else db_registered
    )

    cand_sum = sum(max(0, int(v)) for v in item.party_votes.values())
    rejected = item.rejected_votes or 0
    total_cast_computed = cand_sum + rejected

    # 2. Accredited > Registered
    if (
        item.accredited_voters is not None
        and effective_registered is not None
        and effective_registered > 0
        and item.accredited_voters > effective_registered
    ):
        reasons.append(
            f"accredited_exceeds_registered: "
            f"accredited={item.accredited_voters} > registered={effective_registered}"
        )

    # 3. Votes > Accredited
    if item.accredited_voters is not None:
        if cand_sum > item.accredited_voters:
            reasons.append(
                f"votes_exceed_accredited: "
                f"candidate_sum={cand_sum} > accredited={item.accredited_voters}"
            )
        if item.valid_votes is not None and item.valid_votes > item.accredited_voters:
            reasons.append(
                f"votes_exceed_accredited: "
                f"valid_votes={item.valid_votes} > accredited={item.accredited_voters}"
            )

    # 4. Candidate sum (+ rejected) != valid/total cast beyond tolerance
    if item.valid_votes is not None:
        allowed_valid = max(
            tally_abs_tolerance, int(round(max(cand_sum, item.valid_votes) * tally_rel_tolerance))
        )
        if abs(cand_sum - item.valid_votes) > allowed_valid:
            reasons.append(
                f"total_cast_mismatch: candidate_sum={cand_sum} != valid_votes={item.valid_votes}"
            )

    if item.total_votes_cast is not None:
        allowed_total = max(
            tally_abs_tolerance,
            int(round(max(total_cast_computed, item.total_votes_cast) * tally_rel_tolerance)),
        )
        if abs(total_cast_computed - item.total_votes_cast) > allowed_total:
            reasons.append(
                f"total_cast_mismatch: candidate_sum+rejected={total_cast_computed} "
                f"!= total_votes_cast={item.total_votes_cast}"
            )

    # 5. Overvoting at PU level
    if item.level == "pu":
        observed_total_cast = (
            item.total_votes_cast if item.total_votes_cast is not None else total_cast_computed
        )
        if item.accredited_voters is not None and observed_total_cast > item.accredited_voters:
            reasons.append(
                f"pu_overvoting: total_cast={observed_total_cast} "
                f"> accredited={item.accredited_voters}"
            )
        if (
            effective_registered is not None
            and effective_registered > 0
            and observed_total_cast > effective_registered
        ):
            reasons.append(
                f"pu_overvoting: total_cast={observed_total_cast} "
                f"> registered={effective_registered}"
            )

    # 6. Percentages sum > 100.5
    if item.party_percentages is not None:
        pct_sum = sum(item.party_percentages.values())
        if pct_sum > 100.5:
            reasons.append(f"percentages_sum_exceeds_100_5: sum={pct_sum:.2f}%")
    elif item.valid_votes is not None and item.valid_votes > 0:
        implied_pct = (cand_sum / item.valid_votes) * 100.0
        if implied_pct > 100.5:
            reasons.append(f"percentages_sum_exceeds_100_5: implied_sum={implied_pct:.2f}%")

    # 7. Sudden negative changes vs previous value
    existing_row = session.exec(
        select(ResultRow).where(
            ResultRow.race_id == race_id,
            ResultRow.level == item.level,
            ResultRow.state_slug == unit.state_slug,
            ResultRow.lga_slug == unit.lga_slug,
            ResultRow.ward_slug == unit.ward_slug,
            ResultRow.pu_code == unit.pu_code,
        )
    ).first()

    for party_code, new_votes in item.party_votes.items():
        cid = cand_id_by_party.get(party_code.upper())
        if cid is None:
            continue
        prev_same_source = session.exec(
            select(DataPoint)
            .where(
                DataPoint.race_id == race_id,
                DataPoint.level == item.level,
                DataPoint.state_slug == unit.state_slug,
                DataPoint.lga_slug == unit.lga_slug,
                DataPoint.ward_slug == unit.ward_slug,
                DataPoint.pu_code == unit.pu_code,
                DataPoint.candidate_id == cid,
                DataPoint.source_id == source_id,
                DataPoint.status.notin_(["rejected", "quarantined"]),  # type: ignore[attr-defined]
            )
            .order_by(DataPoint.fetched_at.desc())
        ).first()

        if prev_same_source is not None and new_votes < prev_same_source.votes:
            reasons.append(
                f"sudden_negative_change: {party_code} dropped from {prev_same_source.votes} "
                f"to {new_votes} (source={source_id})"
            )
            continue

        if existing_row is not None and existing_row.votes_json:
            prev_row_votes = int(existing_row.votes_json.get(str(cid), 0))
            if prev_row_votes > 0 and new_votes < int(prev_row_votes * 0.5):
                reasons.append(
                    f"sudden_negative_change: {party_code} dropped >50% from {prev_row_votes} "
                    f"to {new_votes}"
                )

    return AnomalyReport(reasons=reasons)
