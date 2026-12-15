"""Pure checks that flag suspicious result sheets and check-ins. Flags never block a report."""

from __future__ import annotations

import math
from dataclasses import dataclass

from app.situation.codes import UnitRef

EARTH_RADIUS_M = 6_371_000.0
PRECISE_LOCATION_TIERS = frozenset({"verified", "corrected"})


@dataclass(frozen=True)
class Figures:
    registered: int
    accredited: int
    rejected: int
    total_valid: int
    total_used: int
    votes: dict[str, int]


def result_flags(f: Figures, *, turnout_threshold: float = 0.9) -> list[str]:
    """Arithmetic and plausibility flags for an EC8A/EC8B/EC8C sheet, in a fixed order."""
    flags: list[str] = []
    if f.total_used > f.accredited:
        flags.append("over_voting")
    if f.registered > 0 and f.accredited > f.registered:
        flags.append("accredited_exceeds_registered")
    if sum(f.votes.values()) != f.total_valid:
        flags.append("party_sum_mismatch")
    if f.total_valid + f.rejected != f.total_used:
        flags.append("total_mismatch")
    if f.registered > 0 and f.accredited / f.registered > turnout_threshold:
        flags.append("high_turnout")
    return flags


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = phi2 - phi1
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


def checkin_flags(
    lat: float | None, lon: float | None, unit: UnitRef, *, far_metres: float = 1000
) -> list[str]:
    """`no_gps` without a fix; `far_from_unit` only where the unit's location is precise."""
    if lat is None or lon is None:
        return ["no_gps"]
    if (
        unit.location_tier in PRECISE_LOCATION_TIERS
        and unit.lat is not None
        and unit.lon is not None
        and haversine_m(lat, lon, unit.lat, unit.lon) > far_metres
    ):
        return ["far_from_unit"]
    return []
