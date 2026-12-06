"""Build the real Senate and House of Reps delimitation CSV from the PU dataset.

Source: Emeka-Onwuepe/Polling_Units_in_Nigeria (scraped from INEC IReV, 176,846 polling
units with their senatorial district and federal constituency). The repo states no
licence; used with the owner's approval, pending confirmation from the author.

Output: backend/app/data/delimitation-federal.csv in the format read by
app.delimitation.import_delimitation_csv, plus a JSON report of the import.

A constituency that covers a whole LGA gets one row with an empty ward_slug. When an
LGA is split between constituencies, each ward gets its own row (the ward goes to the
constituency most of its polling units belong to).

Usage: python scripts/delimitation/build_federal_delimitation.py path/to/Nigeria_polling_units.csv
"""

from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "backend" / "app" / "data"
OUT_CSV = DATA / "delimitation-federal.csv"
OUT_REPORT = DATA / "delimitation-federal-report.json"

SOURCE_REPO = "https://github.com/Emeka-Onwuepe/Polling_Units_in_Nigeria"
SOURCE_COMMIT = "4e1b9d78175e63014ce08aa39d746e51e0cd99b9"

DIRECTIONS = ("north", "south", "central", "east", "west")
# Fix spelling slips in the source labels before naming
TYPO_FIXES = {"deltal": "delta", "nkokwa": "ndokwa"}


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def clean(text: str) -> str:
    words = re.split(r"(\s+|/)", text.strip().lower())
    return "".join(TYPO_FIXES.get(w, w) for w in words)


def title(text: str) -> str:
    out = []
    for part in re.split(r"(\s+|/|-)", text):
        if part in ("/", "-") or part.isspace():
            out.append(part)
        elif re.fullmatch(r"[ivx]+", part):
            out.append(part.upper())
        else:
            out.append(part[:1].upper() + part[1:])
    return re.sub(r"\s*/\s*", "/", "".join(out)).strip()


def senate_name(raw: str, state_name: str) -> str:
    words = clean(raw).split()
    direction = next((w for w in words if w in DIRECTIONS), None)
    if direction:
        return f"{state_name} {direction.title()}"
    return state_name if raw.strip().lower() in ("fct",) else title(clean(raw))


def main(src: Path) -> None:
    wards_reg = json.loads((DATA / "inec-wards.json").read_text(encoding="utf-8"))
    admin = json.loads((DATA / "admin-units.json").read_text(encoding="utf-8"))
    counts = json.loads(
        (DATA / "constituency_counts.json").read_text(encoding="utf-8")
    )["states"]

    ward_by_code: dict[str, tuple[str, str, str]] = {}
    lga_by_code: dict[str, tuple[str, str]] = {}
    lga_wards: dict[tuple[str, str], list[str]] = defaultdict(list)
    for st, lgas in wards_reg.items():
        for lga, wards in lgas.items():
            for w in wards:
                ward_by_code[w["code"]] = (st, lga, w["slug"])
                lga_by_code[w["code"].rsplit("/", 1)[0]] = (st, lga)
                lga_wards[(st, lga)].append(w["slug"])
    lga_names = {
        (st, lga["slug"]): lga["name"]
        for st, info in admin.items()
        for lga in info["lgas"]
    }
    state_names = {st: info["name"] for st, info in admin.items()}

    # (office, state, lga, ward) -> Counter(raw label)
    votes: dict[tuple[str, str, str, str | None], Counter] = defaultdict(Counter)
    rep = Counter()
    unmatched_lga: Counter = Counter()
    for r in csv.DictReader(src.open(encoding="utf-8")):
        rep["rows"] += 1
        parts = r["code"].strip().split("/")
        if len(parts) != 4:
            rep["bad_code"] += 1
            continue
        ward_code = "/".join(parts[:3])
        lga_code = "/".join(parts[:2])
        hit = ward_by_code.get(ward_code)
        if hit:
            st, lga, ward = hit
            rep["matched_ward"] += 1
        elif lga_code in lga_by_code:
            st, lga = lga_by_code[lga_code]
            ward = None
            rep["matched_lga_only"] += 1
        else:
            unmatched_lga[lga_code] += 1
            rep["unmatched"] += 1
            continue
        for office, col in (
            ("senate", "senatorial"),
            ("house_of_reps", "house_of_rep"),
        ):
            votes[(office, st, lga, ward)][r[col].strip().lower()] += 1

    # Roll up per LGA, and decide whole-LGA vs per-ward rows
    rows: list[dict[str, str]] = []
    report: dict = {
        "source": SOURCE_REPO,
        "source_commit": SOURCE_COMMIT,
        "licence": "No licence stated; used with Yusuf's approval, pending confirmation",
        "rows": rep,
        "split_lgas": {"senate": [], "house_of_reps": []},
        "split_wards": {"senate": [], "house_of_reps": []},
        "lgas_without_data": [],
        "per_state": {},
        "mismatches": [],
    }
    for office in ("senate", "house_of_reps"):
        per_lga: dict[tuple[str, str], Counter] = defaultdict(Counter)
        per_ward: dict[tuple[str, str], dict[str, Counter]] = defaultdict(dict)
        for (off, st, lga, ward), c in votes.items():
            if off != office:
                continue
            per_lga[(st, lga)].update(c)
            if ward:
                per_ward[(st, lga)][ward] = c
        members: dict[tuple[str, str], list[tuple[str, str | None]]] = defaultdict(list)
        for (st, lga), c in per_lga.items():
            labels = [lab for lab, _ in c.most_common()]
            if len(labels) == 1:
                members[(st, labels[0])].append((lga, None))
                continue
            report["split_lgas"][office].append(f"{st}/{lga}: {', '.join(labels)}")
            for ward, wc in sorted(per_ward[(st, lga)].items()):
                lab, n = wc.most_common(1)[0]
                if len(wc) > 1:
                    report["split_wards"][office].append(
                        f"{st}/{lga}/{ward}: {dict(wc)}"
                    )
                members[(st, lab)].append((lga, ward))
            # wards in our registry with no PUs in the source follow the LGA majority
            seen = set(per_ward[(st, lga)])
            for ward in lga_wards[(st, lga)]:
                if ward not in seen:
                    members[(st, labels[0])].append((lga, ward))
        for key in lga_wards:
            if key not in per_lga:
                report["lgas_without_data"].append(f"{office}:{key[0]}/{key[1]}")

        by_state: dict[str, list[tuple[str, list]]] = defaultdict(list)
        for (st, lab), mem in members.items():
            by_state[st].append((lab, mem))
        for st, items in sorted(by_state.items()):
            expected = counts[st]["senate" if office == "senate" else "house"]
            report["per_state"].setdefault(st, {})[office] = {
                "found": len(items),
                "expected": expected,
            }
            if len(items) != expected:
                report["mismatches"].append(
                    f"{office} {st}: found {len(items)}, expected {expected}"
                )
            used: set[str] = set()
            for idx, (lab, mem) in enumerate(
                sorted(items, key=lambda it: (min(m[0] for m in it[1]), it[0])), start=1
            ):
                if office == "senate":
                    name = senate_name(lab, state_names[st]) + " Senatorial District"
                    prefix = "SEN"
                else:
                    whole = sorted({m[0] for m in mem if m[1] is None})
                    split = sorted({m[0] for m in mem if m[1] is not None})
                    if whole and not split:
                        name = "/".join(lga_names[(st, s)] for s in whole)
                    else:
                        name = title(clean(lab))
                    name += " Federal Constituency"
                    prefix = "HOR"
                base = slugify(
                    name.replace(" Senatorial District", "").replace(
                        " Federal Constituency", ""
                    )
                )
                slug = (base if base.startswith(st) else f"{st}-{base}")[:60].strip("-")
                n = 2
                while slug in used:
                    slug = f"{slug}-{n}"
                    n += 1
                used.add(slug)
                code = f"{prefix}-{st.upper()}-{idx:02d}"
                for lga, ward in sorted(mem, key=lambda m: (m[0], m[1] or "")):
                    rows.append(
                        {
                            "office": office,
                            "state_slug": st,
                            "constituency_slug": slug,
                            "constituency_name": name,
                            "lga_slug": lga,
                            "ward_slug": ward or "",
                            "code": code,
                            "source_label": lab,
                        }
                    )

    report["totals"] = {
        office: len(
            {
                (r["state_slug"], r["constituency_slug"])
                for r in rows
                if r["office"] == office
            }
        )
        for office in ("senate", "house_of_reps")
    }
    report["split_counts"] = {k: len(v) for k, v in report["split_lgas"].items()}
    report["unmatched_lga_codes"] = dict(unmatched_lga)
    with OUT_CSV.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(
            fh,
            fieldnames=[
                "office",
                "state_slug",
                "constituency_slug",
                "constituency_name",
                "lga_slug",
                "ward_slug",
                "code",
                "source_label",
            ],
        )
        w.writeheader()
        w.writerows(rows)
    OUT_REPORT.write_text(
        json.dumps(report, indent=2, default=dict) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {k: report[k] for k in ("rows", "totals", "split_counts", "mismatches")},
            default=dict,
            indent=1,
        )
    )
    print(
        "lgas without data:",
        len(report["lgas_without_data"]),
        "split wards:",
        {k: len(v) for k, v in report["split_wards"].items()},
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
