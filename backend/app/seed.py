from __future__ import annotations

import argparse
import gc
import json
import os
import random
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import delete
from sqlmodel import Session, select

from app.auth import create_admin_user
from app.brand import get_brand
from app.config import APP_DATA_DIR, BACKEND_DIR, get_settings
from app.db import get_engine, init_db
from app.models import (
    LGA,
    AdminUser,
    AuditLog,
    Candidate,
    DataPoint,
    Election,
    PollingUnit,
    Race,
    ResultRow,
    State,
    UnmappedUnit,
    Ward,
)
from app.results.engine import UnitVotes, aggregate_units

# Approximate realistic demo voter distribution across 37 units (~93.4M total)
STATE_POP_WEIGHTS: dict[str, tuple[int, float, tuple[float, float, float, float, float]]] = {
    # slug: (target_reg_voters_thousands, reporting_fraction, (APC, PDP, LP, NNPP, ADC))
    "lagos": (7060, 0.92, (0.43, 0.08, 0.45, 0.02, 0.02)),
    "kano": (5920, 0.90, (0.31, 0.09, 0.03, 0.55, 0.02)),
    "kaduna": (4335, 0.72, (0.35, 0.41, 0.19, 0.03, 0.02)),
    "katsina": (3516, 0.65, (0.46, 0.44, 0.02, 0.06, 0.02)),
    "rivers": (3537, 0.55, (0.39, 0.24, 0.34, 0.01, 0.02)),
    "oyo": (3276, 0.88, (0.52, 0.25, 0.18, 0.02, 0.03)),
    "delta": (3221, 0.68, (0.28, 0.34, 0.35, 0.01, 0.02)),
    "bauchi": (2749, 0.95, (0.36, 0.49, 0.04, 0.09, 0.02)),
    "anambra": (2656, 0.94, (0.06, 0.07, 0.83, 0.01, 0.03)),
    "niger": (2698, 0.45, (0.46, 0.36, 0.13, 0.03, 0.02)),
    "ogun": (2688, 0.91, (0.55, 0.22, 0.19, 0.02, 0.02)),
    "benue": (2777, 0.48, (0.40, 0.19, 0.38, 0.01, 0.02)),
    "bornu": (2513, 0.62, (0.56, 0.34, 0.03, 0.05, 0.02)),
    "ondo": (1991, 0.89, (0.57, 0.24, 0.15, 0.01, 0.03)),
    "osun": (1954, 0.78, (0.45, 0.47, 0.05, 0.01, 0.02)),
    "edo": (2501, 0.60, (0.29, 0.22, 0.46, 0.01, 0.02)),
    "enugu": (2112, 0.93, (0.07, 0.09, 0.80, 0.01, 0.03)),
    "imo": (2419, 0.40, (0.19, 0.12, 0.65, 0.01, 0.03)),
    "plateau": (2789, 0.58, (0.29, 0.25, 0.43, 0.01, 0.02)),
    "akwa-ibom": (2357, 0.74, (0.29, 0.44, 0.24, 0.01, 0.02)),
    "sokoto": (2172, 0.50, (0.47, 0.46, 0.02, 0.03, 0.02)),
    "jigawa": (2351, 0.86, (0.47, 0.41, 0.02, 0.08, 0.02)),
    "kebbi": (2032, 0.52, (0.47, 0.45, 0.03, 0.03, 0.02)),
    "abia": (2120, 0.89, (0.08, 0.11, 0.77, 0.01, 0.03)),
    "adamawa": (2196, 0.64, (0.31, 0.51, 0.14, 0.02, 0.02)),
    "cross-river": (1766, 0.70, (0.36, 0.26, 0.35, 0.01, 0.02)),
    "kogi": (1932, 0.66, (0.47, 0.31, 0.17, 0.02, 0.03)),
    "kwara": (1695, 0.90, (0.54, 0.29, 0.13, 0.02, 0.02)),
    "taraba": (2022, 0.00, (0.32, 0.38, 0.26, 0.02, 0.02)),
    "zamfara": (1926, 0.00, (0.49, 0.44, 0.02, 0.03, 0.02)),
    "yobe": (1485, 0.00, (0.46, 0.45, 0.02, 0.05, 0.02)),
    "gombe": (1575, 0.76, (0.36, 0.52, 0.06, 0.04, 0.02)),
    "ebonyi": (1597, 0.10, (0.22, 0.13, 0.60, 0.02, 0.03)),
    "ekiti": (1087, 0.94, (0.61, 0.28, 0.08, 0.01, 0.02)),
    "nasarawa": (1899, 0.56, (0.33, 0.29, 0.34, 0.02, 0.02)),
    "bayelsa": (1056, 0.12, (0.28, 0.45, 0.24, 0.01, 0.02)),
    "fct": (1570, 0.85, (0.27, 0.19, 0.50, 0.02, 0.02)),
}


def _normalise_shares(weights: list[float]) -> list[float]:
    total = sum(weights)
    if total <= 0:
        return [1.0 / len(weights)] * len(weights)
    return [w / total for w in weights]


def _plan_lga_rep_fractions(
    rng: random.Random,
    state_rep_frac: float,
    total_lgas: int,
) -> list[float]:
    """Plan per-LGA reporting fractions scattered across the state."""
    if state_rep_frac <= 0.0:
        return [0.0] * total_lgas

    fractions: list[float] = []
    if state_rep_frac < 0.20:
        no_res_count = max(1, total_lgas // 2)
        for idx in range(total_lgas):
            if idx < no_res_count:
                fractions.append(0.0)
            else:
                fractions.append(rng.uniform(0.08, 0.26))
    elif state_rep_frac >= 0.85:
        no_res_count = max(1, total_lgas // 18) if total_lgas >= 12 else 0
        early_count = max(1, total_lgas // 18) if total_lgas >= 8 else 1
        for idx in range(total_lgas):
            if idx < no_res_count:
                fractions.append(0.0)
            elif idx < no_res_count + early_count:
                fractions.append(rng.uniform(0.05, 0.12))
            else:
                fractions.append(rng.uniform(0.96, 1.00))
    else:
        no_res_count = max(1, int(round(total_lgas * 0.18))) if total_lgas >= 6 else 1
        early_count = max(1, int(round(total_lgas * 0.12))) if total_lgas >= 6 else 0
        for idx in range(total_lgas):
            if idx < no_res_count:
                fractions.append(0.0)
            elif idx < no_res_count + early_count:
                fractions.append(rng.uniform(0.05, 0.13))
            else:
                fractions.append(min(1.0, max(0.30, state_rep_frac * rng.uniform(0.78, 1.42))))

    rng.shuffle(fractions)
    return fractions


def _generate_lga_shares(
    rng: random.Random,
    base_shares: tuple[float, ...] | list[float],
) -> list[float]:
    """Return deterministic per-LGA party shares with flips, battlegrounds, and strongholds."""
    shares = [max(0.01, float(s)) for s in base_shares]
    ranked_idx = sorted(range(len(shares)), key=lambda i: shares[i], reverse=True)
    varied = [s * rng.uniform(0.58, 1.48) for s in shares]

    swing_roll = rng.random()
    if len(ranked_idx) >= 2 and swing_roll < 0.30:
        # Opposition / runner-up stronghold or flip LGA
        top_i, second_i = ranked_idx[0], ranked_idx[1]
        varied[second_i] *= rng.uniform(1.65, 2.75)
        varied[top_i] *= rng.uniform(0.55, 0.82)
    elif len(ranked_idx) >= 3 and swing_roll < 0.42:
        # Third-party local surge / 3-way battleground LGA
        top_i, third_i = ranked_idx[0], ranked_idx[2]
        varied[third_i] = max(
            varied[third_i] * rng.uniform(2.5, 4.5),
            varied[top_i] * rng.uniform(0.75, 1.25),
        )
        varied[top_i] *= rng.uniform(0.70, 0.92)
    elif swing_roll > 0.78:
        # Leader stronghold LGA
        top_i = ranked_idx[0]
        varied[top_i] *= rng.uniform(1.30, 1.75)

    return _normalise_shares(varied)


def _generate_ward_profile(
    rng: random.Random,
    lga_shares: list[float],
    lga_rep_frac: float,
) -> tuple[float, list[float]]:
    """Return deterministic (ward_rep_frac, ward_party_shares) around the LGA profile."""
    if lga_rep_frac <= 0.0:
        ward_rep_frac = 0.0
    elif lga_rep_frac < 0.15:
        ward_rep_frac = 0.0 if rng.random() < 0.35 else rng.uniform(0.08, 0.25)
    elif lga_rep_frac >= 0.90:
        ward_rep_frac = min(1.0, max(0.70, lga_rep_frac * rng.uniform(0.88, 1.08)))
    else:
        ward_rep_frac = (
            0.0
            if rng.random() < 0.12
            else min(1.0, max(0.10, lga_rep_frac * rng.uniform(0.70, 1.30)))
        )

    ranked_idx = sorted(range(len(lga_shares)), key=lambda i: lga_shares[i], reverse=True)
    varied = [max(0.01, s * rng.uniform(0.65, 1.45)) for s in lga_shares]
    if len(ranked_idx) >= 2 and rng.random() < 0.22:
        varied[ranked_idx[1]] *= rng.uniform(1.35, 1.85)
        varied[ranked_idx[0]] *= rng.uniform(0.72, 0.92)
    return ward_rep_frac, _normalise_shares(varied)


def _clear_all_tables(session: Session) -> None:
    for model in (
        AuditLog,
        UnmappedUnit,
        DataPoint,
        ResultRow,
        Candidate,
        Race,
        Election,
        PollingUnit,
        Ward,
        LGA,
        State,
    ):
        session.exec(delete(model))
    session.commit()


REPO_ROOT = BACKEND_DIR.parent
DEFAULT_PUS_DIR = REPO_ROOT / "frontend" / "public" / "geo" / "pus"


def _seed_profile_bounds(
    profile: str | None = None,
) -> tuple[str, tuple[int, int], tuple[int, int]]:
    resolved = (profile or os.environ.get("SEED_PROFILE", "full")).strip().lower()
    if resolved == "lite":
        return ("lite", (2, 4), (1, 3))
    return ("full", (6, 12), (3, 8))


def _load_lga_pus_by_ward(
    pus_dir: Path, state_slug: str, lga_slug: str
) -> dict[str, list[tuple[str, str]]]:
    """Load PU directory entries grouped by 2-digit ward code for a single LGA."""
    path = pus_dir / state_slug / f"{lga_slug}.json"
    if not path.is_file():
        return {}
    with path.open("r", encoding="utf-8") as fh:
        payload = json.load(fh)
    fields: list[str] = payload.get("fields", ["code", "name", "ward_code", "lat", "lon", "loc"])
    code_idx = fields.index("code") if "code" in fields else 0
    name_idx = fields.index("name") if "name" in fields else 1
    ward_idx = fields.index("ward_code") if "ward_code" in fields else 2

    by_ward: dict[str, list[tuple[str, str]]] = {}
    for row in payload.get("rows", []):
        w_code = str(row[ward_idx])
        by_ward.setdefault(w_code, []).append((str(row[code_idx]), str(row[name_idx])))
    return by_ward


def seed_database(
    session: Session,
    *,
    reset: bool = True,
    admin_units_path: Path | None = None,
    inec_wards_path: Path | None = None,
    pus_dir: Path | None = None,
    profile: str | None = None,
) -> dict[str, int]:
    """Seed 37 states, 774 LGAs, real INEC wards/PUs, 2027 demo races, and 2023 baseline."""
    t0 = time.perf_counter()
    if reset:
        _clear_all_tables(session)
    else:
        existing_state = session.exec(select(State)).first()
        if existing_state is not None:
            return {"skipped": 1}

    _, fallback_wards_bounds, pus_per_ward_bounds = _seed_profile_bounds(profile)

    path = admin_units_path or (APP_DATA_DIR / "admin-units.json")
    with path.open("r", encoding="utf-8") as fh:
        admin_units: dict[str, dict] = json.load(fh)

    wards_registry_path = inec_wards_path or (APP_DATA_DIR / "inec-wards.json")
    inec_wards: dict[str, dict[str, list[dict]]] = {}
    if wards_registry_path.is_file():
        with wards_registry_path.open("r", encoding="utf-8") as fh:
            inec_wards = json.load(fh)

    resolved_pus_dir = pus_dir or DEFAULT_PUS_DIR

    rng = random.Random(20270220)
    now = datetime.now(UTC)

    # 1. Create administrative hierarchy: States -> LGAs -> Wards -> PollingUnits
    states: list[State] = []
    lgas: list[LGA] = []

    for state_slug, st_data in admin_units.items():
        target_k, _, _ = STATE_POP_WEIGHTS.get(
            state_slug,
            (2000, 0.5, (0.35, 0.30, 0.25, 0.07, 0.03)),
        )
        target_reg = target_k * 1000
        lga_list = st_data["lgas"]
        n_lgas = len(lga_list)

        raw_weights = [rng.uniform(0.7, 1.35) for _ in range(n_lgas)]
        total_w = sum(raw_weights)

        state_reg_sum = 0
        for idx, lga_item in enumerate(lga_list):
            lga_reg = int(round(target_reg * (raw_weights[idx] / total_w)))
            real_wards = inec_wards.get(state_slug, {}).get(lga_item["slug"], [])
            wards_count = len(real_wards) if real_wards else rng.randint(*fallback_wards_bounds)
            lga_obj = LGA(
                state_slug=state_slug,
                slug=lga_item["slug"],
                name=lga_item["name"],
                registered_voters=lga_reg,
                wards_count=wards_count,
                units_expected=0,
            )
            lgas.append(lga_obj)
            state_reg_sum += lga_reg

        states.append(
            State(
                slug=state_slug,
                name=st_data["name"],
                iso=st_data["iso"],
                registered_voters=state_reg_sum,
                lgas_count=n_lgas,
                units_expected=0,
            )
        )

    session.add_all(states)
    session.flush()
    session.add_all(lgas)
    session.flush()

    lgas_by_state_slug: dict[str, list[LGA]] = {s.slug: [] for s in states}
    for lga_obj in lgas:
        lgas_by_state_slug[lga_obj.state_slug].append(lga_obj)

    # Lightweight plain-tuple plan keyed by state_slug -> list of (lga_slug, lga_name, wards_list)
    # where wards_list item is (ward_slug, ward_name, [(pu_code, pu_name, pu_reg), ...])
    type PuTuple = tuple[str, str, int]
    type WardTuple = tuple[str, str, list[PuTuple]]
    type LgaTuple = tuple[str, str, list[WardTuple]]
    state_unit_plan: dict[str, list[LgaTuple]] = {}
    state_units_totals: dict[str, int] = {s.slug: 0 for s in states}
    state_names_by_slug: dict[str, str] = {s.slug: s.name for s in states}
    total_wards_count = 0
    total_pus_count = 0
    conflict_pu_candidates: dict[tuple[str, str], tuple[str, str]] = {}

    for st_obj in states:
        st_slug = st_obj.slug
        st_wards: list[Ward] = []
        st_lga_ward_entries: list[tuple[LGA, list[dict]]] = []

        for lga_obj in lgas_by_state_slug[st_slug]:
            real_wards = inec_wards.get(st_slug, {}).get(lga_obj.slug, [])
            pu_dir_by_ward = _load_lga_pus_by_ward(resolved_pus_dir, st_slug, lga_obj.slug)

            if real_wards:
                ward_specs = [
                    {
                        "slug": w["slug"],
                        "name": w["name"],
                        "inec_code": w["code"],
                        "weight": max(1, int(w.get("pu_count", 1))) * rng.uniform(0.85, 1.15),
                        "dir_pus": pu_dir_by_ward.get(str(w["code"]).split("/")[-1], []),
                    }
                    for w in real_wards
                ]
            else:
                w_count = lga_obj.wards_count
                ward_specs = [
                    {
                        "slug": f"ward-{wi:02d}",
                        "name": f"Ward {wi:02d}",
                        "inec_code": None,
                        "weight": rng.uniform(0.75, 1.25),
                        "dir_pus": [],
                    }
                    for wi in range(1, w_count + 1)
                ]

            w_sum = sum(float(ws["weight"]) for ws in ward_specs) or 1.0
            lga_units = 0
            w_entries: list[dict] = []
            for ws in ward_specs:
                w_reg = int(round(lga_obj.registered_voters * (float(ws["weight"]) / w_sum)))
                dir_pus: list[tuple[str, str]] = ws["dir_pus"]
                target_pu_count = rng.randint(*pus_per_ward_bounds)
                if dir_pus:
                    selected_dir_pus = dir_pus[: min(len(dir_pus), target_pu_count)]
                    pu_count = len(selected_dir_pus)
                else:
                    selected_dir_pus = []
                    pu_count = target_pu_count

                ward_obj = Ward(
                    lga_id=lga_obj.id or 0,
                    state_slug=st_slug,
                    lga_slug=lga_obj.slug,
                    slug=str(ws["slug"]),
                    name=str(ws["name"]),
                    inec_code=ws["inec_code"],
                    registered_voters=w_reg,
                    units_expected=pu_count,
                )
                st_wards.append(ward_obj)
                lga_units += pu_count
                w_entries.append(
                    {
                        "ward_obj": ward_obj,
                        "pu_count": pu_count,
                        "selected_dir_pus": selected_dir_pus,
                    }
                )
            lga_obj.units_expected = lga_units
            lga_obj.wards_count = len(ward_specs)
            session.add(lga_obj)
            st_lga_ward_entries.append((lga_obj, w_entries))

        session.add_all(st_wards)
        session.flush()
        total_wards_count += len(st_wards)

        st_pus: list[PollingUnit] = []
        lga_plan_list: list[LgaTuple] = []

        for lga_obj, w_entries in st_lga_ward_entries:
            ward_plan_list: list[WardTuple] = []
            for entry in w_entries:
                w_obj: Ward = entry["ward_obj"]
                pu_count: int = entry["pu_count"]
                selected_dir_pus: list[tuple[str, str]] = entry["selected_dir_pus"]
                base_reg = max(120, w_obj.registered_voters // max(1, pu_count))
                remainder = w_obj.registered_voters - (base_reg * pu_count)
                pu_tuples: list[PuTuple] = []

                for pi in range(pu_count):
                    pu_reg = base_reg + (remainder if pi == pu_count - 1 else 0)
                    if selected_dir_pus:
                        pu_code, pu_name = selected_dir_pus[pi]
                    else:
                        fallback_pfx = f"{st_slug[:2].upper()}/{lga_obj.slug[:2].upper()}"
                        prefix = w_obj.inec_code or fallback_pfx
                        pu_code = f"{prefix}/{pi + 1:03d}"
                        pu_name = f"{w_obj.name} - PU {pi + 1:03d}"

                    st_pus.append(
                        PollingUnit(
                            ward_id=w_obj.id or 0,
                            state_slug=st_slug,
                            lga_slug=lga_obj.slug,
                            ward_slug=w_obj.slug,
                            code=pu_code,
                            inec_code=pu_code,
                            name=pu_name,
                            registered_voters=pu_reg,
                        )
                    )
                    pu_tuples.append((pu_code, pu_name, pu_reg))

                if (st_slug, lga_obj.slug) not in conflict_pu_candidates and pu_tuples:
                    pick_idx = 1 if len(pu_tuples) > 1 and st_slug == "lagos" else 0
                    conflict_pu_candidates[(st_slug, lga_obj.slug)] = (
                        w_obj.slug,
                        pu_tuples[pick_idx][0],
                    )

                ward_plan_list.append((w_obj.slug, w_obj.name, pu_tuples))
                state_units_totals[st_slug] += pu_count

            lga_plan_list.append((lga_obj.slug, lga_obj.name, ward_plan_list))

        session.add_all(st_pus)
        total_pus_count += len(st_pus)
        st_obj.units_expected = state_units_totals[st_slug]
        session.add(st_obj)
        session.commit()

        state_unit_plan[st_slug] = lga_plan_list
        st_wards.clear()
        st_pus.clear()

    state_reg_totals: dict[str, int] = {
        s.slug: s.registered_voters for s in session.exec(select(State)).all()
    }
    gc.collect()

    # 2. Elections & Races
    election_2027 = Election(
        slug="2027",
        name="2027 General Election (Demo)",
        date="2027-02-20",
        type="presidential",
        cycle=2027,
        status="live",
        is_demo=True,
    )
    election_2023 = Election(
        slug="2023-baseline",
        name="2023 Baseline Election (Demo)",
        date="2023-02-25",
        type="presidential",
        cycle=2023,
        status="completed",
        is_demo=True,
    )
    session.add_all([election_2027, election_2023])
    session.flush()

    total_expected_units = sum(state_units_totals.values())
    pres_2027 = Race(
        election_id=election_2027.id or 0,
        slug="presidential",
        office="presidential",
        name="Presidential Election (Demo)",
        scope="national",
        status="live",
        declared_by_inec=False,
        units_expected=total_expected_units,
        units_reported=0,
        last_updated=now,
    )
    pres_2023 = Race(
        election_id=election_2023.id or 0,
        slug="presidential",
        office="presidential",
        name="2023 Presidential Baseline (Demo)",
        scope="national",
        status="declared",
        declared_by_inec=True,
        units_expected=total_expected_units,
        units_reported=total_expected_units,
        last_updated=now,
    )

    gov_states = ["lagos", "kano", "rivers"]
    gov_races: dict[str, Race] = {}
    for g_state in gov_states:
        st_name = admin_units[g_state]["name"]
        gov_races[g_state] = Race(
            election_id=election_2027.id or 0,
            slug=f"{g_state}-governorship",
            office="governorship",
            name=f"{st_name} Governorship (Demo)",
            scope="state",
            state_slug=g_state,
            status="live",
            units_expected=state_units_totals[g_state],
            units_reported=0,
            last_updated=now,
        )

    senate_fct = Race(
        election_id=election_2027.id or 0,
        slug="fct-senate",
        office="senate",
        name="FCT Senatorial District (Demo)",
        scope="senatorial_district",
        state_slug="fct",
        district_name="FCT Senatorial District (Demo)",
        status="live",
        units_expected=state_units_totals["fct"],
        units_reported=0,
        last_updated=now,
    )

    session.add_all([pres_2027, pres_2023, *gov_races.values(), senate_fct])
    session.flush()

    # 3. Candidates (obviously fictional demo names)
    pres_candidates = [
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate A (APC)",
            party="APC",
            initials="DA",
            previous_votes=8_794_726,
            previous_pct=36.61,
            sort_order=1,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate B (PDP)",
            party="PDP",
            initials="DB",
            previous_votes=6_984_520,
            previous_pct=29.07,
            sort_order=2,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate C (LP)",
            party="LP",
            initials="DC",
            previous_votes=6_101_533,
            previous_pct=25.40,
            sort_order=3,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate D (NNPP)",
            party="NNPP",
            initials="DD",
            previous_votes=1_496_687,
            previous_pct=6.23,
            sort_order=4,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate E (ADC)",
            party="ADC",
            initials="DE",
            previous_votes=645_000,
            previous_pct=2.69,
            sort_order=5,
        ),
    ]
    pres_2023_cands = [
        Candidate(
            race_id=pres_2023.id or 0,
            name="Demo Baseline A (APC)",
            party="APC",
            initials="BA",
            previous_votes=0,
            previous_pct=0.0,
            sort_order=1,
        ),
        Candidate(
            race_id=pres_2023.id or 0,
            name="Demo Baseline B (PDP)",
            party="PDP",
            initials="BB",
            previous_votes=0,
            previous_pct=0.0,
            sort_order=2,
        ),
        Candidate(
            race_id=pres_2023.id or 0,
            name="Demo Baseline C (LP)",
            party="LP",
            initials="BC",
            previous_votes=0,
            previous_pct=0.0,
            sort_order=3,
        ),
        Candidate(
            race_id=pres_2023.id or 0,
            name="Demo Baseline D (NNPP)",
            party="NNPP",
            initials="BD",
            previous_votes=0,
            previous_pct=0.0,
            sort_order=4,
        ),
    ]

    gov_candidates_map: dict[str, list[Candidate]] = {}
    for g_state, g_race in gov_races.items():
        st_name = admin_units[g_state]["name"]
        cands = [
            Candidate(
                race_id=g_race.id or 0,
                name=f"Demo {st_name} Candidate 1 (APC)",
                party="APC",
                initials="G1",
                previous_pct=41.0,
                sort_order=1,
            ),
            Candidate(
                race_id=g_race.id or 0,
                name=f"Demo {st_name} Candidate 2 (PDP)",
                party="PDP",
                initials="G2",
                previous_pct=31.0,
                sort_order=2,
            ),
            Candidate(
                race_id=g_race.id or 0,
                name=f"Demo {st_name} Candidate 3 (LP)",
                party="LP",
                initials="G3",
                previous_pct=21.0,
                sort_order=3,
            ),
            Candidate(
                race_id=g_race.id or 0,
                name=f"Demo {st_name} Candidate 4 (NNPP)",
                party="NNPP",
                initials="G4",
                previous_pct=7.0,
                sort_order=4,
            ),
        ]
        gov_candidates_map[g_state] = cands

    senate_cands = [
        Candidate(
            race_id=senate_fct.id or 0,
            name="Demo FCT Senate Candidate 1 (LP)",
            party="LP",
            initials="S1",
            previous_pct=44.0,
            sort_order=1,
        ),
        Candidate(
            race_id=senate_fct.id or 0,
            name="Demo FCT Senate Candidate 2 (APC)",
            party="APC",
            initials="S2",
            previous_pct=31.0,
            sort_order=2,
        ),
        Candidate(
            race_id=senate_fct.id or 0,
            name="Demo FCT Senate Candidate 3 (PDP)",
            party="PDP",
            initials="S3",
            previous_pct=25.0,
            sort_order=3,
        ),
    ]

    all_cands = [
        *pres_candidates,
        *pres_2023_cands,
        *[c for clist in gov_candidates_map.values() for c in clist],
        *senate_cands,
    ]
    session.add_all(all_cands)
    session.flush()

    pres_cand_ids = [str(c.id) for c in pres_candidates]
    pres_2027_id = pres_2027.id or 0
    pres_2023_id = pres_2023.id or 0
    pres_cand_tuples = [(c.id or 0, str(c.id)) for c in pres_candidates]
    sub_races_meta: list[tuple[int, str, str, list[int]]] = [
        (
            gov_races[g].id or 0,
            gov_races[g].slug,
            g,
            [c.id or 0 for c in gov_candidates_map[g]],
        )
        for g in gov_states
        if g in gov_races
    ]
    if "fct" in state_units_totals:
        sub_races_meta.append(
            (senate_fct.id or 0, senate_fct.slug, "fct", [c.id or 0 for c in senate_cands])
        )

    session.commit()

    # 4. Generate ResultRows bottom-up (PU -> Ward -> LGA -> State -> National) per state
    state_unit_votes_list: list[UnitVotes] = []
    total_pres_reported = 0
    total_result_rows = 0
    total_datapoints = 0

    for st_slug, lga_plan_list in state_unit_plan.items():
        st_name = state_names_by_slug[st_slug]
        _, rep_frac, party_shares = STATE_POP_WEIGHTS.get(
            st_slug,
            (2000, 0.5, (0.35, 0.30, 0.25, 0.07, 0.03)),
        )
        is_verified_state = rep_frac >= 0.85
        state_status = (
            "no_results" if rep_frac == 0.0 else ("verified" if is_verified_state else "unofficial")
        )
        state_source_id = "inec-irev" if is_verified_state else "partner-json-feed"
        state_source_name = (
            "INEC IReV Portal (Demo)" if is_verified_state else "Civic Partner JSON Feed (Demo)"
        )
        state_source_url = (
            "https://www.inecelectionresults.ng"
            if is_verified_state
            else "https://example-partner.org/api/v1/results.json"
        )

        st_result_rows: list[ResultRow] = []
        st_datapoints: list[DataPoint] = []
        lga_rep_fractions = _plan_lga_rep_fractions(rng, rep_frac, len(lga_plan_list))
        lga_unit_votes: list[UnitVotes] = []

        for lga_idx, (lga_slug, lga_name, ward_plan_list) in enumerate(lga_plan_list):
            lga_rep_frac = lga_rep_fractions[lga_idx]
            lga_shares = _generate_lga_shares(rng, party_shares)
            ward_unit_votes: list[UnitVotes] = []

            for w_idx, (w_slug, w_name, pu_tuples) in enumerate(ward_plan_list):
                ward_rep_frac, ward_shares = _generate_ward_profile(
                    rng, lga_shares, lga_rep_frac
                )
                pu_unit_votes: list[UnitVotes] = []

                for pu_idx, (pu_code, pu_name, pu_reg) in enumerate(pu_tuples):
                    reported = 1 if (ward_rep_frac > 0 and rng.random() <= ward_rep_frac) else 0
                    votes_dict: dict[str, int] = {cid: 0 for cid in pres_cand_ids}
                    valid_v = 0
                    rejected_v = 0
                    accredited_v = 0
                    pu_status = "no_results"

                    if reported:
                        turnout_frac = rng.uniform(0.24, 0.42)
                        total_cast = max(20, int(round(pu_reg * turnout_frac)))
                        rejected_v = max(1, int(round(total_cast * rng.uniform(0.015, 0.04))))
                        valid_v = max(15, total_cast - rejected_v)
                        accredited_v = total_cast + rng.randint(2, 15)

                        jittered = [max(0.01, sh * rng.uniform(0.82, 1.18)) for sh in ward_shares]
                        j_sum = sum(jittered)
                        allocated = 0
                        for ci, cid in enumerate(pres_cand_ids):
                            if ci == len(pres_cand_ids) - 1:
                                v = max(0, valid_v - allocated)
                            else:
                                v = int(round(valid_v * (jittered[ci] / j_sum)))
                                allocated += v
                            votes_dict[cid] = v
                        pu_status = state_status

                    pu_uv = UnitVotes(
                        unit_key=pu_code,
                        unit_name=pu_name,
                        registered_voters=pu_reg,
                        accredited_voters=accredited_v,
                        valid_votes=valid_v,
                        rejected_votes=rejected_v,
                        units_reported=reported,
                        units_expected=1,
                        votes=votes_dict,
                    )
                    pu_unit_votes.append(pu_uv)
                    st_result_rows.append(
                        ResultRow(
                            race_id=pres_2027_id,
                            level="pu",
                            state_slug=st_slug,
                            lga_slug=lga_slug,
                            ward_slug=w_slug,
                            pu_code=pu_code,
                            unit_name=pu_name,
                            registered_voters=pu_reg,
                            accredited_voters=accredited_v,
                            valid_votes=valid_v,
                            rejected_votes=rejected_v,
                            units_reported=reported,
                            units_expected=1,
                            votes_json=votes_dict,
                            status=pu_status,
                            source_id=state_source_id if reported else None,
                            source_name=state_source_name if reported else None,
                            source_url=state_source_url if reported else None,
                            confidence=0.99 if is_verified_state else 0.86,
                            updated_at=now,
                        )
                    )

                    # Seed sample DataPoints on first PU of first ward in each LGA for review queue
                    if reported and w_idx == 0 and pu_idx == 0:
                        for c_id, cid_str in pres_cand_tuples:
                            dp_status = "verified" if is_verified_state else "unofficial"
                            st_datapoints.append(
                                DataPoint(
                                    race_id=pres_2027_id,
                                    level="pu",
                                    state_slug=st_slug,
                                    lga_slug=lga_slug,
                                    ward_slug=w_slug,
                                    pu_code=pu_code,
                                    candidate_id=c_id,
                                    votes=votes_dict[cid_str],
                                    registered_voters=pu_reg,
                                    accredited_voters=accredited_v,
                                    valid_votes=valid_v,
                                    rejected_votes=rejected_v,
                                    source_id=state_source_id,
                                    source_kind="official" if is_verified_state else "partner",
                                    source_name=state_source_name,
                                    source_url=state_source_url,
                                    fetched_at=now - timedelta(minutes=rng.randint(1, 35)),
                                    confidence=0.99 if is_verified_state else 0.86,
                                    status=dp_status,
                                    verified_by="seed-inec-check" if is_verified_state else None,
                                    verified_at=now if is_verified_state else None,
                                    conflict_key=(
                                        f"{pres_2027_id}:pu:{st_slug}:{lga_slug}:"
                                        f"{w_slug}:{pu_code}:{c_id}"
                                    ),
                                )
                            )

                ward_agg = aggregate_units(pu_unit_votes, unit_key=w_slug, unit_name=w_name)
                ward_unit_votes.append(ward_agg)
                w_status = "no_results" if ward_agg.units_reported == 0 else state_status
                st_result_rows.append(
                    ResultRow(
                        race_id=pres_2027_id,
                        level="ward",
                        state_slug=st_slug,
                        lga_slug=lga_slug,
                        ward_slug=w_slug,
                        unit_name=w_name,
                        registered_voters=ward_agg.registered_voters,
                        accredited_voters=ward_agg.accredited_voters,
                        valid_votes=ward_agg.valid_votes,
                        rejected_votes=ward_agg.rejected_votes,
                        units_reported=ward_agg.units_reported,
                        units_expected=ward_agg.units_expected,
                        votes_json=ward_agg.votes,
                        status=w_status,
                        source_id=state_source_id if ward_agg.units_reported else None,
                        source_name=state_source_name if ward_agg.units_reported else None,
                        source_url=state_source_url if ward_agg.units_reported else None,
                        confidence=0.99 if is_verified_state else 0.86,
                        updated_at=now,
                    )
                )

            lga_agg = aggregate_units(ward_unit_votes, unit_key=lga_slug, unit_name=lga_name)
            lga_unit_votes.append(lga_agg)
            lga_status = "no_results" if lga_agg.units_reported == 0 else state_status
            st_result_rows.append(
                ResultRow(
                    race_id=pres_2027_id,
                    level="lga",
                    state_slug=st_slug,
                    lga_slug=lga_slug,
                    unit_name=lga_name,
                    registered_voters=lga_agg.registered_voters,
                    accredited_voters=lga_agg.accredited_voters,
                    valid_votes=lga_agg.valid_votes,
                    rejected_votes=lga_agg.rejected_votes,
                    units_reported=lga_agg.units_reported,
                    units_expected=lga_agg.units_expected,
                    votes_json=lga_agg.votes,
                    status=lga_status,
                    source_id=state_source_id if lga_agg.units_reported else None,
                    source_name=state_source_name if lga_agg.units_reported else None,
                    source_url=state_source_url if lga_agg.units_reported else None,
                    confidence=0.99 if is_verified_state else 0.86,
                    updated_at=now,
                )
            )

        st_agg = aggregate_units(lga_unit_votes, unit_key=st_slug, unit_name=st_name)
        state_unit_votes_list.append(st_agg)
        total_pres_reported += st_agg.units_reported
        st_result_rows.append(
            ResultRow(
                race_id=pres_2027_id,
                level="state",
                state_slug=st_slug,
                unit_name=st_name,
                registered_voters=st_agg.registered_voters,
                accredited_voters=st_agg.accredited_voters,
                valid_votes=st_agg.valid_votes,
                rejected_votes=st_agg.rejected_votes,
                units_reported=st_agg.units_reported,
                units_expected=st_agg.units_expected,
                votes_json=st_agg.votes,
                status="no_results" if st_agg.units_reported == 0 else state_status,
                source_id=state_source_id if st_agg.units_reported else None,
                source_name=state_source_name if st_agg.units_reported else None,
                source_url=state_source_url if st_agg.units_reported else None,
                confidence=0.99 if is_verified_state else 0.86,
                updated_at=now,
            )
        )

        total_result_rows += len(st_result_rows)
        total_datapoints += len(st_datapoints)
        session.add_all(st_result_rows)
        session.add_all(st_datapoints)
        session.commit()
        st_result_rows.clear()
        st_datapoints.clear()

    nat_agg = aggregate_units(state_unit_votes_list, unit_key="national", unit_name="Nigeria")
    nat_row = ResultRow(
        race_id=pres_2027_id,
        level="national",
        unit_name="Nigeria",
        registered_voters=nat_agg.registered_voters,
        accredited_voters=nat_agg.accredited_voters,
        valid_votes=nat_agg.valid_votes,
        rejected_votes=nat_agg.rejected_votes,
        units_reported=nat_agg.units_reported,
        units_expected=nat_agg.units_expected,
        votes_json=nat_agg.votes,
        status="unofficial",
        source_id="multi-source",
        source_name="Mixed Official & Unofficial Sources",
        confidence=0.9,
        updated_at=now,
    )
    session.add(nat_row)
    total_result_rows += 1
    pres_race_obj = session.get(Race, pres_2027_id)
    if pres_race_obj is not None:
        pres_race_obj.units_reported = total_pres_reported
        session.add(pres_race_obj)

    # 5. Seed 2023 Baseline state & national rows (fast summary level for baseline comparison)
    baseline_cands = [c.id or 0 for c in pres_2023_cands]
    baseline_state_uvs: list[UnitVotes] = []
    baseline_rows: list[ResultRow] = []
    for st_slug, st_name in state_names_by_slug.items():
        _, _, shares = STATE_POP_WEIGHTS.get(
            st_slug,
            (2000, 1.0, (0.35, 0.30, 0.25, 0.07, 0.03)),
        )
        st_reg = state_reg_totals[st_slug]
        st_units_exp = state_units_totals[st_slug]
        valid_v = int(round(st_reg * 0.27))
        rejected_v = int(round(valid_v * 0.03))
        b_votes = {
            str(baseline_cands[0]): int(round(valid_v * shares[0])),
            str(baseline_cands[1]): int(round(valid_v * shares[1])),
            str(baseline_cands[2]): int(round(valid_v * shares[2])),
            str(baseline_cands[3]): int(round(valid_v * (shares[3] + shares[4]))),
        }
        uv = UnitVotes(
            unit_key=st_slug,
            unit_name=st_name,
            registered_voters=st_reg,
            accredited_voters=valid_v + rejected_v,
            valid_votes=sum(b_votes.values()),
            rejected_votes=rejected_v,
            units_reported=st_units_exp,
            units_expected=st_units_exp,
            votes=b_votes,
        )
        baseline_state_uvs.append(uv)
        baseline_rows.append(
            ResultRow(
                race_id=pres_2023_id,
                level="state",
                state_slug=st_slug,
                unit_name=st_name,
                registered_voters=uv.registered_voters,
                accredited_voters=uv.accredited_voters,
                valid_votes=uv.valid_votes,
                rejected_votes=uv.rejected_votes,
                units_reported=uv.units_reported,
                units_expected=uv.units_expected,
                votes_json=uv.votes,
                status="verified",
                source_id="inec-irev",
                source_name="INEC 2023 Baseline (Demo)",
                source_url="https://www.inecelectionresults.ng",
                confidence=1.0,
                updated_at=now,
            )
        )
    nat_2023 = aggregate_units(baseline_state_uvs, unit_key="national", unit_name="Nigeria")
    baseline_rows.append(
        ResultRow(
            race_id=pres_2023_id,
            level="national",
            unit_name="Nigeria",
            registered_voters=nat_2023.registered_voters,
            accredited_voters=nat_2023.accredited_voters,
            valid_votes=nat_2023.valid_votes,
            rejected_votes=nat_2023.rejected_votes,
            units_reported=nat_2023.units_reported,
            units_expected=nat_2023.units_expected,
            votes_json=nat_2023.votes,
            status="verified",
            source_id="inec-irev",
            source_name="INEC 2023 Baseline (Demo)",
            source_url="https://www.inecelectionresults.ng",
            confidence=1.0,
            updated_at=now,
        )
    )
    total_result_rows += len(baseline_rows)
    session.add_all(baseline_rows)
    session.commit()
    baseline_rows.clear()

    # 6. Seed Governorship demo races (Lagos, Kano, Rivers) and FCT Senate demo race
    sub_race_profiles: dict[str, tuple[float, tuple[float, ...]]] = {
        "lagos-governorship": (0.76, (0.44, 0.14, 0.38, 0.04)),
        "kano-governorship": (0.74, (0.36, 0.10, 0.04, 0.50)),
        "rivers-governorship": (0.64, (0.34, 0.31, 0.32, 0.03)),
        "fct-senate": (0.78, (0.44, 0.33, 0.23)),
    }

    for sub_race_id, sub_race_slug, st_slug, c_id_list in sub_races_meta:
        st_name = state_names_by_slug[st_slug]
        sub_rep_frac, sub_base_shares = sub_race_profiles.get(
            sub_race_slug, (0.72, tuple(1.0 / len(c_id_list) for _ in c_id_list))
        )
        lga_plan_list = state_unit_plan[st_slug]
        sub_lga_reps = _plan_lga_rep_fractions(rng, sub_rep_frac, len(lga_plan_list))
        lga_uvs: list[UnitVotes] = []
        sub_rows: list[ResultRow] = []

        for lga_idx, (lga_slug, lga_name, ward_plan_list) in enumerate(lga_plan_list):
            lga_rep = sub_lga_reps[lga_idx]
            lga_sh = _generate_lga_shares(rng, sub_base_shares)
            w_uvs: list[UnitVotes] = []
            for w_slug, w_name, pu_tuples in ward_plan_list:
                ward_rep, ward_sh = _generate_ward_profile(rng, lga_sh, lga_rep)
                p_uvs: list[UnitVotes] = []
                for pu_code, pu_name, pu_reg in pu_tuples:
                    reported = 1 if (ward_rep > 0 and rng.random() <= ward_rep) else 0
                    v_map = {str(cid): 0 for cid in c_id_list}
                    valid_v = 0
                    rej_v = 0
                    acc_v = 0
                    if reported:
                        total_c = max(
                            18, int(round(pu_reg * rng.uniform(0.25, 0.38)))
                        )
                        rej_v = max(1, int(round(total_c * 0.025)))
                        valid_v = total_c - rej_v
                        acc_v = total_c + 4
                        wts = [max(0.01, sh * rng.uniform(0.80, 1.20)) for sh in ward_sh]
                        w_tot = sum(wts)
                        alloc = 0
                        for i, cid in enumerate(c_id_list):
                            if i == len(c_id_list) - 1:
                                v_map[str(cid)] = max(0, valid_v - alloc)
                            else:
                                val = int(round(valid_v * (wts[i] / w_tot)))
                                alloc += val
                                v_map[str(cid)] = val
                    p_uvs.append(
                        UnitVotes(
                            unit_key=pu_code,
                            unit_name=pu_name,
                            registered_voters=pu_reg,
                            accredited_voters=acc_v,
                            valid_votes=valid_v,
                            rejected_votes=rej_v,
                            units_reported=reported,
                            units_expected=1,
                            votes=v_map,
                        )
                    )
                    sub_rows.append(
                        ResultRow(
                            race_id=sub_race_id,
                            level="pu",
                            state_slug=st_slug,
                            lga_slug=lga_slug,
                            ward_slug=w_slug,
                            pu_code=pu_code,
                            unit_name=pu_name,
                            registered_voters=pu_reg,
                            accredited_voters=acc_v,
                            valid_votes=valid_v,
                            rejected_votes=rej_v,
                            units_reported=reported,
                            units_expected=1,
                            votes_json=v_map,
                            status="unofficial" if reported else "no_results",
                            source_id="media-liveblog" if reported else None,
                            source_name="Nigerian Media Liveblog (Demo)" if reported else None,
                            source_url="https://example-media.ng/elections/2027/live"
                            if reported
                            else None,
                            confidence=0.82,
                            updated_at=now,
                        )
                    )
                w_agg = aggregate_units(p_uvs, unit_key=w_slug, unit_name=w_name)
                w_uvs.append(w_agg)
                sub_rows.append(
                    ResultRow(
                        race_id=sub_race_id,
                        level="ward",
                        state_slug=st_slug,
                        lga_slug=lga_slug,
                        ward_slug=w_slug,
                        unit_name=w_name,
                        registered_voters=w_agg.registered_voters,
                        accredited_voters=w_agg.accredited_voters,
                        valid_votes=w_agg.valid_votes,
                        rejected_votes=w_agg.rejected_votes,
                        units_reported=w_agg.units_reported,
                        units_expected=w_agg.units_expected,
                        votes_json=w_agg.votes,
                        status="unofficial" if w_agg.units_reported else "no_results",
                        source_id="media-liveblog" if w_agg.units_reported else None,
                        source_name="Nigerian Media Liveblog (Demo)"
                        if w_agg.units_reported
                        else None,
                        confidence=0.82,
                        updated_at=now,
                    )
                )
            l_agg = aggregate_units(w_uvs, unit_key=lga_slug, unit_name=lga_name)
            lga_uvs.append(l_agg)
            sub_rows.append(
                ResultRow(
                    race_id=sub_race_id,
                    level="lga",
                    state_slug=st_slug,
                    lga_slug=lga_slug,
                    unit_name=lga_name,
                    registered_voters=l_agg.registered_voters,
                    accredited_voters=l_agg.accredited_voters,
                    valid_votes=l_agg.valid_votes,
                    rejected_votes=l_agg.rejected_votes,
                    units_reported=l_agg.units_reported,
                    units_expected=l_agg.units_expected,
                    votes_json=l_agg.votes,
                    status="unofficial" if l_agg.units_reported else "no_results",
                    source_id="media-liveblog" if l_agg.units_reported else None,
                    source_name="Nigerian Media Liveblog (Demo)" if l_agg.units_reported else None,
                    confidence=0.82,
                    updated_at=now,
                )
            )
        s_agg = aggregate_units(lga_uvs, unit_key=st_slug, unit_name=st_name)
        for lvl, u_slug in (("state", st_slug), ("national", None)):
            sub_rows.append(
                ResultRow(
                    race_id=sub_race_id,
                    level=lvl,
                    state_slug=u_slug,
                    unit_name=st_name,
                    registered_voters=s_agg.registered_voters,
                    accredited_voters=s_agg.accredited_voters,
                    valid_votes=s_agg.valid_votes,
                    rejected_votes=s_agg.rejected_votes,
                    units_reported=s_agg.units_reported,
                    units_expected=s_agg.units_expected,
                    votes_json=s_agg.votes,
                    status="unofficial",
                    source_id="media-liveblog",
                    source_name="Nigerian Media Liveblog (Demo)",
                    confidence=0.82,
                    updated_at=now,
                )
            )
        sub_race_obj = session.get(Race, sub_race_id)
        if sub_race_obj is not None:
            sub_race_obj.units_reported = s_agg.units_reported
            session.add(sub_race_obj)
        total_result_rows += len(sub_rows)
        session.add_all(sub_rows)
        session.commit()
        sub_rows.clear()

    # 7. Add explicit demo conflict pairs for /admin/review queue
    conflict_datapoints: list[DataPoint] = []
    conflict_specs = [
        ("lagos", "ikeja", pres_cand_tuples[0][0], 145, 198),
        ("rivers", "port-harcourt", pres_cand_tuples[2][0], 148, 92),
        ("kano", "kano-municipal", pres_cand_tuples[3][0], 215, 160),
    ]
    for st_slug, lga_slug, cand_id, val_a, val_b in conflict_specs:
        target = conflict_pu_candidates.get((st_slug, lga_slug))
        if not target:
            continue
        w_slug, pu_code = target
        ckey = f"{pres_2027_id}:pu:{st_slug}:{lga_slug}:{w_slug}:{pu_code}:{cand_id}"
        conflict_datapoints.append(
            DataPoint(
                race_id=pres_2027_id,
                level="pu",
                state_slug=st_slug,
                lga_slug=lga_slug,
                ward_slug=w_slug,
                pu_code=pu_code,
                candidate_id=cand_id,
                votes=val_a,
                source_id="partner-json-feed",
                source_kind="partner",
                source_name="Civic Partner JSON Feed (Demo)",
                source_url="https://example-partner.org/api/v1/results.json",
                fetched_at=now - timedelta(minutes=3),
                confidence=0.88,
                status="conflict",
                conflict_key=ckey,
                notes="Demo conflict between partner feed and media liveblog",
            )
        )
        conflict_datapoints.append(
            DataPoint(
                race_id=pres_2027_id,
                level="pu",
                state_slug=st_slug,
                lga_slug=lga_slug,
                ward_slug=w_slug,
                pu_code=pu_code,
                candidate_id=cand_id,
                votes=val_b,
                source_id="media-liveblog",
                source_kind="media",
                source_name="Nigerian Media Liveblog (Demo)",
                source_url="https://example-media.ng/elections/2027/live",
                fetched_at=now - timedelta(minutes=2),
                confidence=0.76,
                status="conflict",
                conflict_key=ckey,
                notes="Demo conflict between partner feed and media liveblog",
            )
        )

    total_datapoints += len(conflict_datapoints)
    session.add_all(conflict_datapoints)
    session.add(
        AuditLog(
            action="seed",
            actor="seed-cli",
            actor_role="system",
            details=(
                f"Seeded {len(states)} states, {len(lgas)} LGAs, {total_wards_count} wards, "
                f"{total_pus_count} polling units, {total_result_rows} result rows"
            ),
            created_at=now,
        )
    )
    session.commit()

    # Create a development convenience admin user ONLY when APP_ENV=development; never printed.
    settings = get_settings()
    if settings.is_development:
        existing_admin = session.exec(
            select(AdminUser).where(AdminUser.username == settings.DEV_ADMIN_USERNAME)
        ).first()
        if existing_admin is None:
            create_admin_user(
                session,
                username=settings.DEV_ADMIN_USERNAME,
                password=settings.DEV_ADMIN_PASSWORD,
                role="admin",
                update_if_exists=False,
            )

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "states": len(states),
        "lgas": len(lgas),
        "wards": total_wards_count,
        "polling_units": total_pus_count,
        "result_rows": total_result_rows,
        "datapoints": total_datapoints,
        "registered_voters": sum(state_reg_totals.values()),
        "elapsed_seconds": elapsed,
    }


def main() -> None:
    brand = get_brand()
    parser = argparse.ArgumentParser(description=f"Seed {brand.product_name} demo database")
    parser.add_argument("--no-reset", action="store_true", help="Skip if already seeded")
    args = parser.parse_args()

    init_db()
    engine = get_engine()
    with Session(engine) as session:
        stats = seed_database(session, reset=not args.no_reset)
        print("Demo seed complete:", json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
