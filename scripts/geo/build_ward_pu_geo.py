"""Build per-LGA ward geometry, the INEC ward registry and the PU directory.

Offline tool. Needs Python 3.11+ with shapely 2 (not a backend dependency).

Inputs (download first, see scripts/geo/README.md):
  RAW/wards-ms1.geojson   GRID3 NGA Operational Wards v4.0, simplified with mapshaper
  RAW/inec-lgas.json, RAW/inec-wards.json, RAW/inec-pus.csv   nigeria-inec-geo (INEC register)
  RAW/pu-locations.csv    mykeels/inec-polling-units (INEC PU locator coordinates)

Outputs:
  frontend/public/geo/wards/<state>/<lga>.geojson
  frontend/public/geo/pus/<state>/<lga>.json
  backend/app/data/inec-wards.json
  scripts/geo/build-report.json
"""
from __future__ import annotations

import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from shapely.geometry import Point, shape
from shapely.ops import unary_union
from shapely.prepared import prep

sys.path.insert(0, str(Path(__file__).parent))
from match_lib import best_match, norm, slugify  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
RAW = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT.parent / "naija-live-results-geo-raw/build-in")
ADMIN = json.loads((ROOT / "backend/app/data/admin-units.json").read_text())

STATE_ALIAS = {"fct-abuja": "fct", "federal-capital-territory": "fct", "abuja": "fct"}
# INEC LGA name -> app LGA name, where string similarity cannot reach.
LGA_ALIAS = {
    ("cross-river", "CALABAR MUNICIPALITY"): "Calabar Municipal",
    ("ekiti", "AIYEKIRE"): "Gbonyin",
    ("fct", "MUNICIPAL"): "Municipal Area Council",
    ("imo", "EZINIHITTE MBAISE"): "Ezinihitte",
    ("kebbi", "AREWA"): "Arewa Dandi",
    ("ogun", "EGBADO NORTH"): "Yewa North",
    ("ogun", "EGBADO SOUTH"): "Yewa South",
    ("sokoto", "S/BIRNI"): "Sabon Birni",
}
WARD_MIN = 0.8
PU_COORD_DECIMALS = 5


def st_slug(name: str) -> str:
    s = slugify(name)
    return STATE_ALIAS.get(s, s)


def app_lga(state: str, name: str, min_score: float = 0.8):
    lgas = ADMIN[state]["lgas"]
    target = LGA_ALIAS.get((state, name.upper()))
    if target:
        return next(lg for lg in lgas if lg["name"] == target)
    exact = [lg for lg in lgas if lg["name"].lower() == name.lower()]
    if exact:
        return exact[0]
    best, sc = best_match(name, [lg["name"] for lg in lgas])
    if sc < min_score:
        raise SystemExit(f"Unmatched LGA {state}/{name} (best {best} {sc:.2f})")
    return next(lg for lg in lgas if lg["name"] == best)


def title(name: str) -> str:
    out = []
    for t in name.split(" "):
        out.append(t if (t.isupper() and len(t) <= 4 and set(t) <= set("IVX")) else t.capitalize())
    return " ".join(out)


def main() -> None:
    report: dict = {}
    # ---------- GRID3 polygons grouped by app LGA
    feats = json.loads((RAW / "wards-ms1.geojson").read_text())["features"]
    polys = defaultdict(list)
    for f in feats:
        if not f.get("geometry"):
            continue
        p = f["properties"]
        st = st_slug(p["state"])
        lg = app_lga(st, p["lga"], 0.75)
        alts = [x.strip() for x in (p.get("ward_alt_names") or "").split(",") if x.strip()]
        polys[(st, lg["slug"])].append({"name": p["ward"], "alts": alts, "geom": f["geometry"]})
    report["grid3_polygons"] = sum(len(v) for v in polys.values())

    # ---------- INEC wards grouped by app LGA
    inec_lgas = json.loads((RAW / "inec-lgas.json").read_text())
    lga_map = {}
    for lg in inec_lgas:
        st = st_slug(lg["state_name"])
        lga_map[(lg["state_code"], lg["code"])] = (st, app_lga(st, lg["name"])["slug"], lg)
    dup = [k for k, v in Counter((a, b) for a, b, _ in lga_map.values()).items() if v > 1]
    if dup:
        raise SystemExit(f"Two INEC LGAs map to one app LGA: {dup}")
    wards = defaultdict(list)
    for w in json.loads((RAW / "inec-wards.json").read_text()):
        st, lg, _ = lga_map[(w["state_code"], w["lga_code"])]
        wards[(st, lg)].append(w)

    # ---------- one-to-one ward <-> polygon assignment (greedy by score)
    registry: dict = {}
    matched = 0
    for key in sorted(set(wards) | set(polys)):
        st, lg = key
        ws, ps = wards.get(key, []), polys.get(key, [])
        pairs = []
        for wi, w in enumerate(ws):
            for pi, p in enumerate(ps):
                _, sc = best_match(w["name"], [p["name"]], {p["name"]: p["alts"]})
                if sc >= WARD_MIN:
                    pairs.append((sc, wi, pi))
        pairs.sort(reverse=True)
        w2p, used = {}, set()
        for sc, wi, pi in pairs:
            if wi in w2p or pi in used:
                continue
            w2p[wi] = (pi, sc)
            used.add(pi)
        matched += len(w2p)
        entries, slugs = [], Counter()
        for wi, w in enumerate(ws):
            slug = slugify(w["name"]) or f"ward-{w['code']}"
            slugs[slug] += 1
            if slugs[slug] > 1:
                slug = f"{slug}-{w['code']}"
            entries.append({
                "code": f"{w['state_code']}/{w['lga_code']}/{w['code']}",
                "name": title(w["name"]),
                "slug": slug,
                "grid3": ps[w2p[wi][0]]["name"] if wi in w2p else None,
            })
        registry.setdefault(st, {})[lg] = entries
        # geometry file
        p2w = {pi: wi for wi, (pi, _) in w2p.items()}
        out = []
        for pi, p in enumerate(ps):
            e = entries[p2w[pi]] if pi in p2w else None
            out.append({"type": "Feature", "geometry": p["geom"], "properties": {
                "name": e["name"] if e else p["name"],
                "slug": e["slug"] if e else None,
                "inec_code": e["code"] if e else None,
                "grid3_name": p["name"],
            }})
        if out:
            path = ROOT / f"frontend/public/geo/wards/{st}/{lg}.geojson"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({"type": "FeatureCollection", "features": out}, separators=(",", ":")))
    report["inec_wards"] = sum(len(v) for v in wards.values())
    report["wards_matched_to_polygon"] = matched

    # ---------- PU directory with validated coordinates
    locs = defaultdict(list)
    with open(RAW / "pu-locations.csv", newline="") as fh:
        for r in csv.DictReader(fh):
            try:
                lat, lon = float(r["location.latitude"]), float(r["location.longitude"])
            except (TypeError, ValueError):
                continue
            k = (norm(r["state_name"]), norm(r["local_government_name"]), norm(r["ward_name"]), norm(r["name"]))
            locs[k].append((lat, lon))
    lga_shapes, ward_shapes = {}, {}
    for key, ps in polys.items():
        geoms = [shape(p["geom"]).buffer(0) for p in ps]
        lga_shapes[key] = prep(unary_union(geoms).buffer(0.01))  # ~1 km tolerance
        for p, g in zip(ps, geoms):
            ward_shapes[(key, p["name"])] = prep(g.buffer(0.003))
    stats = Counter()
    pus = defaultdict(list)
    with open(RAW / "inec-pus.csv", newline="") as fh:
        for r in csv.DictReader(fh):
            st, lg, inec_lga = lga_map[(r["state_code"], r["lga_code"])]
            k = (norm(r["state_name"]), norm(r["lga_name"]), norm(r["ward_name"]), norm(r["pu_name"]))
            cand = locs.get(k, [])
            lat = lon = None
            q = None
            if cand:
                stats["joined"] += 1
                la, lo = cand[0]
                pt = Point(lo, la)
                ward = next((e for e in registry[st][lg] if e["code"].endswith("/" + r["ward_code"])), None)
                if ward and ward["grid3"] and ward_shapes[((st, lg), ward["grid3"])].contains(pt):
                    q = "ward"
                elif (st, lg) in lga_shapes and lga_shapes[(st, lg)].contains(pt):
                    q = "lga"
                if q:
                    lat, lon = round(la, PU_COORD_DECIMALS), round(lo, PU_COORD_DECIMALS)
                    stats["valid_" + q] += 1
                else:
                    stats["rejected_outside_lga"] += 1
            stats["total"] += 1
            pus[(st, lg)].append([r["full_code"], title(r["pu_name"]), r["ward_code"], lat, lon, q])
    for (st, lg), rows in pus.items():
        path = ROOT / f"frontend/public/geo/pus/{st}/{lg}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"fields": ["code", "name", "ward_code", "lat", "lon", "loc"], "rows": rows},
                                   separators=(",", ":")))
        for e in registry[st][lg]:
            e["pu_count"] = sum(1 for x in rows if e["code"].endswith("/" + x[2]))
    report["pus"] = dict(stats)
    (ROOT / "backend/app/data/inec-wards.json").write_text(json.dumps(registry, separators=(",", ":")))
    (ROOT / "scripts/geo/build-report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
