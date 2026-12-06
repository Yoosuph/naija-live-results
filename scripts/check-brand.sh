#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# 1. Ensure marked blocks in README/docs are in sync with brand.config.json
python3 scripts/sync-brand.py --check

# 2. Scan all tracked source files (excluding brand.config.json, brand.schema.json,
#    historical specs, package manifests/lockfiles, binary/geo assets, and marked blocks)
#    for any hardcoded product name or slug occurrences.
python3 - <<'PY'
import json
import re
import subprocess
import sys
from pathlib import Path

repo_root = Path.cwd()
cfg = json.loads((repo_root / "brand.config.json").read_text(encoding="utf-8"))

names = {cfg["productName"].strip(), cfg["shortName"].strip()}
terms: set[str] = set()
for name in names:
    if not name:
        continue
    terms.add(name)
    words = re.findall(r"[a-z0-9]+", name.lower())
    if words:
        terms.add("-".join(words))
        terms.add("_".join(words))
        terms.add("".join(words))

pattern = re.compile(
    "|".join(re.escape(term) for term in sorted(terms, key=len, reverse=True)),
    re.IGNORECASE,
)

BLOCK_RE = re.compile(
    r"<!--\s*brand:([A-Za-z0-9_]+)\s*-->.*?<!--\s*/brand:\1\s*-->",
    re.DOTALL,
)

EXCLUDED_EXACT = {
    "brand.config.json",
    "brand.schema.json",
    "SPEC.md",
    "DESIGN-V2.md",
    "DESIGN-AUDIT.md",
    "frontend/package.json",
    "frontend/package-lock.json",
    "backend/pyproject.toml",
}

EXCLUDED_SUFFIXES = {
    ".geojson",
    ".webp",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".ico",
    ".woff",
    ".woff2",
    ".db",
}

tracked = subprocess.check_output(
    ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
    text=True,
).splitlines()
violations: list[str] = []

for rel in tracked:
    if rel in EXCLUDED_EXACT:
        continue
    path = repo_root / rel
    if not path.is_file() or path.suffix.lower() in EXCLUDED_SUFFIXES:
        continue

    try:
        raw = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        continue

    # Replace marked blocks with newline-preserving placeholders so line numbers stay accurate
    stripped = BLOCK_RE.sub(lambda m: "\n" * m.group(0).count("\n"), raw)
    for lineno, line in enumerate(stripped.splitlines(), start=1):
        match = pattern.search(line)
        if match:
            violations.append(f"{rel}:{lineno}: found hardcoded brand term {match.group(0)!r}")

if violations:
    print("Brand guard failed — hardcoded product name/slug found outside brand.config.json:", file=sys.stderr)
    for item in violations:
        print(f"  {item}", file=sys.stderr)
    sys.exit(1)

print(f"Brand guard passed ({len(tracked)} tracked paths checked; 0 leaks).")
PY
