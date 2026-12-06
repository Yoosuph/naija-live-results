"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  buildApiUrl,
  buildResultsPath,
  fetchElectionsResilient,
  fetchPartiesResilient,
  fetchResultsResilient,
  getCachedEntrySync,
  seedApiCache,
} from "@/lib/api";
import { formatWatTime } from "@/lib/format";
import {
  createInitialLiveStatus,
  formatLiveStatusLine,
  reduceLiveStatus,
  type LiveConnectionState,
} from "@/lib/live-status";
import { startLiveStreamClient, type LiveStreamHandle } from "@/lib/live-stream";
import {
  readPersistentEntrySync,
  readRouteApiUrl,
  saveRouteApiUrl,
} from "@/lib/persistent-cache";
import type { ElectionItem, PartiesPayload, PartyMeta, ResultsPayload } from "@/lib/types";

export type LiveConnectionMode = LiveConnectionState;

interface UseLiveResultsOptions {
  raceParam?: string | number | null;
  level: "national" | "state" | "lga" | "ward";
  stateSlug?: string;
  lgaSlug?: string;
  wardSlug?: string;
  initialResults?: ResultsPayload | null;
  initialElections?: ElectionItem[];
}

export function useLiveResults({
  raceParam,
  level,
  stateSlug,
  lgaSlug,
  wardSlug,
  initialResults = null,
  initialElections = [],
}: UseLiveResultsOptions) {
  const [results, setResults] = useState<ResultsPayload | null>(initialResults);
  const [elections, setElections] = useState<ElectionItem[]>(initialElections);
  const [parties, setParties] = useState<PartiesPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(!initialResults);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isStale, setIsStale] = useState<boolean>(false);
  const [staleSavedAt, setStaleSavedAt] = useState<string | null>(null);

  const [statusCtx, dispatchStatus] = useReducer(
    reduceLiveStatus,
    {
      lastUpdatedIso: initialResults?.race.last_updated ?? null,
      lastUpdatedWat: initialResults?.race.last_updated
        ? formatWatTime(initialResults.race.last_updated)
        : null,
      lastKnownSavedAt: initialResults?.race.last_updated ?? null,
    },
    createInitialLiveStatus
  );

  const staleSavedAtRef = useRef<string | null>(staleSavedAt);
  staleSavedAtRef.current = staleSavedAt;
  const lastSeenEventIdRef = useRef<string | null>(null);
  const streamRef = useRef<LiveStreamHandle | null>(null);
  const partiesRef = useRef<PartiesPayload | null>(null);
  partiesRef.current = parties;
  const resultsRef = useRef<ResultsPayload | null>(results);
  resultsRef.current = results;

  const resultsPath = useMemo(
    () =>
      buildResultsPath({
        race: raceParam,
        level,
        state: stateSlug,
        lga: lgaSlug,
        ward: wardSlug,
      }),
    [raceParam, level, stateSlug, lgaSlug, wardSlug]
  );

  const getCurrentRouteKey = useCallback(() => {
    if (typeof window === "undefined") return "";
    return `${window.location.pathname}${window.location.search}`;
  }, []);

  const readCachedResultsForScope = useCallback(() => {
    const direct = getCachedEntrySync<ResultsPayload>(resultsPath);
    if (direct) return direct;
    const routeKey = getCurrentRouteKey();
    if (routeKey) {
      const mappedUrl = readRouteApiUrl(routeKey);
      if (mappedUrl) {
        const mapped = readPersistentEntrySync<ResultsPayload>(mappedUrl);
        if (mapped) return mapped;
      }
    }
    return null;
  }, [resultsPath, getCurrentRouteKey]);

  // Seed persistent cache from SSR initial data or hydrate immediately from cache if SSR failed
  useEffect(() => {
    const routeKey = getCurrentRouteKey();
    if (initialResults) {
      seedApiCache(resultsPath, initialResults, initialResults.race.last_updated);
      if (routeKey) {
        saveRouteApiUrl(routeKey, buildApiUrl(resultsPath));
      }
    } else {
      const cached = readCachedResultsForScope();
      if (cached) {
        setResults(cached.data);
        setLoading(false);
        setIsStale(true);
        setStaleSavedAt(cached.savedAt);
        dispatchStatus({
          type: "POLL_FAILURE",
          savedAt: cached.savedAt,
        });
      }
    }
    if (initialElections.length > 0) {
      seedApiCache("/api/elections", { elections: initialElections });
    } else {
      const cachedElec = getCachedEntrySync<{ elections: ElectionItem[] }>("/api/elections");
      if (cachedElec?.data?.elections) {
        setElections(cachedElec.data.elections);
      }
    }
  }, [initialResults, initialElections, resultsPath, getCurrentRouteKey, readCachedResultsForScope]);

  const loadData = useCallback(
    async (silent = false): Promise<boolean> => {
      if (silent) {
        setRefreshing(true);
      } else if (!resultsRef.current) {
        setLoading(true);
      }

      try {
        const [resResult, elecResult, partiesResult] = await Promise.all([
          fetchResultsResilient({
            race: raceParam,
            level,
            state: stateSlug,
            lga: lgaSlug,
            ward: wardSlug,
          }),
          fetchElectionsResilient().catch(() => null),
          partiesRef.current
            ? Promise.resolve(null)
            : fetchPartiesResilient().catch(() => null),
        ]);

        setResults(resResult.data);
        if (elecResult) setElections(elecResult.data);
        if (partiesResult) setParties(partiesResult.data);

        const wat = formatWatTime(resResult.data.race.last_updated);

        if (resResult.isStale) {
          setIsStale(true);
          setStaleSavedAt(resResult.savedAt);
          setError(resResult.error?.message ?? null);
          dispatchStatus({
            type: "POLL_FAILURE",
            savedAt: resResult.savedAt,
          });
          return false;
        }

        setIsStale(false);
        setStaleSavedAt(resResult.savedAt);
        setError(null);
        const routeKey = getCurrentRouteKey();
        if (routeKey) {
          saveRouteApiUrl(routeKey, buildApiUrl(resultsPath));
        }
        dispatchStatus({
          type: "POLL_SUCCESS",
          lastUpdatedIso: resResult.data.race.last_updated,
          lastUpdatedWat: wat,
          savedAt: resResult.savedAt,
        });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unable to load election results";
        setError(msg);
        if (!resultsRef.current) {
          const fallbackCached = readCachedResultsForScope();
          if (fallbackCached) {
            setResults(fallbackCached.data);
            setIsStale(true);
            setStaleSavedAt(fallbackCached.savedAt);
            dispatchStatus({
              type: "POLL_FAILURE",
              savedAt: fallbackCached.savedAt,
            });
            return false;
          }
        }
        if (resultsRef.current) {
          setIsStale(true);
        }
        dispatchStatus({
          type: "POLL_FAILURE",
          savedAt: staleSavedAtRef.current ?? resultsRef.current?.race.last_updated ?? null,
        });
        return false;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [raceParam, level, stateSlug, lgaSlug, wardSlug, resultsPath, getCurrentRouteKey, readCachedResultsForScope]
  );

  const loadDataRef = useRef(loadData);
  loadDataRef.current = loadData;

  useEffect(() => {
    void loadData(Boolean(initialResults));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raceParam, level, stateSlug, lgaSlug, wardSlug]);

  // Listen to browser online/offline transitions
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      dispatchStatus({ type: "BROWSER_OFFLINE" });
    }

    const onOffline = () => {
      dispatchStatus({ type: "BROWSER_OFFLINE" });
    };
    const onOnline = () => {
      dispatchStatus({ type: "BROWSER_ONLINE" });
      void loadDataRef.current(true);
      streamRef.current?.reconnectNow();
    };

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // Manage live SSE stream with 30s heartbeat watchdog, backoff, polling fallback, and visibility awareness
  useEffect(() => {
    if (statusCtx.isPausedByUser || statusCtx.isBrowserOffline) {
      streamRef.current?.stop();
      streamRef.current = null;
      return;
    }

    const handle = startLiveStreamClient({
      streamPath: "/api/stream",
      heartbeatTimeoutMs: 30_000,
      reconnectBaseMs: 1_000,
      reconnectMaxMs: 30_000,
      maxSseFailures: 3,
      pollIntervalMs: 30_000,
      onConnecting: () => {
        dispatchStatus({ type: "SSE_CONNECTING" });
      },
      onConnected: () => {
        dispatchStatus({ type: "SSE_CONNECTED" });
      },
      onHeartbeat: () => {
        dispatchStatus({ type: "SSE_HEARTBEAT" });
      },
      onUpdate: (payload, eventId) => {
        dispatchStatus({
          type: "SSE_UPDATE",
          lastUpdatedIso: payload.lastUpdated ?? null,
          lastUpdatedWat: payload.lastUpdated ? formatWatTime(payload.lastUpdated) : null,
        });
        const isFirstHandshake = lastSeenEventIdRef.current === null;
        const isDuplicateId = eventId !== null && eventId === lastSeenEventIdRef.current;
        if (eventId !== null) {
          lastSeenEventIdRef.current = eventId;
        }
        if (!isFirstHandshake && !isDuplicateId) {
          void loadDataRef.current(true);
        }
      },
      onReconnecting: () => {
        dispatchStatus({ type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 3 });
      },
      onFallbackPolling: () => {
        dispatchStatus({ type: "SSE_ERROR_OR_TIMEOUT", maxSseFailures: 1 });
      },
      onPollTick: () => loadDataRef.current(true),
      onVisibilityReturn: () => {
        dispatchStatus({ type: "TAB_VISIBLE" });
        void loadDataRef.current(true);
      },
    });

    streamRef.current = handle;

    return () => {
      handle.stop();
      if (streamRef.current === handle) {
        streamRef.current = null;
      }
    };
  }, [statusCtx.isPausedByUser, statusCtx.isBrowserOffline]);

  const partiesMap = useMemo(() => {
    const map: Record<string, PartyMeta> = {};
    for (const p of parties?.parties ?? []) {
      map[p.code] = p;
    }
    return map;
  }, [parties]);

  const lastUpdatedWat =
    statusCtx.lastUpdatedWat ??
    formatWatTime(results?.race.last_updated);

  const statusLine = formatLiveStatusLine(statusCtx);
  const isOffline = statusCtx.state === "offline" || isStale;

  const togglePause = useCallback(() => {
    dispatchStatus({
      type: statusCtx.isPausedByUser ? "USER_RESUME" : "USER_PAUSE",
    });
  }, [statusCtx.isPausedByUser]);

  const refreshNow = useCallback(() => {
    void loadData(true).then((ok) => {
      if (ok && !statusCtx.isPausedByUser) {
        streamRef.current?.reconnectNow();
      }
    });
  }, [loadData, statusCtx.isPausedByUser]);

  return {
    results,
    elections,
    parties,
    partiesMap,
    loading,
    refreshing,
    error,
    lastUpdatedWat,
    isPaused: statusCtx.isPausedByUser,
    connectionMode: statusCtx.state,
    statusLine,
    isOffline,
    isStale,
    staleSavedAt,
    togglePause,
    refreshNow,
  };
}
