/**
 * Pure formatting utilities for numbers, percentages, initials, and WAT (Africa/Lagos) times.
 */

const INT_FORMATTER = new Intl.NumberFormat("en-GB");

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "0";
  }
  return INT_FORMATTER.format(Math.round(value));
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "0";
  }
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}m`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return INT_FORMATTER.format(Math.round(value));
}

export function formatPct(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return `0.${"0".repeat(decimals)}%`;
  }
  return `${value.toFixed(decimals)}%`;
}

export function formatSignedPctDiff(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "0.0 pts";
  }
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(decimals)} pts`;
}

function toValidDate(input: string | Date | null | undefined): Date | null {
  if (!input) return null;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date;
}

/**
 * Format an ISO timestamp or Date as "HH:MM:SS WAT" in Africa/Lagos (UTC+1).
 */
export function formatWatTime(input: string | Date | null | undefined): string {
  const date = toValidDate(input);
  if (!date) return "--:--:-- WAT";

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const second = parts.find((p) => p.type === "second")?.value ?? "00";
  return `${hour}:${minute}:${second} WAT`;
}

/**
 * Format an ISO timestamp or Date as "HH:MM WAT" in Africa/Lagos (UTC+1).
 */
export function formatWatShortTime(input: string | Date | null | undefined): string {
  const date = toValidDate(input);
  if (!date) return "--:-- WAT";

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hour}:${minute} WAT`;
}

/**
 * Format an ISO timestamp or Date as "YYYY-MM-DD HH:MM:SS WAT" in Africa/Lagos (UTC+1).
 */
export function formatWatDateTime(input: string | Date | null | undefined): string {
  const date = toValidDate(input);
  if (!date) return "— WAT";

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value ?? "0000";
  const month = parts.find((p) => p.type === "month")?.value ?? "00";
  const day = parts.find((p) => p.type === "day")?.value ?? "00";
  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const second = parts.find((p) => p.type === "second")?.value ?? "00";
  return `${year}-${month}-${day} ${hour}:${minute}:${second} WAT`;
}

export function getInitials(name: string): string {
  const cleaned = name
    .replace(/\(.*?\)/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return "??";
  if (cleaned.length === 1) {
    return (cleaned[0] ?? "??").slice(0, 2).toUpperCase();
  }
  const first = cleaned[0]?.[0] ?? "";
  const last = cleaned[cleaned.length - 1]?.[0] ?? "";
  return `${first}${last}`.toUpperCase();
}

export function callStatusLabel(status: string): string {
  switch (status) {
    case "declared":
      return "Declared by INEC";
    case "called":
      return "Projected winner";
    case "leading":
      return "Leading";
    case "too_early_to_call":
      return "Too early to call";
    default:
      return "No results";
  }
}
