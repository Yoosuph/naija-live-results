// Room number formatting. A figure with no reports is "—", never 0%.

import type { RoomTotals } from "./types";

export const DASH = "—";

export function count(n: number | null | undefined): string {
  return n === null || n === undefined ? DASH : n.toLocaleString("en-GB");
}

export function pct(share: number | null | undefined): string {
  return share === null || share === undefined
    ? DASH
    : `${(share * 100).toFixed(1)}%`;
}

/** "16.0% of PUs reported", or "—% of PUs reported" before any unit has reported. */
export function reportedText(
  t: Pick<RoomTotals, "pus_reported" | "reported_share">,
): string {
  const share = t.pus_reported > 0 ? pct(t.reported_share) : `${DASH}%`;
  return `${share} of PUs reported`;
}

export function leaderText(leader: string | null): string {
  if (!leader) return DASH;
  return leader === "tie" ? "Tie" : leader;
}

/** Votes for a party, "—" when nothing has been counted. */
export function votesFor(t: RoomTotals, party: string): string {
  return t.pus_reported > 0 ? count(t.votes[party] ?? 0) : DASH;
}

export const REPORT_TYPE_LABELS: Record<string, string> = {
  checkin: "Check-in",
  opening: "Opening",
  accreditation: "Accreditation",
  incident: "Incident",
  close: "Close of poll",
  result: "Result",
  collation: "Collation",
};
