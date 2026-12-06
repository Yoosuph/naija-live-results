from __future__ import annotations

import argparse
import gc
import json
import os
import random
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import delete, insert
from sqlmodel import Session, select

from app.auth import create_admin_user
from app.brand import get_brand
from app.config import APP_DATA_DIR, BACKEND_DIR, get_settings
from app.db import get_engine, init_db
from app.delimitation import build_constituency_specs
from app.models import (
    LGA,
    AdminUser,
    AppMeta,
    AuditLog,
    Candidate,
    Constituency,
    ConstituencyMember,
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
    "borno": (2513, 0.62, (0.56, 0.34, 0.03, 0.05, 0.02)),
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

# 8 off-cycle governorship states with staggered cycles & prior baseline years (all DEMO)
OFF_CYCLE_GOV_SPECS: dict[str, dict[str, Any]] = {
    "edo": {
        "slug": "2024-edo",
        "name": "2024 Edo Governorship (Demo)",
        "date": "2024-09-21",
        "cycle": 2024,
        "status": "completed",
        "rep_frac": 1.0,
        "prior_slug": "2020-edo",
        "prior_name": "2020 Edo Governorship Baseline (Demo)",
        "prior_date": "2020-09-19",
        "prior_cycle": 2020,
        "parties": ("APC", "PDP", "LP", "NNPP"),
        "shares": (0.51, 0.43, 0.05, 0.01),
        "prior_shares": (0.41, 0.54, 0.03, 0.02),
    },
    "ondo": {
        "slug": "2024-ondo",
        "name": "2024 Ondo Governorship (Demo)",
        "date": "2024-11-16",
        "cycle": 2024,
        "status": "completed",
        "rep_frac": 1.0,
        "prior_slug": "2020-ondo",
        "prior_name": "2020 Ondo Governorship Baseline (Demo)",
        "prior_date": "2020-10-10",
        "prior_cycle": 2020,
        "parties": ("APC", "PDP", "LP", "SDP"),
        "shares": (0.64, 0.29, 0.05, 0.02),
        "prior_shares": (0.51, 0.34, 0.12, 0.03),
    },
    "anambra": {
        "slug": "2025-anambra",
        "name": "2025 Anambra Governorship (Demo)",
        "date": "2025-11-08",
        "cycle": 2025,
        "status": "completed",
        "rep_frac": 1.0,
        "prior_slug": "2021-anambra",
        "prior_name": "2021 Anambra Governorship Baseline (Demo)",
        "prior_date": "2021-11-06",
        "prior_cycle": 2021,
        "parties": ("APGA", "APC", "PDP", "LP"),
        "shares": (0.53, 0.20, 0.14, 0.13),
        "prior_shares": (0.47, 0.18, 0.22, 0.13),
    },
    "ekiti": {
        "slug": "2026-ekiti",
        "name": "2026 Ekiti Governorship (Demo)",
        "date": "2026-06-20",
        "cycle": 2026,
        "status": "completed",
        "rep_frac": 1.0,
        "prior_slug": "2022-ekiti",
        "prior_name": "2022 Ekiti Governorship Baseline (Demo)",
        "prior_date": "2022-06-18",
        "prior_cycle": 2022,
        "parties": ("APC", "SDP", "PDP", "LP"),
        "shares": (0.56, 0.23, 0.17, 0.04),
        "prior_shares": (0.53, 0.24, 0.19, 0.04),
    },
    "osun": {
        "slug": "2026-osun",
        "name": "2026 Osun Governorship (Demo)",
        "date": "2026-07-18",
        "cycle": 2026,
        "status": "completed",
        "rep_frac": 1.0,
        "prior_slug": "2022-osun",
        "prior_name": "2022 Osun Governorship Baseline (Demo)",
        "prior_date": "2022-07-16",
        "prior_cycle": 2022,
        "parties": ("PDP", "APC", "LP", "ADC"),
        "shares": (0.51, 0.45, 0.03, 0.01),
        "prior_shares": (0.50, 0.47, 0.02, 0.01),
    },
    "bayelsa": {
        "slug": "2027-bayelsa",
        "name": "2027 Bayelsa Governorship (Demo)",
        "date": "2027-11-13",
        "cycle": 2027,
        "status": "live",
        "rep_frac": 0.72,
        "prior_slug": "2023-bayelsa",
        "prior_name": "2023 Bayelsa Governorship Baseline (Demo)",
        "prior_date": "2023-11-11",
        "prior_cycle": 2023,
        "parties": ("PDP", "APC", "LP", "ADC"),
        "shares": (0.54, 0.34, 0.10, 0.02),
        "prior_shares": (0.59, 0.35, 0.04, 0.02),
    },
    "imo": {
        "slug": "2027-imo",
        "name": "2027 Imo Governorship (Demo)",
        "date": "2027-11-13",
        "cycle": 2027,
        "status": "live",
        "rep_frac": 0.65,
        "prior_slug": "2023-imo",
        "prior_name": "2023 Imo Governorship Baseline (Demo)",
        "prior_date": "2023-11-11",
        "prior_cycle": 2023,
        "parties": ("APC", "PDP", "LP", "APGA"),
        "shares": (0.46, 0.24, 0.25, 0.05),
        "prior_shares": (0.52, 0.22, 0.21, 0.05),
    },
    "kogi": {
        "slug": "2027-kogi",
        "name": "2027 Kogi Governorship (Demo)",
        "date": "2027-11-13",
        "cycle": 2027,
        "status": "live",
        "rep_frac": 0.80,
        "prior_slug": "2023-kogi",
        "prior_name": "2023 Kogi Governorship Baseline (Demo)",
        "prior_date": "2023-11-11",
        "prior_cycle": 2023,
        "parties": ("APC", "SDP", "PDP", "ADC"),
        "shares": (0.49, 0.33, 0.14, 0.04),
        "prior_shares": (0.55, 0.31, 0.11, 0.03),
    },
}

FEATURED_GOV_PU_STATES = frozenset({"lagos", "kano", "rivers", "edo"})


def _normalise_shares(weights: list[float]) -> list[float]:
    total = sum(weights)
    if total <= 0:
        return [1.0 / len(weights)] * len(weights)
    return [w / total for w in weights]


SEED_VERSION = "2026-12-06.fill-v1.federal-delim"


def get_seed_version(session: Session) -> str | None:
    row = session.get(AppMeta, "seed_version")
    return row.value if row else None


def set_seed_version(session: Session, version: str) -> None:
    row = session.get(AppMeta, "seed_version")
    if row is None:
        session.add(AppMeta(key="seed_version", value=version))
    else:
        row.value = version
        row.updated_at = datetime.now(UTC)
        session.add(row)
    session.commit()


def demo_fill(raw_frac: float) -> float:
    """Map a state's original demo reporting fraction to a well filled demo level.

    The demo should look like a count that is well under way: no state at 0%, most
    mostly in. The original fraction still decides which states get demo "verified"
    status, so provenance labels are unchanged.
    """
    if raw_frac <= 0.0:
        return 0.38
    return min(0.97, 0.60 + 0.38 * raw_frac)


def _plan_lga_rep_fractions(
    rng: random.Random,
    state_rep_frac: float,
    total_lgas: int,
) -> list[float]:
    """Plan per-LGA reporting fractions scattered across the state."""
    if state_rep_frac <= 0.0:
        return [0.0] * total_lgas
    if state_rep_frac >= 0.999:
        return [1.0] * total_lgas

    fractions: list[float] = []
    if state_rep_frac < 0.20:
        no_res_count = max(1, total_lgas // 2)
        for idx in range(total_lgas):
            if idx < no_res_count:
                fractions.append(0.0)
            else:
                fractions.append(rng.uniform(0.08, 0.26))
    elif state_rep_frac >= 0.85:
        no_res_count = 1 if total_lgas >= 30 else 0
        early_count = max(1, total_lgas // 25) if total_lgas >= 20 else 0
        for idx in range(total_lgas):
            if idx < no_res_count:
                fractions.append(0.0)
            elif idx < no_res_count + early_count:
                fractions.append(rng.uniform(0.05, 0.12))
            else:
                fractions.append(rng.uniform(0.96, 1.00))
    else:
        no_res_count = int(round(total_lgas * 0.05)) if total_lgas >= 10 else 0
        early_count = max(1, int(round(total_lgas * 0.07))) if total_lgas >= 6 else 0
        for idx in range(total_lgas):
            if idx < no_res_count:
                fractions.append(0.0)
            elif idx < no_res_count + early_count:
                fractions.append(rng.uniform(0.05, 0.13))
            else:
                fractions.append(min(1.0, max(0.45, state_rep_frac * rng.uniform(0.85, 1.30))))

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
        top_i, second_i = ranked_idx[0], ranked_idx[1]
        varied[second_i] *= rng.uniform(1.65, 2.75)
        varied[top_i] *= rng.uniform(0.55, 0.82)
    elif len(ranked_idx) >= 3 and swing_roll < 0.42:
        top_i, third_i = ranked_idx[0], ranked_idx[2]
        varied[third_i] = max(
            varied[third_i] * rng.uniform(2.5, 4.5),
            varied[top_i] * rng.uniform(0.75, 1.25),
        )
        varied[top_i] *= rng.uniform(0.70, 0.92)
    elif swing_roll > 0.78:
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
    elif lga_rep_frac >= 0.999:
        ward_rep_frac = 1.0
    elif lga_rep_frac < 0.15:
        ward_rep_frac = 0.0 if rng.random() < 0.35 else rng.uniform(0.08, 0.25)
    elif lga_rep_frac >= 0.90:
        ward_rep_frac = min(1.0, max(0.70, lga_rep_frac * rng.uniform(0.88, 1.08)))
    else:
        ward_rep_frac = (
            0.0
            if rng.random() < 0.05
            else min(1.0, max(0.35, lga_rep_frac * rng.uniform(0.80, 1.30)))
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
        ConstituencyMember,
        Constituency,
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
    fields: list[str] = payload.get(
        "fields", ["code", "name", "ward_code", "lat", "lon", "tier", "src"]
    )
    code_idx = fields.index("code") if "code" in fields else 0
    name_idx = fields.index("name") if "name" in fields else 1
    ward_idx = fields.index("ward_code") if "ward_code" in fields else 2

    by_ward: dict[str, list[tuple[str, str]]] = {}
    for row in payload.get("rows", []):
        w_code = str(row[ward_idx])
        by_ward.setdefault(w_code, []).append((str(row[code_idx]), str(row[name_idx])))
    return by_ward


def _allocate_votes(valid_v: int, weights: list[float], cand_ids: list[str]) -> dict[str, int]:
    if valid_v <= 0 or not cand_ids:
        return {cid: 0 for cid in cand_ids}
    w_sum = sum(weights) or 1.0
    out: dict[str, int] = {}
    alloc = 0
    for idx, cid in enumerate(cand_ids):
        if idx == len(cand_ids) - 1:
            out[cid] = max(0, valid_v - alloc)
        else:
            val = int(round(valid_v * (weights[idx] / w_sum)))
            alloc += val
            out[cid] = val
    return out


def _historical_pres_shares(
    cycle: int,
    shares_2027: tuple[float, float, float, float, float],
    rng: random.Random,
) -> tuple[float, float, float, float]:
    """Derive distinct historical presidential shares (APC, PDP, LP, NNPP) per cycle."""
    apc, pdp, lp, nnpp, adc = shares_2027
    if cycle == 2023:
        # 2023 baseline: slight swing vs 2027 demo
        return tuple(_normalise_shares([apc * 0.96, pdp * 1.05, lp * 1.02, (nnpp + adc) * 0.98]))  # type: ignore[return-value]
    if cycle == 2019:
        # 2019 two-party dominated (APC vs PDP, LP/NNPP minor)
        w = [
            max(0.08, apc * rng.uniform(1.02, 1.18) + nnpp * 0.45),
            max(0.10, pdp * rng.uniform(1.05, 1.35) + lp * 0.85),
            max(0.01, lp * 0.05),
            max(0.01, (nnpp + adc) * 0.15),
        ]
        return tuple(_normalise_shares(w))  # type: ignore[return-value]
    # 2015 baseline: historic APC vs PDP contest
    w = [
        max(0.07, apc * rng.uniform(0.98, 1.15) + nnpp * 0.50),
        max(0.12, pdp * rng.uniform(1.10, 1.45) + lp * 0.90),
        0.01,
        0.01,
    ]
    return tuple(_normalise_shares(w))  # type: ignore[return-value]


def _governorship_party_lineup(state_slug: str) -> tuple[str, str, str, str]:
    if state_slug == "anambra":
        return ("APGA", "APC", "PDP", "LP")
    if state_slug in ("abia", "enugu", "imo"):
        return ("LP", "APC", "PDP", "APGA")
    if state_slug == "kano":
        return ("NNPP", "APC", "PDP", "LP")
    if state_slug in ("kogi", "ondo", "nasarawa", "ekiti"):
        return ("APC", "PDP", "SDP", "LP")
    return ("APC", "PDP", "LP", "NNPP")


def _historical_gov_shares(
    state_slug: str,
    cycle: int,
    parties: tuple[str, str, str, str],
    pres_shares: tuple[float, float, float, float, float],
    rng: random.Random,
) -> list[float]:
    p_map = {
        "APC": pres_shares[0],
        "PDP": pres_shares[1],
        "LP": pres_shares[2],
        "NNPP": pres_shares[3],
        "APGA": 0.44 if state_slug == "anambra" else 0.10,
        "SDP": 0.24 if state_slug in ("kogi", "ekiti") else 0.08,
        "ADC": pres_shares[4],
    }
    base = [max(0.03, p_map.get(p, 0.05)) for p in parties]
    # Add state-specific realism across 2015 / 2019 / 2023 / 2027
    if state_slug == "kano" and cycle in (2015, 2019):
        # APC won Kano gov in 2015/2019; NNPP rose in 2023/2027
        base = [
            0.12 if p == "NNPP" else (0.50 if p == "APC" else 0.34 if p == "PDP" else 0.04)
            for p in parties
        ]
    elif state_slug in ("abia", "enugu") and cycle in (2015, 2019):
        base = [0.58 if p == "PDP" else (0.24 if p == "APC" else 0.10) for p in parties]
    elif state_slug == "lagos":
        base = [0.54 if p == "APC" else (0.28 if p in ("PDP", "LP") else 0.04) for p in parties]
    elif state_slug == "rivers":
        base = [0.55 if p == "PDP" else (0.31 if p == "APC" else 0.08) for p in parties]
    elif state_slug == "oyo" and cycle >= 2019:
        base = [0.51 if p == "PDP" else (0.39 if p == "APC" else 0.05) for p in parties]
    else:
        shift = 1.0 + (2027 - cycle) * 0.02
        base = [
            b * rng.uniform(0.84, 1.18) * (shift if idx == 1 else 1.0) for idx, b in enumerate(base)
        ]
    return _normalise_shares(base)


def seed_database(
    session: Session,
    *,
    reset: bool = True,
    admin_units_path: Path | None = None,
    inec_wards_path: Path | None = None,
    pus_dir: Path | None = None,
    profile: str | None = None,
) -> dict[str, int]:
    """Seed 37 states, 774 LGAs, wards/PUs, constituencies, 2027 races, and baselines."""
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

    # 1. Administrative hierarchy: States -> LGAs -> Wards -> PollingUnits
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
    lga_reg_totals: dict[tuple[str, str], int] = {}
    lga_names_map: dict[tuple[str, str], str] = {}
    for lga_obj in lgas:
        lgas_by_state_slug[lga_obj.state_slug].append(lga_obj)
        lga_reg_totals[(lga_obj.state_slug, lga_obj.slug)] = lga_obj.registered_voters
        lga_names_map[(lga_obj.state_slug, lga_obj.slug)] = lga_obj.name

    type PuTuple = tuple[str, str, int]
    type WardTuple = tuple[str, str, list[PuTuple]]
    type LgaTuple = tuple[str, str, list[WardTuple]]
    state_unit_plan: dict[str, list[LgaTuple]] = {}
    state_units_totals: dict[str, int] = {s.slug: 0 for s in states}
    state_names_by_slug: dict[str, str] = {s.slug: s.name for s in states}
    lga_units_totals: dict[tuple[str, str], int] = {}
    ward_stats_map: dict[tuple[str, str, str], tuple[str, int, int]] = {}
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
                ward_stats_map[(st_slug, lga_obj.slug, str(ws["slug"]))] = (
                    str(ws["name"]),
                    w_reg,
                    pu_count,
                )
                w_entries.append(
                    {
                        "ward_obj": ward_obj,
                        "pu_count": pu_count,
                        "selected_dir_pus": selected_dir_pus,
                        "all_dir_pus": dir_pus,
                    }
                )
            lga_obj.units_expected = lga_units
            lga_obj.wards_count = len(ward_specs)
            lga_units_totals[(st_slug, lga_obj.slug)] = lga_units
            session.add(lga_obj)
            st_lga_ward_entries.append((lga_obj, w_entries))

        session.add_all(st_wards)
        session.flush()
        total_wards_count += len(st_wards)

        st_pu_dicts: list[dict[str, Any]] = []
        lga_plan_list: list[LgaTuple] = []

        for lga_obj, w_entries in st_lga_ward_entries:
            ward_plan_list: list[WardTuple] = []
            for entry in w_entries:
                w_obj: Ward = entry["ward_obj"]
                pu_count: int = entry["pu_count"]
                selected_dir_pus: list[tuple[str, str]] = entry["selected_dir_pus"]
                all_dir_pus: list[tuple[str, str]] = entry["all_dir_pus"]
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

                    pu_tuples.append((pu_code, pu_name, pu_reg))
                    if not all_dir_pus:
                        st_pu_dicts.append(
                            {
                                "ward_id": w_obj.id or 0,
                                "state_slug": st_slug,
                                "lga_slug": lga_obj.slug,
                                "ward_slug": w_obj.slug,
                                "code": pu_code,
                                "inec_code": pu_code,
                                "name": pu_name,
                                "registered_voters": pu_reg,
                            }
                        )

                if all_dir_pus:
                    dir_total = len(all_dir_pus)
                    dir_base_reg = max(120, w_obj.registered_voters // max(1, dir_total))
                    dir_rem = w_obj.registered_voters - (dir_base_reg * dir_total)
                    for di, (d_code, d_name) in enumerate(all_dir_pus):
                        d_reg = dir_base_reg + (dir_rem if di == dir_total - 1 else 0)
                        st_pu_dicts.append(
                            {
                                "ward_id": w_obj.id or 0,
                                "state_slug": st_slug,
                                "lga_slug": lga_obj.slug,
                                "ward_slug": w_obj.slug,
                                "code": d_code,
                                "inec_code": d_code,
                                "name": d_name,
                                "registered_voters": d_reg,
                            }
                        )

                if (st_slug, lga_obj.slug) not in conflict_pu_candidates and pu_tuples:
                    pick_idx = 1 if len(pu_tuples) > 1 and st_slug == "lagos" else 0
                    conflict_pu_candidates[(st_slug, lga_obj.slug)] = (
                        w_obj.slug,
                        pu_tuples[pick_idx][0],
                    )

                ward_plan_list.append((w_obj.slug, w_obj.name, pu_tuples))
                state_units_totals[st_slug] += pu_count

            lga_plan_list.append((lga_obj.slug, lga_obj.name, ward_plan_list))

        for start in range(0, len(st_pu_dicts), 2000):
            session.execute(insert(PollingUnit), st_pu_dicts[start : start + 2000])
        total_pus_count += len(st_pu_dicts)
        st_obj.units_expected = state_units_totals[st_slug]
        session.add(st_obj)
        session.commit()

        state_unit_plan[st_slug] = lga_plan_list
        st_wards.clear()
        st_pu_dicts.clear()

    state_reg_totals: dict[str, int] = {
        s.slug: s.registered_voters for s in session.exec(select(State)).all()
    }
    gc.collect()

    # 2. Constituencies & Members (109 Senate, 360 House, 991 Assembly, 6 FCT Area Councils)
    const_specs = build_constituency_specs(admin_units, inec_wards)
    const_objs: list[Constituency] = []
    for spec in const_specs:
        reg_sum = 0
        units_sum = 0
        for l_slug, w_slug in spec.members:
            if w_slug is None:
                reg_sum += lga_reg_totals.get((spec.state_slug, l_slug), 0)
                units_sum += lga_units_totals.get((spec.state_slug, l_slug), 0)
            else:
                _, w_reg, w_units = ward_stats_map.get(
                    (spec.state_slug, l_slug, w_slug), ("", 0, 0)
                )
                reg_sum += w_reg
                units_sum += w_units
        const_objs.append(
            Constituency(
                slug=spec.slug,
                office=spec.office,
                state_slug=spec.state_slug,
                name=spec.name,
                code=spec.code,
                is_demo_mapping=spec.is_demo_mapping,
                mapping_note=spec.mapping_note,
                registered_voters=reg_sum,
                units_expected=units_sum,
            )
        )
    session.add_all(const_objs)
    session.flush()

    const_members: list[ConstituencyMember] = []
    for c_obj, spec in zip(const_objs, const_specs, strict=True):
        c_id = c_obj.id or 0
        for l_slug, w_slug in spec.members:
            const_members.append(
                ConstituencyMember(
                    constituency_id=c_id,
                    office=spec.office,
                    state_slug=spec.state_slug,
                    lga_slug=l_slug,
                    ward_slug=w_slug,
                )
            )
    session.add_all(const_members)
    session.commit()

    # 3. Elections (2027 General + 8 Off-Cycle Govs + 2015/2019/2023 & Off-Cycle Prior Baselines)
    election_2027 = Election(
        slug="2027",
        name="2027 General Election (Demo)",
        date="2027-02-20",
        type="general",
        cycle=2027,
        status="live",
        is_demo=True,
        is_off_cycle=False,
        prior_election_slug="2023",
    )
    election_2023 = Election(
        slug="2023",
        name="2023 General Election Baseline (Demo)",
        date="2023-02-25",
        type="general",
        cycle=2023,
        status="completed",
        is_demo=True,
        is_off_cycle=False,
        prior_election_slug="2019",
    )
    election_2019 = Election(
        slug="2019",
        name="2019 General Election Baseline (Demo)",
        date="2019-02-23",
        type="general",
        cycle=2019,
        status="completed",
        is_demo=True,
        is_off_cycle=False,
        prior_election_slug="2015",
    )
    election_2015 = Election(
        slug="2015",
        name="2015 General Election Baseline (Demo)",
        date="2015-03-28",
        type="general",
        cycle=2015,
        status="completed",
        is_demo=True,
        is_off_cycle=False,
        prior_election_slug=None,
    )

    off_cycle_elections: dict[str, Election] = {}
    off_cycle_prior_elections: dict[str, Election] = {}
    for st_slug, cfg in OFF_CYCLE_GOV_SPECS.items():
        prior_el = Election(
            slug=cfg["prior_slug"],
            name=cfg["prior_name"],
            date=cfg["prior_date"],
            type="governorship",
            cycle=cfg["prior_cycle"],
            status="completed",
            is_demo=True,
            is_off_cycle=True,
            state_slug=st_slug,
            prior_election_slug=None,
        )
        cur_el = Election(
            slug=cfg["slug"],
            name=cfg["name"],
            date=cfg["date"],
            type="governorship",
            cycle=cfg["cycle"],
            status=cfg["status"],
            is_demo=True,
            is_off_cycle=True,
            state_slug=st_slug,
            prior_election_slug=cfg["prior_slug"],
        )
        off_cycle_prior_elections[st_slug] = prior_el
        off_cycle_elections[st_slug] = cur_el

    session.add_all(
        [
            election_2027,
            election_2023,
            election_2019,
            election_2015,
            *off_cycle_prior_elections.values(),
            *off_cycle_elections.values(),
        ]
    )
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

    pres_baselines: dict[int, tuple[Election, Race]] = {}
    for cyc, el_obj in ((2023, election_2023), (2019, election_2019), (2015, election_2015)):
        r_obj = Race(
            election_id=el_obj.id or 0,
            slug="presidential",
            office="presidential",
            name=f"{cyc} Presidential Baseline (Demo)",
            scope="national",
            status="declared",
            declared_by_inec=True,
            units_expected=total_expected_units,
            units_reported=total_expected_units,
            last_updated=now,
        )
        pres_baselines[cyc] = (el_obj, r_obj)

    # 36 Governorship races (28 in 2027 General + 8 Off-Cycle) + Historical Gov baselines
    gov_races: dict[str, Race] = {}
    for st_slug, st_name in state_names_by_slug.items():
        if st_slug == "fct":
            continue
        is_off = st_slug in OFF_CYCLE_GOV_SPECS
        el_obj = off_cycle_elections[st_slug] if is_off else election_2027
        is_completed = el_obj.status == "completed"
        r_name = (
            f"{el_obj.cycle} {st_name} Governorship (Demo)"
            if is_off
            else f"{st_name} Governorship (Demo)"
        )
        gov_races[st_slug] = Race(
            election_id=el_obj.id or 0,
            slug=f"{st_slug}-governorship",
            office="governorship",
            name=r_name,
            scope="state",
            state_slug=st_slug,
            status="declared" if is_completed else "live",
            declared_by_inec=is_completed,
            units_expected=state_units_totals[st_slug],
            units_reported=state_units_totals[st_slug] if is_completed else 0,
            last_updated=now,
        )

    gov_baseline_races: dict[tuple[str, int], Race] = {}
    for st_slug, st_name in state_names_by_slug.items():
        if st_slug == "fct":
            continue
        if st_slug in OFF_CYCLE_GOV_SPECS:
            el_prior = off_cycle_prior_elections[st_slug]
            gov_baseline_races[(st_slug, el_prior.cycle)] = Race(
                election_id=el_prior.id or 0,
                slug=f"{st_slug}-governorship",
                office="governorship",
                name=f"{el_prior.cycle} {st_name} Governorship Baseline (Demo)",
                scope="state",
                state_slug=st_slug,
                status="declared",
                declared_by_inec=True,
                units_expected=state_units_totals[st_slug],
                units_reported=state_units_totals[st_slug],
                last_updated=now,
            )
        else:
            for cyc, el_obj in (
                (2023, election_2023),
                (2019, election_2019),
                (2015, election_2015),
            ):
                gov_baseline_races[(st_slug, cyc)] = Race(
                    election_id=el_obj.id or 0,
                    slug=f"{st_slug}-governorship",
                    office="governorship",
                    name=f"{cyc} {st_name} Governorship Baseline (Demo)",
                    scope="state",
                    state_slug=st_slug,
                    status="declared",
                    declared_by_inec=True,
                    units_expected=state_units_totals[st_slug],
                    units_reported=state_units_totals[st_slug],
                    last_updated=now,
                )

    session.add_all(
        [
            pres_2027,
            *[r for _, r in pres_baselines.values()],
            *gov_races.values(),
            *gov_baseline_races.values(),
        ]
    )
    session.flush()

    # 4. Seed baseline presidential & governorship state results first for prior %
    pres_baseline_cands: dict[int, list[Candidate]] = {}
    for cyc, (_, r_obj) in pres_baselines.items():
        cands = [
            Candidate(
                race_id=r_obj.id or 0,
                name=f"Demo {cyc} Candidate A (APC)",
                party="APC",
                initials="AA",
                sort_order=1,
            ),
            Candidate(
                race_id=r_obj.id or 0,
                name=f"Demo {cyc} Candidate B (PDP)",
                party="PDP",
                initials="BB",
                sort_order=2,
            ),
            Candidate(
                race_id=r_obj.id or 0,
                name=f"Demo {cyc} Candidate C (LP)",
                party="LP",
                initials="CC",
                sort_order=3,
            ),
            Candidate(
                race_id=r_obj.id or 0,
                name=f"Demo {cyc} Candidate D (NNPP)",
                party="NNPP",
                initials="DD",
                sort_order=4,
            ),
        ]
        pres_baseline_cands[cyc] = cands

    gov_baseline_cands: dict[tuple[str, int], list[Candidate]] = {}
    for (st_slug, cyc), r_obj in gov_baseline_races.items():
        st_name = state_names_by_slug[st_slug]
        lineup = (
            OFF_CYCLE_GOV_SPECS[st_slug]["parties"]
            if st_slug in OFF_CYCLE_GOV_SPECS
            else _governorship_party_lineup(st_slug)
        )
        cands = [
            Candidate(
                race_id=r_obj.id or 0,
                name=f"Demo {cyc} {st_name} Candidate {idx + 1} ({party})",
                party=party,
                initials=f"B{idx + 1}",
                sort_order=idx + 1,
            )
            for idx, party in enumerate(lineup)
        ]
        gov_baseline_cands[(st_slug, cyc)] = cands

    session.add_all(
        [
            *[c for cl in pres_baseline_cands.values() for c in cl],
            *[c for cl in gov_baseline_cands.values() for c in cl],
        ]
    )
    session.flush()

    total_result_rows = 0
    total_datapoints = 0

    # Generate historical presidential rows (2015 -> 2019 -> 2023) so each gets correct prior swing
    pres_nat_totals_by_cycle: dict[int, dict[str, tuple[int, float]]] = {}
    pres_baseline_rows: list[ResultRow] = []

    for cyc in (2015, 2019, 2023):
        _, r_obj = pres_baselines[cyc]
        cands = pres_baseline_cands[cyc]
        cand_ids = [str(c.id) for c in cands]
        state_uvs: list[UnitVotes] = []

        turnout_by_cycle = {2015: 0.38, 2019: 0.33, 2023: 0.27}[cyc]
        for st_slug, st_name in state_names_by_slug.items():
            _, _, shares_2027 = STATE_POP_WEIGHTS.get(
                st_slug, (2000, 1.0, (0.35, 0.30, 0.25, 0.07, 0.03))
            )
            st_reg = state_reg_totals[st_slug]
            st_units_exp = state_units_totals[st_slug]
            valid_v = int(round(st_reg * turnout_by_cycle))
            rejected_v = int(round(valid_v * 0.03))
            h_shares = _historical_pres_shares(cyc, shares_2027, rng)
            v_map = _allocate_votes(valid_v, list(h_shares), cand_ids)
            uv = UnitVotes(
                unit_key=st_slug,
                unit_name=st_name,
                registered_voters=st_reg,
                accredited_voters=sum(v_map.values()) + rejected_v,
                valid_votes=sum(v_map.values()),
                rejected_votes=rejected_v,
                units_reported=st_units_exp,
                units_expected=st_units_exp,
                votes=v_map,
            )
            state_uvs.append(uv)
            pres_baseline_rows.append(
                ResultRow(
                    race_id=r_obj.id or 0,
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
                    source_name=f"INEC {cyc} Baseline (Demo)",
                    source_url="https://www.inecelectionresults.ng",
                    confidence=1.0,
                    updated_at=now,
                )
            )
        nat_uv = aggregate_units(state_uvs, unit_key="national", unit_name="Nigeria")
        pres_baseline_rows.append(
            ResultRow(
                race_id=r_obj.id or 0,
                level="national",
                unit_name="Nigeria",
                registered_voters=nat_uv.registered_voters,
                accredited_voters=nat_uv.accredited_voters,
                valid_votes=nat_uv.valid_votes,
                rejected_votes=nat_uv.rejected_votes,
                units_reported=nat_uv.units_reported,
                units_expected=nat_uv.units_expected,
                votes_json=nat_uv.votes,
                status="verified",
                source_id="inec-irev",
                source_name=f"INEC {cyc} Baseline (Demo)",
                source_url="https://www.inecelectionresults.ng",
                confidence=1.0,
                updated_at=now,
            )
        )
        nat_valid = max(1, nat_uv.valid_votes)
        cyc_party_stats: dict[str, tuple[int, float]] = {}
        for c in cands:
            v = nat_uv.votes.get(str(c.id), 0)
            cyc_party_stats[c.party] = (v, round((v / nat_valid) * 100.0, 2))
        pres_nat_totals_by_cycle[cyc] = cyc_party_stats

        # Populate previous_votes / previous_pct on 2019 (vs 2015) and 2023 (vs 2019)
        if cyc in (2019, 2023):
            prior_cyc = 2015 if cyc == 2019 else 2019
            prior_stats = pres_nat_totals_by_cycle.get(prior_cyc, {})
            for c in cands:
                pv, pp = prior_stats.get(c.party, (0, 0.0))
                c.previous_votes = pv
                c.previous_pct = pp
                session.add(c)

    total_result_rows += len(pres_baseline_rows)
    session.add_all(pres_baseline_rows)
    pres_baseline_rows.clear()

    # Generate historical governorship baseline rows
    gov_baseline_party_stats: dict[tuple[str, int], dict[str, tuple[int, float]]] = {}
    gov_baseline_rows: list[ResultRow] = []

    for (st_slug, cyc), r_obj in sorted(
        gov_baseline_races.items(), key=lambda kv: (kv[0][0], kv[0][1])
    ):
        st_name = state_names_by_slug[st_slug]
        cands = gov_baseline_cands[(st_slug, cyc)]
        cand_ids = [str(c.id) for c in cands]
        lineup = tuple(c.party for c in cands)
        _, _, pres_shares = STATE_POP_WEIGHTS.get(
            st_slug, (2000, 1.0, (0.35, 0.30, 0.25, 0.07, 0.03))
        )
        st_reg = state_reg_totals[st_slug]
        st_units_exp = state_units_totals[st_slug]
        valid_v = int(round(st_reg * 0.28))
        rejected_v = int(round(valid_v * 0.025))
        if st_slug in OFF_CYCLE_GOV_SPECS and cyc == OFF_CYCLE_GOV_SPECS[st_slug]["prior_cycle"]:
            g_shares = list(OFF_CYCLE_GOV_SPECS[st_slug]["prior_shares"])
        else:
            g_shares = _historical_gov_shares(st_slug, cyc, lineup, pres_shares, rng)
        v_map = _allocate_votes(valid_v, g_shares, cand_ids)
        val_sum = max(1, sum(v_map.values()))

        for lvl, u_slug in (("state", st_slug), ("national", None)):
            gov_baseline_rows.append(
                ResultRow(
                    race_id=r_obj.id or 0,
                    level=lvl,
                    state_slug=u_slug,
                    unit_name=st_name,
                    registered_voters=st_reg,
                    accredited_voters=val_sum + rejected_v,
                    valid_votes=val_sum,
                    rejected_votes=rejected_v,
                    units_reported=st_units_exp,
                    units_expected=st_units_exp,
                    votes_json=v_map,
                    status="verified",
                    source_id="inec-irev",
                    source_name=f"INEC {cyc} Baseline (Demo)",
                    source_url="https://www.inecelectionresults.ng",
                    confidence=1.0,
                    updated_at=now,
                )
            )
        gov_baseline_party_stats[(st_slug, cyc)] = {
            c.party: (v_map[str(c.id)], round((v_map[str(c.id)] / val_sum) * 100.0, 2))
            for c in cands
        }

        prior_cyc = 2015 if cyc == 2019 else (2019 if cyc == 2023 else None)
        if prior_cyc and (st_slug, prior_cyc) in gov_baseline_party_stats:
            p_stats = gov_baseline_party_stats[(st_slug, prior_cyc)]
            for c in cands:
                pv, pp = p_stats.get(c.party, (0, 0.0))
                c.previous_votes = pv
                c.previous_pct = pp
                session.add(c)

    total_result_rows += len(gov_baseline_rows)
    session.add_all(gov_baseline_rows)
    gov_baseline_rows.clear()
    session.commit()

    # 5. 2027 Presidential & 36 Governorship Candidates (with accurate prior election baselines)
    stats_2023 = pres_nat_totals_by_cycle.get(2023, {})
    pres_candidates = [
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate A (APC)",
            party="APC",
            initials="DA",
            previous_votes=stats_2023.get("APC", (8_794_726, 36.61))[0],
            previous_pct=stats_2023.get("APC", (8_794_726, 36.61))[1],
            sort_order=1,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate B (PDP)",
            party="PDP",
            initials="DB",
            previous_votes=stats_2023.get("PDP", (6_984_520, 29.07))[0],
            previous_pct=stats_2023.get("PDP", (6_984_520, 29.07))[1],
            sort_order=2,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate C (LP)",
            party="LP",
            initials="DC",
            previous_votes=stats_2023.get("LP", (6_101_533, 25.40))[0],
            previous_pct=stats_2023.get("LP", (6_101_533, 25.40))[1],
            sort_order=3,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate D (NNPP)",
            party="NNPP",
            initials="DD",
            previous_votes=stats_2023.get("NNPP", (1_496_687, 6.23))[0],
            previous_pct=stats_2023.get("NNPP", (1_496_687, 6.23))[1],
            sort_order=4,
        ),
        Candidate(
            race_id=pres_2027.id or 0,
            name="Demo Candidate E (ADC)",
            party="ADC",
            initials="DE",
            previous_votes=0,
            previous_pct=0.0,
            sort_order=5,
        ),
    ]

    gov_candidates_map: dict[str, list[Candidate]] = {}
    for st_slug, g_race in gov_races.items():
        st_name = state_names_by_slug[st_slug]
        lineup = (
            OFF_CYCLE_GOV_SPECS[st_slug]["parties"]
            if st_slug in OFF_CYCLE_GOV_SPECS
            else _governorship_party_lineup(st_slug)
        )
        prior_cyc = (
            OFF_CYCLE_GOV_SPECS[st_slug]["prior_cycle"] if st_slug in OFF_CYCLE_GOV_SPECS else 2023
        )
        prior_stats = gov_baseline_party_stats.get((st_slug, prior_cyc), {})
        cands = []
        for idx, party in enumerate(lineup):
            pv, pp = prior_stats.get(party, (0, 0.0))
            cands.append(
                Candidate(
                    race_id=g_race.id or 0,
                    name=f"Demo {st_name} Candidate {idx + 1} ({party})",
                    party=party,
                    initials=f"G{idx + 1}",
                    previous_votes=pv,
                    previous_pct=pp,
                    sort_order=idx + 1,
                )
            )
        gov_candidates_map[st_slug] = cands

    session.add_all([*pres_candidates, *[c for cl in gov_candidates_map.values() for c in cl]])
    session.flush()

    pres_cand_ids = [str(c.id) for c in pres_candidates]
    pres_2027_id = pres_2027.id or 0
    pres_cand_tuples = [(c.id or 0, str(c.id)) for c in pres_candidates]

    # 6. Seed 2027 Presidential PU -> Ward -> LGA -> State -> National
    state_unit_votes_list: list[UnitVotes] = []
    total_pres_reported = 0
    lga_rep_frac_cache: dict[tuple[str, str], float] = {}

    for st_slug, lga_plan_list in state_unit_plan.items():
        st_name = state_names_by_slug[st_slug]
        _, rep_frac, party_shares = STATE_POP_WEIGHTS.get(
            st_slug,
            (2000, 0.5, (0.35, 0.30, 0.25, 0.07, 0.03)),
        )
        # Provenance follows the original fraction; progress follows the demo fill level.
        is_verified_state = rep_frac >= 0.85
        state_status = "verified" if is_verified_state else "unofficial"
        fill_frac = demo_fill(rep_frac)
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
        lga_rep_fractions = _plan_lga_rep_fractions(rng, fill_frac, len(lga_plan_list))
        lga_unit_votes: list[UnitVotes] = []

        for lga_idx, (lga_slug, lga_name, ward_plan_list) in enumerate(lga_plan_list):
            lga_rep_frac = lga_rep_fractions[lga_idx]
            lga_rep_frac_cache[(st_slug, lga_slug)] = lga_rep_frac
            lga_shares = _generate_lga_shares(rng, party_shares)
            ward_unit_votes: list[UnitVotes] = []

            for w_idx, (w_slug, w_name, pu_tuples) in enumerate(ward_plan_list):
                ward_rep_frac, ward_shares = _generate_ward_profile(rng, lga_shares, lga_rep_frac)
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
                        votes_dict = _allocate_votes(valid_v, jittered, pres_cand_ids)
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
    session.add(
        ResultRow(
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
    )
    total_result_rows += 1
    pres_race_obj = session.get(Race, pres_2027_id)
    if pres_race_obj is not None:
        pres_race_obj.units_reported = total_pres_reported
        session.add(pres_race_obj)
    session.commit()

    # 7. Seed ALL 36 Governorship races (PU/Ward/LGA/State for featured states, LGA/State for rest)
    for st_slug, g_race in gov_races.items():
        st_name = state_names_by_slug[st_slug]
        g_race_id = g_race.id or 0
        c_list = gov_candidates_map[st_slug]
        c_ids = [str(c.id) for c in c_list]
        lineup = tuple(c.party for c in c_list)

        if st_slug in OFF_CYCLE_GOV_SPECS:
            rep_frac = float(OFF_CYCLE_GOV_SPECS[st_slug]["rep_frac"])
            base_shares = list(OFF_CYCLE_GOV_SPECS[st_slug]["shares"])
            is_completed = OFF_CYCLE_GOV_SPECS[st_slug]["status"] == "completed"
        else:
            _, rep_frac, pres_shares = STATE_POP_WEIGHTS.get(
                st_slug, (2000, 0.65, (0.35, 0.30, 0.25, 0.07, 0.03))
            )
            base_shares = _historical_gov_shares(st_slug, 2027, lineup, pres_shares, rng)
            is_completed = False

        row_status = "verified" if (is_completed or rep_frac >= 0.88) else "unofficial"
        progress_frac = rep_frac if is_completed else demo_fill(rep_frac)
        src_id = "inec-irev" if row_status == "verified" else "media-liveblog"
        src_name = (
            "INEC IReV Portal (Demo)"
            if row_status == "verified"
            else "Nigerian Media Liveblog (Demo)"
        )
        src_url = (
            "https://www.inecelectionresults.ng"
            if row_status == "verified"
            else "https://example-media.ng/elections/2027/live"
        )

        lga_plan_list = state_unit_plan[st_slug]
        sub_lga_reps = _plan_lga_rep_fractions(rng, progress_frac, len(lga_plan_list))
        lga_uvs: list[UnitVotes] = []
        sub_rows: list[ResultRow] = []
        deep_pu = st_slug in FEATURED_GOV_PU_STATES

        for lga_idx, (lga_slug, lga_name, ward_plan_list) in enumerate(lga_plan_list):
            lga_rep = sub_lga_reps[lga_idx]
            lga_sh = _generate_lga_shares(rng, base_shares)

            if deep_pu:
                w_uvs: list[UnitVotes] = []
                for w_slug, w_name, pu_tuples in ward_plan_list:
                    ward_rep, ward_sh = _generate_ward_profile(rng, lga_sh, lga_rep)
                    p_uvs: list[UnitVotes] = []
                    for pu_code, pu_name, pu_reg in pu_tuples:
                        reported = 1 if (ward_rep > 0 and rng.random() <= ward_rep) else 0
                        v_map = {cid: 0 for cid in c_ids}
                        valid_v = rej_v = acc_v = 0
                        if reported:
                            total_c = max(18, int(round(pu_reg * rng.uniform(0.25, 0.38))))
                            rej_v = max(1, int(round(total_c * 0.025)))
                            valid_v = total_c - rej_v
                            acc_v = total_c + 4
                            wts = [max(0.01, sh * rng.uniform(0.80, 1.20)) for sh in ward_sh]
                            v_map = _allocate_votes(valid_v, wts, c_ids)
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
                                race_id=g_race_id,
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
                                status=row_status if reported else "no_results",
                                source_id=src_id if reported else None,
                                source_name=src_name if reported else None,
                                source_url=src_url if reported else None,
                                confidence=0.98 if row_status == "verified" else 0.84,
                                updated_at=now,
                            )
                        )
                    w_agg = aggregate_units(p_uvs, unit_key=w_slug, unit_name=w_name)
                    w_uvs.append(w_agg)
                    sub_rows.append(
                        ResultRow(
                            race_id=g_race_id,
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
                            status=row_status if w_agg.units_reported else "no_results",
                            source_id=src_id if w_agg.units_reported else None,
                            source_name=src_name if w_agg.units_reported else None,
                            source_url=src_url if w_agg.units_reported else None,
                            confidence=0.98 if row_status == "verified" else 0.84,
                            updated_at=now,
                        )
                    )
                l_agg = aggregate_units(w_uvs, unit_key=lga_slug, unit_name=lga_name)
            else:
                lga_reg = lga_reg_totals[(st_slug, lga_slug)]
                lga_u_exp = lga_units_totals[(st_slug, lga_slug)]
                u_rep = int(round(lga_u_exp * lga_rep)) if lga_rep > 0 else 0
                if lga_rep > 0 and u_rep == 0 and lga_u_exp > 0:
                    u_rep = 1
                if u_rep > 0:
                    eff_frac = u_rep / max(1, lga_u_exp)
                    valid_v = max(25, int(round(lga_reg * eff_frac * rng.uniform(0.24, 0.36))))
                    rej_v = max(2, int(round(valid_v * 0.025)))
                    acc_v = valid_v + rej_v + 12
                    v_map = _allocate_votes(valid_v, lga_sh, c_ids)
                else:
                    valid_v = rej_v = acc_v = 0
                    v_map = {cid: 0 for cid in c_ids}
                l_agg = UnitVotes(
                    unit_key=lga_slug,
                    unit_name=lga_name,
                    registered_voters=lga_reg,
                    accredited_voters=acc_v,
                    valid_votes=valid_v,
                    rejected_votes=rej_v,
                    units_reported=u_rep,
                    units_expected=lga_u_exp,
                    votes=v_map,
                )

            lga_uvs.append(l_agg)
            sub_rows.append(
                ResultRow(
                    race_id=g_race_id,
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
                    status=row_status if l_agg.units_reported else "no_results",
                    source_id=src_id if l_agg.units_reported else None,
                    source_name=src_name if l_agg.units_reported else None,
                    source_url=src_url if l_agg.units_reported else None,
                    confidence=0.98 if row_status == "verified" else 0.84,
                    updated_at=now,
                )
            )

        s_agg = aggregate_units(lga_uvs, unit_key=st_slug, unit_name=st_name)
        s_status = row_status if s_agg.units_reported else "no_results"
        for lvl, u_slug in (("state", st_slug), ("national", None)):
            sub_rows.append(
                ResultRow(
                    race_id=g_race_id,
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
                    status=s_status,
                    source_id=src_id if s_agg.units_reported else None,
                    source_name=src_name if s_agg.units_reported else None,
                    source_url=src_url if s_agg.units_reported else None,
                    confidence=0.98 if row_status == "verified" else 0.84,
                    updated_at=now,
                )
            )
        g_race.units_reported = s_agg.units_reported
        g_race.units_expected = s_agg.units_expected
        session.add(g_race)
        total_result_rows += len(sub_rows)
        session.add_all(sub_rows)
        session.commit()
        sub_rows.clear()

    # 8. Seed all 1,466 Legislative & Area Council District Races (109/360/991/6)
    scope_by_office = {
        "senate": "senatorial_district",
        "house_of_reps": "federal_constituency",
        "state_assembly": "state_constituency",
        "area_council": "area_council",
    }

    district_races: list[Race] = []
    for c_obj in const_objs:
        district_races.append(
            Race(
                election_id=election_2027.id or 0,
                slug=f"{c_obj.office}-{c_obj.state_slug}-{c_obj.slug}",
                office=c_obj.office,
                name=c_obj.name,
                scope=scope_by_office[c_obj.office],
                state_slug=c_obj.state_slug,
                district_name=c_obj.name,
                district_slug=c_obj.slug,
                constituency_id=c_obj.id,
                status="live",
                declared_by_inec=False,
                units_expected=c_obj.units_expected,
                units_reported=0,
                last_updated=now,
            )
        )
    session.add_all(district_races)
    session.flush()

    district_cands_all: list[Candidate] = []
    cands_by_race_idx: list[list[Candidate]] = []
    for r_obj in district_races:
        st_slug = r_obj.state_slug or ""
        lineup = _governorship_party_lineup(st_slug)
        if st_slug == "fct":
            lineup = ("LP", "APC", "PDP", "ADC")
        r_cands = [
            Candidate(
                race_id=r_obj.id or 0,
                name=f"Demo {r_obj.district_slug} Candidate {idx + 1} ({party})",
                party=party,
                initials=f"D{idx + 1}",
                previous_pct=round(35.0 - idx * 7.5, 1),
                sort_order=idx + 1,
            )
            for idx, party in enumerate(lineup)
        ]
        cands_by_race_idx.append(r_cands)
        district_cands_all.extend(r_cands)

    session.add_all(district_cands_all)
    session.flush()

    # Build member ResultRows + constituency/national summary ResultRows in batches
    dist_rows_batch: list[ResultRow] = []
    for idx, (c_obj, spec, r_obj, r_cands) in enumerate(
        zip(const_objs, const_specs, district_races, cands_by_race_idx, strict=True)
    ):
        st_slug = c_obj.state_slug
        r_id = r_obj.id or 0
        cand_ids = [str(c.id) for c in r_cands]
        lineup = tuple(c.party for c in r_cands)
        _, _, pres_shares = STATE_POP_WEIGHTS.get(
            st_slug, (2000, 0.65, (0.35, 0.30, 0.25, 0.07, 0.03))
        )
        base_shares = _historical_gov_shares(st_slug, 2027, lineup, pres_shares, rng)
        # Give realistic per-district party flips/competition so seats vary visibly
        dist_shares = _generate_lga_shares(rng, base_shares)

        # Vary district reporting progress: ensure a realistic mix of won (>=85% + >=5% margin),
        # leading, too_early (<15%), and no_results (0%)
        roll = rng.random()
        if roll < 0.03:
            dist_rep_target = 0.0
        elif roll < 0.08:
            dist_rep_target = rng.uniform(0.06, 0.13)
        elif roll < 0.68:
            dist_rep_target = rng.uniform(0.87, 1.00)
        else:
            dist_rep_target = rng.uniform(0.45, 0.84)

        is_verified_dist = dist_rep_target >= 0.88
        dist_status = (
            "no_results"
            if dist_rep_target == 0.0
            else ("verified" if is_verified_dist else "unofficial")
        )
        src_id = "inec-irev" if is_verified_dist else "partner-json-feed"
        src_name = (
            "INEC IReV Portal (Demo)" if is_verified_dist else "Civic Partner JSON Feed (Demo)"
        )
        src_url = (
            "https://www.inecelectionresults.ng"
            if is_verified_dist
            else "https://example-partner.org/api/v1/results.json"
        )

        member_uvs: list[UnitVotes] = []
        for l_slug, w_slug in spec.members:
            if w_slug is None:
                u_name = lga_names_map.get((st_slug, l_slug), l_slug)
                u_reg = lga_reg_totals.get((st_slug, l_slug), 0)
                u_exp = lga_units_totals.get((st_slug, l_slug), 0)
                lvl = "lga"
                u_key = l_slug
            else:
                w_name, u_reg, u_exp = ward_stats_map.get((st_slug, l_slug, w_slug), (w_slug, 0, 0))
                u_name = f"{lga_names_map.get((st_slug, l_slug), l_slug)} — {w_name}"
                lvl = "ward"
                u_key = w_slug

            m_rep_frac = (
                0.0
                if dist_rep_target == 0.0
                else min(1.0, max(0.05, dist_rep_target * rng.uniform(0.85, 1.12)))
            )
            u_rep = int(round(u_exp * m_rep_frac)) if m_rep_frac > 0 else 0
            if m_rep_frac > 0 and u_rep == 0 and u_exp > 0:
                u_rep = 1
            if u_rep > 0:
                eff_frac = u_rep / max(1, u_exp)
                valid_v = max(20, int(round(u_reg * eff_frac * rng.uniform(0.24, 0.36))))
                rej_v = max(1, int(round(valid_v * 0.025)))
                acc_v = valid_v + rej_v + 6
                m_sh = _generate_lga_shares(rng, dist_shares)
                # Keep district direction coherent across its members
                m_sh = _normalise_shares(
                    [0.72 * d + 0.28 * m for d, m in zip(dist_shares, m_sh, strict=True)]
                )
                v_map = _allocate_votes(valid_v, m_sh, cand_ids)
            else:
                valid_v = rej_v = acc_v = 0
                v_map = {cid: 0 for cid in cand_ids}

            m_uv = UnitVotes(
                unit_key=u_key,
                unit_name=u_name,
                registered_voters=u_reg,
                accredited_voters=acc_v,
                valid_votes=valid_v,
                rejected_votes=rej_v,
                units_reported=u_rep,
                units_expected=u_exp,
                votes=v_map,
            )
            member_uvs.append(m_uv)
            dist_rows_batch.append(
                ResultRow(
                    race_id=r_id,
                    level=lvl,
                    state_slug=st_slug,
                    lga_slug=l_slug,
                    ward_slug=w_slug,
                    unit_name=u_name,
                    registered_voters=u_reg,
                    accredited_voters=acc_v,
                    valid_votes=valid_v,
                    rejected_votes=rej_v,
                    units_reported=u_rep,
                    units_expected=u_exp,
                    votes_json=v_map,
                    status=dist_status if u_rep else "no_results",
                    source_id=src_id if u_rep else None,
                    source_name=src_name if u_rep else None,
                    source_url=src_url if u_rep else None,
                    confidence=0.97 if is_verified_dist else 0.85,
                    updated_at=now,
                )
            )

        c_agg = aggregate_units(member_uvs, unit_key=c_obj.slug, unit_name=c_obj.name)
        c_status = dist_status if c_agg.units_reported else "no_results"
        for lvl, s_slug_val in (("constituency", st_slug), ("national", None)):
            dist_rows_batch.append(
                ResultRow(
                    race_id=r_id,
                    level=lvl,
                    state_slug=s_slug_val,
                    unit_name=c_obj.name,
                    registered_voters=c_agg.registered_voters,
                    accredited_voters=c_agg.accredited_voters,
                    valid_votes=c_agg.valid_votes,
                    rejected_votes=c_agg.rejected_votes,
                    units_reported=c_agg.units_reported,
                    units_expected=c_agg.units_expected,
                    votes_json=c_agg.votes,
                    status=c_status,
                    source_id=src_id if c_agg.units_reported else None,
                    source_name=src_name if c_agg.units_reported else None,
                    source_url=src_url if c_agg.units_reported else None,
                    confidence=0.97 if is_verified_dist else 0.85,
                    updated_at=now,
                )
            )
        r_obj.units_reported = c_agg.units_reported
        r_obj.units_expected = c_agg.units_expected
        if c_agg.units_expected > 0 and (c_agg.units_reported / c_agg.units_expected) >= 0.85:
            # Mark called/declared cleanly when >=85% reporting
            r_obj.status = "called"
        session.add(r_obj)

        if len(dist_rows_batch) >= 1200 or idx == len(const_objs) - 1:
            total_result_rows += len(dist_rows_batch)
            session.add_all(dist_rows_batch)
            session.commit()
            dist_rows_batch.clear()

    # 9. Add explicit demo conflict pairs for /admin/review queue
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
                f"{total_pus_count} polling units, {len(const_objs)} constituencies, "
                f"{total_result_rows} result rows"
            ),
            created_at=now,
        )
    )
    session.commit()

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

    set_seed_version(session, SEED_VERSION)

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "states": len(states),
        "lgas": len(lgas),
        "wards": total_wards_count,
        "polling_units": total_pus_count,
        "constituencies": len(const_objs),
        "races": len(district_races)
        + len(gov_races)
        + len(gov_baseline_races)
        + len(pres_baselines)
        + 1,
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
