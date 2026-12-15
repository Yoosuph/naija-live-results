import "fake-indexeddb/auto";
import { act, renderHook, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeOutboxDb, enqueueReport, outboxIdle } from "../outbox";
import { useOutbox } from "../useOutbox";

beforeEach(async () => {
  await outboxIdle();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  // Offline: every send fails with a network error, so items stay pending.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useOutbox", () => {
  it("counts queued reports and tries to send after each enqueue", async () => {
    const { result } = renderHook(() => useOutbox());
    await waitFor(() => expect(result.current.flushing).toBe(false));
    expect(result.current.pending).toBe(0);

    await act(async () => {
      await enqueueReport({
        uuid: "r1",
        type: "checkin",
        device_time: "2027-03-06T07:00:00.000Z",
        payload: {},
      });
    });
    await waitFor(() => expect(result.current.pending).toBe(1));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(result.current.failed).toBe(0);
  });
});
