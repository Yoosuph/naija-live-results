"use client";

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
  presidential: "President",
  governorship: "Governor",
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

  const liveStatusText = isPaused
    ? "Paused"
    : connectionMode === "sse"
      ? "Live"
      : "Live (30s poll)";

  return (
    <div className="border-b border-[#EEEEEE] pb-2.5 mb-5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
      {/* Race selectors */}
      <div className="flex flex-wrap items-center gap-2">
        {elections.length > 0 && (
          <label className="inline-flex items-center gap-1.5">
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
              className="rounded-[2px] bg-white border border-[#CCCCCC] px-2 py-1 text-[12px] text-[#333333] focus:outline-none focus:border-[#333333]"
            >
              {elections.map((el) => (
                <option key={el.id} value={el.slug}>
                  {el.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {availableOffices.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Office">
            {availableOffices.map((office, idx) => {
              const isSelected = activeRace?.office === office;
              const firstForOffice = activeElection?.races.find((r) => r.office === office);
              return (
                <span key={office} className="inline-flex items-center gap-1.5">
                  {idx > 0 && <span className="text-[#CCCCCC]" aria-hidden="true">·</span>}
                  <button
                    type="button"
                    onClick={() => {
                      if (activeElection && firstForOffice) {
                        onSelectRace(activeElection.slug, office, firstForOffice.id);
                      }
                    }}
                    className={`cursor-pointer text-[12px] ${
                      isSelected
                        ? "font-bold text-[#333333] underline underline-offset-4"
                        : "text-[#4774CC] hover:underline"
                    }`}
                  >
                    {OFFICE_LABELS[office] ?? office}
                  </button>
                </span>
              );
            })}
          </div>
        )}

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
            className="rounded-[2px] bg-white border border-[#CCCCCC] px-2 py-1 text-[12px] text-[#333333] focus:outline-none focus:border-[#333333]"
          >
            {racesInOffice.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Plain-text live status + Pause + Refresh */}
      <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
        <span className="tabular-nums text-[#666666]">
          <strong className="font-semibold text-[#333333]">{liveStatusText}</strong> · Updated{" "}
          <span className="text-[#333333]">{lastUpdatedWat}</span>
        </span>
        <button
          type="button"
          onClick={onTogglePause}
          aria-label={isPaused ? "Resume live updates" : "Pause live updates"}
          className="px-2 py-0.5 rounded-[2px] border border-[#CCCCCC] bg-white hover:bg-[#F4F4F4] text-[11px] font-semibold text-[#333333] cursor-pointer"
        >
          {isPaused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          onClick={onRefreshNow}
          disabled={refreshing}
          aria-label="Refresh results now"
          className="px-2 py-0.5 rounded-[2px] border border-[#CCCCCC] bg-white hover:bg-[#F4F4F4] text-[11px] font-semibold text-[#333333] disabled:opacity-50 cursor-pointer"
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </div>
  );
}
