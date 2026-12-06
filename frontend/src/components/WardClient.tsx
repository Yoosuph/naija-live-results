"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLiveResults } from "@/hooks/useLiveResults";
import { usePuSummary } from "@/lib/pu-summary";
import { fetchSinglePollingUnit } from "@/lib/api";
import { resolvePartyColors } from "@/lib/colors";
import { formatNumber, formatPct } from "@/lib/format";
import {
  fetchPuDirectory,
  filterPusByWardCode,
  formatPuTierShortLabel,
  formatPuTierTooltipText,
  puCodeToSlug,
  type PuDirectoryEntry,
  type PuLocationTier,
} from "@/lib/pu-directory";
import type {
  GeoFeatureProperties,
  ResultsPayload,
  SinglePuPayload,
  UnitResult,
} from "@/lib/types";
import type { FeatureCollection, Geometry } from "geojson";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { LiveStatusLine } from "./LiveStatusLine";
import { LgaSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SourcesPanel } from "./SourcesPanel";
import { DataStatusText } from "./StatusBadges";

interface WardClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  lgaSlug: string;
  wardSlug: string;
  raceParam?: string | number | null;
  initialPuCode?: string | null;
  initialResults?: ResultsPayload | null;
}

interface MergedPuRow {
  code: string;
  name: string;
  hasLocation: boolean;
  tier: PuLocationTier | null;
  src: string | null;
  seeded: UnitResult | null;
}

export function WardClient({
  electionSlug,
  office,
  stateSlug,
  lgaSlug,
  wardSlug,
  raceParam,
  initialPuCode = null,
  initialResults = null,
}: WardClientProps) {
  const [puDirectory, setPuDirectory] = useState<PuDirectoryEntry[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState<boolean>(true);
  const [fallbackWardCode, setFallbackWardCode] = useState<string | null>(null);
  const [selectedPuCode, setSelectedPuCode] = useState<string | null>(initialPuCode);
  const [lazyPuResults, setLazyPuResults] = useState<Record<string, SinglePuPayload>>({});
  const [lazyLoadingCode, setLazyLoadingCode] = useState<string | null>(null);
  const [lazyError, setLazyError] = useState<string | null>(null);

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
    level: "ward",
    stateSlug,
    lgaSlug,
    wardSlug,
    initialResults,
  });

  const { summary: puSummary, loading: puSummaryLoading } = usePuSummary(
    results?.race.id ?? null,
    stateSlug,
    lgaSlug,
    true,
    lastUpdatedWat
  );

  useEffect(() => {
    const controller = new AbortController();
    setDirectoryLoading(true);
    const url = `/geo/pus/${encodeURIComponent(stateSlug)}/${encodeURIComponent(lgaSlug)}.json`;
    fetchPuDirectory(url, controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) {
          setPuDirectory(entries);
          setDirectoryLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPuDirectory([]);
          setDirectoryLoading(false);
        }
      });
    return () => controller.abort();
  }, [stateSlug, lgaSlug]);

  const apiWardCode = results?.ward?.inec_code ?? results?.summary?.inec_code ?? null;

  useEffect(() => {
    if (apiWardCode) {
      setFallbackWardCode(null);
      return;
    }
    const controller = new AbortController();
    fetch(`/geo/wards/${encodeURIComponent(stateSlug)}/${encodeURIComponent(lgaSlug)}.geojson`, {
      signal: controller.signal,
    })
      .then((res) =>
        res.ok ? (res.json() as Promise<FeatureCollection<Geometry, GeoFeatureProperties>>) : null
      )
      .then((fc) => {
        if (controller.signal.aborted || !fc) return;
        const match = fc.features.find((f) => f.properties.slug === wardSlug);
        if (match?.properties.inec_code) {
          setFallbackWardCode(match.properties.inec_code);
        }
      })
      .catch(() => {
        // ignore
      });
    return () => controller.abort();
  }, [apiWardCode, stateSlug, lgaSlug, wardSlug]);

  const wardInecCode = apiWardCode ?? fallbackWardCode;

  const wardDirectoryPus = useMemo(
    () => filterPusByWardCode(puDirectory, wardInecCode),
    [puDirectory, wardInecCode]
  );

  const mergedPuRows: MergedPuRow[] = useMemo(() => {
    const seededUnits = results?.units ?? [];
    const seededByCode = new Map<string, UnitResult>();
    for (const pu of seededUnits) {
      const code = pu.pu_code ?? pu.slug;
      if (code) seededByCode.set(code, pu);
    }

    if (wardDirectoryPus.length === 0) {
      return seededUnits.map((pu) => ({
        code: pu.pu_code ?? pu.slug,
        name: pu.name,
        hasLocation: false,
        tier: null,
        src: null,
        seeded: pu,
      }));
    }

    const seen = new Set<string>();
    const rows: MergedPuRow[] = wardDirectoryPus.map((dirPu) => {
      seen.add(dirPu.code);
      return {
        code: dirPu.code,
        name: dirPu.name,
        hasLocation: dirPu.lat !== null && dirPu.lon !== null,
        tier: dirPu.tier,
        src: dirPu.src,
        seeded: seededByCode.get(dirPu.code) ?? null,
      };
    });

    for (const pu of seededUnits) {
      const code = pu.pu_code ?? pu.slug;
      if (code && !seen.has(code)) {
        rows.push({
          code,
          name: pu.name,
          hasLocation: false,
          tier: null,
          src: null,
          seeded: pu,
        });
      }
    }

    return rows;
  }, [wardDirectoryPus, results?.units]);

  const selectedRow = useMemo(
    () => (selectedPuCode ? mergedPuRows.find((r) => r.code === selectedPuCode) ?? null : null),
    [mergedPuRows, selectedPuCode]
  );

  // Lazily fetch deterministic demo result whenever an unseeded PU is selected
  useEffect(() => {
    if (!selectedPuCode || !results?.race?.id) return;
    if (selectedRow?.seeded) {
      setLazyError(null);
      return;
    }
    if (lazyPuResults[selectedPuCode]) {
      setLazyError(null);
      return;
    }

    const controller = new AbortController();
    setLazyLoadingCode(selectedPuCode);
    setLazyError(null);

    fetchSinglePollingUnit(
      {
        race: results.race.id,
        state: stateSlug,
        lga: lgaSlug,
        ward: wardSlug,
        puCode: selectedPuCode,
      },
      { signal: controller.signal }
    )
      .then((payload) => {
        if (controller.signal.aborted) return;
        setLazyPuResults((prev) => ({ ...prev, [selectedPuCode]: payload }));
        setLazyLoadingCode(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLazyError(err instanceof Error ? err.message : "Unable to load polling unit result");
        setLazyLoadingCode(null);
      });

    return () => controller.abort();
  }, [selectedPuCode, selectedRow?.seeded, results?.race?.id, stateSlug, lgaSlug, wardSlug, lazyPuResults]);

  const wardUnitForMap = useMemo(() => {
    if (!results) return [];
    return [
      {
        ...results.summary,
        slug: wardSlug,
        name: results.ward?.name ?? results.summary.name ?? wardSlug,
      },
    ];
  }, [results, wardSlug]);

  if (loading && !results) {
    return <LgaSkeleton />;
  }

  if (error && !results) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load ward results</p>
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

  const { race, state, lga, ward, summary, candidates, units, sources } = results;
  const stateName = state?.name ?? stateSlug;
  const lgaName = lga?.name ?? lgaSlug;
  const wardName = ward?.name ?? summary.name ?? wardSlug;
  const raceQuery = `?race=${race.id}`;
  const baseOfficeUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}`;
  const nationalUrl = `${baseOfficeUrl}${raceQuery}`;
  const stateUrl = `${baseOfficeUrl}/state/${encodeURIComponent(stateSlug)}${raceQuery}`;
  const lgaUrl = `${baseOfficeUrl}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(lgaSlug)}${raceQuery}`;
  const wardBaseUrl = `${lgaUrl.split("?")[0]}/ward/${encodeURIComponent(wardSlug)}`;

  const activeLazy = selectedRow && !selectedRow.seeded ? lazyPuResults[selectedRow.code] ?? null : null;
  const activeDisplayUnit: UnitResult | null = selectedRow?.seeded ?? activeLazy?.polling_unit ?? null;
  const isGeneratedDemo = Boolean(!selectedRow?.seeded && activeLazy?.is_generated_demo);

  return (
    <div className="page-enter max-w-[1100px] mx-auto px-4 sm:px-6 space-y-9">
      {/* Breadcrumb & plain-text live status */}
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={lgaUrl} className="text-[#4774CC] hover:underline">
            ← Back to {lgaName}
          </Link>
          <span className="text-[#CCCCCC]" aria-hidden="true">|</span>
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5">
            <Link href={nationalUrl} className="text-[#4774CC] hover:underline">
              Nigeria
            </Link>
            <span aria-hidden="true">›</span>
            <Link href={stateUrl} className="text-[#4774CC] hover:underline">
              {stateName}
            </Link>
            <span aria-hidden="true">›</span>
            <Link href={lgaUrl} className="text-[#4774CC] hover:underline">
              {lgaName}
            </Link>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-[#333333]">{wardName}</span>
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

      {/* Centred H1 & concise ward summary */}
      <header className="text-center space-y-2.5">
        <h1 className="text-[28px] sm:text-[40px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          {wardName}, {lgaName} (Demo)
        </h1>
        <p className="text-[14px] text-[#666666] tabular-nums">
          {race.name}
          {wardInecCode ? ` · INEC Code ${wardInecCode}` : ""} ·{" "}
          {formatNumber(wardDirectoryPus.length || units.length)} INEC Polling Units ·{" "}
          {formatPct(summary.reporting_pct)} seeded reporting ({formatNumber(summary.units_reported)}/
          {formatNumber(summary.units_expected)}) · Turnout {formatPct(summary.turnout_pct)}
        </p>
      </header>

      {/* Ward candidate results */}
      <SectionErrorBoundary sectionName="ward candidate results">
        <CandidateSummary
          title="Ward results"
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
          baselineLabel="vs 2023"
        />
      </SectionErrorBoundary>

      {/* Zoomed Ward Map + Polling Unit Side Panel */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        <div className="w-full lg:flex-1 min-w-0">
          <SectionErrorBoundary sectionName="ward map and polling units">
            <ChoroplethMap
              title={`${wardName} polling units`}
              geojsonUrl={`/geo/wards/${encodeURIComponent(stateSlug)}/${encodeURIComponent(lgaSlug)}.geojson`}
              units={wardUnitForMap}
              unitKindLabel="Ward"
              focusUnitSlug={wardSlug}
              partiesMap={partiesMap}
              pollingUnits={wardDirectoryPus}
              seededPollingUnits={units}
              puSummary={puSummary}
              puSummaryLoading={puSummaryLoading}
              showPollingUnitsToggle={false}
              defaultShowPollingUnits={true}
              hideTableOn404={true}
              mapSourceNote="Ward boundaries: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University, CC BY-SA 4.0 · Polling units: INEC register (nigeria-inec-geo); coordinates via INEC PU locator (MIT)"
              onSelectUnit={() => {}}
              onSelectPollingUnit={(pu) => setSelectedPuCode(pu.code)}
            />
          </SectionErrorBoundary>
        </div>

        {/* Selected Polling Unit side panel */}
        <aside
          aria-label="Selected polling unit details"
          data-testid="selected-pu-panel"
          className="w-full lg:w-[320px] shrink-0 border border-[#CCCCCC] bg-white p-4 space-y-3"
        >
          {selectedRow ? (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-[#EEEEEE] pb-2">
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666] tabular-nums">
                    Polling Unit · {selectedRow.code}
                  </p>
                  <h4 className="text-[16px] font-bold text-[#333333] break-words">
                    {selectedRow.name}
                  </h4>
                  <p className="text-[12px] text-[#666666] mt-0.5">
                    {formatPuTierTooltipText(selectedRow.tier, selectedRow.src)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPuCode(null)}
                  className="px-2 py-0.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[11px] text-[#333333] cursor-pointer shrink-0"
                >
                  Close
                </button>
              </div>

              {lazyLoadingCode === selectedRow.code && !activeDisplayUnit ? (
                <p className="text-[12.6px] text-[#666666]">Loading polling unit result…</p>
              ) : lazyError && !activeDisplayUnit ? (
                <p className="text-[12.6px] text-[#B5443B]">{lazyError}</p>
              ) : activeDisplayUnit ? (
                activeDisplayUnit.call_status === "no_results" ? (
                  <p className="text-[13px] text-[#666666]">
                    No results collated yet for this polling unit.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {isGeneratedDemo && (
                      <p
                        data-testid="pu-generated-demo-notice"
                        className="bg-[#F4F4F4] border-l-2 border-[#999999] px-2.5 py-1.5 text-[12px] text-[#333333]"
                      >
                        {activeLazy?.demo_notice ?? "Demo result generated for this unit"}
                      </p>
                    )}

                    <div className="space-y-1.5 text-[12.6px]">
                      {Object.entries(activeDisplayUnit.votes_by_party)
                        .sort((a, b) => b[1] - a[1])
                        .map(([party, votes]) => {
                          const resolved = resolvePartyColors(party, partiesMap);
                          const pct =
                            activeDisplayUnit.valid_votes > 0
                              ? (votes / activeDisplayUnit.valid_votes) * 100
                              : 0;
                          return (
                            <div
                              key={party}
                              className="flex items-center justify-between gap-2 tabular-nums"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className="w-2.5 h-2.5 inline-block shrink-0"
                                  style={{ backgroundColor: resolved.color }}
                                />
                                <strong className="text-[#333333]">{party}</strong>
                              </span>
                              <span className="text-[#333333]" data-testid={`panel-pct-${party}`}>
                                {formatNumber(votes)} ({formatPct(pct)})
                              </span>
                            </div>
                          );
                        })}
                    </div>

                    <div className="pt-2 border-t border-[#EEEEEE] text-[12px] text-[#666666] space-y-1 tabular-nums">
                      <p>
                        Valid: {formatNumber(activeDisplayUnit.valid_votes)} · Rejected:{" "}
                        {formatNumber(activeDisplayUnit.rejected_votes)} · Registered:{" "}
                        {formatNumber(activeDisplayUnit.registered_voters)}
                      </p>
                      <div>
                        <DataStatusText
                          status={isGeneratedDemo ? "unofficial" : activeDisplayUnit.status}
                          sourceName={
                            isGeneratedDemo
                              ? activeLazy?.demo_notice ?? "Demo result generated for this unit"
                              : activeDisplayUnit.source_name
                          }
                        />
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <p className="text-[12.6px] text-[#666666]">
                  No result loaded for this polling unit.
                </p>
              )}

              <div className="pt-2 border-t border-[#EEEEEE]">
                <Link
                  href={`${wardBaseUrl}/pu/${puCodeToSlug(selectedRow.code)}${raceQuery}`}
                  className="text-[12.6px] font-semibold text-[#4774CC] hover:underline"
                >
                  Open full PU page ›
                </Link>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">
                Polling Unit Result
              </p>
              <p className="text-[13px] text-[#333333]">
                Click any dot on the map or any row in the table below to inspect that polling
                unit&apos;s Form EC8A tally.
              </p>
              <p className="text-[12px] text-[#787878]">
                Units without seeded demo tallies generate a deterministic demo result on demand,
                marked Unofficial.
              </p>
            </div>
          )}
        </aside>
      </div>

      {/* Full INEC Polling Units Directory merged with seeded results */}
      <SectionErrorBoundary sectionName="ward polling units table">
        <section aria-label="Polling units in ward">
          <div className="dotted-line pb-1 mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[19.6px] font-bold text-[#333333]">
              Polling units ({mergedPuRows.length})
            </h3>
            <span className="text-[12px] text-[#666666] tabular-nums">
              {units.length} seeded in demo · {mergedPuRows.filter((r) => r.hasLocation).length}{" "}
              located
            </span>
          </div>

          {directoryLoading && wardDirectoryPus.length === 0 && (
            <p className="text-[12px] text-[#787878] mb-2">
              Loading full INEC polling unit directory…
            </p>
          )}

          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11.5px] sm:text-[12px]">
              <thead>
                <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
                  <th className="py-1.5 pr-2 font-normal">Code</th>
                  <th className="py-1.5 px-2 font-normal">Polling Unit</th>
                  <th className="py-1.5 px-2 font-normal">Location</th>
                  <th className="py-1.5 px-2 font-normal">Leader</th>
                  <th className="py-1.5 px-2 text-right font-normal hidden sm:table-cell">
                    Valid / Rej
                  </th>
                  <th className="py-1.5 pl-2 font-normal">Result status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEEEEE]">
                {mergedPuRows.map((row) => {
                  const pu = row.seeded;
                  const isSelected = selectedPuCode === row.code;
                  const puResolved = pu
                    ? resolvePartyColors(
                        pu.leader_party,
                        partiesMap,
                        pu.leader_color,
                        pu.leader_tint
                      )
                    : null;

                  return (
                    <tr
                      key={row.code}
                      onClick={() => setSelectedPuCode(row.code)}
                      className={`news-row cursor-pointer ${
                        isSelected ? "bg-[#F4F4F4]" : "hover:bg-[#FAFAFA]"
                      }`}
                    >
                      <td className="py-1.5 pr-2 tabular-nums whitespace-nowrap">
                        <Link
                          href={`${wardBaseUrl}/pu/${puCodeToSlug(row.code)}${raceQuery}`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-[#4774CC] hover:underline"
                        >
                          {row.code}
                        </Link>
                      </td>
                      <td className="py-1.5 px-2 font-semibold text-[#333333]">{row.name}</td>
                      <td className="py-1.5 px-2 text-[#666666] whitespace-nowrap">
                        {formatPuTierShortLabel(row.tier, row.src)}
                      </td>
                      <td className="py-1.5 px-2 whitespace-nowrap tabular-nums">
                        {pu && pu.leader_party && pu.call_status !== "no_results" ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#333333]">
                            <span
                              className="w-2.5 h-2.5 inline-block"
                              style={{ backgroundColor: puResolved?.color }}
                            />
                            <span>{pu.leader_party}</span>
                            <span className="font-normal text-[#666666]">
                              {formatPct(pu.leader_pct)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#999999]">—</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-right tabular-nums text-[#333333] whitespace-nowrap hidden sm:table-cell">
                        {pu && pu.call_status !== "no_results" ? (
                          <>
                            {formatNumber(pu.valid_votes)} /{" "}
                            <span className="text-[#787878]">
                              {formatNumber(pu.rejected_votes)}
                            </span>
                          </>
                        ) : (
                          <span className="text-[#999999]">—</span>
                        )}
                      </td>
                      <td className="py-1.5 pl-2 whitespace-nowrap">
                        {pu ? (
                          <DataStatusText status={pu.status} sourceName={pu.source_name} />
                        ) : (
                          <span className="text-[11px] text-[#787878]">Demo on click</span>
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

      <SectionErrorBoundary sectionName="ward sources panel">
        <SourcesPanel sources={sources} title={`Sources reporting in ${wardName}`} />
      </SectionErrorBoundary>
    </div>
  );
}
