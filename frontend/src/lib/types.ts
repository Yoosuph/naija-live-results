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
  | "superseded"
  | "retracted"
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
  district_slug?: string | null;
  district_name?: string | null;
  constituency_id?: number | null;
  election_id?: number;
  election_slug?: string | null;
  election_name?: string | null;
  cycle?: number | null;
  prior_election_slug?: string | null;
  baseline_label?: string | null;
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
  is_off_cycle?: boolean;
  state_slug?: string | null;
  prior_election_slug?: string | null;
  office_counts?: Record<string, number>;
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
  has_prior_baseline?: boolean;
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

export interface ConstituencyMember {
  lga_slug: string;
  lga_name: string;
  ward_slug: string | null;
  ward_name: string | null;
}

export interface ConstituencyMeta {
  id: number;
  slug: string;
  office: string;
  state_slug: string;
  name: string;
  code: string | null;
  is_demo_mapping: boolean;
  mapping_note: string;
  is_ward_split: boolean;
  split_lga_slug: string | null;
  members: ConstituencyMember[];
}

export interface ResultsPayload {
  race: RaceSummary;
  level: "national" | "constituency" | "state" | "lga" | "ward";
  state: { slug: string; name: string; iso: string } | null;
  lga: { slug: string; name: string } | null;
  ward?: { slug: string; name: string; inec_code: string | null } | null;
  constituency?: ConstituencyMeta | null;
  summary: UnitResult;
  candidates: CandidateResult[];
  units: UnitResult[];
  presidential_rule: PresidentialRuleSummary | null;
  sources: SourceSummary[];
}

export interface SeatTallyParty {
  party: string;
  party_name: string;
  party_color: string;
  party_tint: string;
  text_color: string;
  won: number;
  leading: number;
  total: number;
}

export interface SeatTally {
  total_seats: number;
  majority_threshold: number | null;
  won_total: number;
  leading_total: number;
  uncalled_total: number;
  majority_party: string | null;
  parties: SeatTallyParty[];
}

export interface ChamberStateEntry {
  slug: string;
  name: string;
  iso: string;
  state_slug: string;
  registered_voters: number;
  valid_votes: number;
  units_reported: number;
  units_expected: number;
  reporting_pct: number;
  seats_total: number;
  seats_won: number;
  seats_leading: number;
  seats_by_party: Array<{
    party: string;
    party_color: string;
    party_tint: string;
    won: number;
    leading: number;
    total: number;
  }>;
  leader_party: string | null;
  leader_name: string | null;
  leader_color: string;
  leader_tint: string;
  leader_pct: number;
  runner_up_party: string | null;
  margin_pct: number;
  call_status: CallStatus;
  status: DataStatus;
  votes_by_party: Record<string, number>;
  is_off_cycle: boolean;
  election_slug: string;
  election_date: string;
  election_cycle: number;
  race_id: number | null;
  no_assembly_note?: boolean;
}

export interface ChamberConstituencyEntry {
  id: number;
  slug: string;
  name: string;
  code: string | null;
  office: string;
  state_slug: string;
  is_demo_mapping: boolean;
  mapping_note: string;
  is_ward_split: boolean;
  coverage_label: string;
  members: ConstituencyMember[];
  lga_slugs: string[];
  race_id: number | null;
  race_slug: string | null;
  leader_candidate_id: number | null;
  leader_name: string | null;
  leader_party: string | null;
  leader_color: string;
  leader_tint: string;
  leader_votes: number;
  leader_pct: number;
  runner_up_party: string | null;
  runner_up_pct: number;
  margin_votes: number;
  margin_pct: number;
  is_tie: boolean;
  call_status: CallStatus;
  reporting_pct: number;
  units_reported: number;
  units_expected: number;
  valid_votes: number;
  registered_voters: number;
  status: DataStatus;
  votes_by_party: Record<string, number>;
}

export interface LgaConstituencyRef {
  slug: string;
  name: string;
  race_id: number | null;
  leader_party: string | null;
  leader_color: string;
  leader_tint: string;
  leader_pct: number;
  margin_pct: number;
  reporting_pct: number;
  call_status: CallStatus;
  is_ward_split: boolean;
  votes_by_party: Record<string, number>;
  valid_votes: number;
  registered_voters: number;
}

export interface ChamberPayload {
  election: {
    id: number;
    slug: string;
    name: string;
    cycle: number;
    date: string;
    status: string;
    is_demo: boolean;
  };
  office: string;
  office_label: string;
  level: "national" | "state";
  state?: { slug: string; name: string; iso: string };
  counts_meta?: {
    senate: number;
    house: number;
    assembly_statutory: number;
    assembly_contested_2023: number;
    assembly_court_added_unallocated: number;
  };
  notes: string[];
  seat_tally: SeatTally;
  states?: ChamberStateEntry[];
  constituencies?: ChamberConstituencyEntry[];
  lga_constituencies?: Record<string, LgaConstituencyRef[]>;
  last_updated?: string;
  last_updated_wat: string | null;
}

export interface StateHistoryEntry {
  election_id: number;
  election_slug: string;
  election_name: string;
  cycle: number;
  date: string;
  is_off_cycle: boolean;
  is_demo: boolean;
  status: string;
  race_id: number;
  office: string;
  winner_party: string | null;
  winner_name: string | null;
  winner_color: string;
  winner_tint: string;
  winner_pct: number;
  winner_votes: number;
  runner_up_party: string | null;
  runner_up_pct: number;
  margin_pct: number;
  margin_votes: number;
  prior_cycle: number | null;
  swing_vs_prior_pct: number | null;
  reporting_pct: number;
  valid_votes: number;
  call_status: CallStatus;
}

export interface StateHistoryPayload {
  state: { slug: string; name: string; iso: string } | null;
  presidential: StateHistoryEntry[];
  governorship: StateHistoryEntry[];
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
  role: "viewer" | "principal" | "reviewer" | "desk" | "admin";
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

export interface AutoResolvedConflictEntry {
  id: number;
  action: string;
  datapoint_id: number | null;
  actor: string;
  before_json?: {
    conflict_key?: string;
    rule?: string;
    competing?: Array<{
      id: number;
      source_id: string;
      source_kind: string;
      votes: number;
      confidence: number;
      status: string;
    }>;
  } | null;
  after_json?: {
    rule?: string;
    winner?: {
      id: number;
      source_id: string;
      source_kind: string;
      votes: number;
      confidence: number;
      status: string;
    };
    superseded?: Array<{
      id: number;
      source_id: string;
      source_kind: string;
      votes: number;
      status: string;
    }>;
  } | null;
  details: string;
  created_at: string;
  created_at_wat: string | null;
}

export interface AdminReviewPayload {
  datapoints: AdminDataPoint[];
  published_datapoints?: AdminDataPoint[];
  conflicts: AdminConflictGroup[];
  auto_resolved_conflicts?: AutoResolvedConflictEntry[];
  quarantined?: AdminDataPoint[];
  unmapped_units: UnmappedUnitEntry[];
  audit_logs: AuditLogEntry[];
}

export interface AnalyticsCountItem {
  key: string;
  pageviews: number;
  visitors: number;
}

export interface AnalyticsTimeSeriesPoint {
  label: string;
  ts_label: string;
  pageviews: number;
  visitors: number;
}

export interface AnalyticsSummaryPayload {
  range: "today" | "7d" | "30d";
  days: string[];
  live_visitors: number;
  totals: {
    pageviews: number;
    unique_visitors: number;
    avg_time_on_page_s: number;
    single_page_rate_pct: number;
  };
  time_series: AnalyticsTimeSeriesPoint[];
  source_groups: AnalyticsCountItem[];
  referrer_domains: AnalyticsCountItem[];
  utm_sources: AnalyticsCountItem[];
  utm_mediums: AnalyticsCountItem[];
  utm_campaigns: AnalyticsCountItem[];
  countries: AnalyticsCountItem[];
  ng_states: AnalyticsCountItem[];
  cities: AnalyticsCountItem[];
  top_pages: AnalyticsCountItem[];
  viewed_states: AnalyticsCountItem[];
  viewed_lgas: AnalyticsCountItem[];
  viewed_races: AnalyticsCountItem[];
  entry_pages: AnalyticsCountItem[];
  exit_pages: AnalyticsCountItem[];
  devices: AnalyticsCountItem[];
  browsers: AnalyticsCountItem[];
  operating_systems: AnalyticsCountItem[];
  screen_buckets: AnalyticsCountItem[];
  generated_at: string;
  generated_at_wat: string | null;
}

export interface AnalyticsAgentHealth {
  source_id: string;
  source_name: string;
  source_kind: string;
  last_run_at: string | null;
  last_run_at_wat: string | null;
  last_success_at: string | null;
  last_success_at_wat: string | null;
  results_published_today: number;
  quarantined_today: number;
  conflicts_auto_resolved_today: number;
  circuit_state: "closed" | "half_open" | "open";
  last_error: string | null;
}

export interface AnalyticsHealthPayload {
  api: {
    requests_5m: number;
    requests_15m: number;
    rpm_5m: number;
    rpm_15m: number;
    error_rate_5xx_5m_pct: number;
    error_rate_5xx_15m_pct: number;
    p95_latency_ms: number;
  };
  ingestion: {
    day_wat: string;
    totals_today: {
      results_published_today: number;
      quarantined_today: number;
      conflicts_auto_resolved_today: number;
    };
    agents: AnalyticsAgentHealth[];
  };
  generated_at: string;
  generated_at_wat: string | null;
}

export interface GeoFeatureProperties {
  name: string;
  slug: string | null;
  iso?: string;
  inec_code?: string | null;
  grid3_name?: string;
  match?: "name" | "located-units" | "fuzzy" | "elimination" | null;
  state?: string;
  stateISO?: string;
  /** Present on district base maps where a constituency splits an LGA. */
  lga_slug?: string;
  district_slug?: string;
}

export type PuLocationTier = "verified" | "corrected" | "place" | "ward" | "lga";

export interface SinglePuLocationMeta {
  lat: number | null;
  lon: number | null;
  tier: PuLocationTier | null;
  src: string | null;
}

export interface SinglePuPayload {
  race: RaceSummary;
  state: { slug: string; name: string; iso: string };
  lga: { slug: string; name: string };
  ward: { slug: string; name: string; inec_code: string | null };
  polling_unit: UnitResult & {
    is_generated_demo?: boolean;
    demo_notice?: string | null;
  };
  candidates: CandidateResult[];
  is_generated_demo: boolean;
  demo_notice: string | null;
  location: SinglePuLocationMeta | null;
  sources: SourceSummary[];
}

export interface PuSummaryPartyPct {
  party: string;
  votes: number;
  pct: number;
}

export interface PuSummaryUnit {
  code: string;
  ward_slug: string | null;
  has_result: boolean;
  status: DataStatus | string;
  call_status: string | null;
  leader_party: string | null;
  party_pcts: PuSummaryPartyPct[];
  valid_votes: number;
  is_generated_demo: boolean;
  source_name: string | null;
}

export interface PuSummaryPayload {
  race_id: number;
  race_slug: string;
  state_slug: string;
  lga_slug: string;
  count: number;
  units: PuSummaryUnit[];
}
