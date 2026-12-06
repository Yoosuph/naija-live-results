"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLiveResults } from "@/hooks/useLiveResults";
import { resolvePartyColors } from "@/lib/colors";
import { formatNumber, formatPct } from "@/lib/format";
import {
  fetchPuDirectory,
  filterPusByWardCode,
  type PuDirectoryEntry,
} from "@/lib/pu-directory";
import type { GeoFeatureProperties, ResultsPayload, UnitResult } from "@/lib/types";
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
  locQuality: "ward" | "lga" | null;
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
      .then((res) => (res.ok ? (res.json() as Promise<FeatureCollection<Geometry, GeoFeatureProperties>>) : null))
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
        locQuality: null,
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
        locQuality: dirPu.loc,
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
          locQuality: null,
          seeded: pu,
        });
      }
    }

    return rows;
  }, [wardDirectoryPus, results?.units]);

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

  const selectedRow = selectedPuCode
    ? mergedPuRows.find((r) => r.code === selectedPuCode) ?? null
    : null;

  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 space-y-9">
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

      {/* Zoomed Ward Map with Polling Unit dots */}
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
          showPollingUnitsToggle={false}
          defaultShowPollingUnits={true}
          hideTableOn404={true}
          mapSourceNote="Ward boundaries: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University, CC BY-SA 4.0 · Polling units: INEC register; locations from INEC PU locator, approximate"
          onSelectUnit={() => {}}
          onSelectPollingUnit={(pu) => setSelectedPuCode(pu.code)}
        />
      </SectionErrorBoundary>

      {/* Selected Polling Unit inspection panel */}
      {selectedRow && (
        <section
          aria-label="Selected polling unit details"
          data-testid="selected-pu-panel"
          className="border border-[#CCCCCC] bg-[#F4F4F4] p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#DDDDDD] pb-2">
            <div>
              <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666] tabular-nums">
                Polling Unit · {selectedRow.code}
              </p>
              <h4 className="text-[16px] font-bold text-[#333333]">{selectedRow.name}</h4>
              <p className="text-[12px] text-[#666666]">
                {selectedRow.hasLocation
                  ? "Location approximate (INEC PU locator)"
                  : "No checked location"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedPuCode(null)}
              className="px-2.5 py-0.5 border border-[#333333] bg-white hover:bg-[#EEEEEE] text-[12px] text-[#333333] cursor-pointer"
            >
              Close
            </button>
          </div>

          {selectedRow.seeded ? (
            selectedRow.seeded.call_status === "no_results" ? (
              <p className="text-[13px] text-[#666666]">
                This polling unit is in the demo seed, with no results collated yet.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
                  {Object.entries(selectedRow.seeded.votes_by_party)
                    .sort((a, b) => b[1] - a[1])
                    .map(([party, votes]) => {
                      const resolved = resolvePartyColors(party, partiesMap);
                      const pct =
                        selectedRow.seeded && selectedRow.seeded.valid_votes > 0
                          ? (votes / selectedRow.seeded.valid_votes) * 100
                          : 0;
                      return (
                        <span key={party} className="inline-flex items-center gap-1.5 tabular-nums">
                          <span
                            className="w-2.5 h-2.5 inline-block"
                            style={{ backgroundColor: resolved.color }}
                          />
                          <strong className="text-[#333333]">{party}</strong>
                          <span className="text-[#333333]">
                            {formatNumber(votes)} ({formatPct(pct)})
                          </span>
                        </span>
                      );
                    })}
                </div>
                <div className="text-[12px] text-[#666666] flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                  <span>
                    Valid: {formatNumber(selectedRow.seeded.valid_votes)} · Rejected:{" "}
                    {formatNumber(selectedRow.seeded.rejected_votes)} · Registered:{" "}
                    {formatNumber(selectedRow.seeded.registered_voters)}
                  </span>
                  <DataStatusText
                    status={selectedRow.seeded.status}
                    sourceName={selectedRow.seeded.source_name}
                  />
                </div>
              </div>
            )
          ) : (
            <p className="text-[13px] text-[#666666]">
              Results for this unit are not in the demo data.
            </p>
          )}
        </section>
      )}

      {/* Full INEC Polling Units Directory merged with seeded results */}
      <SectionErrorBoundary sectionName="ward polling units table">
        <section aria-label="Polling units in ward">
          <div className="dotted-line pb-1 mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[19.6px] font-bold text-[#333333]">
              Polling units ({mergedPuRows.length})
            </h3>
            <span className="text-[12px] text-[#666666] tabular-nums">
              {units.length} seeded in demo · {mergedPuRows.filter((r) => r.hasLocation).length} with
              checked location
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
                      <td className="py-1.5 pr-2 text-[#666666] tabular-nums whitespace-nowrap">
                        {row.code}
                      </td>
                      <td className="py-1.5 px-2 font-semibold text-[#333333]">{row.name}</td>
                      <td className="py-1.5 px-2 text-[#666666] whitespace-nowrap">
                        {row.hasLocation
                          ? `Yes (${row.locQuality === "ward" ? "ward" : "LGA approx."})`
                          : "No"}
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
                          <span className="text-[11px] text-[#787878]">Not in demo data</span>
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
