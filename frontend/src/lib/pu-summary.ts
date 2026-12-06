"use client";

import { useEffect, useState } from "react";
import { apiFetchWithMeta } from "./api";
import type { PuSummaryPayload, PuSummaryUnit } from "./types";

export function buildPuSummaryPath(params: {
  race?: string | number | null;
  state: string;
  lga: string;
}): string {
  const search = new URLSearchParams();
  if (params.race !== undefined && params.race !== null && String(params.race).trim() !== "") {
    search.set("race", String(params.race));
  }
  search.set("state", params.state);
  search.set("lga", params.lga);
  return `/api/results/polling-units/summary?${search.toString()}`;
}

export function indexPuSummary(payload: PuSummaryPayload | null): Map<string, PuSummaryUnit> {
  const map = new Map<string, PuSummaryUnit>();
  for (const unit of payload?.units ?? []) map.set(unit.code, unit);
  return map;
}

/**
 * One request per LGA: the result for every polling unit, computed by the same backend
 * function as the PU page and side panel, so dot tooltips always agree with them.
 */
export function usePuSummary(
  race: string | number | null | undefined,
  state: string,
  lga: string,
  enabled: boolean,
  refreshKey?: string | number | null
): { summary: Map<string, PuSummaryUnit> | null; loading: boolean } {
  const [summary, setSummary] = useState<Map<string, PuSummaryUnit> | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!enabled || race === undefined || race === null) return;
    const controller = new AbortController();
    setLoading(true);
    apiFetchWithMeta<PuSummaryPayload>(buildPuSummaryPath({ race, state, lga }), {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) setSummary(indexPuSummary(res.data));
      })
      .catch(() => {
        /* keep the previous summary; tooltips fall back to seeded rows */
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [race, state, lga, enabled, refreshKey]);

  return { summary, loading };
}
