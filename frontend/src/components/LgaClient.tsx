"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveResults } from "@/hooks/useLiveResults";
import { usePuSummary } from "@/lib/pu-summary";
import { getContrastTextColor, resolvePartyColors } from "@/lib/colors";
import { formatNumber, formatPct } from "@/lib/format";
import {
  extractWardCodeSuffix,
  fetchPuDirectory,
  puCodeToSlug,
  type PuDirectoryEntry,
} from "@/lib/pu-directory";
import type { ResultsPayload, UnitResult } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { LiveStatusLine } from "./LiveStatusLine";
import { LgaSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SourcesPanel } from "./SourcesPanel";
import { DataStatusText } from "./StatusBadges";

interface LgaClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  lgaSlug: string;
  raceParam?: string | number | null;
  initialResults?: ResultsPayload | null;
}

export function LgaClient({
  electionSlug,
  office,
  stateSlug,
  lgaSlug,
  raceParam,
  initialResults = null,
}: LgaClientProps) {
  const router = useRouter();
  const [expandedWards, setExpandedWards] = useState<Record<string, boolean>>({});
  const [puDirectory, setPuDirectory] = useState<PuDirectoryEntry[]>([]);
  const [geoWardSlugs, setGeoWardSlugs] = useState<Record<string, string>>({});

  const handleGeoFeaturesLoaded = useCallback(
    (features: Array<{ slug: string | null; name: string; inecCode: string | null }>) => {
      const next: Record<string, string> = {};
      for (const f of features) {
        if (f.slug && f.inecCode) {
          const suffix = extractWardCodeSuffix(f.inecCode);
          if (suffix) next[suffix] = f.slug;
        }
      }
      setGeoWardSlugs(next);
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    const url = `/geo/pus/${encodeURIComponent(stateSlug)}/${encodeURIComponent(lgaSlug)}.json`;
    fetchPuDirectory(url, controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) {
          setPuDirectory(entries);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPuDirectory([]);
        }
      });
    return () => controller.abort();
  }, [stateSlug, lgaSlug]);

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
    level: "lga",
    stateSlug,
    lgaSlug,
    initialResults,
  });

  const { summary: puSummary, loading: puSummaryLoading } = usePuSummary(
    results?.race.id ?? null,
    stateSlug,
    lgaSlug,
    puDirectory.length > 0,
    lastUpdatedWat
  );

  const allSeededPus = useMemo(
    () => (results?.units ?? []).flatMap((w) => w.polling_units ?? []),
    [results?.units]
  );

  const wardSlugBySuffix = useMemo(() => {
    const map = new Map<string, string>(Object.entries(geoWardSlugs));
    for (const w of results?.units ?? []) {
      if (w.inec_code && w.slug) {
        const suffix = extractWardCodeSuffix(w.inec_code);
        if (suffix) map.set(suffix, w.slug);
      }
    }
    return map;
  }, [geoWardSlugs, results?.units]);

  function toggleWard(wardSlug: string) {
    setExpandedWards((prev) => ({ ...prev, [wardSlug]: !prev[wardSlug] }));
  }

  if (loading && !results) {
    return <LgaSkeleton />;
  }

  if (error && !results) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load LGA results</p>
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

  const { race, state, lga, summary, candidates, units, sources } = results;
  const stateName = state?.name ?? stateSlug;
  const lgaName = lga?.name ?? summary.name ?? lgaSlug;
  const raceQuery = `?race=${race.id}`;
  const nationalUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}${raceQuery}`;
  const stateUrl = `${nationalUrl.split("?")[0]}/state/${encodeURIComponent(stateSlug)}${raceQuery}`;
  const lgaBaseUrl = `${nationalUrl.split("?")[0]}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(lgaSlug)}`;

  function wardUrlFor(wardSlug: string, puCode?: string) {
    const base = `${lgaBaseUrl}/ward/${encodeURIComponent(wardSlug)}${raceQuery}`;
    return puCode ? `${base}&pu=${encodeURIComponent(puCode)}` : base;
  }

  function handleSelectWard(wardSlug: string) {
    router.push(wardUrlFor(wardSlug));
  }

  function handleSelectPollingUnit(pu: PuDirectoryEntry, seededResult: UnitResult | null) {
    const targetWardSlug = seededResult?.ward_slug ?? wardSlugBySuffix.get(pu.wardCode) ?? null;
    if (targetWardSlug) {
      router.push(
        `${lgaBaseUrl}/ward/${encodeURIComponent(targetWardSlug)}/pu/${puCodeToSlug(pu.code)}${raceQuery}`
      );
    }
  }

  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 space-y-9">
      {/* Breadcrumb & plain-text live status */}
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
            <span className="font-semibold text-[#333333]">{lgaName}</span>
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

      {/* Centred H1 & concise collation summary */}
      <header className="text-center space-y-2.5">
        <h1 className="text-[28px] sm:text-[40px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          {lgaName}, {stateName} (Demo)
        </h1>
        <p className="text-[14px] text-[#666666] tabular-nums">
          {race.name} · {units.length} Registration Areas (Wards) ·{" "}
          {formatPct(summary.reporting_pct)} PUs reporting ({formatNumber(summary.units_reported)}/
          {formatNumber(summary.units_expected)}) · Turnout {formatPct(summary.turnout_pct)}
        </p>
      </header>

      {/* Candidate results table */}
      <SectionErrorBoundary sectionName="LGA candidate results">
        <CandidateSummary
          title="Results"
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

      {/* Ward Choropleth Map + optional Polling Unit dots */}
      <SectionErrorBoundary sectionName="ward choropleth map">
        <ChoroplethMap
          title="Results by ward"
          geojsonUrl={`/geo/wards/${encodeURIComponent(stateSlug)}/${encodeURIComponent(lgaSlug)}.geojson`}
          units={units}
          unitKindLabel="Ward"
          partiesMap={partiesMap}
          pollingUnits={puDirectory}
          seededPollingUnits={allSeededPus}
          puSummary={puSummary}
          puSummaryLoading={puSummaryLoading}
          showPollingUnitsToggle={true}
          defaultShowPollingUnits={puDirectory.length > 0 && puDirectory.length < 400}
          hideTableOn404={true}
          mapSourceNote="Ward boundaries: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University, CC BY-SA 4.0 · Polling units: INEC register (nigeria-inec-geo); coordinates via INEC PU locator (MIT)"
          onSelectUnit={handleSelectWard}
          onSelectPollingUnit={handleSelectPollingUnit}
          onGeoFeaturesLoaded={handleGeoFeaturesLoaded}
        />
      </SectionErrorBoundary>

      {/* Wards & Polling Units compact board table */}
      <SectionErrorBoundary sectionName="wards and polling units table">
      <section aria-label="Wards and polling units">
        <div className="dotted-line pb-1 mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[19.6px] font-bold text-[#333333]">
            Wards &amp; polling units ({units.length})
          </h3>
          <button
            type="button"
            onClick={() => {
              const anyClosed = units.some((w) => !expandedWards[w.slug]);
              const next: Record<string, boolean> = {};
              for (const w of units) next[w.slug] = anyClosed;
              setExpandedWards(next);
            }}
            className="text-[12px] text-[#4774CC] hover:underline cursor-pointer"
          >
            {units.some((w) => !expandedWards[w.slug]) ? "Expand all wards ▾" : "Collapse all wards"}
          </button>
        </div>

        <p className="text-[12px] text-[#787878] mb-3">
          Select a ward name to open its zoomed ward map and full INEC polling unit directory, or
          expand any row below to inspect seeded Form EC8A tallies.
        </p>

        {units.length === 0 ? (
          <p className="bg-[#F4F4F4] border-l-2 border-[#999999] px-3 py-2.5 text-[12.6px] text-[#333333]">
            Ward and polling-unit rows for this contest are summarised at LGA level above.{" "}
            <Link
              href={`/2027/presidential/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(
                lgaSlug
              )}`}
              className="text-[#4774CC] hover:underline font-semibold"
            >
              Inspect Presidential ward &amp; PU tallies in {lgaName} ›
            </Link>
          </p>
        ) : (
        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-[11.5px] sm:text-[12px]">
            <thead>
              <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                <th className="py-1.5 pr-2 font-normal">Ward / PU</th>
                <th className="py-1.5 px-1.5 text-right font-normal">% in</th>
                <th className="py-1.5 px-2 font-normal">Leader</th>
                <th className="py-1.5 px-1.5 text-right font-normal">Votes</th>
                <th className="py-1.5 px-2 font-normal hidden sm:table-cell">Source</th>
                <th className="py-1.5 pl-2 font-normal">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEEEEE]">
              {units.map((ward) => {
                const isOpen = Boolean(expandedWards[ward.slug]);
                const pus = ward.polling_units ?? [];
                const resolved = resolvePartyColors(
                  ward.leader_party,
                  partiesMap,
                  ward.leader_color,
                  ward.leader_tint
                );
                const isCalled =
                  ward.call_status === "called" || ward.call_status === "declared";
                const hasResults =
                  ward.call_status !== "no_results" && Boolean(ward.leader_party);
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

                return (
                  <Fragment key={ward.slug}>
                    <tr className="news-row hover:bg-[#FAFAFA]">
                      <td className="py-2 pr-2 font-semibold text-[#333333]">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Collapse" : "Expand"} ${ward.name} polling units`}
                          onClick={() => toggleWard(ward.slug)}
                          className="inline-block w-4 text-left text-[#666666] hover:text-[#000000] cursor-pointer"
                        >
                          {isOpen ? "▾" : "▸"}
                        </button>
                        <Link
                          href={wardUrlFor(ward.slug)}
                          className="text-[#333333] hover:text-[#4774CC] hover:underline"
                        >
                          {ward.name}
                        </Link>{" "}
                        <span className="font-normal text-[#787878]">({pus.length} seeded)</span>
                      </td>
                      <td className="py-2 px-1.5 text-right text-[10px] text-[#999999] tabular-nums whitespace-nowrap">
                        <span className="hidden sm:inline">
                          {ward.units_reported}/{ward.units_expected} (
                        </span>
                        {formatPct(ward.reporting_pct, 0)}
                        <span className="hidden sm:inline">)</span>
                      </td>
                      <td
                        className="py-2 px-2 tabular-nums whitespace-nowrap"
                        style={{ backgroundColor: leaderBg, color: leaderFg }}
                      >
                        {hasResults ? (
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-bold">{ward.leader_party}</span>
                            <span>{formatPct(ward.leader_pct)}</span>
                          </span>
                        ) : (
                          <span>No results</span>
                        )}
                      </td>
                      <td className="py-2 px-1.5 text-right tabular-nums text-[#333333] whitespace-nowrap">
                        {formatNumber(ward.valid_votes)}
                      </td>
                      <td className="py-2 px-2 text-[#666666] hidden sm:table-cell">
                        {ward.source_url ? (
                          <a
                            href={ward.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#4774CC] hover:underline"
                          >
                            {ward.source_name ?? ward.source_id}
                          </a>
                        ) : (
                          ward.source_name ?? "—"
                        )}
                      </td>
                      <td className="py-2 pl-2 whitespace-nowrap">
                        <DataStatusText status={ward.status} />
                      </td>
                    </tr>

                    {isOpen && (
                      <tr className="bg-[#F4F4F4]">
                        <td colSpan={6} className="px-4 py-3">
                          {pus.length === 0 ? (
                            <p className="text-[12px] text-[#787878]">
                              No polling units recorded.
                            </p>
                          ) : (
                            <div className="bg-white border border-[#DDDDDD] overflow-x-auto">
                              <table className="w-full text-left border-collapse text-[11px]">
                                <thead>
                                  <tr className="border-b border-[#EEEEEE] text-[10px] uppercase tracking-[0.05em] text-[#666666]">
                                    <th className="py-1.5 px-2.5 font-normal">Polling Unit</th>
                                    <th className="py-1.5 px-2.5 font-normal">Leader</th>
                                    <th className="py-1.5 px-2.5 font-normal">Party Votes</th>
                                    <th className="py-1.5 px-2.5 text-right font-normal">
                                      Valid / Rej
                                    </th>
                                    <th className="py-1.5 px-2.5 font-normal">Source</th>
                                    <th className="py-1.5 px-2.5 font-normal">Provenance</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#EEEEEE]">
                                  {pus.map((pu) => {
                                    const puResolved = resolvePartyColors(
                                      pu.leader_party,
                                      partiesMap,
                                      pu.leader_color,
                                      pu.leader_tint
                                    );
                                    return (
                                      <tr key={pu.slug}>
                                        <td className="py-1.5 px-2.5 text-[#333333]">
                                          <span className="text-[#787878] mr-1.5 tabular-nums">
                                            {pu.pu_code}
                                          </span>
                                          <span className="font-semibold">{pu.name}</span>
                                        </td>
                                        <td className="py-1.5 px-2.5">
                                          {pu.leader_party ? (
                                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#333333]">
                                              <span
                                                className="w-2.5 h-2.5 inline-block"
                                                style={{ backgroundColor: puResolved.color }}
                                              />
                                              {pu.leader_party}
                                            </span>
                                          ) : (
                                            "—"
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-[#666666] tabular-nums">
                                          {Object.entries(pu.votes_by_party)
                                            .sort((a, b) => b[1] - a[1])
                                            .slice(0, 4)
                                            .map(([p, v]) => `${p}: ${formatNumber(v)}`)
                                            .join(" · ") || "—"}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right tabular-nums text-[#333333]">
                                          {formatNumber(pu.valid_votes)} /{" "}
                                          <span className="text-[#787878]">
                                            {formatNumber(pu.rejected_votes)}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-2.5 text-[#666666]">
                                          {pu.source_url ? (
                                            <a
                                              href={pu.source_url}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="text-[#4774CC] hover:underline"
                                            >
                                              {pu.source_name ?? pu.source_id}
                                            </a>
                                          ) : (
                                            pu.source_name ?? "—"
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2.5 whitespace-nowrap">
                                          <DataStatusText status={pu.status} />
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </section>
      </SectionErrorBoundary>

      <SectionErrorBoundary sectionName="LGA sources panel">
        <SourcesPanel sources={sources} title={`Sources reporting in ${lgaName} LGA`} />
      </SectionErrorBoundary>
    </div>
  );
}
