// Staff (admin/desk) calls for the situation room: agents and election days.
// The staff token comes from AdminAuthShell, as for the other admin pages.

import { getApiBaseUrl } from "./api";

export class SituationAdminError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "SituationAdminError";
    this.status = status;
  }
}

function detailOf(data: unknown): string | null {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d) => (d && typeof d === "object" && "msg" in d ? String(d.msg) : String(d)))
        .join("; ");
    }
  }
  return null;
}

async function call<T>(
  token: string,
  path: string,
  opts: { method?: string; json?: unknown } = {}
): Promise<T> {
  const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${token}` });
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }
  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body,
      cache: "no-store",
    });
  } catch {
    throw new SituationAdminError(0, "No connection to the server");
  }
  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new SituationAdminError(res.status, detailOf(data) ?? (res.statusText || "Request failed"));
  }
  return data as T;
}

export type AgentRole = "pu" | "ward" | "lga";

export interface CreatedAgent {
  id: number;
  full_name: string;
  phone: string;
  role: AgentRole;
  assignment_code: string;
  is_reserve: boolean;
  pin: string;
}

export interface ImportResult {
  created: CreatedAgent[];
  errors: { line: number; error: string }[];
}

export interface AdminAgent {
  id: number;
  full_name: string;
  phone: string;
  role: AgentRole;
  assignment_code: string;
  unit_name: string | null;
  lga_slug: string;
  ward_slug: string | null;
  is_reserve: boolean;
  is_active: boolean;
  device_bound: boolean;
  last_seen_at: string | null;
}

export interface AgentListParams {
  lga?: string;
  role?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export type DayStatus = "setup" | "rehearsal" | "live" | "closed";

export interface AdminRace {
  id: number;
  office: string;
  name: string;
  candidates: { id: number; party: string; name: string }[];
}

export interface AdminElectionDay {
  slug: string;
  name: string;
  date: string;
  status: DayStatus;
  races: AdminRace[];
}

export interface RaceInput {
  office: string;
  constituency_slug?: string;
  name: string;
  candidates: { party: string; name: string }[];
}

export function importAgents(token: string, csv: string, lineOffset = 0): Promise<ImportResult> {
  return call(token, "/api/admin/agents/import", {
    method: "POST",
    json: { csv, line_offset: lineOffset },
  });
}

export function listAgents(
  token: string,
  params: AgentListParams = {}
): Promise<{ items: AdminAgent[]; total: number }> {
  const search = new URLSearchParams();
  if (params.lga) search.set("lga", params.lga);
  if (params.role) search.set("role", params.role);
  if (params.q?.trim()) search.set("q", params.q.trim());
  search.set("page", String(params.page ?? 1));
  search.set("page_size", String(params.pageSize ?? 50));
  return call(token, `/api/admin/agents?${search}`);
}

export function resetPin(token: string, id: number): Promise<{ pin: string }> {
  return call(token, `/api/admin/agents/${id}/reset-pin`, { method: "POST" });
}

export function releaseDevice(token: string, id: number): Promise<void> {
  return call(token, `/api/admin/agents/${id}/release-device`, { method: "POST" });
}

export function patchAgent(
  token: string,
  id: number,
  body: { is_active?: boolean; assignment_code?: string; is_reserve?: boolean }
): Promise<AdminAgent> {
  return call(token, `/api/admin/agents/${id}`, { method: "PATCH", json: body });
}

export function listElectionDays(token: string): Promise<AdminElectionDay[]> {
  return call(token, "/api/admin/election-days");
}

export function createElectionDay(
  token: string,
  body: { slug: string; name: string; date: string }
): Promise<AdminElectionDay> {
  return call(token, "/api/admin/election-days", { method: "POST", json: body });
}

export function setDayStatus(
  token: string,
  slug: string,
  status: DayStatus
): Promise<AdminElectionDay> {
  return call(token, `/api/admin/election-days/${encodeURIComponent(slug)}`, {
    method: "PATCH",
    json: { status },
  });
}

export function addRace(token: string, slug: string, body: RaceInput): Promise<AdminRace> {
  return call(token, `/api/admin/election-days/${encodeURIComponent(slug)}/races`, {
    method: "POST",
    json: body,
  });
}

export function wipeRehearsal(
  token: string,
  slug: string
): Promise<{ reports: number; evidence: number }> {
  return call(token, `/api/admin/election-days/${encodeURIComponent(slug)}/wipe-rehearsal`, {
    method: "POST",
  });
}
