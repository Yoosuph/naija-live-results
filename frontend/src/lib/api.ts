import type {
  AdminReviewPayload,
  AdminUnitsMap,
  AdminUserInfo,
  ElectionItem,
  LoginResponse,
  PartiesPayload,
  RaceSummary,
  ResultsPayload,
  SourceCircuitEntry,
} from "./types";

export const DEFAULT_API_URL = "http://localhost:8000";

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return DEFAULT_API_URL;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let detail = `API request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { detail?: string };
      if (errBody.detail) detail = errBody.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchElections(): Promise<ElectionItem[]> {
  const data = await fetchJson<{ elections: ElectionItem[] }>("/api/elections");
  return data.elections;
}

export async function fetchRaces(params?: {
  election?: string;
  office?: string;
}): Promise<RaceSummary[]> {
  const search = new URLSearchParams();
  if (params?.election) search.set("election", params.election);
  if (params?.office) search.set("office", params.office);
  const qs = search.toString();
  const data = await fetchJson<{ races: RaceSummary[] }>(`/api/races${qs ? `?${qs}` : ""}`);
  return data.races;
}

export async function fetchResults(params: {
  race?: string | number | null;
  level?: "national" | "state" | "lga";
  state?: string;
  lga?: string;
}): Promise<ResultsPayload> {
  const search = new URLSearchParams();
  if (params.race !== undefined && params.race !== null && String(params.race).trim() !== "") {
    search.set("race", String(params.race));
  }
  if (params.level) search.set("level", params.level);
  if (params.state) search.set("state", params.state);
  if (params.lga) search.set("lga", params.lga);
  return fetchJson<ResultsPayload>(`/api/results?${search.toString()}`);
}

export async function fetchParties(): Promise<PartiesPayload> {
  return fetchJson<PartiesPayload>("/api/parties");
}

export async function fetchAdminUnits(): Promise<AdminUnitsMap> {
  return fetchJson<AdminUnitsMap>("/api/geo/admin-units");
}

export async function loginAdmin(username: string, password: string): Promise<LoginResponse> {
  return fetchJson<LoginResponse>("/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });
}

export async function fetchAdminMe(token: string): Promise<AdminUserInfo> {
  return fetchJson<AdminUserInfo>("/api/auth/me", {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function fetchAdminSources(token: string): Promise<SourceCircuitEntry[]> {
  const res = await fetchJson<{ sources: SourceCircuitEntry[] }>("/api/admin/sources", {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return res.sources;
}

export async function fetchAdminReviewQueue(
  token: string,
  statusFilter: "pending" | "all" | "conflict" | "unofficial" | "quarantined" = "pending"
): Promise<AdminReviewPayload> {
  return fetchJson<AdminReviewPayload>(`/api/admin/review?status_filter=${statusFilter}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function releaseQuarantinedDataPoint(
  token: string,
  datapointId: number,
  body?: { notes?: string; verify?: boolean }
): Promise<{ id: number; status: string }> {
  return fetchJson(`/api/admin/datapoints/${datapointId}/release`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? { verify: false }),
  });
}

export async function verifyAdminDataPoint(
  token: string,
  datapointId: number,
  body?: { notes?: string; reject_competing?: boolean }
): Promise<{ id: number; status: string; superseded_count: number }> {
  return fetchJson(`/api/admin/datapoints/${datapointId}/verify`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? { reject_competing: true }),
  });
}

export async function rejectAdminDataPoint(
  token: string,
  datapointId: number,
  body?: { notes?: string }
): Promise<{ id: number; status: string }> {
  return fetchJson(`/api/admin/datapoints/${datapointId}/reject`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? {}),
  });
}

export async function triggerDemoIngest(token: string): Promise<{
  adapters_run: string[];
  documents_fetched: number;
  results_parsed: number;
  datapoints_created: number;
  unmapped_logged: number;
  errors: string[];
}> {
  return fetchJson("/api/ingest/run", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}
