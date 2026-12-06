export type CallStatus =
  | "no_results"
  | "too_early_to_call"
  | "leading"
  | "called"
  | "declared";

export type DataStatus =
  | "unofficial"
  | "verified"
  | "rejected"
  | "conflict"
  | "quarantined"
  | "no_results";

export interface PartyMeta {
  code: string;
  name: string;
  color: string;
  tint: string;
  text_color: string;
}

export interface PartiesPayload {
  note: string;
  parties: PartyMeta[];
}

export interface RaceSummary {
  id: number;
  slug: string;
  office: string;
  name: string;
  scope: string;
  state_slug: string | null;
  district_name?: string | null;
  election_id?: number;
  election_slug?: string | null;
  election_name?: string | null;
  cycle?: number | null;
  status: string;
  declared_by_inec: boolean;
  called_candidate_id?: number | null;
  units_reported: number;
  units_expected: number;
  reporting_pct: number;
  last_updated: string;
  last_updated_wat: string | null;
  last_updated_time_wat?: string | null;
}

export interface ElectionItem {
  id: number;
  slug: string;
  name: string;
  date: string;
  type: string;
  cycle: number;
  status: string;
  is_demo: boolean;
  races: RaceSummary[];
}

export interface CandidateResult {
  id: number;
  name: string;
  party: string;
  party_name: string;
  party_color: string;
  party_tint?: string;
  initials: string;
  votes: number;
  pct: number;
  previous_votes: number;
  previous_pct: number;
  change_vs_previous_pct: number;
  is_leader: boolean;
}

export interface UnitResult {
  slug: string;
  name: string;
  iso?: string | null;
  inec_code?: string | null;
  state_slug: string | null;
  lga_slug: string | null;
  ward_slug: string | null;
  pu_code: string | null;
  registered_voters: number;
  accredited_voters: number;
  valid_votes: number;
  rejected_votes: number;
  total_votes_cast: number;
  units_reported: number;
  units_expected: number;
  reporting_pct: number;
  turnout_pct: number;
  status: DataStatus;
  source_id: string | null;
  source_name: string | null;
  source_url: string | null;
  confidence: number;
  leader_candidate_id: number | null;
  leader_name: string | null;
  leader_party: string | null;
  leader_color: string;
  leader_tint?: string;
  leader_votes: number;
  leader_pct: number;
  runner_up_party: string | null;
  margin_votes: number;
  margin_pct: number;
  is_tie: boolean;
  call_status: CallStatus;
  votes_by_candidate: Record<string, number>;
  votes_by_party: Record<string, number>;
  updated_at?: string;
  updated_at_wat?: string | null;
  polling_units?: UnitResult[];
}

export interface PresidentialRuleCandidate {
  candidate_id: number;
  name: string;
  party: string;
  party_color: string;
  party_tint?: string;
  total_votes: number;
  national_pct: number;
  states_25pct_count: number;
  states_25pct_slugs: string[];
  fct_25pct: boolean;
  has_plurality: boolean;
  satisfies_rule: boolean;
}

export interface PresidentialRuleSummary {
  required_states: number;
  total_states: number;
  leader_id: number | null;
  winner_satisfies_rule: boolean;
  runoff_possible: boolean;
  status_note: string;
  candidates: PresidentialRuleCandidate[];
}

export interface SourceSummary {
  source_id: string;
  source_kind: string;
  source_name: string;
  source_url: string;
  total_datapoints: number;
  verified_count: number;
  unofficial_count: number;
  conflict_count: number;
  rejected_count: number;
  last_fetched_at: string;
  last_fetched_at_wat: string | null;
}

export interface ResultsPayload {
  race: RaceSummary;
  level: "national" | "state" | "lga" | "ward";
  state: { slug: string; name: string; iso: string } | null;
  lga: { slug: string; name: string } | null;
  ward?: { slug: string; name: string; inec_code: string | null } | null;
  summary: UnitResult;
  candidates: CandidateResult[];
  units: UnitResult[];
  presidential_rule: PresidentialRuleSummary | null;
  sources: SourceSummary[];
}

export interface AdminUnitsEntry {
  name: string;
  iso: string;
  lgas: Array<{ name: string; slug: string }>;
}

export type AdminUnitsMap = Record<string, AdminUnitsEntry>;

export interface AdminDataPoint {
  id: number;
  race_id: number;
  race_name: string | null;
  level: string;
  state_slug: string;
  lga_slug: string | null;
  ward_slug: string | null;
  pu_code: string | null;
  candidate_id: number;
  candidate_name: string | null;
  party: string | null;
  votes: number;
  source_id: string;
  source_kind: string;
  source_name: string;
  source_url: string;
  fetched_at: string;
  fetched_at_wat: string | null;
  confidence: number;
  status: string;
  conflict_key: string | null;
  quarantine_reasons?: string[];
  verified_by: string | null;
  verified_at: string | null;
  notes: string | null;
}

export interface AdminUserInfo {
  id: number;
  username: string;
  role: "viewer" | "reviewer" | "admin";
  is_active?: boolean;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: AdminUserInfo;
}

export interface SourceCircuitEntry {
  source_id: string;
  source_name: string;
  source_kind: string;
  base_url: string | null;
  circuit_state: "closed" | "half_open" | "open";
  failure_count: number;
  consecutive_successes: number;
  last_failure_at: string | null;
  opened_at: string | null;
  next_retry_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  total_successes: number;
  total_failures: number;
  total_quarantines: number;
}

export interface AdminConflictGroup {
  conflict_key: string;
  options: AdminDataPoint[];
}

export interface UnmappedUnitEntry {
  id: number;
  source_id: string;
  raw_state: string;
  raw_lga: string | null;
  raw_ward: string | null;
  raw_pu: string | null;
  reason: string;
  created_at: string;
  created_at_wat: string | null;
}

export interface AuditLogEntry {
  id: number;
  action: string;
  datapoint_id: number | null;
  actor: string;
  actor_role?: string | null;
  details: string;
  created_at: string;
  created_at_wat: string | null;
}

export interface AdminReviewPayload {
  datapoints: AdminDataPoint[];
  conflicts: AdminConflictGroup[];
  quarantined?: AdminDataPoint[];
  unmapped_units: UnmappedUnitEntry[];
  audit_logs: AuditLogEntry[];
}

export interface GeoFeatureProperties {
  name: string;
  slug: string | null;
  iso?: string;
  inec_code?: string | null;
  grid3_name?: string;
  state?: string;
  stateISO?: string;
}
