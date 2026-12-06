"use client";

import { Pause, Play, RefreshCw, Radio } from "lucide-react";
import type { LiveConnectionMode } from "@/hooks/useLiveResults";
import type { ElectionItem, RaceSummary } from "@/lib/types";

interface RaceSelectorBarProps {
  elections: ElectionItem[];
  activeRace: RaceSummary | null;
  lastUpdatedWat: string;
  connectionMode: LiveConnectionMode;
  isPaused: boolean;
  refreshing: boolean;
  onTogglePause: () => void;
  onRefreshNow: () => void;
  onSelectRace: (electionSlug: string, office: string, raceId: number) => void;
}

const OFFICE_LABELS: Record<string, string> = {
  presidential: "Presidential",
  governorship: "Governorship",
  senate: "Senate",
  house_of_reps: "House of Reps",
  state_assembly: "State Assembly",
};

export function RaceSelectorBar({
  elections,
  activeRace,
  lastUpdatedWat,
  connectionMode,
  isPaused,
  refreshing,
  onTogglePause,
  onRefreshNow,
  onSelectRace,
}: RaceSelectorBarProps) {
  const activeElection =
    elections.find((e) => e.id === activeRace?.election_id) ?? elections[0] ?? null;

  const availableOffices = activeElection
    ? Array.from(new Set(activeElection.races.map((r) => r.office)))
    : [];

  const racesInOffice = activeElection
    ? activeElection.races.filter((r) => r.office === (activeRace?.office ?? "presidential"))
    : [];

  return (
    <div className="sticky top-0 z-30 bg-[#F9F8FA]/95 backdrop-blur-md border-b border-slate-200 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-3 mb-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* Selectors */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Election selector */}
          {elections.length > 0 && (
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <span className="sr-only">Election cycle</span>
              <select
                aria-label="Election cycle"
                value={activeElection?.slug ?? ""}
                onChange={(e) => {
                  const chosen = elections.find((el) => el.slug === e.target.value);
                  const firstRace = chosen?.races[0];
                  if (chosen && firstRace) {
                    onSelectRace(chosen.slug, firstRace.office, firstRace.id);
                  }
                }}
                className="rounded-xl bg-white border border-slate-300 px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#0E1F35] focus:outline-none focus:ring-2 focus:ring-[#E0221E]"
              >
                {elections.map((el) => (
                  <option key={el.id} value={el.slug}>
                    {el.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Office tabs */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-200/70 p-1 rounded-xl">
            {availableOffices.map((office) => {
              const isSelected = activeRace?.office === office;
              const firstForOffice = activeElection?.races.find((r) => r.office === office);
              return (
                <button
                  key={office}
                  type="button"
                  onClick={() => {
                    if (activeElection && firstForOffice) {
                      onSelectRace(activeElection.slug, office, firstForOffice.id);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    isSelected
                      ? "bg-[#0E1F35] text-white shadow-xs"
                      : "text-slate-700 hover:text-[#0E1F35]"
                  }`}
                >
                  {OFFICE_LABELS[office] ?? office}
                </button>
              );
            })}
          </div>

          {/* Specific race dropdown when >1 race in office */}
          {racesInOffice.length > 1 && (
            <select
              aria-label="Select specific race"
              value={activeRace?.id ?? ""}
              onChange={(e) => {
                const chosen = racesInOffice.find((r) => r.id === Number(e.target.value));
                if (activeElection && chosen) {
                  onSelectRace(activeElection.slug, chosen.office, chosen.id);
                }
              }}
              className="rounded-xl bg-white border border-slate-300 px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#0E1F35] focus:outline-none focus:ring-2 focus:ring-[#E0221E]"
            >
              {racesInOffice.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Live status, WAT timestamp, Pause & Refresh */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold border ${
              isPaused
                ? "bg-slate-100 text-slate-600 border-slate-300"
                : connectionMode === "sse"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-sky-50 text-sky-800 border-sky-200"
            }`}
          >
            {isPaused ? (
              <span className="w-2 h-2 rounded-full bg-slate-400" />
            ) : (
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
            )}
            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isPaused
                ? "Paused"
                : connectionMode === "sse"
                  ? "Live (SSE)"
                  : "Live (30s poll)"}
            </span>
          </div>

          <span className="text-slate-600 font-medium tabular-nums">
            Last updated <strong className="text-[#0E1F35]">{lastUpdatedWat}</strong>
          </span>

          <button
            type="button"
            onClick={onTogglePause}
            aria-label={isPaused ? "Resume live updates" : "Pause live updates"}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 font-semibold text-[#0E1F35]"
          >
            {isPaused ? (
              <>
                <Play className="w-3 h-3" aria-hidden="true" />
                Resume
              </>
            ) : (
              <>
                <Pause className="w-3 h-3" aria-hidden="true" />
                Pause
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onRefreshNow}
            disabled={refreshing}
            aria-label="Refresh results now"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 font-semibold text-[#0E1F35] disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3 h-3 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </div>
    </div>
  );
}
