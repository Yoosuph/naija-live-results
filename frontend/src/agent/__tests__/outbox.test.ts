import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentApiError } from "../agent-api";
import { closeOutboxDb, enqueueEvidence, enqueueReport, flush, listOutbox, type OutboxApi, outboxIdle, pendingCount } from "../outbox";
import type { EvidenceMeta, ReportIn } from "../types";
import { clearCachedMe, setCachedMe } from "../session";
import { makeMe } from "../components/__tests__/fixtures";

function report(uuid: string): ReportIn {
  return {
    uuid,
    type: "incident",
    device_time: "2027-03-06T09:00:00.000Z",
    payload: { category: "violence", severity: "critical", description: "x", ongoing: true },
  };
}

function meta(uuid: string, reportUuid: string, variant: "original" | "preview"): EvidenceMeta {
  return { uuid, reportUuid, kind: "photo", variant, contentType: "image/jpeg" };
}

const okAck = (uuid: string) => ({ uuid, flags: [], server_time: "t", created: true });
const okEvidence = { uuid: "e", sha256: "s", size_bytes: 3, created: true };

function fakeApi(overrides: Partial<OutboxApi> = {}): OutboxApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    postReport: vi.fn(async (body: ReportIn) => {
      calls.push(`report:${body.uuid}`);
      return okAck(body.uuid);
    }),
    putEvidence: vi.fn(async (m: EvidenceMeta) => {
      calls.push(`evidence:${m.uuid}:${m.variant}`);
      return okEvidence;
    }),
    ...overrides,
  };
}

const blob = () => new Blob(["abc"], { type: "image/jpeg" });

beforeEach(async () => {
  await outboxIdle();
  clearCachedMe();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
});

describe("outbox", () => {
  it("sends reports before evidence and evidence after its report", async () => {
    await enqueueEvidence(meta("e-orig", "r1", "original"), blob());
    await enqueueEvidence(meta("e-prev", "r1", "preview"), blob());
    await enqueueReport(report("r1"));
    await enqueueReport(report("r2"));
    const api = fakeApi();
    const result = await flush(api, 1_000);
    expect(api.calls).toEqual([
      "report:r1",
      "report:r2",
      "evidence:e-prev:preview",
      "evidence:e-orig:original",
    ]);
    expect(result).toEqual({ sent: 4, failed: 0, pending: 0, authRequired: false });
    expect(await pendingCount()).toBe(0);
  });

  it("marks a 201 with quarantined=true as sent and held for review", async () => {
    await enqueueReport(report("r1"));
    await enqueueReport(report("r2"));
    const api = fakeApi({
      postReport: vi.fn(async (body: ReportIn) => ({
        ...okAck(body.uuid),
        quarantined: body.uuid === "r1",
        quarantine_reason: body.uuid === "r1" ? "other_day" : null,
      })),
    });
    const result = await flush(api, 1_000);
    expect(result.sent).toBe(2);
    const { reports } = await listOutbox();
    const byId = new Map(reports.map((r) => [r.uuid, r]));
    expect(byId.get("r1")).toMatchObject({ state: "sent", heldForReview: true });
    expect(byId.get("r2")?.heldForReview).toBe(false);
  });

  it("network error keeps item pending with backoff", async () => {
    await enqueueReport(report("r1"));
    await enqueueEvidence(meta("e1", "r1", "preview"), blob());
    const api = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(0, "Network error", { isNetwork: true });
      }),
    });
    const result = await flush(api, 1_000);
    expect(result).toEqual({ sent: 0, failed: 0, pending: 2, authRequired: false });
    expect(api.putEvidence).not.toHaveBeenCalled();
    const { reports } = await listOutbox();
    expect(reports[0]!).toMatchObject({ state: "pending", attempts: 1, nextAttemptAt: 11_000 });

    await flush(api, 5_000);
    expect(api.postReport).toHaveBeenCalledTimes(1);
    await flush(api, 11_000);
    expect(api.postReport).toHaveBeenCalledTimes(2);
    expect((await listOutbox()).reports[0]).toMatchObject({ attempts: 2, nextAttemptAt: 31_000 });
  });

  it("flush keeps items pending and reports authRequired on 401", async () => {
    await enqueueReport(report("r1"));
    await enqueueReport(report("r2"));
    const api = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(401, "Not signed in");
      }),
    });
    const result = await flush(api, 1_000);
    expect(result).toEqual({ sent: 0, failed: 0, pending: 2, authRequired: true });
    expect(api.postReport).toHaveBeenCalledTimes(1);
    expect((await listOutbox()).reports[0]).toMatchObject({ state: "pending", attempts: 0 });
  });

  it("413 on an original marks only that item failed and continues", async () => {
    await enqueueReport(report("r1"));
    await enqueueEvidence(meta("big", "r1", "original"), blob());
    await enqueueEvidence(meta("small", "r1", "original"), blob());
    const api = fakeApi({
      putEvidence: vi.fn(async (m: EvidenceMeta) => {
        if (m.uuid === "big") throw new AgentApiError(413, "File too large");
        return okEvidence;
      }),
    });
    const result = await flush(api, 1_000);
    expect(result).toEqual({ sent: 2, failed: 1, pending: 0, authRequired: false });
    const { evidence } = await listOutbox();
    const big = evidence.find((e) => e.uuid === "big");
    expect(big).toMatchObject({ state: "failed", error: "File too large" });
    expect(evidence.find((e) => e.uuid === "small")?.state).toBe("sent");
  });

  it("evidence for a rejected report fails instead of waiting forever", async () => {
    await enqueueReport(report("r1"));
    await enqueueEvidence(meta("e1", "r1", "preview"), blob());
    const api = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(422, "Bad payload");
      }),
    });
    const result = await flush(api, 1_000);
    expect(result).toEqual({ sent: 0, failed: 2, pending: 0, authRequired: false });
    expect(api.putEvidence).not.toHaveBeenCalled();
  });

  it("queued items survive re-opening the database", async () => {
    await enqueueReport(report("r1"), 7);
    await enqueueEvidence(meta("e1", "r1", "original"), blob());
    closeOutboxDb();
    const { reports, evidence } = await listOutbox();
    expect(reports.map((r) => [r.uuid, r.proxyAgentId])).toEqual([["r1", 7]]);
    expect(evidence[0]!.uuid).toBe("e1");
    expect(evidence[0]!.size).toBe(3);

    const api = fakeApi();
    await flush(api, 1_000);
    expect(api.postReport).toHaveBeenCalledWith(report("r1"), 7);
    const sentBlob = vi.mocked(api.putEvidence).mock.calls[0]![1];
    expect(new TextDecoder().decode(await sentBlob.arrayBuffer())).toBe("abc");
    expect(sentBlob.type).toBe("image/jpeg");
  });

  it("5xx and 429 keep items pending; 429 honours Retry-After", async () => {
    await enqueueReport(report("r1"));
    await enqueueReport(report("r2"));
    const server = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(503, "Unavailable");
      }),
    });
    expect(await flush(server, 1_000)).toEqual({
      sent: 0,
      failed: 0,
      pending: 2,
      authRequired: false,
    });
    expect(server.postReport).toHaveBeenCalledTimes(1);

    const limited = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(429, "Slow down", { retryAfterMs: 120_000 });
      }),
    });
    await flush(limited, 1_000);
    const { reports } = await listOutbox();
    const r2 = reports.find((r) => r.uuid === "r2");
    expect(r2).toMatchObject({ state: "pending", attempts: 1, nextAttemptAt: 121_000 });
  });

  it("409 Reporting is not open stays pending; other 409 fails", async () => {
    await enqueueReport(report("r1"));
    const closed = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(409, "Reporting is not open");
      }),
    });
    await flush(closed, 1_000);
    expect((await listOutbox()).reports[0]!.state).toBe("pending");

    const clash = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(409, "This report ID was already used by another agent");
      }),
    });
    const result = await flush(clash, 100_000);
    expect(result.failed).toBe(1);
    expect((await listOutbox()).reports[0]).toMatchObject({
      state: "failed",
      error: "This report ID was already used by another agent",
    });
  });

  it("concurrent flush calls send each item once", async () => {
    await enqueueReport(report("r1"));
    await enqueueReport(report("r2"));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = fakeApi({
      postReport: vi.fn(async (body: ReportIn) => {
        await gate;
        return okAck(body.uuid);
      }),
    });
    const first = flush(api, 1_000);
    const second = flush(api, 1_000);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(api.postReport).toHaveBeenCalledTimes(2);
  });

  it("a forced flush ignores backoff (Send now, back online)", async () => {
    await enqueueReport(report("r1"));
    const down = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(0, "No connection", { isNetwork: true });
      }),
    });
    await flush(down, 1_000);
    const up = fakeApi();
    await flush(up, 2_000);
    expect(up.postReport).not.toHaveBeenCalled();
    await flush(up, 2_000, { force: true });
    expect(up.postReport).toHaveBeenCalledTimes(1);
  });

  it("enqueueing the same uuid twice keeps one item", async () => {
    await enqueueReport(report("r1"));
    await enqueueReport(report("r1"));
    expect((await listOutbox()).reports).toHaveLength(1);
  });

  it("frees evidence bytes once sent", async () => {
    await enqueueReport(report("r1"));
    await enqueueEvidence(meta("e1", "r1", "original"), blob());
    await flush(fakeApi(), 1_000);
    const ev = (await listOutbox()).evidence[0]!;
    expect(ev.state).toBe("sent");
    expect(ev.data).toBeNull();
    expect(ev.size).toBe(3);
  });

  it("a forced flush that arrives during a running flush still runs afterwards", async () => {
    await enqueueReport(report("r1"));
    const down = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(0, "No connection", { isNetwork: true });
      }),
    });
    await flush(down, 1_000); // r1 now backing off until 11_000
    const up = fakeApi();
    const running = flush(up, 2_000); // not forced: r1 is not due
    const forced = flush(up, 2_000, { force: true }); // "back online" while that runs
    expect(forced).toBe(running);
    await forced;
    await vi.waitFor(() => expect(up.postReport).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect(await pendingCount()).toBe(0));
  });

  it("an item queued during a running flush is sent by the follow-up run", async () => {
    await enqueueReport(report("r1"));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = fakeApi({
      postReport: vi.fn(async (body: ReportIn) => {
        if (body.uuid === "r1") await gate;
        return okAck(body.uuid);
      }),
    });
    const first = flush(api, 1_000);
    await vi.waitFor(() => expect(api.postReport).toHaveBeenCalledTimes(1));
    await enqueueReport(report("r2"));
    void flush(api, 1_000);
    release();
    await first;
    await vi.waitFor(() => expect(api.postReport).toHaveBeenCalledTimes(2));
  });

  it("network-only failures back off at most 30 s; server errors up to 5 min", async () => {
    await enqueueReport(report("r1"));
    const offline = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(0, "No connection", { isNetwork: true });
      }),
    });
    let now = 0;
    for (let i = 0; i < 8; i += 1) {
      now += 400_000;
      await flush(offline, now);
    }
    expect((await listOutbox()).reports[0]).toMatchObject({ attempts: 8, nextAttemptAt: now + 30_000 });

    const broken = fakeApi({
      postReport: vi.fn(async () => {
        throw new AgentApiError(503, "Unavailable");
      }),
    });
    for (let i = 0; i < 8; i += 1) {
      now += 400_000;
      await flush(broken, now, { force: true });
    }
    const r1 = (await listOutbox()).reports[0]!;
    expect(r1.nextAttemptAt - now).toBe(300_000);
  });

  it("holds another agent's unsent items when a different agent signs in on the phone", async () => {
    const signIn = (id: number) => setCachedMe(makeMe({ agent: { ...makeMe().agent, id } }));
    signIn(1);
    await enqueueReport(report("r-a"));
    await enqueueEvidence(meta("e-a", "r-a", "original"), blob());
    const firstTry = fakeApi({
      putEvidence: vi.fn(async () => {
        throw new AgentApiError(0, "No connection", { isNetwork: true });
      }),
    });
    await flush(firstTry, 1_000); // report sent, file still waiting

    signIn(2); // a reserve agent takes over the phone
    await enqueueReport(report("r-b"));
    await enqueueReport(report("r-a2"));
    const outbox = await listOutbox();
    // r-a2 was queued while agent 2 is signed in, so it belongs to agent 2.
    expect(outbox.reports.find((r) => r.uuid === "r-a2")?.ownerAgentId).toBe(2);

    await enqueueReport({ ...report("r-a3") }, undefined, 1); // agent 1's, queued earlier
    const api = fakeApi();
    await flush(api, 1_000_000, { force: true });
    expect(api.calls).toEqual(["report:r-b", "report:r-a2"]);
    expect((await listOutbox()).reports.find((r) => r.uuid === "r-a3")?.state).toBe("pending");
    expect((await listOutbox()).evidence[0]?.state).toBe("pending");

    signIn(1);
    const back = fakeApi();
    await flush(back, 2_000_000, { force: true });
    expect(back.calls).toEqual(["report:r-a3", "evidence:e-a:original"]);
  });
});

