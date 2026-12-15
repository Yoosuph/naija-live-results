import "fake-indexeddb/auto";
import { renderHook, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeOutboxDb, enqueueReport, outboxIdle } from "../outbox";
import { useLatestSheets } from "../useLatestSheets";

beforeEach(async () => {
  await outboxIdle();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          { uuid: "srv-gov", type: "result", race_id: 5, unit_code: "17/06/01/003", server_time: "2027-03-06T15:00:00Z", flags: [], supersedes_uuid: null, evidence_count: 2, entered_by_agent_id: null },
          { uuid: "other-unit", type: "result", race_id: 6, unit_code: "17/06/01/001", server_time: "2027-03-06T15:00:00Z", flags: [], supersedes_uuid: null, evidence_count: 2, entered_by_agent_id: 1 },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("useLatestSheets", () => {
  it("maps each race to the newest sheet for this unit, server or phone", async () => {
    await enqueueReport({
      uuid: "local-gov-fix",
      type: "result",
      race_id: 5,
      device_time: "2027-03-06T16:00:00Z",
      payload: {},
    });
    await enqueueReport(
      { uuid: "proxy", type: "result", race_id: 7, device_time: "2027-03-06T16:00:00Z", payload: {} },
      9
    );
    const { result } = renderHook(() => useLatestSheets("result", "17/06/01/003"));
    await waitFor(() => expect(result.current).toEqual({ 5: "local-gov-fix" }));
  });
});
