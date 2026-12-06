"""Rebuild district base maps where a federal constituency splits an LGA.

For each state where the delimitation CSV assigns an LGA's wards to more than one
constituency, write frontend/public/geo/districts/<office>/<state>.geojson: the state's
LGA polygons, with every split LGA replaced by one piece per constituency. A piece is
the LGA polygon clipped to the union of that constituency's ward polygons (GRID3 wards,
CC BY-SA 4.0); GRID3 wards without an INEC match follow their nearest matched neighbour,
and the last piece takes the rest of the LGA so pieces tile the LGA exactly.

Usage: python3 scripts/delimitation/build_district_geo.py
"""

from __future__ import annotations

import csv
import json
from collections import defaultdict
from pathlib import Path

from shapely.geometry import mapping, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
CSV_PATH = ROOT / "backend" / "app" / "data" / "delimitation-federal.csv"
GEO = ROOT / "frontend" / "public" / "geo"
OUT = GEO / "districts"


def rounded(geom: dict, nd: int = 5) -> dict:
    def r(c):
        if isinstance(c, (int, float)):
            return round(c, nd)
        return [r(x) for x in c]

    return {"type": geom["type"], "coordinates": r(geom["coordinates"])}


def main() -> None:
    members: dict[tuple[str, str, str], dict[str, str]] = defaultdict(
        dict
    )  # (office,st,lga)->ward->slug
    names: dict[tuple[str, str], str] = {}
    for row in csv.DictReader(CSV_PATH.open(encoding="utf-8")):
        if row["ward_slug"]:
            members[(row["office"], row["state_slug"], row["lga_slug"])][
                row["ward_slug"]
            ] = row["constituency_slug"]
            names[(row["office"], row["constituency_slug"])] = row["constituency_name"]

    by_state: dict[tuple[str, str], list[str]] = defaultdict(list)
    for office, st, lga in members:
        by_state[(office, st)].append(lga)

    report = {}
    for (office, st), lgas in sorted(by_state.items()):
        fc = json.loads((GEO / "states" / f"{st}.geojson").read_text(encoding="utf-8"))
        out_features = []
        for feat in fc["features"]:
            lga = feat["properties"].get("slug")
            if lga not in lgas:
                out_features.append(feat)
                continue
            lga_geom = shape(feat["geometry"]).buffer(0)
            wfc = json.loads(
                (GEO / "wards" / st / f"{lga}.geojson").read_text(encoding="utf-8")
            )
            ward_map = members[(office, st, lga)]
            polys = [
                (f["properties"].get("slug"), shape(f["geometry"]).buffer(0))
                for f in wfc["features"]
            ]
            assigned = [(ward_map.get(s or ""), g) for s, g in polys]
            known = [(d, g) for d, g in assigned if d]
            groups: dict[str, list] = defaultdict(list)
            for d, g in assigned:
                if d is None:
                    d = min(known, key=lambda kg: kg[1].distance(g))[0]
                groups[d].append(g)
            order = sorted(groups, key=lambda d: -unary_union(groups[d]).area)
            pieces = {}
            taken = None
            for d in order[1:]:
                part = lga_geom.intersection(unary_union(groups[d]).buffer(0.0002))
                if taken is not None:
                    part = part.difference(taken)
                pieces[d] = part
                taken = part if taken is None else taken.union(part)
            pieces[order[0]] = (
                lga_geom.difference(taken) if taken is not None else lga_geom
            )
            for d, geom in pieces.items():
                geom = geom.buffer(0)
                if geom.is_empty:
                    continue
                out_features.append(
                    {
                        "type": "Feature",
                        "properties": {
                            **feat["properties"],
                            "slug": f"{lga}--{d}",
                            "name": f"{feat['properties']['name']} ({names[(office, d)].replace(' Federal Constituency', '')})",
                            "lga_slug": lga,
                            "district_slug": d,
                        },
                        "geometry": rounded(mapping(geom)),
                    }
                )
            report[f"{office}/{st}/{lga}"] = {
                d: round(p.area / lga_geom.area, 3) for d, p in pieces.items()
            }
        dest = OUT / office / f"{st}.geojson"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(
            json.dumps(
                {"type": "FeatureCollection", "features": out_features},
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )
        print("wrote", dest.relative_to(ROOT), len(out_features), "features")
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
