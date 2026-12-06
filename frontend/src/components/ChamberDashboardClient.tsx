"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveStreamStatus } from "@/hooks/useLiveChamberStream";
import { fetchChamberResilient, fetchElectionsResilient, fetchPartiesResilient } from "@/lib/api";
import { getContrastTextColor, resolvePartyColors } from "@/lib/colors";
import { formatPct } from "@/lib/format";
import type {
  ChamberPayload,
  ChamberStateEntry,
  ElectionItem,
  PartiesPayload,
  PartyMeta,
  UnitResult,
} from "@/lib/types";
import { ChoroplethMap } from "./ChoroplethMap";
import { DashboardSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { RaceSelectorBar } from "./RaceSelectorBar";
import { SeatTallyBar } from "./SeatTallyBar";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SeeMoreIndexBox } from "./SeeMoreIndexBox";

interface ChamberDashboardClientProps {
  electionSlug: string;
  office: string;
  initialChamber?: ChamberPayload | null;
  initialElections?: ElectionItem[];
  initialParties?: PartiesPayload | null;
}

const CHAMBER_H1: Record<string, string> = {
  governorship: "Governorship Election Results (Demo)",
  senate: "Senate Election Results (Demo)",
  house_of_reps: "House of Representatives Results (Demo)",
  state_assembly: "State House of Assembly Results (Demo)",
  area_council: "FCT Area Council Chairmanship Results (Demo)",
};

export function ChamberDashboardClient({
  electionSlug,
  office,
  initialChamber = null,
  initialElections = [],
  initialParties = null,
}: ChamberDashboardClientProps) {
  const router = useRouter();
  const [chamber, setChamber] = useState<ChamberPayload | null>(initialChamber);
  const [elections, setElections] = useState<ElectionItem[]>(initialElections);
  const [partiesMap, setPartiesMap] = useState<Record<string, PartyMeta>>(() => {
    const out: Record<string, PartyMeta> = {};
    for (const p of initialParties?.parties ?? []) out[p.code] = p;
    return out;
  });
  const [loading, setLoading] = useState(!initialChamber);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [staleSavedAt, setStaleSavedAt] = useState<string | null>(null);

  const loadData = useCallback(
    async (silent = false): Promise<boolean> => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [chRes, elRes, pRes] = await Promise.all([
          fetchChamberResilient({ election: electionSlug, office }),
          fetchElectionsResilient(),
          fetchPartiesResilient(),
        ]);
        setChamber(chRes.data);
        setElections(elRes.data);
        const pMap: Record<string, PartyMeta> = {};
        for (const p of pRes.data.parties) pMap[p.code] = p;
        setPartiesMap(pMap);
        setIsOffline(chRes.isStale);
        setStaleSavedAt(chRes.isStale ? chRes.savedAt : null);
        setError(null);
        return !chRes.isStale;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load chamber results");
        return false;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [electionSlug, office]
  );

  const { connectionMode, isPaused, statusLine, togglePause, markPollSuccess, markPollFailure } =
    useLiveStreamStatus(initialChamber?.last_updated, async () => {
      const ok = await loadData(true);
      if (ok) markPollSuccess(chamber?.last_updated, staleSavedAt);
      else markPollFailure(staleSavedAt);
      return ok;
    });

  useEffect(() => {
    if (!initialChamber || initialChamber.office !== office) {
      void loadData(false);
    } else {
      void loadData(true);
    }
  }, [initialChamber, office, loadData]);

  const states: ChamberStateEntry[] = useMemo(() => chamber?.states ?? [], [chamber?.states]);

  // Adapt ChamberStateEntry -> UnitResult for the national 37-unit ChoroplethMap
  const mapUnits: UnitResult[] = useMemo(
    () =>
      states.map((st) => ({
        slug: st.slug,
        name: st.name,
        iso: st.iso,
        state_slug: st.slug,
        lga_slug: null,
        ward_slug: null,
        pu_code: null,
        registered_voters: st.registered_voters,
        accredited_voters: st.valid_votes,
        valid_votes: st.valid_votes,
        rejected_votes: 0,
        total_votes_cast: st.valid_votes,
        units_reported: st.units_reported,
        units_expected: st.units_expected,
        reporting_pct: st.reporting_pct,
        turnout_pct:
          st.registered_voters > 0
            ? Math.round((st.valid_votes / st.registered_voters) * 1000) / 10
            : 0,
        status: st.status,
        source_id: null,
        source_name: null,
        source_url: null,
        confidence: 1,
        leader_candidate_id: null,
        leader_name: st.leader_party,
        leader_party: st.leader_party,
        leader_color: st.leader_color,
        leader_tint: st.leader_tint,
        leader_votes: st.leader_party ? st.votes_by_party[st.leader_party] ?? 0 : 0,
        leader_pct: st.leader_pct,
        runner_up_party: st.runner_up_party,
        margin_votes: 0,
        margin_pct: st.margin_pct,
        is_tie: false,
        call_status: st.call_status,
        votes_by_candidate: {},
        votes_by_party: st.votes_by_party,
      })),
    [states]
  );

  if (loading && !chamber) {
    return <DashboardSkeleton />;
  }

  if (error && !chamber) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load chamber results</p>
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void loadData(false)}
          className="px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!chamber) return null;

  function handleSelectRace(nextElectionSlug: string, nextOffice: string) {
    const chosenEl = elections.find((e) => e.slug === nextElectionSlug);
    if (chosenEl?.is_off_cycle && chosenEl.state_slug) {
      router.push(
        `/${encodeURIComponent(nextElectionSlug)}/governorship/state/${encodeURIComponent(
          chosenEl.state_slug
        )}`
      );
      return;
    }
    router.push(`/${encodeURIComponent(nextElectionSlug)}/${encodeURIComponent(nextOffice)}`);
  }

  function handleSelectState(stateSlug: string) {
    const entry = states.find((s) => s.slug === stateSlug);
    if (office === "governorship" && entry?.is_off_cycle) {
      router.push(
        `/${encodeURIComponent(entry.election_slug)}/governorship/state/${encodeURIComponent(
          stateSlug
        )}`
      );
      return;
    }
    if (office === "governorship" && stateSlug === "fct") {
      router.push(`/${encodeURIComponent(electionSlug)}/area_council/state/fct`);
      return;
    }
    router.push(
      `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}/state/${encodeURIComponent(
        stateSlug
      )}`
    );
  }

  const h1Title = `${chamber.election.cycle} ${CHAMBER_H1[office] ?? chamber.office_label}`;

  return (
    <div className="page-enter">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 space-y-10">
        <div>
          <RaceSelectorBar
            elections={elections}
            activeElectionSlug={chamber.election.slug}
            activeOffice={office}
            statusLine={statusLine}
            connectionMode={connectionMode}
            isPaused={isPaused}
            refreshing={refreshing}
            onTogglePause={togglePause}
            onRefreshNow={() => void loadData(true)}
            onSelectRace={handleSelectRace}
          />

          {isOffline && (
            <div className="mb-4">
              <OfflineStaleNotice
                savedAt={staleSavedAt}
                fallbackUpdatedAt={chamber.last_updated}
                refreshing={refreshing}
                onRetry={() => void loadData(true)}
              />
            </div>
          )}

          <h1 className="text-[28px] sm:text-[44px] leading-[1.1] font-bold text-[#333333] text-center tracking-[0.01em] mt-4 mb-6">
            {h1Title}
          </h1>

          <SeatTallyBar
            title={chamber.office_label}
            tally={chamber.seat_tally}
            partiesMap={partiesMap}
            notes={chamber.notes}
            unitLabel={office === "governorship" ? "states" : "seats"}
          />
        </div>

        {/* National 37-unit map coloured by leading/dominant party in each state */}
        <SectionErrorBoundary sectionName="national chamber map">
          <ChoroplethMap
            title="Results by state"
            geojsonUrl="/geo/nigeria-states.geojson"
            units={mapUnits}
            unitKindLabel="State"
            partiesMap={partiesMap}
            onSelectUnit={handleSelectState}
            mapSourceNote={
              office === "governorship"
                ? "Includes 28 general-cycle states (2027) and 8 staggered off-cycle governorships (2024–2027). FCT has no governor."
                : office === "senate" || office === "house_of_reps"
                  ? "Constituencies from INEC polling unit assignments (Emeka-Onwuepe/Polling_Units_in_Nigeria). Click any state to inspect its constituency map."
                  : "Demo constituency groupings matched to INEC per-state seat counts. Click any state to inspect its constituency map."
            }
          />
        </SectionErrorBoundary>

        {/* Results by state board */}
        <SectionErrorBoundary sectionName="results by state board">
          <section aria-label="Results by state">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
              Results by state ({states.length})
            </h3>

            <div className="table-scroll overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                    <th className="py-1.5 pr-2 font-normal">State</th>
                    <th className="py-1.5 px-2 text-right font-normal">
                      {office === "governorship" ? "Cycle" : "Seats"}
                    </th>
                    <th className="py-1.5 px-2 text-right font-normal">% in</th>
                    <th className="py-1.5 px-2 font-normal">Leader</th>
                    <th className="py-1.5 px-2 font-normal hidden sm:table-cell">
                      {office === "governorship" ? "Runner-up" : "Seat breakdown"}
                    </th>
                    <th className="py-1.5 pl-2 text-right font-normal">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEEEEE]">
                  {states.map((st) => {
                    const resolved = resolvePartyColors(
                      st.leader_party,
                      partiesMap,
                      st.leader_color,
                      st.leader_tint
                    );
                    const isCalled = st.call_status === "called" || st.call_status === "declared";
                    const hasResults = st.call_status !== "no_results" && Boolean(st.leader_party);
                    const cellBg = !hasResults
                      ? "#EFEFEF"
                      : isCalled
                        ? resolved.color
                        : resolved.tint;
                    const cellFg = !hasResults
                      ? "#666666"
                      : isCalled
                        ? getContrastTextColor(resolved.color)
                        : "#333333";

                    const targetHref =
                      office === "governorship" && st.is_off_cycle
                        ? `/${encodeURIComponent(
                            st.election_slug
                          )}/governorship/state/${encodeURIComponent(st.slug)}`
                        : office === "governorship" && st.slug === "fct"
                          ? `/${encodeURIComponent(electionSlug)}/area_council/state/fct`
                          : office === "state_assembly" && st.slug === "fct"
                            ? `/${encodeURIComponent(electionSlug)}/area_council/state/fct`
                            : `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                                office
                              )}/state/${encodeURIComponent(st.slug)}`;

                    return (
                      <tr key={st.slug} className="news-row hover:bg-[#FAFAFA]">
                        <td className="py-1.5 pr-2 font-semibold whitespace-nowrap">
                          <Link href={targetHref} className="text-[#333333] hover:text-[#4774CC] hover:underline">
                            {st.name}
                          </Link>
                          {office === "governorship" && st.is_off_cycle && (
                            <span className="ml-1.5 text-[10px] uppercase tracking-[0.04em] text-[#787878]">
                              Off-cycle
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-right tabular-nums text-[#666666] whitespace-nowrap">
                          {office === "governorship"
                            ? st.slug === "fct"
                              ? "Area Councils"
                              : `${st.election_cycle}`
                            : st.seats_total}
                        </td>
                        <td className="py-1.5 px-2 text-right text-[10.5px] text-[#999999] tabular-nums whitespace-nowrap">
                          {st.no_assembly_note || (office === "governorship" && st.slug === "fct")
                            ? "—"
                            : `${formatPct(st.reporting_pct, 0)} in`}
                        </td>
                        <td
                          className="py-1.5 px-2 tabular-nums whitespace-nowrap"
                          style={{ backgroundColor: cellBg, color: cellFg }}
                        >
                          {st.no_assembly_note ? (
                            <span className="text-[#666666]">No State Assembly</span>
                          ) : office === "governorship" && st.slug === "fct" ? (
                            <span className="text-[#666666]">No Governor</span>
                          ) : hasResults && st.leader_party ? (
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-bold">
                                {st.leader_party}
                                {isCalled ? " ✓" : ""}
                              </span>
                              <span>{formatPct(st.leader_pct)}</span>
                            </span>
                          ) : (
                            <span>No results</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-[#666666] tabular-nums hidden sm:table-cell">
                          {st.no_assembly_note ? (
                            <span>6 FCT Area Councils</span>
                          ) : office === "governorship" ? (
                            st.runner_up_party ?? "—"
                          ) : st.seats_by_party.length > 0 ? (
                            st.seats_by_party
                              .map((p) => `${p.party} ${p.total}`)
                              .join(" · ")
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                          <Link href={targetHref} className="text-[#4774CC] hover:underline">
                            {st.no_assembly_note
                              ? "Area Councils ›"
                              : office === "governorship" && st.slug === "fct"
                                ? "Area Councils ›"
                                : "Constituencies ›"}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </SectionErrorBoundary>
      </div>

      <SeeMoreIndexBox />
    </div>
  );
}
