"use client";

import Link from "next/link";
import type { LiveConnectionMode } from "@/hooks/useLiveResults";
import type { ElectionItem, RaceSummary } from "@/lib/types";
import { LiveStatusLine } from "./LiveStatusLine";

interface RaceSelectorBarProps {
  elections: ElectionItem[];
  activeRace?: RaceSummary | null;
  activeElectionSlug?: string;
  activeOffice?: string;
  statusLine: string;
  connectionMode: LiveConnectionMode;
  isPaused: boolean;
  refreshing: boolean;
  onTogglePause: () => void;
  onRefreshNow: () => void;
  onSelectRace: (electionSlug: string, office: string, raceId?: number) => void;
}

const OFFICE_ORDER = [
  "presidential",
  "governorship",
  "senate",
  "house_of_reps",
  "state_assembly",
  "area_council",
];

const OFFICE_LABELS: Record<string, string> = {
  presidential: "President",
  governorship: "Governor",
  senate: "Senate",
  house_of_reps: "House of Reps",
  state_assembly: "State Assembly",
  area_council: "FCT Area Councils",
};

export function RaceSelectorBar({
  elections,
  activeRace = null,
  activeElectionSlug,
  activeOffice,
  statusLine,
  connectionMode,
  isPaused,
  refreshing,
  onTogglePause,
  onRefreshNow,
  onSelectRace,
}: RaceSelectorBarProps) {
  const currentElectionSlug = activeElectionSlug ?? activeRace?.election_slug ?? "2027";
  const currentOffice = activeOffice ?? activeRace?.office ?? "presidential";

  const activeElection =
    elections.find((e) => e.slug === currentElectionSlug) ??
    elections.find((e) => e.id === activeRace?.election_id) ??
    elections[0] ??
    null;

  const officeSet = new Set<string>();
  if (activeElection?.office_counts) {
    for (const [k, cnt] of Object.entries(activeElection.office_counts)) {
      if (cnt > 0) officeSet.add(k);
    }
  }
  if (activeElection?.races) {
    for (const r of activeElection.races) {
      officeSet.add(r.office);
    }
  }

  const availableOffices =
    officeSet.size > 0
      ? OFFICE_ORDER.filter((o) => officeSet.has(o))
      : ["presidential", "governorship", "senate", "house_of_reps", "state_assembly"];

  const racesInOffice = activeElection
    ? activeElection.races.filter((r) => r.office === currentOffice)
    : [];

  return (
    <div className="border-b border-[#EEEEEE] pb-2.5 mb-5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
      <div className="flex flex-wrap items-center gap-2">
        {elections.length > 0 && (
          <label className="inline-flex items-center gap-1.5">
            <span className="sr-only">Election cycle</span>
            <select
              aria-label="Election cycle"
              value={activeElection?.slug ?? currentElectionSlug}
              onChange={(e) => {
                const chosen = elections.find((el) => el.slug === e.target.value);
                if (!chosen) return;
                if (chosen.is_off_cycle && chosen.state_slug) {
                  onSelectRace(chosen.slug, "governorship");
                  return;
                }
                const firstRace = chosen.races[0];
                const nextOffice =
                  chosen.office_counts && Object.keys(chosen.office_counts).length > 0
                    ? OFFICE_ORDER.find((o) => (chosen.office_counts?.[o] ?? 0) > 0) ?? "presidential"
                    : firstRace?.office ?? "presidential";
                onSelectRace(chosen.slug, nextOffice, firstRace?.id);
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

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Office">
          {availableOffices.map((office, idx) => {
            const isSelected = currentOffice === office;
            const firstForOffice = activeElection?.races.find((r) => r.office === office);
            return (
              <span key={office} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span className="text-[#CCCCCC]" aria-hidden="true">·</span>}
                <button
                  type="button"
                  onClick={() => {
                    onSelectRace(
                      activeElection?.slug ?? currentElectionSlug,
                      office,
                      firstForOffice?.id
                    );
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
          <span className="text-[#CCCCCC]" aria-hidden="true">·</span>
          <Link href="/elections" className="text-[#4774CC] hover:underline text-[12px]">
            All elections
          </Link>
        </div>

        {racesInOffice.length > 1 && racesInOffice.length <= 40 && activeRace && (
          <select
            aria-label="Select specific race"
            value={activeRace.id}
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

      <LiveStatusLine
        statusLine={statusLine}
        connectionMode={connectionMode}
        isPaused={isPaused}
        refreshing={refreshing}
        onTogglePause={onTogglePause}
        onRefreshNow={onRefreshNow}
      />
    </div>
  );
}
