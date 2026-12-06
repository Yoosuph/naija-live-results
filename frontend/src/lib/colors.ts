import type { CallStatus } from "./types";

export const NO_RESULTS_FILL = "#CBD5E1";
export const NO_RESULTS_STROKE = "#94A3B8";
export const TOO_EARLY_FILL = "#E2E8F0";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export type MarginTier = "narrow" | "moderate" | "strong" | "landslide" | "none";

export function parseHexColor(hex: string): RgbColor {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt((clean[0] ?? "9") + (clean[0] ?? "9"), 16);
    const g = parseInt((clean[1] ?? "9") + (clean[1] ?? "9"), 16);
    const b = parseInt((clean[2] ?? "9") + (clean[2] ?? "9"), 16);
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
  return { r: 149, g: 165, b: 166 }; // #95A5A6 fallback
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
 * mixRatio = 0.0 -> pure white, 1.0 -> pure base hex colour.
 */
export function tintHexColor(hex: string, intensity: number): string {
  const clamped = Math.max(0, Math.min(1, intensity));
  const base = parseHexColor(hex);
  const r = 255 + (base.r - 255) * clamped;
  const g = 255 + (base.g - 255) * clamped;
  const b = 255 + (base.b - 255) * clamped;
  return rgbToHex({ r, g, b });
}

export function getMarginTier(marginPct: number, callStatus: CallStatus): MarginTier {
  if (callStatus === "no_results") return "none";
  if (marginPct < 5) return "narrow";
  if (marginPct < 15) return "moderate";
  if (marginPct < 30) return "strong";
  return "landslide";
}

/**
 * Map a lead margin percentage to an intensity factor in [0.42, 1.0].
 * Narrow leads render lighter (more accessible contrast between close & blowout units).
 */
export function marginToIntensity(marginPct: number, callStatus: CallStatus): number {
  if (callStatus === "no_results") return 0;
  if (callStatus === "too_early_to_call") return 0.42;
  if (marginPct < 5) return 0.48;
  if (marginPct < 15) return 0.68;
  if (marginPct < 30) return 0.85;
  return 1.0;
}

export function getUnitFillColor(options: {
  leaderColor: string | null | undefined;
  marginPct: number;
  callStatus: CallStatus;
}): string {
  const { leaderColor, marginPct, callStatus } = options;
  if (callStatus === "no_results" || !leaderColor) {
    return NO_RESULTS_FILL;
  }
  const intensity = marginToIntensity(marginPct, callStatus);
  return tintHexColor(leaderColor, intensity);
}

/**
 * Determine accessible foreground text colour (#0E1F35 or #FFFFFF) for a given hex background.
 */
export function getContrastTextColor(bgHex: string): "#0E1F35" | "#FFFFFF" {
  const { r, g, b } = parseHexColor(bgHex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#0E1F35" : "#FFFFFF";
}

export interface MarginLegendStop {
  label: string;
  intensity: number;
}

export const MARGIN_LEGEND_STOPS: MarginLegendStop[] = [
  { label: "<5% lead", intensity: 0.48 },
  { label: "5–15%", intensity: 0.68 },
  { label: "15–30%", intensity: 0.85 },
  { label: "30%+", intensity: 1.0 },
];
