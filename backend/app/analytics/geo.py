from __future__ import annotations

import csv
import gzip
import ipaddress
import json
import os
import sys
import tempfile
import threading
from bisect import bisect_right
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import maxminddb

from app.config import APP_DATA_DIR

GEOIP_DIR = APP_DATA_DIR / "geoip"
COUNTRY_MMDB_GZ = GEOIP_DIR / "dbip-country-lite.mmdb.gz"
NG_CITY_CSV_GZ = GEOIP_DIR / "dbip-city-lite-ng.csv.gz"


@dataclass(frozen=True, slots=True)
class GeoResult:
    country: str | None = None
    ng_state: str | None = None
    city: str | None = None


def _load_valid_state_names() -> set[str]:
    admin_units_path = APP_DATA_DIR / "admin-units.json"
    if not admin_units_path.is_file():
        return set()
    data = json.loads(admin_units_path.read_text(encoding="utf-8"))
    names = {str(v.get("name", "")).strip() for v in data.values() if v.get("name")}
    # FCT is normalised to "FCT Abuja" for analytics readability
    names.discard("FCT")
    names.add("FCT Abuja")
    return names


def normalise_ng_state(raw_region: str | None, valid_names: set[str] | None = None) -> str | None:
    """Normalise DB-IP Nigerian region strings (e.g. 'Oyo State' -> 'Oyo', 'FCT' -> 'FCT Abuja')."""
    if not raw_region:
        return None
    cleaned = raw_region.strip()
    if not cleaned:
        return None

    lowered = cleaned.lower()
    if lowered in ("fct", "fct abuja", "abuja", "federal capital territory"):
        return "FCT Abuja"

    if lowered.endswith(" state"):
        cleaned = cleaned[:-6].strip()

    # Common spelling variants
    if cleaned.lower() == "nassarawa":
        cleaned = "Nasarawa"
    elif cleaned.lower() == "akwa-ibom":
        cleaned = "Akwa Ibom"
    elif cleaned.lower() == "cross-river":
        cleaned = "Cross River"

    if valid_names:
        for name in valid_names:
            if name.lower() == cleaned.lower():
                return name
    return cleaned


class GeoLookup:
    """Lazy, low-memory GeoIP lookup backed by bundled DB-IP Country Lite + NG City Lite."""

    def __init__(
        self,
        *,
        mmdb_gz_path: Path = COUNTRY_MMDB_GZ,
        ng_csv_gz_path: Path = NG_CITY_CSV_GZ,
    ) -> None:
        self._mmdb_gz_path = mmdb_gz_path
        self._ng_csv_gz_path = ng_csv_gz_path
        self._lock = threading.Lock()
        self._loaded = False
        self._country_reader: maxminddb.Reader | None = None
        self._v4_starts: list[int] = []
        self._v4_ends: list[int] = []
        self._v4_states: list[str | None] = []
        self._v4_cities: list[str | None] = []
        self._v6_starts: list[int] = []
        self._v6_ends: list[int] = []
        self._v6_states: list[str | None] = []
        self._v6_cities: list[str | None] = []

    def ensure_loaded(self) -> None:
        if self._loaded:
            return
        with self._lock:
            if self._loaded:
                return
            self._load_locked()
            self._loaded = True

    def _load_locked(self) -> None:
        if self._mmdb_gz_path.is_file():
            with gzip.open(self._mmdb_gz_path, "rb") as fh:
                raw_bytes = fh.read()
            # Works on maxminddb 2.x and 3.x: unzip to a temp file, read it fully into
            # memory, then remove the file.
            with tempfile.NamedTemporaryFile(suffix=".mmdb", delete=False) as tmp:
                tmp.write(raw_bytes)
                tmp_path = tmp.name
            del raw_bytes
            try:
                self._country_reader = maxminddb.open_database(
                    tmp_path, mode=maxminddb.MODE_MEMORY
                )
            finally:
                os.unlink(tmp_path)

        valid_states = _load_valid_state_names()
        v4_rows: list[tuple[int, int, str | None, str | None]] = []
        v6_rows: list[tuple[int, int, str | None, str | None]] = []

        if self._ng_csv_gz_path.is_file():
            with gzip.open(self._ng_csv_gz_path, "rt", encoding="utf-8") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    start_raw = (row.get("ip_start") or "").strip()
                    end_raw = (row.get("ip_end") or "").strip()
                    if not start_raw or not end_raw:
                        continue
                    try:
                        ip_start = ipaddress.ip_address(start_raw)
                        ip_end = ipaddress.ip_address(end_raw)
                    except ValueError:
                        continue
                    if ip_start.version != ip_end.version:
                        continue
                    state = normalise_ng_state(row.get("region"), valid_states)
                    city_raw = (row.get("city") or "").strip()
                    state_interned = sys.intern(state) if state else None
                    city_interned = sys.intern(city_raw) if city_raw else None
                    entry = (int(ip_start), int(ip_end), state_interned, city_interned)
                    if ip_start.version == 4:
                        v4_rows.append(entry)
                    else:
                        v6_rows.append(entry)

        v4_rows.sort(key=lambda item: item[0])
        v6_rows.sort(key=lambda item: item[0])

        self._v4_starts = [r[0] for r in v4_rows]
        self._v4_ends = [r[1] for r in v4_rows]
        self._v4_states = [r[2] for r in v4_rows]
        self._v4_cities = [r[3] for r in v4_rows]

        self._v6_starts = [r[0] for r in v6_rows]
        self._v6_ends = [r[1] for r in v6_rows]
        self._v6_states = [r[2] for r in v6_rows]
        self._v6_cities = [r[3] for r in v6_rows]

    def _lookup_ng_range(
        self, ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address
    ) -> tuple[str | None, str | None]:
        ip_int = int(ip_obj)
        if ip_obj.version == 4:
            starts, ends, states, cities = (
                self._v4_starts,
                self._v4_ends,
                self._v4_states,
                self._v4_cities,
            )
        else:
            starts, ends, states, cities = (
                self._v6_starts,
                self._v6_ends,
                self._v6_states,
                self._v6_cities,
            )

        if not starts:
            return (None, None)
        idx = bisect_right(starts, ip_int) - 1
        if idx >= 0 and starts[idx] <= ip_int <= ends[idx]:
            return (states[idx], cities[idx])
        return (None, None)

    def lookup(self, ip_str: str | None) -> GeoResult:
        if not ip_str:
            return GeoResult()
        try:
            ip_obj = ipaddress.ip_address(ip_str.strip())
        except ValueError:
            return GeoResult()

        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_reserved or ip_obj.is_multicast:
            return GeoResult()

        self.ensure_loaded()

        country: str | None = None
        if self._country_reader is not None:
            record: Any = self._country_reader.get(str(ip_obj))
            if isinstance(record, dict):
                iso = (record.get("country") or {}).get("iso_code")
                if isinstance(iso, str) and iso.strip():
                    country = iso.strip().upper()

        ng_state: str | None = None
        city: str | None = None
        if country == "NG":
            ng_state, city = self._lookup_ng_range(ip_obj)
        elif country is None:
            ng_state, city = self._lookup_ng_range(ip_obj)
            if ng_state or city:
                country = "NG"

        return GeoResult(country=country, ng_state=ng_state, city=city)

    def close(self) -> None:
        with self._lock:
            if self._country_reader is not None:
                self._country_reader.close()
                self._country_reader = None
            self._loaded = False
            self._v4_starts.clear()
            self._v4_ends.clear()
            self._v4_states.clear()
            self._v4_cities.clear()
            self._v6_starts.clear()
            self._v6_ends.clear()
            self._v6_states.clear()
            self._v6_cities.clear()


geo_lookup = GeoLookup()
