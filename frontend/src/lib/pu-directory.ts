import { formatNumber } from "./format";

export interface PuDirectoryEntry {
  code: string;
  name: string;
  wardCode: string;
  lat: number | null;
  lon: number | null;
  loc: "ward" | "lga" | null;
}

export interface PuCoverageSummary {
  total: number;
  located: number;
  unlocated: number;
}

interface RawPuDirectoryPayload {
  fields?: unknown;
  rows?: unknown;
}

const puDirectoryCache = new Map<string, PuDirectoryEntry[]>();

export function clearPuDirectoryCache(): void {
  puDirectoryCache.clear();
}

export function parsePuDirectoryJson(raw: unknown): PuDirectoryEntry[] {
  if (!raw || typeof raw !== "object") {
    return [];
  }
  const payload = raw as RawPuDirectoryPayload;
  const fields = Array.isArray(payload.fields)
    ? payload.fields.map((f) => String(f))
    : ["code", "name", "ward_code", "lat", "lon", "loc"];
  const rows = Array.isArray(payload.rows) ? payload.rows : [];

  const idxOf = (name: string, fallback: number): number => {
    const idx = fields.indexOf(name);
    return idx >= 0 ? idx : fallback;
  };

  const codeIdx = idxOf("code", 0);
  const nameIdx = idxOf("name", 1);
  const wardIdx = idxOf("ward_code", 2);
  const latIdx = idxOf("lat", 3);
  const lonIdx = idxOf("lon", 4);
  const locIdx = idxOf("loc", 5);

  const entries: PuDirectoryEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const rawCode = row[codeIdx];
    const rawName = row[nameIdx];
    const rawWard = row[wardIdx];
    if (rawCode == null || rawName == null) continue;

    const rawLat = row[latIdx];
    const rawLon = row[lonIdx];
    const lat = typeof rawLat === "number" && Number.isFinite(rawLat) ? rawLat : null;
    const lon = typeof rawLon === "number" && Number.isFinite(rawLon) ? rawLon : null;
    const rawLoc = row[locIdx];
    const loc =
      rawLoc === "ward" || rawLoc === "lga"
        ? rawLoc
        : null;

    entries.push({
      code: String(rawCode),
      name: String(rawName),
      wardCode: rawWard != null ? String(rawWard) : "",
      lat: lat !== null && lon !== null ? lat : null,
      lon: lat !== null && lon !== null ? lon : null,
      loc: lat !== null && lon !== null ? loc : null,
    });
  }
  return entries;
}

export function extractWardCodeSuffix(wardInecCodeOrSuffix: string): string {
  const trimmed = wardInecCodeOrSuffix.trim();
  if (!trimmed) return "";
  const parts = trimmed.split("/");
  return parts[parts.length - 1] ?? "";
}

export function filterPusByWardCode(
  entries: PuDirectoryEntry[],
  wardInecCodeOrSuffix: string | null | undefined
): PuDirectoryEntry[] {
  if (!wardInecCodeOrSuffix) return [];
  const trimmed = wardInecCodeOrSuffix.trim();
  if (!trimmed) return [];
  const suffix = extractWardCodeSuffix(trimmed);
  const hasFullPrefix = trimmed.includes("/");
  return entries.filter((entry) => {
    if (hasFullPrefix && entry.code.startsWith(`${trimmed}/`)) {
      return true;
    }
    return Boolean(suffix) && entry.wardCode === suffix;
  });
}

export function getLocatedPus(entries: PuDirectoryEntry[]): PuDirectoryEntry[] {
  return entries.filter(
    (entry) =>
      entry.lat !== null &&
      entry.lon !== null &&
      Number.isFinite(entry.lat) &&
      Number.isFinite(entry.lon)
  );
}

export function computePuCoverage(entries: PuDirectoryEntry[]): PuCoverageSummary {
  const total = entries.length;
  const located = getLocatedPus(entries).length;
  return {
    total,
    located,
    unlocated: Math.max(0, total - located),
  };
}

export function formatPuCoverageText(total: number, located: number): string {
  if (total <= 0) {
    return "No polling units listed in the INEC directory.";
  }
  if (located >= total) {
    return `Locations shown for ${formatNumber(located)} of ${formatNumber(total)} polling units.`;
  }
  return `Locations shown for ${formatNumber(located)} of ${formatNumber(total)} polling units. Others have no checked location.`;
}

export async function fetchPuDirectory(
  url: string,
  signal?: AbortSignal
): Promise<PuDirectoryEntry[]> {
  const cached = puDirectoryCache.get(url);
  if (cached) {
    return cached;
  }
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Failed to load polling unit directory (${res.status})`);
  }
  const raw: unknown = await res.json();
  const parsed = parsePuDirectoryJson(raw);
  puDirectoryCache.set(url, parsed);
  return parsed;
}
