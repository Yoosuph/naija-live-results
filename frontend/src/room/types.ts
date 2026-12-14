// Shapes returned by the room read API (backend/app/situation/room/api.py).

export type DayStatus = "draft" | "rehearsal" | "live" | "closed";
export type MapStatus =
  | "none"
  | "checked_in"
  | "opened"
  | "closed"
  | "result_in"
  | "silent"
  | "incident";
export type Severity = "critical" | "high" | "medium" | "low";
export type CountState = "single" | "verified" | "corrected" | "conflict";

export interface RoomDayInfo {
  slug: string;
  name: string;
  date: string;
  status: DayStatus;
}

export interface RoomRace {
  id: number;
  name: string;
  office: string;
  scope_label: string;
  pus_expected: number;
}

export interface RoomDayResponse {
  day: RoomDayInfo | null;
  races: RoomRace[];
  our_party?: string;
}

export interface RoomTotals {
  pus_reported: number;
  pus_expected: number;
  reported_share: number | null;
  registered: number;
  accredited: number;
  rejected: number;
  total_valid: number;
  total_used: number;
  votes: Record<string, number>;
  turnout: number | null;
  leader: string | null;
  our_share: number | null;
}

export interface LgaRuleRow {
  lga_slug: string;
  share: number | null;
  met: boolean;
  provisional: boolean;
}

export interface RoomIncident {
  uuid: string;
  unit_code: string;
  unit_name: string;
  lga_name: string | null;
  category: string;
  severity: Severity;
  description: string;
  ongoing: boolean;
  server_time: string;
  status: "open" | "acknowledged" | "escalated" | "resolved";
  assignee: string | null;
}

export interface RoomOverview {
  day: RoomDayInfo;
  race: RoomRace | null;
  our_party: string;
  watermark: string;
  lgas: { slug: string; code: string; name: string }[];
  totals: RoomTotals;
  by_lga: Record<string, RoomTotals>;
  lga_rule: {
    rows: LgaRuleRow[];
    met_count: number;
    provisional_met_count: number;
    needed: number;
    total_lgas: number;
  };
  coverage_counts: Record<string, number>;
  incidents_open: Record<Severity, number>;
  latest_critical: RoomIncident[];
  conflicts: number;
  set_aside: number;
}

/** [code, map status, furthest stage, silent, open incident severity] */
export type CoverageUnitRow = [string, MapStatus, string | null, boolean, Severity | null];

export interface RoomCoverage {
  day: RoomDayInfo;
  units: CoverageUnitRow[];
  stages: string[];
  by_lga: Record<string, Record<string, number>>;
  watermark: string;
}

export interface RoomFeedItem {
  id: number;
  uuid: string;
  type: string;
  level: string;
  unit_code: string;
  unit_name: string;
  lga_name: string | null;
  server_time: string;
  severity: Severity | null;
  quarantined: boolean;
  summary: string | null;
}

export interface RoomFeed {
  items: RoomFeedItem[];
  watermark: string;
}
