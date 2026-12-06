"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveResults } from "@/hooks/useLiveResults";
import { getContrastTextColor, resolvePartyColors } from "@/lib/colors";
import { formatNumber, formatPct } from "@/lib/format";
import type { ResultsPayload } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { LiveStatusLine } from "./LiveStatusLine";
import { StateSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SourcesPanel } from "./SourcesPanel";
import { StateHistorySection } from "./StateHistorySection";
import { StateSilhouette } from "./StateSilhouette";
import { DataStatusText } from "./StatusBadges";

interface StateClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  raceParam?: string | number | null;
  initialResults?: ResultsPayload | null;
}

type LgaSortKey = "name" | "leader_pct" | "margin_pct" | "valid_votes" | "reporting_pct";

const OFFICE_TABS = [
  { key: "presidential", label: "President" },
  { key: "governorship", label: "Governor" },
  { key: "senate", label: "Senate" },
  { key: "house_of_reps", label: "House of Reps" },
  { key: "state_assembly", label: "State Assembly" },
];

export function StateClient({
  electionSlug,
  office,
  stateSlug,
  raceParam,
  initialResults = null,
}: StateClientProps) {
  const router = useRouter();
  const [sortKey, setSortKey] = useState<LgaSortKey>("name");
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [lgaFilter, setLgaFilter] = useState<string>("");

  const {
    results,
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
    level: "state",
    stateSlug,
    initialResults,
  });

  const sortedLgas = useMemo(() => {
    const units = results?.units ?? [];
    const q = lgaFilter.trim().toLowerCase();
    const filtered = q ? units.filter((u) => u.name.toLowerCase().includes(q)) : units;
    return [...filtered].sort((a, b) => {
      const cmp =
        sortKey === "name" ? a.name.localeCompare(b.name) : (a[sortKey] ?? 0) - (b[sortKey] ?? 0);
      return sortAsc ? cmp : -cmp;
    });
  }, [results?.units, lgaFilter, sortKey, sortAsc]);

  function toggleSort(key: LgaSortKey) {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(key === "name");
    }
  }

  if (loading && !results) {
    return <StateSkeleton />;
  }

  if (error && !results) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load state results</p>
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

  const { race, state, summary, candidates, units, sources } = results;
  const stateName = state?.name ?? summary.name ?? stateSlug;
  const raceQuery = `?race=${race.id}`;
  const backUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}${raceQuery}`;
  const officeLabel = OFFICE_TABS.find((t) => t.key === office)?.label ?? race.name;

  function goToLga(lgaSlug: string) {
    router.push(
      `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}/state/${encodeURIComponent(
        stateSlug
      )}/lga/${encodeURIComponent(lgaSlug)}${raceQuery}`
    );
  }

  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 space-y-9">
      {/* Top breadcrumb + plain-text live status */}
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={backUrl} className="text-[#4774CC] hover:underline">
            ← Back
          </Link>
          <span className="text-[#CCCCCC]" aria-hidden="true">|</span>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5">
            <Link href={backUrl} className="text-[#4774CC] hover:underline">
              Nigeria
            </Link>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-[#333333]">{stateName}</span>
          </nav>
        </div>

        <LiveStatusLine
          statusLine={statusLine}
          connectionMode={connectionMode}
          isPaused={isPaused}
          refreshing={refreshing}
          onTogglePause={togglePause}
          onRefreshNow={refreshNow}
        />
      </div>

      {isOffline && (
        <OfflineStaleNotice
          savedAt={staleSavedAt}
          fallbackUpdatedAt={race.last_updated}
          refreshing={refreshing}
          onRetry={refreshNow}
        />
      )}

      {/* Centred State Silhouette, H1, Key Races Links, Intro */}
      <header className="text-center space-y-3">
        <StateSilhouette stateSlug={stateSlug} />
        <h1 className="text-[28px] sm:text-[42px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          {stateName} election results (Demo)
        </h1>

        <nav
          aria-label="Key races in state"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[14px]"
        >
          <span className="font-bold text-[#333333]">Key races:</span>
          {OFFICE_TABS.map((tab) => {
            if (tab.key === "governorship" && stateSlug === "fct") return null;
            const isActive = tab.key === office;
            return (
              <Link
                key={tab.key}
                href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                  tab.key
                )}/state/${encodeURIComponent(stateSlug)}`}
                className={
                  isActive
                    ? "font-bold text-[#333333]"
                    : "text-[#4774CC] hover:underline"
                }
              >
                {tab.label}
              </Link>
            );
          })}
          {stateSlug === "fct" && (
            <Link
              href={`/${encodeURIComponent(electionSlug)}/area_council/state/fct`}
              className={
                office === "area_council"
                  ? "font-bold text-[#333333]"
                  : "text-[#4774CC] hover:underline"
              }
            >
              Area Councils
            </Link>
          )}
        </nav>

        {race.election_slug && race.election_slug !== electionSlug && (
          <p className="bg-[#F4F4F4] border-l-2 border-[#999999] px-3 py-2 text-[12.6px] text-[#333333] max-w-[660px] mx-auto text-left">
            {stateName} holds an off-cycle governorship election ({race.election_name}).{" "}
            <Link
              href={`/${encodeURIComponent(race.election_slug)}/governorship/state/${encodeURIComponent(
                stateSlug
              )}`}
              className="text-[#4774CC] hover:underline font-semibold"
            >
              View {race.cycle} off-cycle URL ›
            </Link>
          </p>
        )}

        <p className="text-[14px] leading-[1.5] text-[#333333] max-w-[660px] mx-auto text-left pt-2">
          Live collation across {units.length} Local Government Areas in {stateName} (Form
          EC8C–EC8D) for {race.name}. {formatPct(summary.reporting_pct)} of polling units reporting (
          {formatNumber(summary.units_reported)} of {formatNumber(summary.units_expected)}); voter
          turnout {formatPct(summary.turnout_pct)}.
        </p>
      </header>

      {/* State Race Results Table */}
      <SectionErrorBoundary sectionName="state candidate results">
        <CandidateSummary
          title={officeLabel}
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

      {/* State LGA Choropleth Map (prominent, full column width) */}
      <SectionErrorBoundary sectionName="state LGA map">
        <ChoroplethMap
          title={`${officeLabel} results by LGA`}
          geojsonUrl={`/geo/states/${encodeURIComponent(stateSlug)}.geojson`}
          units={units}
          unitKindLabel="LGA"
          partiesMap={partiesMap}
          onSelectUnit={goToLga}
        />
      </SectionErrorBoundary>

      {/* Compact LGA Board Table */}
      <SectionErrorBoundary sectionName="LGA results table">
      <section aria-label="Results by LGA">
        <div className="dotted-line pb-1 mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <h3 className="text-[19.6px] font-bold text-[#333333]">
            Results by LGA ({sortedLgas.length})
          </h3>
          <input
            type="search"
            value={lgaFilter}
            onChange={(e) => setLgaFilter(e.target.value)}
            placeholder="Filter LGAs…"
            aria-label="Filter LGAs by name"
            className="rounded-[2px] border border-[#CCCCCC] bg-white px-2.5 py-1 text-[12.6px] text-[#333333] placeholder:text-[#787878] focus:outline-none focus:border-[#333333]"
          />
        </div>

        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-[11.5px] sm:text-[12px]">
            <thead>
              <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                <th className="py-1.5 pr-2 font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort("name")}
                    className="hover:text-[#000000] uppercase cursor-pointer"
                  >
                    LGA {sortKey === "name" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-1.5 px-1.5 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort("reporting_pct")}
                    className="hover:text-[#000000] uppercase cursor-pointer"
                  >
                    % in {sortKey === "reporting_pct" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-1.5 px-2 font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort("leader_pct")}
                    className="hover:text-[#000000] uppercase cursor-pointer"
                  >
                    Leader {sortKey === "leader_pct" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-1.5 px-2 font-normal hidden sm:table-cell">Runner-up</th>
                <th className="py-1.5 px-1.5 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort("margin_pct")}
                    className="hover:text-[#000000] uppercase cursor-pointer"
                  >
                    Margin {sortKey === "margin_pct" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-1.5 px-2 text-right font-normal hidden md:table-cell">
                  <button
                    type="button"
                    onClick={() => toggleSort("valid_votes")}
                    className="hover:text-[#000000] uppercase cursor-pointer"
                  >
                    Valid Votes {sortKey === "valid_votes" ? (sortAsc ? "▲" : "▼") : ""}
                  </button>
                </th>
                <th className="py-1.5 pl-2 font-normal hidden sm:table-cell">Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEEEEE]">
              {sortedLgas.map((u) => {
                const resolved = resolvePartyColors(
                  u.leader_party,
                  partiesMap,
                  u.leader_color,
                  u.leader_tint
                );
                const isCalled = u.call_status === "called" || u.call_status === "declared";
                const hasResults = u.call_status !== "no_results" && Boolean(u.leader_party);
                const leaderBg = !hasResults
                  ? "#EFEFEF"
                  : isCalled
                    ? resolved.color
                    : resolved.tint;
                const leaderFg = !hasResults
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
                    <td className="py-1.5 pr-2 font-semibold whitespace-nowrap">
                      <Link
                        href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                          office
                        )}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(
                          u.slug
                        )}${raceQuery}`}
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
                      style={{ backgroundColor: leaderBg, color: leaderFg }}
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
                    <td className="py-1.5 px-2 bg-[#EFEFEF] text-[#666666] tabular-nums whitespace-nowrap border-l border-white hidden sm:table-cell">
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
                    <td className="py-1.5 px-2 text-right tabular-nums text-[#333333] whitespace-nowrap hidden md:table-cell">
                      {formatNumber(u.valid_votes)}
                    </td>
                    <td className="py-1.5 pl-2 whitespace-nowrap hidden sm:table-cell">
                      <DataStatusText status={u.status} sourceName={u.source_name} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      </SectionErrorBoundary>

      <SectionErrorBoundary sectionName="state sources panel">
        <SourcesPanel sources={sources} title={`Sources reporting in ${stateName}`} />
      </SectionErrorBoundary>

      <SectionErrorBoundary sectionName="state results history">
        <StateHistorySection
          stateSlug={stateSlug}
          stateName={stateName}
          defaultOffice={office === "governorship" ? "governorship" : "presidential"}
          partiesMap={partiesMap}
        />
      </SectionErrorBoundary>
    </div>
  );
}
