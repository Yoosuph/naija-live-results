import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiRequestError,
  apiFetchWithMeta,
  clearApiMemoryCache,
  fetchResultsResilient,
} from "../api";
import { clearPersistentCache, readPersistentEntrySync } from "../persistent-cache";

describe("resilient API client", () => {
  beforeEach(() => {
    clearApiMemoryCache();
    clearPersistentCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("retries transient 503 responses with backoff and succeeds", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        return new Response(JSON.stringify({ detail: "Service busy" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true, count: 37 }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"v1"' },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await apiFetchWithMeta<{ ok: boolean; count: number }>("/api/elections", {
      retries: 2,
      retryBaseDelayMs: 5,
      retryMaxDelayMs: 15,
    });

    expect(calls).toBe(3);
    expect(res.data).toEqual({ ok: true, count: 37 });
    expect(res.etag).toBe('"v1"');
    expect(res.fromCache).toBe(false);
    expect(res.isStale).toBe(false);
  });

  it("does not retry 404 or non-idempotent POST requests", async () => {
    const fetch404 = vi.fn(async () => {
      return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetch404);

    await expect(
      apiFetchWithMeta("/api/races", { retries: 3, retryBaseDelayMs: 5 })
    ).rejects.toThrow("Not found");
    expect(fetch404).toHaveBeenCalledTimes(1);

    const fetchPost503 = vi.fn(async () => {
      return new Response(JSON.stringify({ detail: "Bad gateway" }), { status: 503 });
    });
    vi.stubGlobal("fetch", fetchPost503);

    await expect(
      apiFetchWithMeta("/api/auth/login", { method: "POST", retryBaseDelayMs: 5 })
    ).rejects.toBeInstanceOf(ApiRequestError);
    expect(fetchPost503).toHaveBeenCalledTimes(1);
  });

  it("sends If-None-Match and returns cached payload on 304 Not Modified", async () => {
    const seenHeaders: Array<string | null> = [];
    let callNum = 0;

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      callNum += 1;
      const headers = new Headers(init?.headers);
      seenHeaders.push(headers.get("If-None-Match"));

      if (callNum === 1) {
        return new Response(JSON.stringify({ elections: [{ id: 1, slug: "2027" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"elec-123"' },
        });
      }
      return new Response(null, {
        status: 304,
        headers: { ETag: '"elec-123"' },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await apiFetchWithMeta<{ elections: Array<{ id: number; slug: string }> }>(
      "/api/elections"
    );
    expect(first.data.elections).toHaveLength(1);
    expect(first.etag).toBe('"elec-123"');
    expect(seenHeaders[0]).toBeNull();

    // Clear memory cache to prove persistent localStorage ETag + payload also works
    clearApiMemoryCache();

    const second = await apiFetchWithMeta<{ elections: Array<{ id: number; slug: string }> }>(
      "/api/elections"
    );
    expect(seenHeaders[1]).toBe('"elec-123"');
    expect(second.notModified).toBe(true);
    expect(second.fromCache).toBe(true);
    expect(second.isStale).toBe(false);
    expect(second.data.elections[0]?.slug).toBe("2027");
  });

  it("aborts slow requests when timeoutMs elapses", async () => {
    const fetchMock = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      apiFetchWithMeta("/api/elections", {
        timeoutMs: 25,
        retries: 0,
      })
    ).rejects.toThrow(/timed out/i);
  });

  it("falls back to persisted stale response keyed by URL when API is down", async () => {
    const samplePayload = {
      race: { id: 1, name: "Presidential", office: "presidential", last_updated: "2027-02-20T12:00:00Z" },
      level: "national",
      state: null,
      lga: null,
      summary: { valid_votes: 1000 },
      candidates: [],
      units: [],
      presidential_rule: null,
      sources: [],
    };

    let failNetwork = false;
    const fetchMock = vi.fn(async () => {
      if (failNetwork) {
        throw new TypeError("Failed to fetch");
      }
      return new Response(JSON.stringify(samplePayload), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"res-1"' },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const live = await fetchResultsResilient({ race: 1, level: "national" });
    expect(live.isStale).toBe(false);

    const persisted = readPersistentEntrySync("http://localhost:8000/api/results?race=1&level=national");
    expect(persisted?.etag).toBe('"res-1"');

    // Simulate reload with empty memory cache and API down
    clearApiMemoryCache();
    failNetwork = true;

    const stale = await fetchResultsResilient(
      { race: 1, level: "national" },
      { retries: 1, retryBaseDelayMs: 5 }
    );
    expect(stale.fromCache).toBe(true);
    expect(stale.isStale).toBe(true);
    expect(stale.data.race.id).toBe(1);
    expect(stale.error).toBeDefined();
  });

  it("never persists admin or auth endpoints in localStorage cache", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ secret: "never-store" }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"adm-1"' },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await apiFetchWithMeta("/api/admin/review", { retries: 0 });
    expect(readPersistentEntrySync("http://localhost:8000/api/admin/review")).toBeNull();
  });
});
