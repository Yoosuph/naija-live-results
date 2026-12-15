"""INEC unit codes for Jigawa (state code 17) and resolution to the seeded hierarchy."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from sqlmodel import Session, select

from app.models import LGA, PollingUnit, Ward

STATE_SLUG = "jigawa"
STATE_CODE = "17"

_CODE_RE = re.compile(r"^17(/\d{2}){1,2}(/\d{3})?$")
_LEVEL_BY_SEGMENTS: dict[int, Literal["lga", "ward", "pu"]] = {2: "lga", 3: "ward", 4: "pu"}

REPORT_TYPES_BY_ROLE: dict[str, tuple[str, ...]] = {
    "pu": ("checkin", "opening", "accreditation", "incident", "close", "result"),
    "ward": ("checkin", "incident", "collation"),
    "lga": ("checkin", "incident", "collation"),
}


def level_of(code: str) -> Literal["lga", "ward", "pu"]:
    """Level of a Jigawa INEC code: 17/LL (LGA), 17/LL/WW (ward), 17/LL/WW/PPP (PU)."""
    cleaned = code.strip()
    if not _CODE_RE.match(cleaned):
        raise ValueError(f"Not a Jigawa INEC unit code: {code!r}")
    level = _LEVEL_BY_SEGMENTS.get(cleaned.count("/") + 1)
    if level is None:
        raise ValueError(f"Not a Jigawa INEC unit code: {code!r}")
    return level


def lga_code_of(code: str) -> str:
    level_of(code)
    return "/".join(code.strip().split("/")[:2])


def ward_code_of(code: str) -> str:
    if level_of(code) not in ("ward", "pu"):
        raise ValueError(f"{code!r} has no ward")
    return "/".join(code.strip().split("/")[:3])


@dataclass(frozen=True)
class UnitRef:
    level: str
    code: str
    name: str
    lga_slug: str
    lga_name: str
    ward_slug: str | None
    ward_name: str | None
    lat: float | None
    lon: float | None
    location_tier: str | None


def _lga(session: Session, slug: str) -> LGA | None:
    return session.exec(select(LGA).where(LGA.state_slug == STATE_SLUG, LGA.slug == slug)).first()


def resolve_unit(session: Session, code: str) -> UnitRef | None:
    """Find a Jigawa LGA, ward or polling unit by its INEC code; None if unknown."""
    try:
        level = level_of(code)
    except ValueError:
        return None
    code = code.strip()

    if level == "lga":
        lga = session.exec(
            select(LGA).where(LGA.state_slug == STATE_SLUG, LGA.inec_code == code)
        ).first()
        if lga is None:
            return None
        return UnitRef("lga", code, lga.name, lga.slug, lga.name, None, None, None, None, None)

    if level == "ward":
        ward = session.exec(
            select(Ward).where(Ward.state_slug == STATE_SLUG, Ward.inec_code == code)
        ).first()
        lga = _lga(session, ward.lga_slug) if ward else None
        if ward is None or lga is None:
            return None
        return UnitRef(
            "ward", code, ward.name, lga.slug, lga.name, ward.slug, ward.name, None, None, None
        )

    pu = session.exec(
        select(PollingUnit).where(PollingUnit.state_slug == STATE_SLUG, PollingUnit.code == code)
    ).first()
    if pu is None:
        return None
    ward = session.get(Ward, pu.ward_id)
    lga = _lga(session, pu.lga_slug)
    if ward is None or lga is None:
        return None
    return UnitRef(
        "pu",
        code,
        pu.name,
        lga.slug,
        lga.name,
        ward.slug,
        ward.name,
        pu.lat,
        pu.lon,
        pu.location_tier,
    )
