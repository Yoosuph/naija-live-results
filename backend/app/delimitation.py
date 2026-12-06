from __future__ import annotations

import argparse
import csv
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import delete, update
from sqlmodel import Session, select

from app.config import APP_DATA_DIR, BACKEND_DIR
from app.models import LGA, Constituency, ConstituencyMember, Race, Ward

REPO_ROOT = BACKEND_DIR.parent
DEFAULT_STATES_GEO_DIR = REPO_ROOT / "frontend" / "public" / "geo" / "states"

DEMO_MAPPING_NOTE = (
    "Demo/approximate LGA & ward grouping matching INEC per-state seat counts; "
    "import an official INEC delimitation CSV to replace."
)

ASSEMBLY_COUNT_NOTE = (
    "Statutory state assembly seats sum to 991 across the 36 states. "
    "INEC contested 993 seats in 2023 following 2 court-added constituencies "
    "not yet allocated by state here. FCT has no State House of Assembly "
    "(it elects 6 Area Councils)."
)

FCT_NO_ASSEMBLY_NOTE = (
    "FCT has no State House of Assembly; Abuja residents elect 6 Area Council "
    "Chairmen and ward councillors instead."
)

ROMAN_NUMERALS = (
    "I",
    "II",
    "III",
    "IV",
    "V",
    "VI",
    "VII",
    "VIII",
    "IX",
    "X",
)


@dataclass(frozen=True, slots=True)
class DemoConstituencySpec:
    office: str
    state_slug: str
    slug: str
    name: str
    code: str
    members: tuple[tuple[str, str | None], ...]  # (lga_slug, ward_slug|None)
    is_demo_mapping: bool = True
    mapping_note: str = DEMO_MAPPING_NOTE


FEDERAL_DELIMITATION_CSV = APP_DATA_DIR / "delimitation-federal.csv"
FEDERAL_SOURCE_URL = "https://github.com/Emeka-Onwuepe/Polling_Units_in_Nigeria"
FEDERAL_MAPPING_NOTE = (
    "Real senatorial district and federal constituency for every polling unit, from "
    "Emeka-Onwuepe/Polling_Units_in_Nigeria (scraped from INEC IReV). No licence stated; "
    "used with Yusuf's approval, pending confirmation."
)
FEDERAL_OFFICES = ("senate", "house_of_reps")


def load_federal_delimitation_specs(
    csv_path: Path | None = None,
) -> list[DemoConstituencySpec]:
    """Real Senate and House of Reps constituencies from the committed delimitation CSV.

    Same CSV format as import_delimitation_csv. Returns [] when the file is missing so
    the demo groupings stay in place.
    """
    path = csv_path or FEDERAL_DELIMITATION_CSV
    if not path.is_file():
        return []
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    with path.open("r", encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            office = row["office"].strip()
            if office not in FEDERAL_OFFICES:
                continue
            key = (office, row["state_slug"].strip(), row["constituency_slug"].strip())
            entry = grouped.setdefault(
                key,
                {"name": row["constituency_name"].strip(), "code": row.get("code", ""), "m": []},
            )
            entry["m"].append(
                (row["lga_slug"].strip(), (row.get("ward_slug") or "").strip() or None)
            )
    return [
        DemoConstituencySpec(
            office=office,
            state_slug=state_slug,
            slug=slug,
            name=entry["name"],
            code=(entry["code"] or "").strip() or slug.upper(),
            members=tuple(entry["m"]),
            is_demo_mapping=False,
            mapping_note=FEDERAL_MAPPING_NOTE,
        )
        for (office, state_slug, slug), entry in grouped.items()
    ]


def build_constituency_specs(
    admin_units: dict[str, dict[str, Any]],
    inec_wards: dict[str, dict[str, list[dict[str, Any]]]] | None = None,
    federal_csv: Path | None = None,
) -> list[DemoConstituencySpec]:
    """Real Senate/House constituencies where available, demo groupings for the rest."""
    demo = generate_demo_constituencies(admin_units, inec_wards)
    real = load_federal_delimitation_specs(federal_csv)
    real_scopes = {(s.office, s.state_slug) for s in real}
    kept = [s for s in demo if (s.office, s.state_slug) not in real_scopes]
    order = {"senate": 0, "house_of_reps": 1, "state_assembly": 2, "area_council": 3}
    return sorted(kept + real, key=lambda s: (order.get(s.office, 9), s.state_slug, s.code, s.slug))


def load_constituency_counts(counts_path: Path | None = None) -> dict[str, Any]:
    path = counts_path or (APP_DATA_DIR / "constituency_counts.json")
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _extract_ring_points(coords: Any) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    if not isinstance(coords, list):
        return pts
    if coords and isinstance(coords[0], (int, float)) and len(coords) >= 2:
        pts.append((float(coords[0]), float(coords[1])))
        return pts
    for child in coords:
        pts.extend(_extract_ring_points(child))
    return pts


def load_lga_centroids(
    state_slug: str,
    lga_slugs: list[str],
    states_geo_dir: Path | None = None,
) -> dict[str, tuple[float, float]]:
    """Compute approximate (lon, lat) centroids from state GeoJSON, with deterministic fallback."""
    geo_dir = states_geo_dir or DEFAULT_STATES_GEO_DIR
    geo_path = geo_dir / f"{state_slug}.geojson"
    centroids: dict[str, tuple[float, float]] = {}

    if geo_path.is_file():
        with geo_path.open("r", encoding="utf-8") as fh:
            fc = json.load(fh)
        for feat in fc.get("features", []):
            props = feat.get("properties") or {}
            slug = props.get("slug")
            geom = feat.get("geometry") or {}
            if not slug or not geom:
                continue
            pts = _extract_ring_points(geom.get("coordinates"))
            if pts:
                lons = [p[0] for p in pts]
                lats = [p[1] for p in pts]
                centroids[slug] = ((min(lons) + max(lons)) / 2.0, (min(lats) + max(lats)) / 2.0)

    for idx, slug in enumerate(lga_slugs):
        if slug not in centroids:
            centroids[slug] = (float(idx), 0.0)
    return centroids


def _spatial_bisect(
    items: list[str],
    k: int,
    centroids: dict[str, tuple[float, float]],
) -> list[list[str]]:
    """Deterministically partition `items` into `k` spatially compact groups."""
    if k <= 1:
        return [sorted(items)]
    if k >= len(items):
        return [[x] for x in sorted(items)]

    k1 = k // 2
    k2 = k - k1

    lons = [centroids[x][0] for x in items]
    lats = [centroids[x][1] for x in items]
    lon_span = max(lons) - min(lons)
    lat_span = max(lats) - min(lats)

    if lon_span >= lat_span:
        ordered = sorted(items, key=lambda x: (centroids[x][0], centroids[x][1], x))
    else:
        ordered = sorted(items, key=lambda x: (centroids[x][1], centroids[x][0], x))

    split_idx = round(len(ordered) * (k1 / k))
    split_idx = max(k1, min(len(ordered) - k2, split_idx))
    left = ordered[:split_idx]
    right = ordered[split_idx:]
    return _spatial_bisect(left, k1, centroids) + _spatial_bisect(right, k2, centroids)


def _format_roman(num: int) -> str:
    if 1 <= num <= len(ROMAN_NUMERALS):
        return ROMAN_NUMERALS[num - 1]
    return str(num)


def _make_unique_slug(base: str, used: set[str]) -> str:
    cleaned = base[:56].strip("-") or "district"
    candidate = cleaned
    suffix = 2
    while candidate in used:
        tail = f"-{suffix}"
        candidate = f"{cleaned[: 60 - len(tail)]}{tail}"
        suffix += 1
    used.add(candidate)
    return candidate


def _group_label(lga_slugs: list[str], lga_names: dict[str, str]) -> str:
    names = [lga_names.get(s, s) for s in lga_slugs]
    if len(names) == 1:
        return names[0]
    if len(names) == 2:
        return f"{names[0]}/{names[1]}"
    return f"{names[0]}/{names[1]} (+{len(names) - 2})"


def _split_list_evenly(items: list[str], parts: int) -> list[list[str]]:
    if parts <= 1:
        return [items]
    base, rem = divmod(len(items), parts)
    out: list[list[str]] = []
    idx = 0
    for p in range(parts):
        size = base + (1 if p < rem else 0)
        out.append(items[idx : idx + size])
        idx += size
    return out


def _allocate_sub_lga_seats(
    lga_slugs: list[str],
    target_count: int,
    wards_by_lga: dict[str, list[str]],
) -> dict[str, int]:
    """Allocate `target_count >= len(lga_slugs)` seats across LGAs using ward counts."""
    seats = {slug: 1 for slug in lga_slugs}
    extra = target_count - len(lga_slugs)
    if extra <= 0:
        return seats

    # Sort LGAs by ward capacity descending so high-ward LGAs are split cleanly
    ordered = sorted(
        lga_slugs,
        key=lambda s: (-len(wards_by_lga.get(s, [])), s),
    )
    while extra > 0:
        progressed = False
        for slug in ordered:
            if extra <= 0:
                break
            ward_cap = max(1, len(wards_by_lga.get(slug, [])))
            if seats[slug] < ward_cap:
                seats[slug] += 1
                extra -= 1
                progressed = True
        if not progressed:
            # Fallback if synthetic test data lacks enough wards
            for slug in ordered:
                if extra <= 0:
                    break
                seats[slug] += 1
                extra -= 1
    return seats


def generate_demo_constituencies(
    admin_units: dict[str, dict[str, Any]],
    inec_wards: dict[str, dict[str, list[dict[str, Any]]]] | None = None,
    counts_data: dict[str, Any] | None = None,
    states_geo_dir: Path | None = None,
) -> list[DemoConstituencySpec]:
    """Generate deterministic DEMO constituency groupings matching constituency_counts.json."""
    counts = counts_data or load_constituency_counts()
    wards_reg = inec_wards or {}
    specs: list[DemoConstituencySpec] = []

    for state_slug in sorted(admin_units.keys()):
        st_info = admin_units[state_slug]
        st_name = str(st_info["name"])
        st_counts = counts["states"][state_slug]
        lga_items = list(st_info.get("lgas", []))
        lga_slugs = [str(item["slug"]) for item in lga_items]
        lga_names = {str(item["slug"]): str(item["name"]) for item in lga_items}
        centroids = load_lga_centroids(state_slug, lga_slugs, states_geo_dir=states_geo_dir)

        wards_by_lga: dict[str, list[str]] = {}
        for l_slug in lga_slugs:
            w_entries = wards_reg.get(state_slug, {}).get(l_slug, [])
            if w_entries:
                wards_by_lga[l_slug] = [str(w["slug"]) for w in w_entries]
            else:
                wards_by_lga[l_slug] = [f"ward-{i:02d}" for i in range(1, 11)]

        # 1. Senate (3 per state, 1 for FCT)
        senate_count = int(st_counts["senate"])
        if senate_count == 1:
            specs.append(
                DemoConstituencySpec(
                    office="senate",
                    state_slug=state_slug,
                    slug=f"{state_slug}-senatorial",
                    name=f"{st_name} Senatorial District (Demo)",
                    code=f"SEN-{state_slug.upper()}-01",
                    members=tuple((l_slug, None) for l_slug in lga_slugs),
                )
            )
        else:
            groups = _spatial_bisect(lga_slugs, senate_count, centroids)
            # Sort groups by average latitude descending -> North, Central, South
            groups_sorted = sorted(
                groups,
                key=lambda grp: -sum(centroids[g][1] for g in grp) / max(1, len(grp)),
            )
            zone_names = (
                ["North", "Central", "South"]
                if senate_count == 3
                else [f"District {i + 1}" for i in range(senate_count)]
            )
            for idx, grp in enumerate(groups_sorted):
                z_label = zone_names[idx]
                z_slug = z_label.lower().replace(" ", "-")
                specs.append(
                    DemoConstituencySpec(
                        office="senate",
                        state_slug=state_slug,
                        slug=f"{state_slug}-{z_slug}",
                        name=f"{st_name} {z_label} Senatorial District (Demo)",
                        code=f"SEN-{state_slug.upper()}-{idx + 1:02d}",
                        members=tuple((l_slug, None) for l_slug in sorted(grp)),
                    )
                )

        # 2. House of Representatives (360 total)
        house_count = int(st_counts["house"])
        used_house_slugs: set[str] = set()
        if len(lga_slugs) >= house_count:
            groups = _spatial_bisect(lga_slugs, house_count, centroids)
            groups_sorted = sorted(groups, key=lambda grp: sorted(grp)[0])
            for idx, grp in enumerate(groups_sorted):
                grp_sorted = sorted(grp)
                base_slug = (
                    grp_sorted[0] if len(grp_sorted) == 1 else f"{grp_sorted[0]}-{grp_sorted[1]}"
                )
                slug = _make_unique_slug(base_slug, used_house_slugs)
                label = _group_label(grp_sorted, lga_names)
                specs.append(
                    DemoConstituencySpec(
                        office="house_of_reps",
                        state_slug=state_slug,
                        slug=slug,
                        name=f"{label} Federal Constituency (Demo)",
                        code=f"HOR-{state_slug.upper()}-{idx + 1:02d}",
                        members=tuple((l_slug, None) for l_slug in grp_sorted),
                    )
                )
        else:
            # E.g. Lagos (20 LGAs, 24 federal constituencies): split high-ward LGAs by ward
            alloc = _allocate_sub_lga_seats(lga_slugs, house_count, wards_by_lga)
            seq = 1
            for l_slug in sorted(lga_slugs):
                seat_n = alloc[l_slug]
                l_name = lga_names[l_slug]
                if seat_n == 1:
                    slug = _make_unique_slug(l_slug, used_house_slugs)
                    specs.append(
                        DemoConstituencySpec(
                            office="house_of_reps",
                            state_slug=state_slug,
                            slug=slug,
                            name=f"{l_name} Federal Constituency (Demo)",
                            code=f"HOR-{state_slug.upper()}-{seq:02d}",
                            members=((l_slug, None),),
                        )
                    )
                    seq += 1
                else:
                    ward_slices = _split_list_evenly(wards_by_lga[l_slug], seat_n)
                    for part_idx, w_slice in enumerate(ward_slices, start=1):
                        roman = _format_roman(part_idx)
                        slug = _make_unique_slug(f"{l_slug}-{roman.lower()}", used_house_slugs)
                        specs.append(
                            DemoConstituencySpec(
                                office="house_of_reps",
                                state_slug=state_slug,
                                slug=slug,
                                name=f"{l_name} {roman} Federal Constituency (Demo)",
                                code=f"HOR-{state_slug.upper()}-{seq:02d}",
                                members=tuple((l_slug, w_slug) for w_slug in w_slice),
                            )
                        )
                        seq += 1

        # 3. State House of Assembly (991 statutory across 36 states, 0 in FCT)
        assembly_count = int(st_counts["assembly"])
        used_asm_slugs: set[str] = set()
        if assembly_count > 0:
            if len(lga_slugs) >= assembly_count:
                groups = _spatial_bisect(lga_slugs, assembly_count, centroids)
                groups_sorted = sorted(groups, key=lambda grp: sorted(grp)[0])
                for idx, grp in enumerate(groups_sorted):
                    grp_sorted = sorted(grp)
                    base_slug = (
                        grp_sorted[0]
                        if len(grp_sorted) == 1
                        else f"{grp_sorted[0]}-{grp_sorted[1]}"
                    )
                    slug = _make_unique_slug(base_slug, used_asm_slugs)
                    label = _group_label(grp_sorted, lga_names)
                    specs.append(
                        DemoConstituencySpec(
                            office="state_assembly",
                            state_slug=state_slug,
                            slug=slug,
                            name=f"{label} State Constituency (Demo)",
                            code=f"SHA-{state_slug.upper()}-{idx + 1:02d}",
                            members=tuple((l_slug, None) for l_slug in grp_sorted),
                        )
                    )
            else:
                alloc = _allocate_sub_lga_seats(lga_slugs, assembly_count, wards_by_lga)
                seq = 1
                for l_slug in sorted(lga_slugs):
                    seat_n = alloc[l_slug]
                    l_name = lga_names[l_slug]
                    if seat_n == 1:
                        slug = _make_unique_slug(l_slug, used_asm_slugs)
                        specs.append(
                            DemoConstituencySpec(
                                office="state_assembly",
                                state_slug=state_slug,
                                slug=slug,
                                name=f"{l_name} State Constituency (Demo)",
                                code=f"SHA-{state_slug.upper()}-{seq:02d}",
                                members=((l_slug, None),),
                            )
                        )
                        seq += 1
                    else:
                        ward_slices = _split_list_evenly(wards_by_lga[l_slug], seat_n)
                        for part_idx, w_slice in enumerate(ward_slices, start=1):
                            roman = _format_roman(part_idx)
                            slug = _make_unique_slug(f"{l_slug}-{roman.lower()}", used_asm_slugs)
                            specs.append(
                                DemoConstituencySpec(
                                    office="state_assembly",
                                    state_slug=state_slug,
                                    slug=slug,
                                    name=f"{l_name} {roman} State Constituency (Demo)",
                                    code=f"SHA-{state_slug.upper()}-{seq:02d}",
                                    members=tuple((l_slug, w_slug) for w_slug in w_slice),
                                )
                            )
                            seq += 1

        # 4. Optional FCT Area Council Chairmanship (6 area councils)
        if state_slug == "fct":
            for idx, l_slug in enumerate(sorted(lga_slugs), start=1):
                l_name = lga_names[l_slug]
                specs.append(
                    DemoConstituencySpec(
                        office="area_council",
                        state_slug="fct",
                        slug=l_slug,
                        name=f"{l_name} Chairmanship (Demo)",
                        code=f"FCT-AC-{idx:02d}",
                        members=((l_slug, None),),
                    )
                )

    return specs


CSV_COLUMNS = (
    "office",
    "state_slug",
    "constituency_slug",
    "constituency_name",
    "lga_slug",
    "ward_slug",
    "code",
)


def import_delimitation_csv(
    session: Session,
    csv_path: Path,
    *,
    admin_units_path: Path | None = None,
) -> dict[str, int]:
    """Import real INEC delimitation CSV into Constituency and ConstituencyMember tables.

    CSV header: office,state_slug,constituency_slug,constituency_name,lga_slug,ward_slug,code
    Leave `ward_slug` blank for whole-LGA membership; set `ward_slug` for sub-LGA splits.
    Replaces existing constituencies for each (office, state_slug) present in the CSV and
    marks them `is_demo_mapping=False`.
    """
    au_path = admin_units_path or (APP_DATA_DIR / "admin-units.json")
    with au_path.open("r", encoding="utf-8") as fh:
        admin_units: dict[str, dict[str, Any]] = json.load(fh)

    valid_lgas: dict[str, set[str]] = {
        st: {lga["slug"] for lga in info.get("lgas", [])} for st, info in admin_units.items()
    }
    valid_offices = {"senate", "house_of_reps", "state_assembly", "area_council"}

    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    affected_scopes: set[tuple[str, str]] = set()

    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or not set(CSV_COLUMNS[:5]).issubset(set(reader.fieldnames)):
            raise ValueError(f"CSV must contain at least columns: {', '.join(CSV_COLUMNS[:5])}")

        for line_no, row in enumerate(reader, start=2):
            office = (row.get("office") or "").strip()
            state_slug = (row.get("state_slug") or "").strip()
            c_slug = (row.get("constituency_slug") or "").strip()
            c_name = (row.get("constituency_name") or "").strip()
            lga_slug = (row.get("lga_slug") or "").strip()
            ward_slug = (row.get("ward_slug") or "").strip() or None
            code = (row.get("code") or "").strip() or None

            if office not in valid_offices:
                raise ValueError(f"Line {line_no}: invalid office {office!r}")
            if state_slug not in valid_lgas:
                raise ValueError(f"Line {line_no}: unknown state_slug {state_slug!r}")
            if lga_slug not in valid_lgas[state_slug]:
                raise ValueError(
                    f"Line {line_no}: unknown lga_slug {lga_slug!r} in state {state_slug!r}"
                )
            if not c_slug or not c_name:
                raise ValueError(
                    f"Line {line_no}: constituency_slug and constituency_name required"
                )

            if ward_slug is not None:
                ward_exists = session.exec(
                    select(Ward.id).where(
                        Ward.state_slug == state_slug,
                        Ward.lga_slug == lga_slug,
                        Ward.slug == ward_slug,
                    )
                ).first()
                if ward_exists is None:
                    raise ValueError(
                        f"Line {line_no}: unknown ward_slug {ward_slug!r} "
                        f"in {state_slug}/{lga_slug}"
                    )

            affected_scopes.add((office, state_slug))
            key = (office, state_slug, c_slug)
            entry = grouped.setdefault(
                key,
                {
                    "name": c_name,
                    "code": code,
                    "members": [],
                },
            )
            entry["members"].append((lga_slug, ward_slug))

    # Delete existing constituencies/members for imported scopes
    for office, state_slug in affected_scopes:
        existing_ids = list(
            session.exec(
                select(Constituency.id).where(
                    Constituency.office == office,
                    Constituency.state_slug == state_slug,
                )
            ).all()
        )
        if existing_ids:
            session.exec(
                update(Race)
                .where(Race.constituency_id.in_(existing_ids))  # type: ignore[attr-defined]
                .values(constituency_id=None)
            )
            session.exec(
                delete(ConstituencyMember).where(
                    ConstituencyMember.constituency_id.in_(existing_ids)  # type: ignore[attr-defined]
                )
            )
            session.exec(
                delete(Constituency).where(Constituency.id.in_(existing_ids))  # type: ignore[attr-defined]
            )
    session.flush()

    lga_stats = {
        (lga.state_slug, lga.slug): (lga.registered_voters, lga.units_expected)
        for lga in session.exec(select(LGA)).all()
    }
    ward_stats = {
        (w.state_slug, w.lga_slug, w.slug): (w.registered_voters, w.units_expected)
        for w in session.exec(select(Ward)).all()
    }

    created_const = 0
    created_members = 0
    for (office, state_slug, c_slug), payload in grouped.items():
        reg_sum = 0
        units_sum = 0
        for l_slug, w_slug in payload["members"]:
            if w_slug is None:
                reg, ue = lga_stats.get((state_slug, l_slug), (0, 0))
            else:
                reg, ue = ward_stats.get((state_slug, l_slug, w_slug), (0, 0))
            reg_sum += reg
            units_sum += ue

        c_obj = Constituency(
            office=office,
            state_slug=state_slug,
            slug=c_slug,
            name=payload["name"],
            code=payload["code"],
            is_demo_mapping=False,
            mapping_note="Imported from delimitation CSV.",
            registered_voters=reg_sum,
            units_expected=units_sum,
        )
        session.add(c_obj)
        session.flush()
        created_const += 1

        for l_slug, w_slug in payload["members"]:
            session.add(
                ConstituencyMember(
                    constituency_id=c_obj.id or 0,
                    office=office,
                    state_slug=state_slug,
                    lga_slug=l_slug,
                    ward_slug=w_slug,
                )
            )
            created_members += 1

        # Re-link any matching Race to the newly imported Constituency
        session.exec(
            update(Race)
            .where(
                Race.office == office,
                Race.state_slug == state_slug,
                Race.district_slug == c_slug,
            )
            .values(constituency_id=c_obj.id)
        )

    session.commit()
    return {
        "constituencies": created_const,
        "members": created_members,
        "scopes": len(affected_scopes),
    }


def export_delimitation_csv(session: Session, csv_path: Path) -> int:
    """Export current Constituency & ConstituencyMember rows to CSV."""
    const_map = {c.id: c for c in session.exec(select(Constituency)).all() if c.id is not None}
    members = list(
        session.exec(
            select(ConstituencyMember).order_by(
                ConstituencyMember.office,
                ConstituencyMember.state_slug,
                ConstituencyMember.constituency_id,
                ConstituencyMember.lga_slug,
            )
        ).all()
    )
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(CSV_COLUMNS))
        writer.writeheader()
        for m in members:
            c = const_map.get(m.constituency_id)
            if c is None:
                continue
            writer.writerow(
                {
                    "office": c.office,
                    "state_slug": c.state_slug,
                    "constituency_slug": c.slug,
                    "constituency_name": c.name,
                    "lga_slug": m.lga_slug,
                    "ward_slug": m.ward_slug or "",
                    "code": c.code or "",
                }
            )
    return len(members)


def main() -> None:
    from app.db import get_engine, init_db

    parser = argparse.ArgumentParser(description="Import or export INEC delimitation CSVs")
    sub = parser.add_subparsers(dest="command", required=True)

    imp = sub.add_parser("import", help="Import delimitation CSV into database")
    imp.add_argument("csv_path", type=Path)

    exp = sub.add_parser("export", help="Export current constituencies to CSV")
    exp.add_argument("csv_path", type=Path)

    args = parser.parse_args()
    init_db()
    with Session(get_engine()) as session:
        if args.command == "import":
            stats = import_delimitation_csv(session, args.csv_path)
            print(f"Imported delimitation CSV: {stats}")
        elif args.command == "export":
            rows = export_delimitation_csv(session, args.csv_path)
            print(f"Exported {rows} constituency membership rows to {args.csv_path}")


if __name__ == "__main__":
    main()
