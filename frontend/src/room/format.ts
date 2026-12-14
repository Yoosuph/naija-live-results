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

/** What each automatic check means, in the words agents see too. */
export const FLAG_LABELS: Record<string, string> = {
  over_voting: "More votes used than voters accredited",
  accredited_exceeds_registered: "More voters accredited than registered",
  party_sum_mismatch: "Party votes do not add up to total valid votes",
  total_mismatch: "Valid + rejected does not equal total used",
  high_turnout: "Turnout is above 90%",
  no_gps: "No location from the phone",
  far_from_unit: "Far from the polling unit location",
};

export function flagsText(flags: string[]): string {
  return flags.map((f) => FLAG_LABELS[f] ?? f).join("; ");
}
