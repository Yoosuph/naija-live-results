from __future__ import annotations

import difflib
import json
import re
from dataclasses import dataclass
from pathlib import Path

from app.config import APP_DATA_DIR

STATE_ALIASES: dict[str, str] = {
    "abuja": "fct",
    "fct": "fct",
    "fct abuja": "fct",
    "federal capital territory": "fct",
    "akwa ibom": "akwa-ibom",
    "akwaibom": "akwa-ibom",
    "cross river": "cross-river",
    "crossriver": "cross-river",
    "nassarawa": "nasarawa",
    "nasarawa": "nasarawa",
    "plateu": "plateau",
}

LGA_ALIASES: dict[tuple[str, str], str] = {
    ("fct", "amac"): "municipal-area-council",
    ("fct", "abuja municipal"): "municipal-area-council",
    ("fct", "abuja municipal area council"): "municipal-area-council",
    ("fct", "municipal"): "municipal-area-council",
    ("nasarawa", "nassarawa"): "nasarawa",
    ("lagos", "eti osa"): "eti-osa",
    ("lagos", "ibeju lekki"): "ibeju-lekki",
    ("lagos", "ifako ijaye"): "ifako-ijaye",
    ("lagos", "ifako ijaiye"): "ifako-ijaye",
    ("lagos", "somolu"): "shomolu",
    ("lagos", "ajeromi ifelodun"): "ajeromi-ifelodun",
    ("kano", "kano municipal"): "kano-municipal",
    ("rivers", "port harcourt"): "port-harcourt",
}


def _clean_token(value: str) -> str:
    text = value.strip().lower()
    text = text.replace("&", " and ")
    text = re.sub(r"[.\'’]", "", text)
    text = re.sub(r"[-_/]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def slugify(value: str) -> str:
    cleaned = _clean_token(value)
    return re.sub(r"\s+", "-", cleaned)


@dataclass(frozen=True, slots=True)
class NormalisedUnit:
    state_slug: str
    state_name: str
    lga_slug: str | None
    lga_name: str | None
    ward_slug: str | None
    pu_code: str | None


class UnitNormalisationError(ValueError):
    """Raised when a raw administrative unit cannot be mapped cleanly."""


class AdminUnitNormaliser:
    """Fuzzy-matches Nigerian states and LGAs against admin-units.json."""

    def __init__(self, admin_units_path: Path | None = None) -> None:
        path = admin_units_path or (APP_DATA_DIR / "admin-units.json")
        with path.open("r", encoding="utf-8") as fh:
            self._raw: dict[str, dict] = json.load(fh)

        self._state_lookup: dict[str, str] = {}
        self._state_names: dict[str, str] = {}
        self._lga_lookup_by_state: dict[str, dict[str, tuple[str, str]]] = {}

        for state_slug, info in self._raw.items():
            state_name = info["name"]
            self._state_names[state_slug] = state_name
            self._state_lookup[state_slug] = state_slug
            self._state_lookup[_clean_token(state_slug)] = state_slug
            self._state_lookup[_clean_token(state_name)] = state_slug
            self._state_lookup[_clean_token(f"{state_name} state")] = state_slug

            lga_map: dict[str, tuple[str, str]] = {}
            for lga in info.get("lgas", []):
                lga_slug = lga["slug"]
                lga_name = lga["name"]
                lga_map[lga_slug] = (lga_slug, lga_name)
                lga_map[_clean_token(lga_slug)] = (lga_slug, lga_name)
                lga_map[_clean_token(lga_name)] = (lga_slug, lga_name)
            self._lga_lookup_by_state[state_slug] = lga_map

        for alias, target in STATE_ALIASES.items():
            if target in self._raw:
                self._state_lookup[_clean_token(alias)] = target

    def resolve_state(self, raw_state: str | None) -> tuple[str, str]:
        if not raw_state or not raw_state.strip():
            raise UnitNormalisationError("Missing state name")
        cleaned = _clean_token(raw_state)
        if cleaned.endswith(" state") and cleaned != "state":
            stripped = cleaned.removesuffix(" state").strip()
        else:
            stripped = cleaned

        for candidate_key in (raw_state.strip().lower(), cleaned, stripped):
            if candidate_key in self._state_lookup:
                slug = self._state_lookup[candidate_key]
                return slug, self._state_names[slug]
            if candidate_key in STATE_ALIASES:
                slug = STATE_ALIASES[candidate_key]
                return slug, self._state_names[slug]

        matches = difflib.get_close_matches(
            stripped,
            list(self._state_lookup.keys()),
            n=1,
            cutoff=0.82,
        )
        if matches:
            slug = self._state_lookup[matches[0]]
            return slug, self._state_names[slug]

        raise UnitNormalisationError(f"Unknown state: {raw_state!r}")

    def resolve_lga(self, state_slug: str, raw_lga: str | None) -> tuple[str, str]:
        if not raw_lga or not raw_lga.strip():
            raise UnitNormalisationError(f"Missing LGA name for state {state_slug}")
        lga_map = self._lga_lookup_by_state.get(state_slug)
        if not lga_map:
            raise UnitNormalisationError(f"Unknown state slug: {state_slug}")

        cleaned = _clean_token(raw_lga)
        for suffix in (" lga", " local government", " area council"):
            if cleaned.endswith(suffix):
                cleaned = cleaned.removesuffix(suffix).strip()

        if (state_slug, cleaned) in LGA_ALIASES:
            alias_slug = LGA_ALIASES[(state_slug, cleaned)]
            if alias_slug in lga_map:
                return lga_map[alias_slug]

        for key in (raw_lga.strip().lower(), cleaned):
            if key in lga_map:
                return lga_map[key]

        matches = difflib.get_close_matches(cleaned, list(lga_map.keys()), n=1, cutoff=0.84)
        if matches:
            return lga_map[matches[0]]

        raise UnitNormalisationError(f"Unknown LGA {raw_lga!r} in state {state_slug!r}")

    def normalise_ward(self, raw_ward: str | None) -> str | None:
        if not raw_ward or not raw_ward.strip():
            return None
        return slugify(raw_ward)

    def normalise_pu(self, raw_pu: str | None) -> str | None:
        if not raw_pu or not raw_pu.strip():
            return None
        text = raw_pu.strip().upper()
        match = re.match(r"^(?:PU[\s\-_]*)?(\d{1,3})$", text)
        if match:
            return f"PU {int(match.group(1)):03d}"
        return re.sub(r"\s+", " ", text)

    def normalise(
        self,
        *,
        state: str | None,
        lga: str | None = None,
        ward: str | None = None,
        pu: str | None = None,
        require_lga: bool = True,
    ) -> NormalisedUnit:
        state_slug, state_name = self.resolve_state(state)
        lga_slug: str | None = None
        lga_name: str | None = None
        if lga is not None and lga.strip():
            lga_slug, lga_name = self.resolve_lga(state_slug, lga)
        elif require_lga:
            raise UnitNormalisationError(f"LGA is required for state {state_slug}")

        return NormalisedUnit(
            state_slug=state_slug,
            state_name=state_name,
            lga_slug=lga_slug,
            lga_name=lga_name,
            ward_slug=self.normalise_ward(ward),
            pu_code=self.normalise_pu(pu),
        )
