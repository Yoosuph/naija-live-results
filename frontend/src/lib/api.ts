import {
  type CachedApiEntry,
  isCacheablePublicUrl,
  readPersistentEntry,
  readPersistentEntrySync,
  writePersistentEntry,
} from "./persistent-cache";
import type {
  AdminReviewPayload,
  AdminUnitsMap,
  AdminUserInfo,
  AnalyticsHealthPayload,
  AnalyticsSummaryPayload,
  ChamberPayload,
  ElectionItem,
  LoginResponse,
  PartiesPayload,
  RaceSummary,
  ResultsPayload,
  SinglePuPayload,
  SourceCircuitEntry,
  StateHistoryPayload,
} from "./types";

export const DEFAULT_API_URL = "http://localhost:8000";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_GET_RETRIES = 2;
export const DEFAULT_SWR_FRESH_MS = 8_000;

export function getApiBaseUrl(): string {
  if (typeof window === "undefined") {
    const internal = process.env.INTERNAL_API_URL?.trim();
    if (internal) {
      return internal.replace(/\/+$/, "");
    }
  }
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return DEFAULT_API_URL;
}

export class ApiRequestError extends Error {
  status?: number;
  isTimeout: boolean;
  isNetwork: boolean;
  isRetryable: boolean;

  constructor(
    message: string,
    opts?: {
      status?: number;
      isTimeout?: boolean;
      isNetwork?: boolean;
      isRetryable?: boolean;
    }
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = opts?.status;
    this.isTimeout = opts?.isTimeout ?? false;
    this.isNetwork = opts?.isNetwork ?? false;
    this.isRetryable = opts?.isRetryable ?? false;
  }
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  revalidate?: number | false;
  useCache?: boolean;
  fallbackToStale?: boolean;
}

export interface ApiFetchResult<T> {
  data: T;
  etag: string | null;
  fromCache: boolean;
  isStale: boolean;
  savedAt: string;
  notModified: boolean;
  error?: Error;
}

const memoryCache = new Map<string, CachedApiEntry<unknown>>();

export function clearApiMemoryCache(): void {
  memoryCache.clear();
}

export function buildApiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

export function getCachedEntrySync<T>(path: string): CachedApiEntry<T> | null {
  const url = buildApiUrl(path);
  if (!isCacheablePublicUrl(url)) return null;
  const mem = memoryCache.get(url) as CachedApiEntry<T> | undefined;
  if (mem) return mem;
  const persisted = readPersistentEntrySync<T>(url);
  if (persisted) {
    memoryCache.set(url, persisted);
    return persisted;
  }
  return null;
}

export function seedApiCache<T>(path: string, data: T, savedAt?: string): void {
  if (typeof window === "undefined") return;
  const url = buildApiUrl(path);
  if (!isCacheablePublicUrl(url)) return;
  const existing = memoryCache.get(url);
  const entry: CachedApiEntry<T> = {
    url,
    data,
    etag: existing?.etag ?? null,
    savedAt: savedAt ?? new Date().toISOString(),
    updatedAtMs: Date.now(),
  };
  memoryCache.set(url, entry);
  writePersistentEntry(entry);
}

export function isCacheEntryFresh(
  entry: Pick<CachedApiEntry, "updatedAtMs"> | null | undefined,
  maxAgeMs = DEFAULT_SWR_FRESH_MS
): boolean {
  if (!entry) return false;
  return Date.now() - entry.updatedAtMs <= maxAgeMs;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function computeBackoffDelay(
  attempt: number,
  baseDelayMs = 350,
  maxDelayMs = 4_000,
  jitterFn: () => number = Math.random
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const factor = 0.5 + jitterFn() * 0.5;
  return Math.round(exp * factor);
}

function parseRetryAfterMs(headerVal: string | null, maxDelayMs: number): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(maxDelayMs, Math.round(seconds * 1000));
  }
  return null;
}

function sleepWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createAttemptSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal | null
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new DOMException("Aborted", "AbortError"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new DOMException("Request timed out", "TimeoutError"));
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

export async function apiFetchWithMeta<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<ApiFetchResult<T>> {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries,
    retryBaseDelayMs = 350,
    retryMaxDelayMs = 4_000,
    revalidate,
    useCache = true,
    fallbackToStale = false,
    headers: rawHeaders,
    signal: externalSignal,
    method: rawMethod,
    cache: explicitCache,
    ...restInit
  } = options;

  const method = (rawMethod ?? "GET").toUpperCase();
  const isIdempotentGet = method === "GET" || method === "HEAD";
  const maxRetries = retries ?? (isIdempotentGet ? DEFAULT_GET_RETRIES : 0);
  const url = buildApiUrl(path);
  const allowClientCache = isIdempotentGet && useCache && isCacheablePublicUrl(url);

  let cached: CachedApiEntry<T> | null = allowClientCache ? getCachedEntrySync<T>(path) : null;
  if (!cached && allowClientCache && typeof window !== "undefined") {
    cached = await readPersistentEntry<T>(url);
    if (cached) {
      memoryCache.set(url, cached);
    }
  }

  const headers = new Headers(rawHeaders);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (allowClientCache && cached?.etag && !headers.has("If-None-Match")) {
    headers.set("If-None-Match", cached.etag);
  }

  const nextFetchExtras: RequestInit & { next?: { revalidate: number | false } } = {};
  if (typeof window === "undefined" && revalidate !== undefined) {
    nextFetchExtras.next = { revalidate };
  } else if (explicitCache !== undefined) {
    nextFetchExtras.cache = explicitCache;
  } else {
    nextFetchExtras.cache = "no-store";
  }

  let lastError: ApiRequestError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (externalSignal?.aborted) {
      throw new ApiRequestError("Request aborted", { isNetwork: false, isRetryable: false });
    }

    const attemptCtrl = createAttemptSignal(timeoutMs, externalSignal);
    let retryAfterMs: number | null = null;

    try {
      const res = await fetch(url, {
        ...restInit,
        ...nextFetchExtras,
        method,
        headers,
        signal: attemptCtrl.signal,
      });

      if (res.status === 304) {
        if (cached) {
          const refreshed: CachedApiEntry<T> = {
            url,
            data: cached.data,
            etag: res.headers.get("ETag") ?? cached.etag,
            savedAt: new Date().toISOString(),
            updatedAtMs: Date.now(),
          };
          if (allowClientCache) {
            memoryCache.set(url, refreshed);
            writePersistentEntry(refreshed);
          }
          return {
            data: refreshed.data,
            etag: refreshed.etag,
            fromCache: true,
            isStale: false,
            savedAt: refreshed.savedAt,
            notModified: true,
          };
        }
        throw new ApiRequestError("Received 304 Not Modified without a cached payload", {
          status: 304,
          isRetryable: false,
        });
      }

      if (!res.ok) {
        let detail = `API request failed (${res.status})`;
        try {
          const errBody = (await res.json()) as { detail?: string };
          if (errBody.detail) detail = errBody.detail;
        } catch {
          // ignore non-json error body
        }
        const retryable = isIdempotentGet && isRetryableStatus(res.status);
        retryAfterMs = parseRetryAfterMs(res.headers.get("Retry-After"), retryMaxDelayMs);
        lastError = new ApiRequestError(detail, {
          status: res.status,
          isRetryable: retryable,
        });
        if (!retryable || attempt >= maxRetries) {
          break;
        }
      } else {
        const data = (await res.json()) as T;
        const etag = res.headers.get("ETag");
        const savedAt = new Date().toISOString();
        if (allowClientCache) {
          const entry: CachedApiEntry<T> = {
            url,
            data,
            etag,
            savedAt,
            updatedAtMs: Date.now(),
          };
          memoryCache.set(url, entry);
          writePersistentEntry(entry);
        }
        return {
          data,
          etag,
          fromCache: false,
          isStale: false,
          savedAt,
          notModified: false,
        };
      }
    } catch (err) {
      if (externalSignal?.aborted) {
        throw err instanceof Error ? err : new DOMException("Aborted", "AbortError");
      }
      if (err instanceof ApiRequestError) {
        lastError = err;
        if (!err.isRetryable || attempt >= maxRetries) {
          break;
        }
      } else {
        const timedOut = attemptCtrl.didTimeout();
        const message = timedOut
          ? `API request timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : "Network request failed";
        lastError = new ApiRequestError(message, {
          isTimeout: timedOut,
          isNetwork: !timedOut,
          isRetryable: isIdempotentGet,
        });
        if (!isIdempotentGet || attempt >= maxRetries) {
          break;
        }
      }
    } finally {
      attemptCtrl.cleanup();
    }

    const delayMs =
      retryAfterMs ?? computeBackoffDelay(attempt, retryBaseDelayMs, retryMaxDelayMs);
    await sleepWithSignal(delayMs, externalSignal);
  }

  if (fallbackToStale && cached) {
    return {
      data: cached.data,
      etag: cached.etag,
      fromCache: true,
      isStale: true,
      savedAt: cached.savedAt,
      notModified: false,
      error: lastError ?? new ApiRequestError("API unavailable"),
    };
  }

  throw lastError ?? new ApiRequestError("API request failed");
}

async function fetchJson<T>(path: string, init?: ApiFetchOptions): Promise<T> {
  const res = await apiFetchWithMeta<T>(path, init);
  return res.data;
}

export function buildResultsPath(params: {
  race?: string | number | null;
  level?: "national" | "constituency" | "state" | "lga" | "ward";
  state?: string;
  lga?: string;
  ward?: string;
}): string {
  const search = new URLSearchParams();
  if (params.race !== undefined && params.race !== null && String(params.race).trim() !== "") {
    search.set("race", String(params.race));
  }
  if (params.level) search.set("level", params.level);
  if (params.state) search.set("state", params.state);
  if (params.lga) search.set("lga", params.lga);
  if (params.ward) search.set("ward", params.ward);
  const qs = search.toString();
  return `/api/results${qs ? `?${qs}` : ""}`;
}

export async function fetchElections(options?: ApiFetchOptions): Promise<ElectionItem[]> {
  const data = await fetchJson<{ elections: ElectionItem[] }>("/api/elections", options);
  return data.elections;
}

export async function fetchElectionsResilient(
  options?: ApiFetchOptions
): Promise<ApiFetchResult<ElectionItem[]>> {
  const res = await apiFetchWithMeta<{ elections: ElectionItem[] }>("/api/elections", {
    fallbackToStale: true,
    ...options,
  });
  return {
    ...res,
    data: res.data.elections,
  };
}

export async function fetchRaces(
  params?: { election?: string; office?: string; state?: string; district?: string; limit?: number },
  options?: ApiFetchOptions
): Promise<RaceSummary[]> {
  const search = new URLSearchParams();
  if (params?.election) search.set("election", params.election);
  if (params?.office) search.set("office", params.office);
  if (params?.state) search.set("state", params.state);
  if (params?.district) search.set("district", params.district);
  if (params?.limit) search.set("limit", String(params.limit));
  const qs = search.toString();
  const data = await fetchJson<{ races: RaceSummary[] }>(
    `/api/races${qs ? `?${qs}` : ""}`,
    options
  );
  return data.races;
}

export async function fetchResults(
  params: {
    race?: string | number | null;
    level?: "national" | "constituency" | "state" | "lga" | "ward";
    state?: string;
    lga?: string;
    ward?: string;
  },
  options?: ApiFetchOptions
): Promise<ResultsPayload> {
  return fetchJson<ResultsPayload>(buildResultsPath(params), options);
}

export async function fetchResultsResilient(
  params: {
    race?: string | number | null;
    level?: "national" | "constituency" | "state" | "lga" | "ward";
    state?: string;
    lga?: string;
    ward?: string;
  },
  options?: ApiFetchOptions
): Promise<ApiFetchResult<ResultsPayload>> {
  return apiFetchWithMeta<ResultsPayload>(buildResultsPath(params), {
    fallbackToStale: true,
    ...options,
  });
}

export function buildSinglePollingUnitPath(params: {
  race?: string | number | null;
  state: string;
  lga: string;
  ward?: string;
  puCode: string;
}): string {
  const search = new URLSearchParams();
  if (params.race !== undefined && params.race !== null && String(params.race).trim() !== "") {
    search.set("race", String(params.race));
  }
  search.set("state", params.state);
  search.set("lga", params.lga);
  if (params.ward) search.set("ward", params.ward);
  search.set("pu_code", params.puCode);
  return `/api/results/polling-unit?${search.toString()}`;
}

export async function fetchSinglePollingUnit(
  params: {
    race?: string | number | null;
    state: string;
    lga: string;
    ward?: string;
    puCode: string;
  },
  options?: ApiFetchOptions
): Promise<SinglePuPayload> {
  return fetchJson<SinglePuPayload>(buildSinglePollingUnitPath(params), options);
}

export async function fetchSinglePollingUnitResilient(
  params: {
    race?: string | number | null;
    state: string;
    lga: string;
    ward?: string;
    puCode: string;
  },
  options?: ApiFetchOptions
): Promise<ApiFetchResult<SinglePuPayload>> {
  return apiFetchWithMeta<SinglePuPayload>(buildSinglePollingUnitPath(params), {
    fallbackToStale: true,
    ...options,
  });
}

export function buildChamberPath(params: {
  office: string;
  election?: string;
  state?: string;
}): string {
  const search = new URLSearchParams();
  search.set("office", params.office);
  if (params.election) search.set("election", params.election);
  if (params.state) search.set("state", params.state);
  return `/api/chamber?${search.toString()}`;
}

export async function fetchChamber(
  params: { office: string; election?: string; state?: string },
  options?: ApiFetchOptions
): Promise<ChamberPayload> {
  return fetchJson<ChamberPayload>(buildChamberPath(params), options);
}

export async function fetchChamberResilient(
  params: { office: string; election?: string; state?: string },
  options?: ApiFetchOptions
): Promise<ApiFetchResult<ChamberPayload>> {
  return apiFetchWithMeta<ChamberPayload>(buildChamberPath(params), {
    fallbackToStale: true,
    ...options,
  });
}

export function buildConstituencyResultsPath(params: {
  election?: string;
  office: string;
  state: string;
  district: string;
}): string {
  const search = new URLSearchParams();
  if (params.election) search.set("election", params.election);
  search.set("office", params.office);
  search.set("state", params.state);
  search.set("district", params.district);
  return `/api/constituency-results?${search.toString()}`;
}

export async function fetchConstituencyResults(
  params: { election?: string; office: string; state: string; district: string },
  options?: ApiFetchOptions
): Promise<ResultsPayload> {
  return fetchJson<ResultsPayload>(buildConstituencyResultsPath(params), options);
}

export async function fetchConstituencyResultsResilient(
  params: { election?: string; office: string; state: string; district: string },
  options?: ApiFetchOptions
): Promise<ApiFetchResult<ResultsPayload>> {
  return apiFetchWithMeta<ResultsPayload>(buildConstituencyResultsPath(params), {
    fallbackToStale: true,
    ...options,
  });
}

export async function fetchStateHistory(
  stateSlug: string,
  options?: ApiFetchOptions
): Promise<StateHistoryPayload> {
  return fetchJson<StateHistoryPayload>(
    `/api/states/${encodeURIComponent(stateSlug)}/history`,
    options
  );
}

export async function fetchStateHistoryResilient(
  stateSlug: string,
  options?: ApiFetchOptions
): Promise<ApiFetchResult<StateHistoryPayload>> {
  return apiFetchWithMeta<StateHistoryPayload>(
    `/api/states/${encodeURIComponent(stateSlug)}/history`,
    {
      fallbackToStale: true,
      ...options,
    }
  );
}

export async function fetchParties(options?: ApiFetchOptions): Promise<PartiesPayload> {
  return fetchJson<PartiesPayload>("/api/parties", options);
}

export async function fetchPartiesResilient(
  options?: ApiFetchOptions
): Promise<ApiFetchResult<PartiesPayload>> {
  return apiFetchWithMeta<PartiesPayload>("/api/parties", {
    fallbackToStale: true,
    ...options,
  });
}

export async function fetchAdminUnits(options?: ApiFetchOptions): Promise<AdminUnitsMap> {
  return fetchJson<AdminUnitsMap>("/api/geo/admin-units", options);
}

export async function loginAdmin(username: string, password: string): Promise<LoginResponse> {
  return fetchJson<LoginResponse>("/api/auth/login", {
    method: "POST",
    useCache: false,
    retries: 0,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });
}

export async function fetchAdminMe(token: string): Promise<AdminUserInfo> {
  return fetchJson<AdminUserInfo>("/api/auth/me", {
    useCache: false,
    retries: 1,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function fetchAdminSources(token: string): Promise<SourceCircuitEntry[]> {
  const res = await fetchJson<{ sources: SourceCircuitEntry[] }>("/api/admin/sources", {
    useCache: false,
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
    useCache: false,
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
    useCache: false,
    retries: 0,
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
    useCache: false,
    retries: 0,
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
    useCache: false,
    retries: 0,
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
    useCache: false,
    retries: 0,
    timeoutMs: 20_000,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function retractAdminDataPoint(
  token: string,
  datapointId: number,
  body?: { notes?: string; reason?: string }
): Promise<{ id: number; status: string }> {
  return fetchJson(`/api/admin/datapoints/${datapointId}/retract`, {
    method: "POST",
    useCache: false,
    retries: 0,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? {}),
  });
}

export async function overrideAdminResult(
  token: string,
  body: {
    race?: string | number | null;
    race_id?: number | null;
    level?: "pu" | "ward" | "lga" | "state";
    state_slug: string;
    lga_slug?: string | null;
    ward_slug?: string | null;
    pu_code?: string | null;
    votes: Record<string, number>;
    reason: string;
  }
): Promise<{ ok: boolean; race_id: number; datapoint_ids: number[] }> {
  return fetchJson("/api/admin/results/override", {
    method: "POST",
    useCache: false,
    retries: 0,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

export async function resetAdminSourceCircuit(
  token: string,
  sourceId: string
): Promise<{ source_id: string; circuit_state: string }> {
  return fetchJson(`/api/admin/sources/${encodeURIComponent(sourceId)}/reset`, {
    method: "POST",
    useCache: false,
    retries: 0,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function fetchAnalyticsSummary(
  token: string,
  range: "today" | "7d" | "30d" = "today"
): Promise<AnalyticsSummaryPayload> {
  return fetchJson<AnalyticsSummaryPayload>(`/api/admin/analytics/summary?range=${range}`, {
    useCache: false,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function fetchAnalyticsHealth(token: string): Promise<AnalyticsHealthPayload> {
  return fetchJson<AnalyticsHealthPayload>("/api/admin/analytics/health", {
    useCache: false,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}
