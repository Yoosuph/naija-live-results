"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { formatWatTime } from "@/lib/format";
import {
  createInitialLiveStatus,
  formatLiveStatusLine,
  reduceLiveStatus,
  type LiveConnectionState,
} from "@/lib/live-status";
import { startLiveStreamClient, type LiveStreamHandle } from "@/lib/live-stream";

export function useLiveStreamStatus(
  initialLastUpdatedIso: string | null | undefined,
  onTick: () => Promise<boolean>
) {
  const [statusCtx, dispatch] = useReducer(
    reduceLiveStatus,
    {
      lastUpdatedIso: initialLastUpdatedIso ?? null,
      lastUpdatedWat: initialLastUpdatedIso ? formatWatTime(initialLastUpdatedIso) : null,
      lastKnownSavedAt: initialLastUpdatedIso ?? null,
    },
    createInitialLiveStatus
  );

  const streamRef = useRef<LiveStreamHandle | null>(null);
  const onTickRef = useRef(onTick);
  onTickRef.current = onTick;

  const markPollSuccess = useCallback((iso?: string | null, savedAt?: string | null) => {
    dispatch({
      type: "POLL_SUCCESS",
      lastUpdatedIso: iso ?? null,
      lastUpdatedWat: iso ? formatWatTime(iso) : null,
      savedAt: savedAt ?? iso ?? null,
    });
  }, []);

  const markPollFailure = useCallback((savedAt?: string | null) => {
    dispatch({ type: "POLL_FAILURE", savedAt: savedAt ?? null });
  }, []);

  const togglePause = useCallback(() => {
    dispatch({ type: statusCtx.isPausedByUser ? "USER_RESUME" : "USER_PAUSE" });
  }, [statusCtx.isPausedByUser]);

  useEffect(() => {
    if (statusCtx.isPausedByUser) {
      streamRef.current?.stop();
      streamRef.current = null;
      return;
    }

    const handle = startLiveStreamClient({
      onConnecting: () => dispatch({ type: "SSE_CONNECTING" }),
      onConnected: () => dispatch({ type: "SSE_CONNECTED" }),
      onHeartbeat: () => dispatch({ type: "SSE_HEARTBEAT" }),
      onUpdate: (payload) => {
        dispatch({
          type: "SSE_UPDATE",
          lastUpdatedIso: payload.lastUpdated ?? null,
          lastUpdatedWat: payload.lastUpdatedWat ?? null,
        });
        void onTickRef.current();
      },
      onReconnecting: () => dispatch({ type: "SSE_ERROR_OR_TIMEOUT" }),
      onFallbackPolling: () => dispatch({ type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 1 }),
      onPollTick: () => onTickRef.current(),
      onVisibilityReturn: () => {
        dispatch({ type: "TAB_VISIBLE" });
        void onTickRef.current();
      },
    });
    streamRef.current = handle;
    return () => {
      handle.stop();
      streamRef.current = null;
    };
  }, [statusCtx.isPausedByUser]);

  return {
    connectionMode: statusCtx.state as LiveConnectionState,
    isPaused: statusCtx.isPausedByUser,
    statusLine: formatLiveStatusLine(statusCtx),
    togglePause,
    markPollSuccess,
    markPollFailure,
  };
}
