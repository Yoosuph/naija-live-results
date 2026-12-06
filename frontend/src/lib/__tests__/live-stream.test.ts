import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLiveStreamClient } from "../live-stream";

function createControllableSseResponse() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      controller = ctrl;
    },
  });
  return {
    response: new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    }),
    pushChunk(text: string) {
      controller.enqueue(encoder.encode(text));
    },
    close() {
      controller.close();
    },
  };
}

describe("live SSE stream client", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("resets 30s heartbeat watchdog on `: heartbeat` comments and reconnects with last_event_id on timeout", async () => {
    const requestedUrls: string[] = [];
    const streams = [createControllableSseResponse(), createControllableSseResponse()];
    let callIdx = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      const next = streams[callIdx++] ?? createControllableSseResponse();
      return next.response;
    });

    const onHeartbeat = vi.fn();
    const onUpdate = vi.fn();
    const onReconnecting = vi.fn();

    const handle = startLiveStreamClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      heartbeatTimeoutMs: 30_000,
      reconnectBaseMs: 1_000,
      maxSseFailures: 3,
      onHeartbeat,
      onUpdate,
      onReconnecting,
    });

    await vi.advanceTimersByTimeAsync(10);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Emit initial event with id 42
    streams[0]!.pushChunk(
      'id: 42\nevent: update\ndata: {"lastUpdated":"2027-02-20T12:00:00Z"}\n\n'
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(handle.getLastEventId()).toBe("42");

    // Advance 20s and send `: heartbeat` comment -> must NOT trigger watchdog timeout at 30s
    await vi.advanceTimersByTimeAsync(20_000);
    streams[0]!.pushChunk(": heartbeat\n\n");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(onHeartbeat).toHaveBeenCalled();
    expect(onReconnecting).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Now stay silent for >30s -> watchdog must abort and reconnect with ?last_event_id=42
    await vi.advanceTimersByTimeAsync(31_000);
    expect(onReconnecting).toHaveBeenCalledTimes(1);

    // Advance past reconnect backoff (up to 1000ms)
    await vi.advanceTimersByTimeAsync(1_200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedUrls[1]).toContain("last_event_id=42");

    handle.stop();
  });

  it("falls back to polling after repeated SSE failures", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Network offline");
    });

    const onFallbackPolling = vi.fn();
    const onPollTick = vi.fn(async () => true);

    const handle = startLiveStreamClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      reconnectBaseMs: 100,
      reconnectMaxMs: 200,
      maxSseFailures: 3,
      pollIntervalMs: 5_000,
      onFallbackPolling,
      onPollTick,
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(onFallbackPolling).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_100);
    expect(onPollTick).toHaveBeenCalledTimes(1);

    handle.stop();
  });

  it("pauses when tab becomes hidden and refreshes + reconnects on return", async () => {
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });

    const fetchMock = vi.fn(async () => createControllableSseResponse().response);
    const onVisibilityReturn = vi.fn();

    const handle = startLiveStreamClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      onVisibilityReturn,
    });

    await vi.advanceTimersByTimeAsync(10);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));

    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10);

    expect(onVisibilityReturn).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    handle.stop();
  });
});
