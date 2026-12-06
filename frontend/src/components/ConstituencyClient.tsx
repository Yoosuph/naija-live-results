"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveStreamStatus } from "@/hooks/useLiveChamberStream";
import { fetchConstituencyResultsResilient, fetchPartiesResilient } from "@/lib/api";
import { getContrastTextColor, resolvePartyColors } from "@/lib/colors";
import { formatNumber, formatPct } from "@/lib/format";
import type { PartiesPayload, PartyMeta, ResultsPayload } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { LiveStatusLine } from "./LiveStatusLine";
import { StateSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SourcesPanel } from "./SourcesPanel";
import { StateSilhouette } from "./StateSilhouette";
import { DataStatusText } from "./StatusBadges";

interface ConstituencyClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  districtSlug: string;
  initialResults?: ResultsPayload | null;
  initialParties?: PartiesPayload | null;
}

const OFFICE_LABELS: Record<string, string> = {
  senate: "Senate",
  house_of_reps: "House of Representatives",
  state_assembly: "State House of Assembly",
  area_council: "FCT Area Council",
};

export function ConstituencyClient({
  electionSlug,
  office,
  stateSlug,
  districtSlug,
  initialResults = null,
  initialParties = null,
}: ConstituencyClientProps) {
  const router = useRouter();
  const [results, setResults] = useState<ResultsPayload | null>(initialResults);
  const [partiesMap, setPartiesMap] = useState<Record<string, PartyMeta>>(() => {
    const out: Record<string, PartyMeta> = {};
    for (const p of initialParties?.parties ?? []) out[p.code] = p;
    return out;
  });
  const [loading, setLoading] = useState(!initialResults);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [staleSavedAt, setStaleSavedAt] = useState<string | null>(null);

  const loadData = useCallback(
    async (silent = false): Promise<boolean> => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [res, pRes] = await Promise.all([
          fetchConstituencyResultsResilient({
            election: electionSlug,
            office,
            state: stateSlug,
            district: districtSlug,
          }),
          fetchPartiesResilient(),
        ]);
        setResults(res.data);
        const pMap: Record<string, PartyMeta> = {};
        for (const p of pRes.data.parties) pMap[p.code] = p;
        setPartiesMap(pMap);
        setIsOffline(res.isStale);
        setStaleSavedAt(res.isStale ? res.savedAt : null);
        setError(null);
        return !res.isStale;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to load constituency results");
        return false;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [electionSlug, office, stateSlug, districtSlug]
  );

  const { connectionMode, isPaused, statusLine, togglePause, markPollSuccess, markPollFailure } =
    useLiveStreamStatus(initialResults?.race.last_updated, async () => {
      const ok = await loadData(true);
      if (ok) markPollSuccess(results?.race.last_updated, staleSavedAt);
      else markPollFailure(staleSavedAt);
      return ok;
    });

  useEffect(() => {
    if (!initialResults) {
      void loadData(false);
    } else {
      void loadData(true);
    }
  }, [initialResults, loadData]);

  const memberUnitSlugs = useMemo(() => {
    const c = results?.constituency;
    if (!c) return [];
    if (c.is_ward_split) {
      return c.members.map((m) => m.ward_slug).filter((s): s is string => Boolean(s));
    }
    return Array.from(new Set(c.members.map((m) => m.lga_slug)));
  }, [results?.constituency]);

  if (loading && !results) {
    return <StateSkeleton />;
  }

  if (error && !results) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load constituency results</p>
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

  if (!results) return null;

  const { race, state, constituency, summary, candidates, units, sources } = results;
  const stateName = state?.name ?? stateSlug;
  const nationalUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}`;
  const stateUrl = `${nationalUrl}/state/${encodeURIComponent(stateSlug)}`;
  const isWardSplit = Boolean(constituency?.is_ward_split && constituency.split_lga_slug);
  const geojsonUrl = isWardSplit
    ? `/geo/wards/${encodeURIComponent(stateSlug)}/${encodeURIComponent(
        constituency!.split_lga_slug!
      )}.geojson`
    : `/geo/states/${encodeURIComponent(stateSlug)}.geojson`;

  const officeTitle = OFFICE_LABELS[office] ?? office;

  function handleSelectMember(unitSlug: string) {
    if (isWardSplit && constituency?.split_lga_slug) {
      router.push(
        `/2027/presidential/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(
          constituency.split_lga_slug
        )}/ward/${encodeURIComponent(unitSlug)}`
      );
      return;
    }
    router.push(
      `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
        office
      )}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(unitSlug)}?race=${
        race.id
      }`
    );
  }

  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 space-y-9">
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={stateUrl} className="text-[#4774CC] hover:underline">
            ← Back to {stateName}
          </Link>
          <span className="text-[#CCCCCC]" aria-hidden="true">|</span>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5">
            <Link href={nationalUrl} className="text-[#4774CC] hover:underline">
              Nigeria
            </Link>
            <span aria-hidden="true">›</span>
            <Link href={stateUrl} className="text-[#4774CC] hover:underline">
              {stateName}
            </Link>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-[#333333]">
              {constituency?.name ?? race.name}
            </span>
          </nav>
        </div>

        <LiveStatusLine
          statusLine={statusLine}
          connectionMode={connectionMode}
          isPaused={isPaused}
          refreshing={refreshing}
          onTogglePause={togglePause}
          onRefreshNow={() => void loadData(true)}
        />
      </div>

      {isOffline && (
        <OfflineStaleNotice
          savedAt={staleSavedAt}
          fallbackUpdatedAt={race.last_updated}
          refreshing={refreshing}
          onRetry={() => void loadData(true)}
        />
      )}

      <header className="text-center space-y-3">
        <StateSilhouette stateSlug={stateSlug} />
        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#666666]">
          {officeTitle} · {stateName}
          {constituency?.code ? ` · ${constituency.code}` : ""}
        </p>
        <h1 className="text-[26px] sm:text-[38px] leading-[1.12] font-bold text-[#333333] tracking-[0.01em]">
          {constituency?.name ?? race.name}
        </h1>

        {constituency?.is_demo_mapping && (
          <p className="bg-[#F4F4F4] border-l-2 border-[#999999] px-3 py-2 text-[12.6px] text-[#333333] max-w-[660px] mx-auto text-left">
            <strong className="uppercase text-[11px] mr-1.5">Demo mapping:</strong>
            {constituency.mapping_note}
          </p>
        )}
        {constituency && !constituency.is_demo_mapping && (
          <p
            data-testid="constituency-source-note"
            className="text-[12px] text-[#666666] max-w-[660px] mx-auto"
          >
            Boundaries: real INEC assignments for every polling unit, via{" "}
            <a
              href="https://github.com/Emeka-Onwuepe/Polling_Units_in_Nigeria"
              className="text-[#4774CC] hover:underline"
              rel="noopener noreferrer"
              target="_blank"
            >
              Emeka-Onwuepe/Polling_Units_in_Nigeria
            </a>
            . Results are demo data.
          </p>
        )}
      </header>

      {/* Candidate results table */}
      <SectionErrorBoundary sectionName="constituency candidate results">
        <CandidateSummary
          title={officeTitle}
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
          lastUpdatedWat={race.last_updated_wat}
          partiesMap={partiesMap}
          baselineLabel={race.baseline_label ?? "vs prior"}
        />
      </SectionErrorBoundary>

      {/* Constituency map highlighting member LGAs or wards */}
      <SectionErrorBoundary sectionName="constituency map">
        <ChoroplethMap
          title={
            isWardSplit
              ? "Constituency wards (inside LGA)"
              : "Constituency member LGAs"
          }
          geojsonUrl={geojsonUrl}
          units={units}
          unitKindLabel={isWardSplit ? "Ward" : "LGA"}
          memberUnitSlugs={memberUnitSlugs}
          partiesMap={partiesMap}
          onSelectUnit={handleSelectMember}
          mapSourceNote={
            isWardSplit
              ? "Highlighted wards form this sub-LGA constituency (GRID3 ward boundaries, CC BY-SA 4.0)."
              : "Highlighted LGAs form this constituency within the state (geoBoundaries / GRID3, CC BY 4.0)."
          }
        />
      </SectionErrorBoundary>

      {/* Member LGAs / Wards board */}
      <SectionErrorBoundary sectionName="member units table">
        <section aria-label="Member units">
          <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-3">
            {isWardSplit ? `Wards in constituency (${units.length})` : `LGAs in constituency (${units.length})`}
          </h3>
          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                  <th className="py-1.5 pr-2 font-normal">{isWardSplit ? "Ward" : "LGA"}</th>
                  <th className="py-1.5 px-2 text-right font-normal">% in</th>
                  <th className="py-1.5 px-2 font-normal">Leader</th>
                  <th className="py-1.5 px-2 font-normal hidden sm:table-cell">Runner-up</th>
                  <th className="py-1.5 px-2 text-right font-normal">Margin</th>
                  <th className="py-1.5 px-2 text-right font-normal">Valid Votes</th>
                  <th className="py-1.5 pl-2 font-normal hidden sm:table-cell">Provenance</th>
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

                  const unitHref =
                    isWardSplit && constituency?.split_lga_slug
                      ? `/2027/presidential/state/${encodeURIComponent(
                          stateSlug
                        )}/lga/${encodeURIComponent(
                          constituency.split_lga_slug
                        )}/ward/${encodeURIComponent(u.slug)}`
                      : `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                          office
                        )}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(
                          u.slug
                        )}?race=${race.id}`;

                  return (
                    <tr key={u.slug} className="news-row hover:bg-[#FAFAFA]">
                      <td className="py-1.5 pr-2 font-semibold">
                        <Link href={unitHref} className="text-[#333333] hover:text-[#4774CC] hover:underline">
                          {u.name}
                        </Link>
                      </td>
                      <td className="py-1.5 px-2 text-right text-[10.5px] text-[#999999] tabular-nums whitespace-nowrap">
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
                        {hasResults && u.runner_up_party ? u.runner_up_party : "—"}
                      </td>
                      <td className="py-1.5 px-2 text-right tabular-nums text-[#666666] whitespace-nowrap">
                        {hasResults ? `+${formatPct(u.margin_pct)}` : "—"}
                      </td>
                      <td className="py-1.5 px-2 text-right tabular-nums text-[#333333] whitespace-nowrap">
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

      <SectionErrorBoundary sectionName="constituency sources">
        <SourcesPanel sources={sources} title="Sources & verification" />
      </SectionErrorBoundary>
    </div>
  );
}
