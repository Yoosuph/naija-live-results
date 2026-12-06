import { computeBackoffDelay, getApiBaseUrl } from "./api";

export interface SseUpdatePayload {
  lastUpdated?: string;
  lastUpdatedWat?: string;
  [key: string]: unknown;
}

export interface LiveStreamClientOptions {
  streamPath?: string;
  heartbeatTimeoutMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  maxSseFailures?: number;
  pollIntervalMs?: number;
  initialLastEventId?: string | null;
  fetchImpl?: typeof fetch;
  onConnecting?: () => void;
  onConnected?: () => void;
  onHeartbeat?: () => void;
  onUpdate?: (payload: SseUpdatePayload, eventId: string | null) => void;
  onReconnecting?: (attempt: number, delayMs: number) => void;
  onFallbackPolling?: () => void;
  onPollTick?: () => Promise<boolean> | boolean;
  onVisibilityReturn?: () => void;
}

export interface LiveStreamHandle {
  stop: () => void;
  reconnectNow: () => void;
  getLastEventId: () => string | null;
}

interface ParsedSseEvent {
  id: string | null;
  event: string;
  data: string;
  retryMs: number | null;
}

/**
 * Connect to an SSE endpoint using fetch + ReadableStream so SSE comment heartbeats
 * (`: heartbeat`) reset the 30s watchdog, supports `last_event_id` resume,
 * exponential backoff with jitter, automatic fallback to polling after repeated
 * failures, and visibility-aware pause/resume.
 */
export function startLiveStreamClient(options: LiveStreamClientOptions): LiveStreamHandle {
  const {
    streamPath = "/api/stream",
    heartbeatTimeoutMs = 30_000,
    reconnectBaseMs = 1_000,
    reconnectMaxMs = 30_000,
    maxSseFailures = 3,
    pollIntervalMs = 30_000,
    initialLastEventId = null,
    fetchImpl = fetch,
    onConnecting,
    onConnected,
    onHeartbeat,
    onUpdate,
    onReconnecting,
    onFallbackPolling,
    onPollTick,
    onVisibilityReturn,
  } = options;

  let stopped = false;
  let lastEventId: string | null = initialLastEventId;
  let consecutiveFailures = 0;
  let serverRetryMs: number | null = null;
  let activeAbort: AbortController | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let inPollingMode = false;

  function clearWatchdog() {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearPollTimer() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function abortStream() {
    clearWatchdog();
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  }

  function resetWatchdog() {
    clearWatchdog();
    if (stopped || inPollingMode) return;
    watchdogTimer = setTimeout(() => {
      if (stopped || inPollingMode) return;
      // No message or heartbeat comment within heartbeatTimeoutMs -> force reconnect
      abortStream();
      handleStreamFailure();
    }, heartbeatTimeoutMs);
  }

  function startPollingFallback() {
    if (stopped || inPollingMode) return;
    inPollingMode = true;
    abortStream();
    clearReconnectTimer();
    onFallbackPolling?.();

    if (!pollTimer && onPollTick) {
      pollTimer = setInterval(() => {
        if (stopped) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          return;
        }
        void onPollTick();
      }, pollIntervalMs);
    }
  }

  function handleStreamFailure() {
    if (stopped) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }

    consecutiveFailures += 1;
    if (consecutiveFailures >= maxSseFailures) {
      startPollingFallback();
      return;
    }

    const baseDelay = serverRetryMs ?? reconnectBaseMs;
    const delayMs = computeBackoffDelay(
      Math.max(0, consecutiveFailures - 1),
      baseDelay,
      reconnectMaxMs
    );
    onReconnecting?.(consecutiveFailures, delayMs);
    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
      if (!stopped) {
        void connectSse();
      }
    }, delayMs);
  }

  function dispatchEvent(evt: ParsedSseEvent) {
    if (evt.id !== null && evt.id !== "") {
      lastEventId = evt.id;
    }
    if (evt.retryMs !== null && Number.isFinite(evt.retryMs)) {
      serverRetryMs = Math.max(500, evt.retryMs);
    }

    if (evt.event === "ping" || evt.event === "heartbeat") {
      onHeartbeat?.();
      return;
    }

    if (evt.data === "") {
      return;
    }

    let parsed: SseUpdatePayload = {};
    try {
      parsed = JSON.parse(evt.data) as SseUpdatePayload;
    } catch {
      parsed = {};
    }
    onUpdate?.(parsed, lastEventId);
  }

  async function connectSse() {
    if (stopped || inPollingMode) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }

    abortStream();
    clearReconnectTimer();
    onConnecting?.();

    const controller = new AbortController();
    activeAbort = controller;

    // Pass last_event_id as a query param as well as avoiding CORS preflight issues
    // with custom headers on cross-origin FastAPI SSE requests.
    const baseUrl = getApiBaseUrl();
    const url = new URL(`${baseUrl}${streamPath}`);
    if (lastEventId) {
      url.searchParams.set("last_event_id", lastEventId);
    }

    resetWatchdog();

    try {
      const response = await fetchImpl(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: {
          Accept: "text/event-stream",
        },
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`SSE stream failed (${response.status})`);
      }

      consecutiveFailures = 0;
      onConnected?.();
      resetWatchdog();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentId: string | null = null;
      let currentEvent = "message";
      let currentDataLines: string[] = [];
      let currentRetryMs: number | null = null;

      while (!stopped && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) {
          throw new Error("SSE stream closed by server");
        }

        buffer += decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf("\n");

        while (newlineIdx !== -1) {
          const rawLine = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

          if (line === "") {
            if (currentDataLines.length > 0 || currentEvent !== "message" || currentId !== null) {
              dispatchEvent({
                id: currentId,
                event: currentEvent || "message",
                data: currentDataLines.join("\n"),
                retryMs: currentRetryMs,
              });
            }
            currentId = null;
            currentEvent = "message";
            currentDataLines = [];
            currentRetryMs = null;
            resetWatchdog();
          } else if (line.startsWith(":")) {
            // Comment line (e.g. ": heartbeat" from FastAPI SSE)
            onHeartbeat?.();
            resetWatchdog();
          } else {
            const colonIdx = line.indexOf(":");
            const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
            let fieldVal = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
            if (fieldVal.startsWith(" ")) {
              fieldVal = fieldVal.slice(1);
            }

            if (field === "id") {
              currentId = fieldVal;
            } else if (field === "event") {
              currentEvent = fieldVal;
            } else if (field === "data") {
              currentDataLines.push(fieldVal);
            } else if (field === "retry") {
              const parsedRetry = Number.parseInt(fieldVal, 10);
              if (!Number.isNaN(parsedRetry) && parsedRetry > 0) {
                currentRetryMs = parsedRetry;
              }
            }
          }

          newlineIdx = buffer.indexOf("\n");
        }
      }
    } catch (err) {
      if (stopped || controller.signal.aborted) {
        return;
      }
      void err;
      clearWatchdog();
      handleStreamFailure();
    }
  }

  function handleVisibilityChange() {
    if (stopped || typeof document === "undefined") return;
    if (document.visibilityState === "hidden") {
      abortStream();
      clearReconnectTimer();
      clearPollTimer();
    } else {
      // Returned to foreground: refresh data immediately and resume SSE
      inPollingMode = false;
      consecutiveFailures = 0;
      clearPollTimer();
      onVisibilityReturn?.();
      void connectSse();
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }

  void connectSse();

  return {
    stop: () => {
      stopped = true;
      abortStream();
      clearReconnectTimer();
      clearPollTimer();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    },
    reconnectNow: () => {
      if (stopped) return;
      inPollingMode = false;
      consecutiveFailures = 0;
      clearPollTimer();
      clearReconnectTimer();
      void connectSse();
    },
    getLastEventId: () => lastEventId,
  };
}
