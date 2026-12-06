import type { CallStatus, PartyMeta } from "./types";

export const NO_RESULTS_FILL = "#E5E5E5";
export const NO_RESULTS_STROKE = "#FFFFFF";
export const TOO_EARLY_FILL = "#E5E5E5";

export const DEFAULT_PARTY_PALETTE: Record<string, { color: string; tint: string }> = {
  APC: { color: "#2F6EA6", tint: "#D6E3F0" },
  PDP: { color: "#3E8A55", tint: "#D9EBDD" },
  LP: { color: "#B5443B", tint: "#F2D9D6" },
  NNPP: { color: "#C98A2B", tint: "#F3E6CF" },
  ADC: { color: "#6E5A8F", tint: "#E3DEEC" },
  APGA: { color: "#A89A2E", tint: "#EEEBD2" },
  SDP: { color: "#2F8C8A", tint: "#D5EAE9" },
  YPP: { color: "#5A6470", tint: "#E1E3E6" },
  Others: { color: "#8C8C8C", tint: "#E6E6E6" },
};

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function parseHexColor(hex: string): RgbColor {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt((clean[0] ?? "8") + (clean[0] ?? "8"), 16);
    const g = parseInt((clean[1] ?? "8") + (clean[1] ?? "8"), 16);
    const b = parseInt((clean[2] ?? "8") + (clean[2] ?? "8"), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  return { r: 140, g: 140, b: 140 }; // #8C8C8C fallback
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Mix a hex colour toward white (#FFFFFF).
 * intensity = 0.0 -> pure white, 1.0 -> pure base hex colour.
 */
export function tintHexColor(hex: string, intensity: number): string {
  const clamped = Math.max(0, Math.min(1, intensity));
  const base = parseHexColor(hex);
  const r = 255 + (base.r - 255) * clamped;
  const g = 255 + (base.g - 255) * clamped;
  const b = 255 + (base.b - 255) * clamped;
  return rgbToHex({ r, g, b });
}

export function resolvePartyColors(
  partyCode: string | null | undefined,
  partiesMap?: Record<string, PartyMeta>,
  fallbackColor?: string | null,
  fallbackTint?: string | null
): { color: string; tint: string } {
  if (partyCode && partiesMap && partiesMap[partyCode]) {
    return {
      color: partiesMap[partyCode].color,
      tint: partiesMap[partyCode].tint,
    };
  }
  if (partyCode && DEFAULT_PARTY_PALETTE[partyCode]) {
    return {
      color: fallbackColor || DEFAULT_PARTY_PALETTE[partyCode].color,
      tint: fallbackTint || DEFAULT_PARTY_PALETTE[partyCode].tint,
    };
  }
  const color = fallbackColor || "#8C8C8C";
  const tint = fallbackTint || tintHexColor(color, 0.25);
  return { color, tint };
}

/**
 * Newsroom flat-fill choropleth rules:
 * - no_results / too_early_to_call -> #E5E5E5 (too_early adds diagonal hatch overlay)
 * - leading -> lighter party tint
 * - called / declared (projected/declared winner) -> full party colour
 */
export function getUnitFillColor(options: {
  leaderColor: string | null | undefined;
  leaderTint?: string | null | undefined;
  callStatus: CallStatus;
}): string {
  const { leaderColor, leaderTint, callStatus } = options;
  if (callStatus === "no_results" || callStatus === "too_early_to_call" || !leaderColor) {
    return NO_RESULTS_FILL;
  }
  if (callStatus === "called" || callStatus === "declared") {
    return leaderColor;
  }
  return leaderTint || tintHexColor(leaderColor, 0.25);
}

/**
 * Determine accessible foreground text colour (#333333 or #FFFFFF) for a given hex background.
 */
export function getContrastTextColor(bgHex: string): "#333333" | "#FFFFFF" {
  const { r, g, b } = parseHexColor(bgHex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#333333" : "#FFFFFF";
}
