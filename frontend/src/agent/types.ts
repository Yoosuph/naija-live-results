// Shapes sent by the backend's /api/agent routes. Keys are snake_case exactly as sent.

export type AgentRole = "pu" | "ward" | "lga";
export type ReportType =
  | "checkin"
  | "opening"
  | "accreditation"
  | "incident"
  | "close"
  | "result"
  | "collation";
/** Report types each role may send; mirrors backend REPORT_TYPES_BY_ROLE. */
export const REPORT_TYPES_BY_ROLE: Record<AgentRole, readonly ReportType[]> = {
  pu: ["checkin", "opening", "accreditation", "incident", "close", "result"],
  ward: ["checkin", "incident", "collation"],
  lga: ["checkin", "incident", "collation"],
};

export type DayStatus = "setup" | "rehearsal" | "live" | "closed";

export interface UnitInfo {
  level: AgentRole;
  code: string;
  name: string;
  lga_slug: string;
  lga_name: string;
  ward_slug: string | null;
  ward_name: string | null;
  lat: number | null;
  lon: number | null;
}

export interface BallotCandidate {
  id: number;
  party: string;
  name: string;
}

export interface RaceBallot {
  id: number;
  office: string;
  name: string;
  candidates: BallotCandidate[];
}

export interface ElectionDayInfo {
  slug: string;
  name: string;
  date: string;
  status: DayStatus;
}

export interface Ballot {
  unit: UnitInfo;
  election_day: ElectionDayInfo | null;
  races: RaceBallot[];
  report_types: ReportType[];
}

export interface AgentProfile {
  id: number;
  full_name: string;
  role: AgentRole;
  assignment_code: string;
  is_reserve: boolean;
}

export interface AgentMe extends Ballot {
  agent: AgentProfile;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  me: AgentMe;
}

export interface ReportIn {
  uuid: string;
  type: ReportType;
  race_id?: number | null;
  device_time: string;
  lat?: number | null;
  lon?: number | null;
  accuracy_m?: number | null;
  supersedes_uuid?: string | null;
  payload: Record<string, unknown>;
  /** Day slug and mode the phone saw when the report was made (server refuses a mismatch). */
  election_day?: string | null;
  rehearsal?: boolean | null;
}

export interface ReportAck {
  uuid: string;
  flags: string[];
  server_time: string;
  created: boolean;
  /** True when the server kept the report but set it aside for the desk (wrong day). */
  quarantined?: boolean;
  quarantine_reason?: string | null;
}

export interface MyReport {
  uuid: string;
  type: ReportType;
  race_id: number | null;
  unit_code: string;
  server_time: string;
  flags: string[];
  supersedes_uuid: string | null;
  evidence_count: number;
  entered_by_agent_id: number | null;
  quarantined?: boolean;
}

export interface TeamMember {
  id: number;
  full_name: string;
  phone: string;
  role: AgentRole;
  assignment_code: string;
  unit_name: string | null;
  is_reserve: boolean;
  last_report_type: ReportType | null;
  last_report_at: string | null;
  has_result: boolean;
}

export type EvidenceKind = "photo" | "video" | "audio";
export type EvidenceVariant = "original" | "preview";

export interface EvidenceMeta {
  uuid: string;
  reportUuid: string;
  kind: EvidenceKind;
  variant: EvidenceVariant;
  contentType: string;
  captureTime?: string;
}

export interface EvidenceAck {
  uuid: string;
  sha256: string;
  size_bytes: number;
  created: boolean;
}
