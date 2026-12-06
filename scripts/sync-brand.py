#!/usr/bin/env python3
"""Synchronise marked brand blocks (<!-- brand:KEY -->...<!-- /brand:KEY -->) from brand.config.json."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BRAND_CONFIG_PATH = REPO_ROOT / "brand.config.json"

BLOCK_RE = re.compile(
    r"(<!--\s*brand:([A-Za-z0-9_]+)\s*-->)(.*?)(<!--\s*/brand:\2\s*-->)",
    re.DOTALL,
)


def _slugify(value: str) -> str:
    tokens = re.findall(r"[a-z0-9]+", value.lower())
    return "-".join(tokens) if tokens else "app"


def load_tokens(config_path: Path = BRAND_CONFIG_PATH) -> dict[str, str]:
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    return {
        "name": str(raw["productName"]),
        "shortName": str(raw["shortName"]),
        "tagline": str(raw["tagline"]),
        "domain": str(raw["domain"]),
        "contactEmail": str(raw["contactEmail"]),
        "accentColour": str(raw["accentColour"]),
        "credits": str(raw["credits"]["text"]),
        "copyrightOwner": str(raw["copyrightOwner"]),
        "slug": _slugify(str(raw["productName"])),
    }


def collect_target_files(paths: list[str] | None = None) -> list[Path]:
    if paths:
        return [Path(p) if Path(p).is_absolute() else REPO_ROOT / p for p in paths]

    targets: list[Path] = []
    readme = REPO_ROOT / "README.md"
    if readme.is_file():
        targets.append(readme)
    docs_dir = REPO_ROOT / "docs"
    if docs_dir.is_dir():
        targets.extend(sorted(docs_dir.rglob("*.md")))
    return targets


def sync_file(file_path: Path, tokens: dict[str, str], *, check_only: bool) -> bool:
    original = file_path.read_text(encoding="utf-8")

    def _replace(match: re.Match[str]) -> str:
        open_tag, key, _body, close_tag = match.groups()
        if key not in tokens:
            raise KeyError(f"Unknown brand block key {key!r} in {file_path}")
        return f"{open_tag}{tokens[key]}{close_tag}"

    updated = BLOCK_RE.sub(_replace, original)
    if updated == original:
        return False

    if not check_only:
        file_path.write_text(updated, encoding="utf-8")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Sync marked brand blocks in README/docs from brand.config.json."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify marked blocks match brand.config.json without writing files.",
    )
    parser.add_argument(
        "paths",
        nargs="*",
        help="Optional file paths to sync (defaults to README.md and docs/*.md).",
    )
    args = parser.parse_args()

    tokens = load_tokens()
    targets = collect_target_files(args.paths)
    changed: list[Path] = []

    for target in targets:
        if not target.is_file():
            continue
        if sync_file(target, tokens, check_only=args.check):
            changed.append(target)

    if args.check:
        if changed:
            for path in changed:
                rel = path.relative_to(REPO_ROOT) if path.is_relative_to(REPO_ROOT) else path
                print(f"OUT OF SYNC: {rel} (run python3 scripts/sync-brand.py)", file=sys.stderr)
            return 1
        print(f"Brand sync check passed ({len(targets)} file(s) checked).")
        return 0

    print(f"Synced {len(changed)} file(s) from brand.config.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
