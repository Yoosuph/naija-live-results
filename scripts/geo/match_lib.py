"""Name normalisation and matching helpers for the geo build scripts."""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

ROMAN = {"i": "1", "ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7",
         "viii": "8", "ix": "9", "x": "10", "xi": "11", "xii": "12", "xiii": "13"}
STOP = {"ward", "wards", "lga", "local", "government", "area", "council", "municipal", "the"}


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    s = s.replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    toks = [ROMAN.get(t, t) for t in s.split() if t not in STOP]
    return " ".join(toks)


def compact(name: str) -> str:
    return norm(name).replace(" ", "")


def slugify(name: str) -> str:
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def score(a: str, b: str) -> float:
    ca, cb = compact(a), compact(b)
    if not ca or not cb:
        return 0.0
    if ca == cb:
        return 1.0
    return SequenceMatcher(None, ca, cb).ratio()


def best_match(name: str, candidates: list[str], alts: dict[str, list[str]] | None = None):
    """Return (candidate, score) with the highest score, checking alt names too."""
    best, best_s = None, 0.0
    for c in candidates:
        names = [c] + (alts.get(c, []) if alts else [])
        s = max(score(name, n) for n in names)
        if s > best_s:
            best, best_s = c, s
    return best, best_s
