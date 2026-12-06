import { formatNumber } from "./format";
import type { PuLocationTier } from "./types";

export type { PuLocationTier };

export const PU_TIER_ORDER: readonly PuLocationTier[] = [
  "verified",
  "corrected",
  "place",
  "ward",
  "lga",
];

// Draw order in SVG: estimates underneath verified dots
export const PU_TIER_DRAW_ORDER: Record<PuLocationTier, number> = {
  lga: 0,
  ward: 1,
  place: 2,
  corrected: 3,
  verified: 4,
};

export interface PuDirectoryEntry {
  code: string;
  name: string;
  wardCode: string;
  lat: number | null;
  lon: number | null;
  tier: PuLocationTier | null;
  src: string | null;
  /** @deprecated Legacy v1 field kept for backward compatibility */
  loc: "ward" | "lga" | null;
}

export interface PuCoverageSummary {
  total: number;
  located: number;
  unlocated: number;
  byTier: Record<PuLocationTier, number>;
  hasOsmPlace: boolean;
}

export interface PuDotStyle {
  radius: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  hasRing: boolean;
  ringRadius: number;
  ringStroke: string;
  ringStrokeWidth: number;
}

interface RawPuDirectoryPayload {
  fields?: unknown;
  rows?: unknown;
}

const puDirectoryCache = new Map<string, PuDirectoryEntry[]>();

export function clearPuDirectoryCache(): void {
  puDirectoryCache.clear();
}

export function isPuLocationTier(value: unknown): value is PuLocationTier {
  return (
    value === "verified" ||
    value === "corrected" ||
    value === "place" ||
    value === "ward" ||
    value === "lga"
  );
}

export function puCodeToSlug(code: string): string {
  return encodeURIComponent(code.trim().replace(/\//g, "-"));
}

export function puSlugToCode(slug: string): string {
  let decoded = slug.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw slug if malformed percent encoding
  }
  if (!decoded.includes("/") && /^\d+(?:-\d+)+$/.test(decoded)) {
    return decoded.replace(/-/g, "/");
  }
  return decoded;
}

export function parsePuDirectoryJson(raw: unknown): PuDirectoryEntry[] {
  if (!raw || typeof raw !== "object") {
    return [];
  }
  const payload = raw as RawPuDirectoryPayload;
  const fields = Array.isArray(payload.fields)
    ? payload.fields.map((f) => String(f))
    : ["code", "name", "ward_code", "lat", "lon", "tier", "src"];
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
  const tierColIdx = fields.indexOf("tier");
  const locColIdx = fields.indexOf("loc");
  const srcColIdx = fields.indexOf("src");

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
    const hasCoords = lat !== null && lon !== null;

    let tier: PuLocationTier | null = null;
    if (tierColIdx >= 0 && isPuLocationTier(row[tierColIdx])) {
      tier = row[tierColIdx];
    } else if (locColIdx >= 0) {
      const legacyLoc = row[locColIdx];
      if (legacyLoc === "ward" || legacyLoc === "lga") {
        tier = legacyLoc;
      }
    }

    const rawSrc = srcColIdx >= 0 ? row[srcColIdx] : null;
    const src =
      typeof rawSrc === "string" && rawSrc.trim()
        ? rawSrc.trim()
        : tier === "ward" || tier === "lga"
          ? tier
          : null;

    const resolvedTier = hasCoords ? tier : null;
    const legacyLoc: "ward" | "lga" | null =
      resolvedTier === "ward" || resolvedTier === "lga" ? resolvedTier : null;

    entries.push({
      code: String(rawCode),
      name: String(rawName),
      wardCode: rawWard != null ? String(rawWard) : "",
      lat: hasCoords ? lat : null,
      lon: hasCoords ? lon : null,
      tier: resolvedTier,
      src: hasCoords ? src : null,
      loc: legacyLoc,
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

export function sortPusForDrawing(entries: PuDirectoryEntry[]): PuDirectoryEntry[] {
  return [...entries].sort((a, b) => {
    const da = a.tier ? PU_TIER_DRAW_ORDER[a.tier] : -1;
    const db = b.tier ? PU_TIER_DRAW_ORDER[b.tier] : -1;
    if (da !== db) return da - db;
    return a.code.localeCompare(b.code);
  });
}

export function computePuCoverage(entries: PuDirectoryEntry[]): PuCoverageSummary {
  const total = entries.length;
  const locatedEntries = getLocatedPus(entries);
  const located = locatedEntries.length;
  const byTier: Record<PuLocationTier, number> = {
    verified: 0,
    corrected: 0,
    place: 0,
    ward: 0,
    lga: 0,
  };
  let hasOsmPlace = false;
  for (const e of locatedEntries) {
    if (e.tier) {
      byTier[e.tier] += 1;
    }
    if (e.tier === "place") {
      hasOsmPlace = true;
    }
  }
  return {
    total,
    located,
    unlocated: Math.max(0, total - located),
    byTier,
    hasOsmPlace,
  };
}

export function formatPuCoverageText(
  totalOrSummary: number | PuCoverageSummary,
  locatedArg?: number
): string {
  const total = typeof totalOrSummary === "number" ? totalOrSummary : totalOrSummary.total;
  const located =
    typeof totalOrSummary === "number" ? (locatedArg ?? 0) : totalOrSummary.located;
  const byTier = typeof totalOrSummary === "number" ? null : totalOrSummary.byTier;

  if (total <= 0) {
    return "No polling units listed in the INEC directory.";
  }
  if (located <= 0) {
    return `0 of ${formatNumber(total)} polling units shown.`;
  }

  if (byTier) {
    const parts: string[] = [];
    if (byTier.verified > 0) {
      parts.push(`${formatNumber(byTier.verified)} verified`);
    }
    if (byTier.corrected > 0) {
      parts.push(`${formatNumber(byTier.corrected)} corrected`);
    }
    if (byTier.place > 0) {
      parts.push(
        `${formatNumber(byTier.place)} place-name ${byTier.place === 1 ? "estimate" : "estimates"}`
      );
    }
    if (byTier.ward > 0) {
      parts.push(
        `${formatNumber(byTier.ward)} ward-only ${byTier.ward === 1 ? "estimate" : "estimates"}`
      );
    }
    if (byTier.lga > 0) {
      parts.push(
        `${formatNumber(byTier.lga)} LGA-only ${byTier.lga === 1 ? "estimate" : "estimates"}`
      );
    }
    if (parts.length > 0) {
      return `${formatNumber(located)} of ${formatNumber(total)} polling units shown: ${parts.join(", ")}.`;
    }
  }

  return `${formatNumber(located)} of ${formatNumber(total)} polling units shown.`;
}

export function formatPuTierTooltipText(
  tier: PuLocationTier | null,
  src: string | null
): string {
  switch (tier) {
    case "verified":
      return "Location: INEC locator (verified)";
    case "corrected":
      if (src === "inec-sign") {
        return "Location: INEC locator, corrected (coordinate sign fixed)";
      }
      if (src === "inec-decimal") {
        return "Location: INEC locator, corrected (decimal point fixed)";
      }
      return "Location: INEC locator, corrected (lat/lon were swapped)";
    case "place": {
      if (src === "school") {
        return "Location: estimated from place name (school)";
      }
      if (src === "health") {
        return "Location: estimated from place name (health facility)";
      }
      if (src === "osm") {
        return "Location: estimated from place name (OpenStreetMap)";
      }
      if (src === "sibling") {
        return "Location: estimated from place name (sibling INEC location)";
      }
      if (src) {
        return `Location: estimated from place name (${src})`;
      }
      return "Location: estimated from place name";
    }
    case "ward":
      return "Location: estimated, somewhere in this ward";
    case "lga":
      return "Location: estimated, somewhere in this LGA";
    default:
      return "Location: no checked coordinate";
  }
}

export function formatPuTierShortLabel(
  tier: PuLocationTier | null,
  src: string | null
): string {
  switch (tier) {
    case "verified":
      return "INEC verified";
    case "corrected":
      return "INEC corrected";
    case "place":
      if (src === "school") return "Place (school)";
      if (src === "health") return "Place (health)";
      if (src === "osm") return "Place (OSM)";
      if (src === "sibling") return "Place (sibling)";
      return "Place estimate";
    case "ward":
      return "Ward estimate";
    case "lga":
      return "LGA estimate";
    default:
      return "No location";
  }
}

export function getPuDotStyle(
  tier: PuLocationTier | null,
  isActive = false
): PuDotStyle {
  switch (tier) {
    case "corrected":
      return {
        radius: isActive ? 3.8 : 2.5,
        fill: isActive ? "#000000" : "#333333",
        stroke: "#FFFFFF",
        strokeWidth: 1,
        hasRing: true,
        ringRadius: isActive ? 5.4 : 4.1,
        ringStroke: isActive ? "#000000" : "#333333",
        ringStrokeWidth: 0.9,
      };
    case "place":
      return {
        radius: isActive ? 3.6 : 2.3,
        fill: isActive ? "#333333" : "#767676",
        stroke: "#FFFFFF",
        strokeWidth: 0.9,
        hasRing: false,
        ringRadius: 0,
        ringStroke: "none",
        ringStrokeWidth: 0,
      };
    case "ward":
      return {
        radius: isActive ? 3.1 : 1.8,
        fill: "#FFFFFF",
        stroke: isActive ? "#000000" : "#666666",
        strokeWidth: 1.0,
        hasRing: false,
        ringRadius: 0,
        ringStroke: "none",
        ringStrokeWidth: 0,
      };
    case "lga":
      return {
        radius: isActive ? 3.1 : 1.8,
        fill: "#FFFFFF",
        stroke: isActive ? "#000000" : "#888888",
        strokeWidth: 1.0,
        hasRing: false,
        ringRadius: 0,
        ringStroke: "none",
        ringStrokeWidth: 0,
      };
    case "verified":
    default:
      return {
        radius: isActive ? 3.8 : 2.5,
        fill: isActive ? "#000000" : "#333333",
        stroke: "#FFFFFF",
        strokeWidth: 1,
        hasRing: false,
        ringRadius: 0,
        ringStroke: "none",
        ringStrokeWidth: 0,
      };
  }
}

export const PU_TIER_LEGEND_ITEMS: ReadonlyArray<{
  tier: PuLocationTier;
  label: string;
}> = [
  { tier: "verified", label: "INEC verified" },
  { tier: "corrected", label: "INEC corrected" },
  { tier: "place", label: "Place-name estimate" },
  { tier: "ward", label: "Ward-only estimate" },
  { tier: "lga", label: "LGA-only estimate" },
];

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
