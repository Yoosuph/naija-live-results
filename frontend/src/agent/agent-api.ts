import { getApiBaseUrl } from "@/lib/api";
import { getDeviceId, getToken } from "./session";
import type {
  AgentMe,
  Ballot,
  EvidenceAck,
  EvidenceMeta,
  LoginResponse,
  MyReport,
  ReportAck,
  ReportIn,
  TeamMember,
} from "./types";

export class AgentApiError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly isNetwork: boolean;
  readonly retryAfterMs: number;

  constructor(
    status: number,
    detail: string,
    opts: { isNetwork?: boolean; retryAfterMs?: number } = {}
  ) {
    super(detail);
    this.name = "AgentApiError";
    this.status = status;
    this.detail = detail;
    this.isNetwork = opts.isNetwork ?? false;
    this.retryAfterMs = opts.retryAfterMs ?? 0;
  }
}

function detailFrom(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d) => (d && typeof d === "object" && "msg" in d ? String(d.msg) : String(d)))
        .join("; ");
    }
  }
  return fallback;
}

interface RequestOptions {
  method?: string;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  auth?: boolean;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  headers.set("Accept", "application/json");
  headers.set("X-Device-ID", getDeviceId());
  const token = opts.auth === false ? null : getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = opts.body;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }

  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}/api/agent${path}`, {
      method: opts.method ?? "GET",
      headers,
      body,
      cache: "no-store",
    });
  } catch {
    throw new AgentApiError(0, "No connection", { isNetwork: true });
  }

  let data: unknown = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const retryAfter = Number(res.headers.get("Retry-After"));
    throw new AgentApiError(res.status, detailFrom(data, res.statusText || "Request failed"), {
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0,
    });
  }
  return data as T;
}

export function login(phone: string, pin: string): Promise<LoginResponse> {
  return request<LoginResponse>("/login", {
    method: "POST",
    json: { phone, pin, device_id: getDeviceId() },
    auth: false,
  });
}

export function fetchMe(): Promise<AgentMe> {
  return request<AgentMe>("/me");
}

export function postReport(body: ReportIn, proxyAgentId?: number): Promise<ReportAck> {
  const path = proxyAgentId === undefined ? "/reports" : `/proxy/${proxyAgentId}/reports`;
  return request<ReportAck>(path, { method: "POST", json: body });
}

export function putEvidence(meta: EvidenceMeta, blob: Blob): Promise<EvidenceAck> {
  const query = new URLSearchParams({
    report_uuid: meta.reportUuid,
    kind: meta.kind,
    variant: meta.variant,
  });
  const headers: Record<string, string> = { "Content-Type": meta.contentType };
  if (meta.captureTime) headers["X-Capture-Time"] = meta.captureTime;
  return request<EvidenceAck>(`/evidence/${encodeURIComponent(meta.uuid)}?${query}`, {
    method: "PUT",
    body: blob,
    headers,
  });
}

export function listMyReports(limit = 100): Promise<MyReport[]> {
  return request<MyReport[]>(`/reports?limit=${limit}`);
}

export function fetchTeam(): Promise<TeamMember[]> {
  return request<TeamMember[]>("/team");
}

export function fetchProxyBallot(agentId: number): Promise<Ballot> {
  return request<Ballot>(`/proxy/${agentId}/ballot`);
}
