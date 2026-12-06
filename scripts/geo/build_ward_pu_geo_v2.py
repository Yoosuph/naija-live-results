"""Build ward geometry, the INEC ward registry and a fully located PU directory (v2).

Offline tool. Needs Python 3.11+ with shapely 2. See scripts/geo/README.md.

Every INEC polling unit gets a position and a precision tier:
  verified   INEC PU locator coordinate that falls inside the unit's own LGA
  corrected  INEC coordinate that only lands inside its LGA after fixing an obvious
             error (swapped lat/lon, sign, or a shifted decimal point)
  place      estimated from a named place inside the unit's ward or LGA: a school,
             health facility or OSM place with the same name, or a sibling unit
             at the same INEC location text
  ward       estimated: a fixed spread position inside the unit's ward polygon
  lga        estimated: a fixed spread position inside the LGA (ward polygon unknown)
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

from shapely.geometry import Point, shape
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).parent))
from build_ward_pu_geo import ADMIN, app_lga, st_slug, title  # noqa: E402
from match_lib import best_match, compact, norm, score, slugify  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
RAW = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT.parent / "naija-live-results-geo-raw/build-in")
WARD_MIN = 0.8
PU_MIN = 0.85
TOL = 0.002  # ~200 m tolerance around LGA boundaries
EDGE = 0.01  # up to ~1.1 km outside the LGA still counts (boundary sources differ)
KM_BUCKETS = [(2, "1-2 km"), (5, "2-5 km"), (20, "5-20 km"), (100, "20-100 km"), (1e9, ">100 km")]
DEC = 5
GENERIC = set("""
pry sch school schools primary pri lgea lea l g e a ups upe junior secondary sec comm community
open space near front beside behind opp opposite junction jct along road rd street str st
village vill hall market mkt mrkt mosque church centre center house town square play ground
playground field area quarters qtrs ii iii iv i v vi 1 2 3 4 5 6 7 8 9 0 a b c d e f
health clinic dispensary maternity post office court the of and in at by new old central
gov govt government model nursery islamiyya islamiya tsangaya viewing centre
""".split())


def tokens(s: str) -> set[str]:
    return {t for t in norm(s).split() if len(t) >= 3 and t not in GENERIC}


def det_points(geom, n_needed: int, seed: str) -> list[tuple[float, float]]:
    """Deterministic quasi-random points inside geom (Halton sequence, rejection)."""
    g = geom.buffer(-0.001)
    if g.is_empty or g.area < geom.area * 0.2:
        g = geom
    minx, miny, maxx, maxy = g.bounds
    pg = prep(g)
    off = int(hashlib.sha1(seed.encode()).hexdigest()[:6], 16)

    def halton(i: int, b: int) -> float:
        f, r = 1.0, 0.0
        while i > 0:
            f /= b
            r += f * (i % b)
            i //= b
        return r

    out, i = [], 1
    while len(out) < n_needed and i < 200000:
        x = minx + (maxx - minx) * halton(off + i, 2)
        y = miny + (maxy - miny) * halton(off + i, 3)
        if pg.contains(Point(x, y)):
            out.append((x, y))
        i += 1
    while len(out) < n_needed:
        c = g.representative_point()
        out.append((c.x, c.y))
    return out


def corrections(la: float, lo: float):
    yield "swap", lo, la
    yield "sign", abs(la), abs(lo)
    for f in (10.0, 0.1, 100.0, 0.01):
        yield "decimal", la * f, lo
        yield "decimal", la, lo * f


def main() -> None:
    rep: dict = {"tiers": Counter(), "sources": Counter(), "rejected_km": Counter(), "place_samples": []}
    # ---------- GRID3 wards (full resolution for checks, simplified for display)
    full = json.loads((RAW / "wards-full.geojson").read_text())["features"]
    simp = {f["properties"]["gid"]: f["geometry"]
            for f in json.loads((RAW / "wards-ms1.geojson").read_text())["features"] if f.get("geometry")}
    polys = defaultdict(list)
    for f in full:
        p = f["properties"]
        if p["gid"] not in simp:
            continue
        st = st_slug(p["state"])
        lg = app_lga(st, p["lga"], 0.75)["slug"]
        alts = [x.strip() for x in (p.get("ward_alt_names") or "").split(",") if x.strip()]
        g = shape(f["geometry"]).buffer(0)
        polys[(st, lg)].append({"gid": p["gid"], "name": p["ward"], "alts": alts, "geom": g, "pg": prep(g)})
    lga_geom = {k: unary_union([p["geom"] for p in v]).buffer(0) for k, v in polys.items()}
    lga_prep = {k: prep(g.buffer(TOL)) for k, g in lga_geom.items()}

    # ---------- INEC registry
    lga_map = {}
    for lg in json.loads((RAW / "inec-lgas.json").read_text()):
        st = st_slug(lg["state_name"])
        lga_map[(lg["state_code"], lg["code"])] = (st, app_lga(st, lg["name"])["slug"])
    wards = defaultdict(list)
    for w in json.loads((RAW / "inec-wards.json").read_text()):
        wards[lga_map[(w["state_code"], w["lga_code"])]].append(w)
    pus = defaultdict(list)  # (st, lg) -> rows
    for r in csv.DictReader(open(RAW / "inec-pus.csv", newline="")):
        pus[lga_map[(r["state_code"], r["lga_code"])]].append(r)

    # ---------- join INEC PU locator coordinates (fuzzy, one to one inside a ward)
    app_by_state_name = {}
    loc_rows = defaultdict(list)
    for r in csv.DictReader(open(RAW / "pu-locations.csv", newline="")):
        try:
            la, lo = float(r["location.latitude"]), float(r["location.longitude"])
        except (TypeError, ValueError):
            continue
        st = st_slug(r["state_name"])
        if st not in ADMIN:
            continue
        key = (st, r["local_government_name"])
        if key not in app_by_state_name:
            try:
                app_by_state_name[key] = app_lga(st, r["local_government_name"], 0.7)["slug"]
            except SystemExit:
                app_by_state_name[key] = None
        lg = app_by_state_name[key]
        if lg:
            loc_rows[(st, lg)].append((r["ward_name"], r["name"], la, lo))
    coords: dict[str, tuple[float, float]] = {}
    for key, rows in loc_rows.items():
        ws = wards.get(key, [])
        wnames = [w["name"] for w in ws]
        by_ward = defaultdict(list)
        for wn, name, la, lo in rows:
            best, sc = best_match(wn, wnames)
            by_ward[best if sc >= WARD_MIN else None].append((name, la, lo))
        lga_pus = pus.get(key, [])
        for wname, items in by_ward.items():
            if wname is None:
                cands = lga_pus
                thr = 0.92
            else:
                wcode = next(w["code"] for w in ws if w["name"] == wname)
                cands = [p for p in lga_pus if p["ward_code"] == wcode]
                thr = PU_MIN
            pairs = []
            for i, (name, la, lo) in enumerate(items):
                cn = compact(name)
                for p in cands:
                    s = max(score(name, p["pu_name"]), score(name, p["pu_location"]) - 0.02)
                    if cn and cn == compact(p["pu_name"]):
                        s = 1.01
                    if s >= thr:
                        pairs.append((s, i, p["full_code"]))
            pairs.sort(reverse=True)
            used_i, used_c = set(), set(coords)
            for s, i, code in pairs:
                if i in used_i or code in used_c:
                    continue
                used_i.add(i)
                used_c.add(code)
                coords[code] = items[i][1:]
    rep["locator_joined"] = len(coords)

    # ---------- classify coordinates
    pos: dict[str, tuple[float, float, str, str]] = {}  # code -> lat, lon, tier, src
    for key, rows in pus.items():
        lp = lga_prep.get(key)
        for r in rows:
            c = coords.get(r["full_code"])
            if not c or lp is None:
                continue
            la, lo = c
            if lp.contains(Point(lo, la)):
                pos[r["full_code"]] = (la, lo, "verified", "inec")
                continue
            d = lga_geom[key].distance(Point(lo, la))
            if d <= EDGE:
                pos[r["full_code"]] = (la, lo, "verified", "inec-edge")
                continue
            for kind, a, b in corrections(la, lo):
                if lp.contains(Point(b, a)):
                    pos[r["full_code"]] = (a, b, "corrected", "inec-" + kind)
                    break
            else:
                rep["sources"]["locator_rejected"] += 1
                km = d * 111
                rep["rejected_km"][next(lab for lim, lab in KM_BUCKETS if km <= lim)] += 1

    # ---------- ward matching v2: names, then where located units fall, then elimination
    registry, ward_polys = {}, {}
    rep["ward_match"] = Counter()
    for key in sorted(set(wards) | set(polys)):
        st, lg = key
        ws, ps = wards.get(key, []), polys.get(key, [])
        w2p: dict[int, list[int]] = defaultdict(list)
        method: dict[int, str] = {}
        used = set()
        pairs = []
        for wi, w in enumerate(ws):
            for pi, p in enumerate(ps):
                _, sc = best_match(w["name"], [p["name"]], {p["name"]: p["alts"]})
                if sc >= WARD_MIN:
                    pairs.append((sc, wi, pi))
        pairs.sort(reverse=True)
        for sc, wi, pi in pairs:
            if wi in method or pi in used:
                continue
            w2p[wi].append(pi)
            method[wi] = "name"
            used.add(pi)
        # spatial: polygon -> ward holding most of the verified units inside it
        code_to_wi = {w["code"]: wi for wi, w in enumerate(ws)}
        votes = defaultdict(Counter)
        for r in pus.get(key, []):
            ppos = pos.get(r["full_code"])
            if not ppos or ppos[2] != "verified":
                continue
            pt = Point(ppos[1], ppos[0])
            for pi, p in enumerate(ps):
                if pi not in used and p["pg"].contains(pt):
                    votes[pi][code_to_wi[r["ward_code"]]] += 1
                    break
        for pi, vc in votes.items():
            (wi, n), total = vc.most_common(1)[0], sum(vc.values())
            if n >= 2 and n / total >= 0.5:
                w2p[wi].append(pi)
                method.setdefault(wi, "located-units")
                used.add(pi)
        # relaxed names for what is left
        for wi, w in enumerate(ws):
            if wi in method:
                continue
            best, bs = None, 0.0
            for pi, p in enumerate(ps):
                if pi in used:
                    continue
                _, sc = best_match(w["name"], [p["name"]], {p["name"]: p["alts"]})
                tw, tp = tokens(w["name"]), tokens(p["name"]) | {t for a in p["alts"] for t in tokens(a)}
                if tw and tw <= tp:
                    sc = max(sc, 0.75)
                if sc > bs:
                    best, bs = pi, sc
            if best is not None and bs >= 0.7:
                w2p[wi].append(best)
                method[wi] = "fuzzy"
                used.add(best)
        left_w = [wi for wi in range(len(ws)) if wi not in method]
        left_p = [pi for pi in range(len(ps)) if pi not in used]
        if len(left_w) == 1 and len(left_p) == 1:
            w2p[left_w[0]].append(left_p[0])
            method[left_w[0]] = "elimination"
            used.add(left_p[0])
        for m in method.values():
            rep["ward_match"][m] += 1
        rep["ward_match"]["unmatched"] += len(ws) - len(method)
        rep["ward_match"]["polygons_unassigned"] += len(ps) - len(used)
        p2w = {pi: wi for wi, pis in w2p.items() for pi in pis}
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
                "grid3": ps[w2p[wi][0]]["name"] if w2p.get(wi) else None,
                "match": method.get(wi),
            })
            if w2p.get(wi):
                ward_polys[(key, w["code"])] = unary_union([ps[pi]["geom"] for pi in w2p[wi]])
        registry.setdefault(st, {})[lg] = entries
        out = []
        for pi, p in enumerate(ps):
            e = entries[p2w[pi]] if pi in p2w else None
            out.append({"type": "Feature", "geometry": simp[p["gid"]], "properties": {
                "name": e["name"] if e else p["name"],
                "slug": e["slug"] if e else None,
                "inec_code": e["code"] if e else None,
                "grid3_name": p["name"],
                "match": e["match"] if e else None,
            }})
        if out:
            path = ROOT / f"frontend/public/geo/wards/{st}/{lg}.geojson"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({"type": "FeatureCollection", "features": out}, separators=(",", ":")))
        # unassigned area of the LGA, used for units whose ward has no polygon
        if key in lga_geom:
            rest = lga_geom[key].difference(unary_union([ps[pi]["geom"] for pi in used])) if used else lga_geom[key]
            ward_polys[(key, "*rest")] = rest if (not rest.is_empty and rest.area > lga_geom[key].area * 0.02) else lga_geom[key]

    # ---------- named places (schools, health facilities, OSM)
    poi_pts, poi_names, poi_src = [], [], []
    for fname, src, ncol in (("schools.csv", "school", "name"), ("health.csv", "health", "name"),
                             ("osm-places.csv", "osm", "name")):
        fp = RAW / fname
        if not fp.exists():
            continue
        for r in csv.DictReader(open(fp, newline="")):
            try:
                lo, la = float(r["lon"]), float(r["lat"])
            except (TypeError, ValueError, KeyError):
                continue
            nm = r.get(ncol) or ""
            if not nm.strip():
                continue
            poi_pts.append(Point(lo, la))
            poi_names.append(nm)
            poi_src.append(src)
    tree = STRtree(poi_pts) if poi_pts else None
    rep["poi_count"] = len(poi_pts)

    def place_lookup(geom, r):
        if tree is None:
            return None
        cand = tree.query(geom, predicate="contains")
        if len(cand) == 0:
            return None
        texts = [r["pu_name"], r["pu_location"]]
        ptoks = set().union(*(tokens(t) for t in texts))
        best, bs = None, 0.0
        for i in cand:
            nm = poi_names[i]
            nt = tokens(nm)
            if not (nt & ptoks):
                continue  # must share a distinctive (non-generic) word
            s = max(score(t, nm) for t in texts)
            if ptoks and nt and (nt <= ptoks or ptoks <= nt) and len(nt & ptoks) >= 1:
                s = max(s, 0.86 if poi_src[i] != "osm" else 0.9)
            if s > bs:
                best, bs = i, s
        if best is not None and bs >= 0.86:
            return poi_pts[best].y, poi_pts[best].x, poi_src[best], poi_names[best]
        return None

    # ---------- fill every unit
    cov_rows = []
    for key, rows in sorted(pus.items()):
        st, lg = key
        by_loc = defaultdict(list)
        for r in rows:
            if r["full_code"] in pos:
                by_loc[(r["ward_code"], compact(r["pu_location"]))].append(pos[r["full_code"]])
        need_spread = defaultdict(list)
        for r in rows:
            code = r["full_code"]
            if code in pos:
                continue
            wg = ward_polys.get((key, r["ward_code"]))
            sib = by_loc.get((r["ward_code"], compact(r["pu_location"])))
            if sib and tokens(r["pu_location"]):
                la, lo = sib[0][0], sib[0][1]
                h = int(hashlib.sha1(code.encode()).hexdigest()[:4], 16)
                pos[code] = (la + ((h % 7) - 3) * 0.00004, lo + ((h // 7 % 7) - 3) * 0.00004, "place", "sibling")
                continue
            hit = place_lookup(wg, r) if wg is not None else None
            if hit is None and wg is None and key in lga_geom:
                hit = place_lookup(lga_geom[key], r)
            if hit:
                pos[code] = (hit[0], hit[1], "place", hit[2])
                if len(rep["place_samples"]) < 60 and int(hashlib.sha1(code.encode()).hexdigest()[:3], 16) < 40:
                    rep["place_samples"].append([code, r["pu_name"], hit[3], hit[2]])
                continue
            need_spread[r["ward_code"] if wg is not None else "*rest"].append(r)
        for wc, items in need_spread.items():
            g = ward_polys.get((key, wc)) or lga_geom.get(key)
            if g is None:
                continue
            items.sort(key=lambda r: r["full_code"])
            pts = det_points(g, len(items), f"{st}/{lg}/{wc}")
            tier = "ward" if wc != "*rest" else "lga"
            for r, (x, y) in zip(items, pts):
                pos[r["full_code"]] = (y, x, tier, tier)
        out_rows, tc = [], Counter()
        for r in rows:
            p = pos.get(r["full_code"])
            if p:
                la, lo, tier, src = p
                tc[tier] += 1
                rep["sources"][src] += 1
                out_rows.append([r["full_code"], title(r["pu_name"]), r["ward_code"],
                                 round(la, DEC), round(lo, DEC), tier, src])
            else:
                tc["none"] += 1
                out_rows.append([r["full_code"], title(r["pu_name"]), r["ward_code"], None, None, None, None])
        rep["tiers"].update(tc)
        path = ROOT / f"frontend/public/geo/pus/{st}/{lg}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"fields": ["code", "name", "ward_code", "lat", "lon", "tier", "src"],
                                    "rows": out_rows}, separators=(",", ":")))
        for e in registry[st][lg]:
            e["pu_count"] = sum(1 for x in out_rows if e["code"].endswith("/" + x[2]))
        cov_rows.append({"state": st, "lga": lg, "total": len(rows), **{t: tc.get(t, 0) for t in
                         ("verified", "corrected", "place", "ward", "lga")}})
    # coverage by state for /about
    by_state = defaultdict(Counter)
    for c in cov_rows:
        by_state[c["state"]].update({k: v for k, v in c.items() if k not in ("state", "lga")})
    coverage = {"generated": "build_ward_pu_geo_v2.py", "national": dict(sum(by_state.values(), Counter())),
                "states": {s: dict(v) for s, v in sorted(by_state.items())}}
    (ROOT / "frontend/public/geo/pus/coverage.json").write_text(json.dumps(coverage, indent=1))
    (ROOT / "backend/app/data/inec-wards.json").write_text(json.dumps(registry, separators=(",", ":")))
    rep = {k: (dict(v) if isinstance(v, Counter) else v) for k, v in rep.items()}
    rep["pus_total"] = sum(len(v) for v in pus.values())
    (ROOT / "scripts/geo/build-report.json").write_text(json.dumps(rep, indent=2) + "\n")
    print(json.dumps(rep, indent=2))


if __name__ == "__main__":
    main()
