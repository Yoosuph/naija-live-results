"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchElections, fetchParties, fetchResults, getApiBaseUrl } from "@/lib/api";
import { formatWatTime } from "@/lib/format";
import type { ElectionItem, PartiesPayload, PartyMeta, ResultsPayload } from "@/lib/types";

export type LiveConnectionMode = "sse" | "polling" | "paused";

interface UseLiveResultsOptions {
  raceParam?: string | number | null;
  level: "national" | "state" | "lga";
  stateSlug?: string;
  lgaSlug?: string;
  initialResults?: ResultsPayload | null;
  initialElections?: ElectionItem[];
}

export function useLiveResults({
  raceParam,
  level,
  stateSlug,
  lgaSlug,
  initialResults = null,
  initialElections = [],
}: UseLiveResultsOptions) {
  const [results, setResults] = useState<ResultsPayload | null>(initialResults);
  const [elections, setElections] = useState<ElectionItem[]>(initialElections);
  const [parties, setParties] = useState<PartiesPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(!initialResults);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [connectionMode, setConnectionMode] = useState<LiveConnectionMode>("sse");
  const [lastUpdatedWat, setLastUpdatedWat] = useState<string>(
    initialResults?.race.last_updated_time_wat ??
      formatWatTime(initialResults?.race.last_updated)
  );

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const [resPayload, elecList, partiesData] = await Promise.all([
          fetchResults({
            race: raceParam,
            level,
            state: stateSlug,
            lga: lgaSlug,
          }),
          fetchElections(),
          parties ? Promise.resolve(parties) : fetchParties(),
        ]);
        setResults(resPayload);
        setElections(elecList);
        if (!parties) setParties(partiesData);
        setLastUpdatedWat(
          resPayload.race.last_updated_time_wat ?? formatWatTime(resPayload.race.last_updated)
        );
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to load election results");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [raceParam, level, stateSlug, lgaSlug, parties]
  );

  useEffect(() => {
    void loadData(Boolean(initialResults));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raceParam, level, stateSlug, lgaSlug]);

  useEffect(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    if (isPaused) {
      setConnectionMode("paused");
      return;
    }

    let closed = false;
    let eventSource: EventSource | null = null;

    const startPollingFallback = () => {
      if (closed) return;
      setConnectionMode("polling");
      if (!pollTimerRef.current) {
        pollTimerRef.current = setInterval(() => {
          void loadData(true);
        }, 30_000);
      }
    };

    try {
      const streamUrl = `${getApiBaseUrl()}/api/stream`;
      eventSource = new EventSource(streamUrl);
      setConnectionMode("sse");

      eventSource.addEventListener("update", (event: MessageEvent<string>) => {
        if (closed) return;
        setConnectionMode("sse");
        try {
          const parsed = JSON.parse(event.data) as { lastUpdated?: string };
          if (parsed.lastUpdated) {
            setLastUpdatedWat(formatWatTime(parsed.lastUpdated));
          }
        } catch {
          // ignore malformed event JSON
        }
        void loadData(true);
      });

      eventSource.addEventListener("ping", () => {
        if (!closed) setConnectionMode("sse");
      });

      eventSource.onerror = () => {
        if (closed) return;
        eventSource?.close();
        eventSource = null;
        startPollingFallback();
      };
    } catch {
      startPollingFallback();
    }

    return () => {
      closed = true;
      eventSource?.close();
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [isPaused, loadData]);

  const partiesMap = useMemo(() => {
    const map: Record<string, PartyMeta> = {};
    for (const p of parties?.parties ?? []) {
      map[p.code] = p;
    }
    return map;
  }, [parties]);

  return {
    results,
    elections,
    parties,
    partiesMap,
    loading,
    refreshing,
    error,
    lastUpdatedWat,
    isPaused,
    connectionMode,
    togglePause: () => setIsPaused((p) => !p),
    refreshNow: () => void loadData(true),
  };
}
