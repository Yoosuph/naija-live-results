import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentApiError, postReport, putEvidence } from "../agent-api";
import { getDeviceId, setToken } from "../session";
import type { ReportIn } from "../types";

const body: ReportIn = {
  uuid: "11111111-1111-4111-8111-111111111111",
  type: "incident",
  device_time: "2027-03-06T09:00:00.000Z",
  payload: { category: "violence", severity: "critical", description: "x", ongoing: true },
};

function jsonResponse(status: number, data: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("agent API client", () => {
  beforeEach(() => {
    localStorage.clear();
    setToken("tok-123");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("postReport sends the device id and bearer token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(201, { uuid: body.uuid, flags: [], server_time: "t", created: true })
    );
    vi.stubGlobal("fetch", fetchMock);
    const ack = await postReport(body);
    expect(ack.created).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/api\/agent\/reports$/);
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer tok-123");
    expect(headers.get("X-Device-ID")).toBe(getDeviceId());
    expect(JSON.parse(init.body)).toEqual(body);
  });

  it("postReport for a team member goes to the proxy route", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(201, { uuid: body.uuid, flags: [], server_time: "t", created: true })
    );
    vi.stubGlobal("fetch", fetchMock);
    await postReport(body, 7);
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/api\/agent\/proxy\/7\/reports$/);
  });

  it("a fetch rejection becomes a network AgentApiError", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const err = await postReport(body).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentApiError);
    expect((err as AgentApiError).isNetwork).toBe(true);
    expect((err as AgentApiError).status).toBe(0);
  });

  it("carries the server detail and Retry-After", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(429, { detail: "Slow down" }, { "Retry-After": "30" }))
    );
    const err = (await postReport(body).catch((e: unknown) => e)) as AgentApiError;
    expect(err.status).toBe(429);
    expect(err.detail).toBe("Slow down");
    expect(err.retryAfterMs).toBe(30_000);
    expect(err.isNetwork).toBe(false);
  });

  it("putEvidence sends raw bytes with type and capture time", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(201, { uuid: "e", sha256: "s", size_bytes: 3, created: true }));
    vi.stubGlobal("fetch", fetchMock);
    const blob = new Blob(["abc"], { type: "image/jpeg" });
    await putEvidence(
      {
        uuid: "e",
        reportUuid: body.uuid,
        kind: "photo",
        variant: "preview",
        contentType: "image/jpeg",
        captureTime: "2027-03-06T09:01:00.000Z",
      },
      blob
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain(`/api/agent/evidence/e?`);
    expect(String(url)).toContain(`report_uuid=${body.uuid}`);
    expect(String(url)).toContain("kind=photo");
    expect(String(url)).toContain("variant=preview");
    expect(init.method).toBe("PUT");
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe("image/jpeg");
    expect(headers.get("X-Capture-Time")).toBe("2027-03-06T09:01:00.000Z");
    expect(init.body).toBe(blob);
  });
});
