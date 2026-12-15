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
  /** null while the LGA has no counted results. */
  met: boolean | null;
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
  /** Waiting for the desk's review (made for another day, …): an alarm, never counted. */
  set_aside?: boolean;
}

export interface RoomOverview {
  day: RoomDayInfo;
  race: RoomRace | null;
  our_party: string;
  watermark: string;
  lgas: RoomLga[];
  totals: RoomTotals;
  by_lga: Record<string, RoomTotals>;
  /** The 25%-in-two-thirds spread rule; null for races it does not apply to. */
  lga_rule: {
    rows: LgaRuleRow[];
    met_count: number;
    provisional_met_count: number;
    needed: number;
    total_lgas: number;
  } | null;
  coverage_counts: Record<string, number>;
  incidents_open: Record<Severity, number>;
  latest_critical: RoomIncident[];
  /** Critical incidents still "open": nobody at the desk has acknowledged or escalated them. */
  critical_unacknowledged?: number;
  conflicts: number;
  set_aside: number;
}

/** [code, map status, furthest stage, silent, open incident severity] */
export type CoverageUnitRow = [
  string,
  MapStatus,
  string | null,
  boolean,
  Severity | null,
];

export interface RoomLga {
  slug: string;
  code: string;
  name: string;
}

/** An agent whose latest position is far from their unit (desk only). */
export interface RoomAgentAway {
  agent_id: number;
  name: string;
  role: string;
  unit_code: string;
  unit_name: string;
  lga_slug: string;
  unit_lat: number;
  unit_lon: number;
  lat: number;
  lon: number;
  accuracy_m: number | null;
  distance_m: number;
  report_type: string;
  server_time: string;
}

export interface RoomAgentsAway {
  far_metres: number;
  agents: RoomAgentAway[];
  watermark: string;
}

export interface RoomCoverage {
  day: RoomDayInfo;
  lgas: RoomLga[];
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

export interface RoomEvidence {
  uuid: string;
  kind: string;
  variant: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  capture_time: string | null;
  server_time: string;
}

export interface RoomDeskAction {
  id?: number;
  report_uuid?: string;
  actor_role?: string;
  kind: string;
  action: string;
  assignee: string | null;
  note: string | null;
  actor: string;
  created_at: string;
}

export interface RoomUnitReport {
  id: number;
  uuid: string;
  type: string;
  race_id: number | null;
  server_time: string;
  device_time: string | null;
  payload: Record<string, unknown>;
  flags: string[];
  supersedes_uuid: string | null;
  superseded: boolean;
  counted: boolean;
  quarantine_reason: string | null;
  is_rehearsal: boolean;
  entered_by_proxy: boolean;
  review: string | null;
  incident: { status: string; assignee: string | null } | null;
  actions: RoomDeskAction[];
  evidence: RoomEvidence[];
  /** Present for desk and admin only; never sent to the Principal. */
  agent?: { name: string; phone: string } | null;
}

export interface RoomUnit {
  day: RoomDayInfo;
  unit: {
    code: string;
    level: "lga" | "ward" | "pu";
    name: string;
    lga_name: string | null;
    ward_name: string | null;
    lat: number | null;
    lon: number | null;
  };
  coverage: { status: MapStatus; stage: string; silent: boolean } | null;
  reports: RoomUnitReport[];
  watermark: string;
}

export interface RoomIncidentItem extends RoomIncident {
  actions: RoomDeskAction[];
}

export interface RoomSetAsideItem {
  uuid: string;
  type: string;
  race_id: number | null;
  unit_code: string;
  unit_name: string;
  lga_name: string | null;
  server_time: string;
  reason: string;
  review: string | null;
  payload: Record<string, unknown>;
}
