"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveResults } from "@/hooks/useLiveResults";
import { getContrastTextColor, resolvePartyColors } from "@/lib/colors";
import { formatNumber, formatPct } from "@/lib/format";
import type { ElectionItem, ResultsPayload } from "@/lib/types";
import { CandidateSummary, NationalSummaryBar } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { DashboardSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { PresidentialRuleTracker } from "./PresidentialRuleTracker";
import { RaceSelectorBar } from "./RaceSelectorBar";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SeeMoreIndexBox } from "./SeeMoreIndexBox";
import { SourcesPanel } from "./SourcesPanel";
import { CallStatusText, DataStatusText } from "./StatusBadges";

interface DashboardClientProps {
  raceParam?: string | number | null;
  initialResults?: ResultsPayload | null;
  initialElections?: ElectionItem[];
}

const OFFICE_TITLES: Record<string, string> = {
  presidential: "President",
  governorship: "Governor",
  senate: "Senate",
  house_of_reps: "House of Reps",
  state_assembly: "State Assembly",
};

export function DashboardClient({
  raceParam,
  initialResults = null,
  initialElections = [],
}: DashboardClientProps) {
  const router = useRouter();
  const [highlight25CandidateId, setHighlight25CandidateId] = useState<number | null>(null);

  const {
    results,
    elections,
    partiesMap,
    loading,
    refreshing,
    error,
    lastUpdatedWat,
    isPaused,
    connectionMode,
    statusLine,
    isOffline,
    staleSavedAt,
    togglePause,
    refreshNow,
  } = useLiveResults({
    raceParam,
    level: "national",
    initialResults,
    initialElections,
  });

  if (loading && !results) {
    return <DashboardSkeleton />;
  }

  if (error && !results) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to connect to the results API</p>
        <p>{error}</p>
        <button
          type="button"
          onClick={refreshNow}
          className="px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!results) return null;

  const { race, summary, candidates, units, presidential_rule, sources } = results;
  const electionSlug = race.election_slug ?? "2027";
  const office = race.office;
  const isStateScopedRace = race.scope !== "national" && Boolean(race.state_slug);

  const highlight25Candidate =
    presidential_rule?.candidates.find((c) => c.candidate_id === highlight25CandidateId) ?? null;

  const allRaces = elections.flatMap((el) =>
    el.races.map((r) => ({ ...r, election_slug: el.slug, election_name: el.name }))
  );

  const h1Title =
    race.office === "presidential" && race.cycle === 2027
      ? "2027 Presidential Election Results (Demo)"
      : `${race.cycle ?? ""} ${race.name}`.trim();

  const officeHeading = OFFICE_TITLES[race.office] ?? race.name;

  // Parties appearing in state leaders for inline board key
  const boardParties = Array.from(
    new Map(
      units
        .filter((u) => u.leader_party && u.call_status !== "no_results")
        .map((u) => {
          const resolved = resolvePartyColors(
            u.leader_party,
            partiesMap,
            u.leader_color,
            u.leader_tint
          );
          return [u.leader_party!, { code: u.leader_party!, ...resolved }] as const;
        })
    ).values()
  );

  function handleSelectRace(nextElectionSlug: string, nextOffice: string, nextRaceId?: number) {
    setHighlight25CandidateId(null);
    const chosenEl = elections.find((e) => e.slug === nextElectionSlug);
    if (chosenEl?.is_off_cycle && chosenEl.state_slug) {
      router.push(
        `/${encodeURIComponent(nextElectionSlug)}/governorship/state/${encodeURIComponent(
          chosenEl.state_slug
        )}`
      );
      return;
    }
    const base = `/${encodeURIComponent(nextElectionSlug)}/${encodeURIComponent(nextOffice)}`;
    if (nextOffice === "presidential" || !nextRaceId || ["senate", "house_of_reps", "state_assembly", "governorship", "area_council"].includes(nextOffice)) {
      router.push(base);
    } else {
      router.push(`${base}?race=${nextRaceId}`);
    }
  }

  function handleSelectMapUnit(stateSlug: string) {
    router.push(
      `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}/state/${encodeURIComponent(
        stateSlug
      )}?race=${race.id}`
    );
  }

  return (
    <div className="page-enter">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 space-y-10">
        <div>
          <RaceSelectorBar
            elections={elections}
            activeRace={race}
            statusLine={statusLine}
            connectionMode={connectionMode}
            isPaused={isPaused}
            refreshing={refreshing}
            onTogglePause={togglePause}
            onRefreshNow={refreshNow}
            onSelectRace={handleSelectRace}
          />

          {isOffline && (
            <div className="mb-4">
              <OfflineStaleNotice
                savedAt={staleSavedAt}
                fallbackUpdatedAt={race.last_updated}
                refreshing={refreshing}
                onRetry={refreshNow}
              />
            </div>
          )}

          <h1 className="text-[28px] sm:text-[44px] leading-[1.1] font-bold text-[#333333] text-center tracking-[0.01em] mt-4 mb-7">
            {h1Title}
          </h1>

          {/* Homepage 2-column summary layout */}
          <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-8 items-start">
            <div className="space-y-2">
              <NationalSummaryBar
                officeTitle={officeHeading}
                candidates={candidates}
                validVotes={summary.valid_votes}
                reportingPct={summary.reporting_pct}
                unitsReported={summary.units_reported}
                unitsExpected={summary.units_expected}
                turnoutPct={summary.turnout_pct}
                callStatus={summary.call_status}
                declaredByInec={race.declared_by_inec}
                presidentialRule={presidential_rule}
                partiesMap={partiesMap}
              />

              <div className="pt-2 text-center text-[12px] text-[#787878] flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
                <span>Collation Form EC8A–EC8E</span>
                <span>•</span>
                <span className="tabular-nums">Last updated {lastUpdatedWat}</span>
                <span>•</span>
                <DataStatusText status={summary.status} sourceName={summary.source_name} />
              </div>
            </div>

            {/* Right column: tracked races & updates list */}
            <aside aria-label="Tracked contests" className="divide-y divide-[#EEEEEE] border-t border-b border-[#EEEEEE]">
              {allRaces.slice(0, 6).map((r) => {
                const targetHref =
                  r.state_slug && r.scope !== "national"
                    ? `/${encodeURIComponent(r.election_slug ?? "2027")}/${encodeURIComponent(
                        r.office
                      )}/state/${encodeURIComponent(r.state_slug)}?race=${r.id}`
                    : `/${encodeURIComponent(r.election_slug ?? "2027")}/${encodeURIComponent(
                        r.office
                      )}?race=${r.id}`;
                return (
                  <div key={r.id} className="py-2.5">
                    <Link
                      href={targetHref}
                      className={`text-[13.5px] leading-snug block hover:text-[#4774CC] hover:underline ${
                        r.id === race.id ? "font-bold text-[#000000]" : "text-[#333333]"
                      }`}
                    >
                      {r.name}
                    </Link>
                    <p className="text-[11.5px] text-[#787878] tabular-nums mt-0.5">
                      {formatPct(r.reporting_pct, 0)} in ·{" "}
                      {r.declared_by_inec
                        ? "Declared by INEC"
                        : r.units_reported > 0
                          ? "Reporting"
                          : "Awaiting returns"}
                    </p>
                  </div>
                );
              })}
            </aside>
          </div>
        </div>

        {/* National Choropleth (prominent, full content width) */}
        {isStateScopedRace && race.state_slug ? (
          <section className="border-t border-b border-[#EEEEEE] py-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-[19.6px] font-bold text-[#333333]">
                {race.state_slug.toUpperCase()} LGA-level results
              </h3>
              <p className="text-[13px] text-[#666666] mt-1">
                This contest covers {race.state_slug.toUpperCase()}. Open the state view to inspect
                the LGA choropleth map, wards, and polling units.
              </p>
            </div>
            <Link
              href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                office
              )}/state/${encodeURIComponent(race.state_slug)}?race=${race.id}`}
              className="px-3.5 py-2 border border-[#333333] text-[13px] font-semibold text-[#333333] hover:bg-[#F4F4F4]"
            >
              Open {race.state_slug.toUpperCase()} LGA Map ›
            </Link>
          </section>
        ) : (
          <SectionErrorBoundary sectionName="results by state map">
            <ChoroplethMap
              title="Results by state"
              geojsonUrl="/geo/nigeria-states.geojson"
              units={units}
              unitKindLabel="State"
              highlight25Candidate={highlight25Candidate}
              onClearHighlight25={() => setHighlight25CandidateId(null)}
              partiesMap={partiesMap}
              onSelectUnit={handleSelectMapUnit}
            />
          </SectionErrorBoundary>
        )}

        {/* Candidate Results Table */}
        <SectionErrorBoundary sectionName="candidate results table">
          <CandidateSummary
            title={officeHeading}
            candidates={candidates}
            validVotes={summary.valid_votes}
            rejectedVotes={summary.rejected_votes}
            unitsReported={summary.units_reported}
            unitsExpected={summary.units_expected}
            reportingPct={summary.reporting_pct}
            turnoutPct={summary.turnout_pct}
            callStatus={summary.call_status}
            declaredByInec={race.declared_by_inec}
            status={summary.status}
            sourceName={summary.source_name}
            lastUpdatedWat={lastUpdatedWat}
            partiesMap={partiesMap}
            baselineLabel={race.baseline_label ?? "vs prior"}
          />
        </SectionErrorBoundary>

        {/* Presidential 25% Rule Tracker */}
        {presidential_rule && (
          <SectionErrorBoundary sectionName="25% spread requirement tracker">
            <PresidentialRuleTracker
              rule={presidential_rule}
              selectedCandidateId={highlight25CandidateId}
              onToggleCandidateLayer={setHighlight25CandidateId}
              partiesMap={partiesMap}
            />
          </SectionErrorBoundary>
        )}

        {/* Compact Results by State Board (37 rows) */}
        {!isStateScopedRace && units.length > 0 && (
          <SectionErrorBoundary sectionName="state collation board">
          <section aria-label="Results by state board">
            <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-2">
              State collation board
            </h3>

            {/* Inline square-swatch key */}
            {boardParties.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px] text-[#666666] mb-3">
                {boardParties.map((p) => (
                  <span key={p.code} className="inline-flex items-center gap-1.5">
                    <span>{p.code} / Leading</span>
                    <span className="w-3 h-3 inline-block" style={{ backgroundColor: p.tint }} />
                    <span>Winner</span>
                    <span className="w-3 h-3 inline-block" style={{ backgroundColor: p.color }} />
                  </span>
                ))}
              </div>
            )}

            <div className="table-scroll overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11.5px] sm:text-[12px]">
                <thead>
                  <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                    <th className="py-1.5 pr-2 font-normal">State</th>
                    <th className="py-1.5 px-1.5 text-right font-normal">% in</th>
                    <th className="py-1.5 px-2 font-normal">Leader</th>
                    <th className="py-1.5 px-2 font-normal">Runner-up</th>
                    <th className="py-1.5 px-1.5 text-right font-normal">Margin</th>
                    <th className="py-1.5 pl-2 font-normal hidden sm:table-cell">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEEEEE]">
                  {units.map((u) => {
                    const resolved = resolvePartyColors(
                      u.leader_party,
                      partiesMap,
                      u.leader_color,
                      u.leader_tint
                    );
                    const isCalled = u.call_status === "called" || u.call_status === "declared";
                    const hasResults = u.call_status !== "no_results" && Boolean(u.leader_party);
                    const leaderCellBg = !hasResults
                      ? "#EFEFEF"
                      : isCalled
                        ? resolved.color
                        : resolved.tint;
                    const leaderCellFg = !hasResults
                      ? "#666666"
                      : isCalled
                        ? getContrastTextColor(resolved.color)
                        : "#333333";

                    const runnerVotes =
                      u.runner_up_party && u.votes_by_party
                        ? u.votes_by_party[u.runner_up_party] ?? 0
                        : 0;
                    const runnerPct =
                      u.valid_votes > 0 && runnerVotes > 0
                        ? (runnerVotes / u.valid_votes) * 100
                        : null;

                    return (
                      <tr key={u.slug} className="news-row hover:bg-[#FAFAFA]">
                        <td className="py-1.5 pr-2 font-semibold">
                          <Link
                            href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                              office
                            )}/state/${encodeURIComponent(u.slug)}?race=${race.id}`}
                            className="text-[#333333] hover:text-[#4774CC] hover:underline"
                          >
                            {u.name}
                          </Link>
                        </td>
                        <td className="py-1.5 px-1.5 text-right text-[10px] text-[#999999] tabular-nums whitespace-nowrap">
                          {formatPct(u.reporting_pct, 0)} in
                        </td>
                        <td
                          className="py-1.5 px-2 tabular-nums whitespace-nowrap"
                          style={{ backgroundColor: leaderCellBg, color: leaderCellFg }}
                        >
                          {hasResults ? (
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-bold">
                                {u.leader_party}
                                {isCalled ? " ✓" : ""}
                              </span>
                              <span>{formatPct(u.leader_pct)}</span>
                            </span>
                          ) : (
                            <span>No results</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 bg-[#EFEFEF] text-[#666666] tabular-nums whitespace-nowrap border-l border-white">
                          {hasResults && u.runner_up_party ? (
                            <span className="flex items-center justify-between gap-2">
                              <span>{u.runner_up_party}</span>
                              <span>{runnerPct !== null ? formatPct(runnerPct) : "—"}</span>
                            </span>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-1.5 text-right tabular-nums text-[#666666] whitespace-nowrap">
                          {hasResults ? `+${formatPct(u.margin_pct)}` : "—"}
                        </td>
                        <td className="py-1.5 pl-2 whitespace-nowrap hidden sm:table-cell">
                          {u.call_status === "too_early_to_call" ? (
                            <span className="text-[10px] uppercase tracking-[0.04em] text-[#787878]">
                              Too early
                            </span>
                          ) : (
                            <CallStatusText status={u.call_status} />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          </SectionErrorBoundary>
        )}

        {/* Key Races Table */}
        <SectionErrorBoundary sectionName="key races table">
        <section aria-label="Key races">
          <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
            Key races
          </h3>
          <div className="table-scroll overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12.6px]">
              <thead>
                <tr className="border-b-2 border-[#EEEEEE] text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                  <th className="py-1.5 pr-2 font-normal">Contest</th>
                  <th className="py-1.5 px-2 font-normal hidden sm:table-cell">Office</th>
                  <th className="py-1.5 px-2 text-right font-normal">% in</th>
                  <th className="py-1.5 px-2 font-normal hidden sm:table-cell">Status</th>
                  <th className="py-1.5 pl-2 text-right font-normal">Results</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEEEEE]">
                {allRaces.map((r) => {
                  const targetHref =
                    r.state_slug && r.scope !== "national"
                      ? `/${encodeURIComponent(r.election_slug ?? "2027")}/${encodeURIComponent(
                          r.office
                        )}/state/${encodeURIComponent(r.state_slug)}?race=${r.id}`
                      : `/${encodeURIComponent(r.election_slug ?? "2027")}/${encodeURIComponent(
                          r.office
                        )}?race=${r.id}`;
                  return (
                    <tr key={r.id} className={`news-row ${r.id === race.id ? "bg-[#F4F4F4]" : ""}`}>
                      <td className="py-2 pr-2 font-semibold text-[#333333]">
                        <div>{r.name}</div>
                        <div className="sm:hidden text-[10.5px] font-normal uppercase text-[#787878]">
                          {OFFICE_TITLES[r.office] ?? r.office}
                        </div>
                      </td>
                      <td className="py-2 px-2 uppercase text-[11px] text-[#666666] hidden sm:table-cell">
                        {OFFICE_TITLES[r.office] ?? r.office}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-[#666666] whitespace-nowrap">
                        {formatPct(r.reporting_pct, 0)}{" "}
                        <span className="hidden sm:inline">
                          ({formatNumber(r.units_reported)}/{formatNumber(r.units_expected)})
                        </span>
                      </td>
                      <td className="py-2 px-2 hidden sm:table-cell">
                        <CallStatusText status={r.declared_by_inec ? "declared" : r.status} />
                      </td>
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        <Link href={targetHref} className="text-[#4774CC] hover:underline">
                          <span className="sm:hidden">View ›</span>
                          <span className="hidden sm:inline">See full results ›</span>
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

        {/* Data Sources */}
        <SectionErrorBoundary sectionName="sources panel">
          <SourcesPanel sources={sources} title="Sources & verification" />
        </SectionErrorBoundary>
      </div>

      <SeeMoreIndexBox />
    </div>
  );
}
