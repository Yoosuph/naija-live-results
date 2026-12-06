"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fetchPartiesResilient, fetchSinglePollingUnitResilient } from "@/lib/api";
import { formatNumber, formatPct } from "@/lib/format";
import {
  extractWardCodeSuffix,
  formatPuTierTooltipText,
  type PuDirectoryEntry,
} from "@/lib/pu-directory";
import type { PartiesPayload, PartyMeta, SinglePuPayload } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { LgaSkeleton } from "./LoadingSkeletons";
import { OfflineStaleNotice } from "./OfflineStaleNotice";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { SourcesPanel } from "./SourcesPanel";
import { DataStatusText } from "./StatusBadges";

interface PuClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  lgaSlug: string;
  wardSlug: string;
  puCode: string;
  raceParam?: string | number | null;
  initialData?: SinglePuPayload | null;
  initialParties?: PartiesPayload | null;
}

export function PuClient({
  electionSlug,
  office,
  stateSlug,
  lgaSlug,
  wardSlug,
  puCode,
  raceParam,
  initialData = null,
  initialParties = null,
}: PuClientProps) {
  const [data, setData] = useState<SinglePuPayload | null>(initialData);
  const [partiesPayload, setPartiesPayload] = useState<PartiesPayload | null>(initialParties);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [staleSavedAt, setStaleSavedAt] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  useEffect(() => {
    const controller = new AbortController();
    if (!data) setLoading(true);
    else setRefreshing(true);

    Promise.all([
      fetchSinglePollingUnitResilient(
        {
          race: raceParam,
          state: stateSlug,
          lga: lgaSlug,
          ward: wardSlug,
          puCode,
        },
        { signal: controller.signal }
      ),
      partiesPayload
        ? Promise.resolve(null)
        : fetchPartiesResilient({ signal: controller.signal }).catch(() => null),
    ])
      .then(([puRes, partiesRes]) => {
        if (controller.signal.aborted) return;
        setData(puRes.data);
        setIsOffline(puRes.isStale);
        setStaleSavedAt(puRes.isStale ? puRes.savedAt : null);
        setError(null);
        if (partiesRes?.data) {
          setPartiesPayload(partiesRes.data);
        }
        setLoading(false);
        setRefreshing(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Unable to load polling unit result");
        setLoading(false);
        setRefreshing(false);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raceParam, stateSlug, lgaSlug, wardSlug, puCode, reloadNonce]);

  const partiesMap = useMemo(() => {
    const map: Record<string, PartyMeta> = {};
    for (const p of partiesPayload?.parties ?? []) {
      map[p.code] = p;
    }
    return map;
  }, [partiesPayload]);

  const singleDirEntries: PuDirectoryEntry[] = useMemo(() => {
    if (!data?.location || data.location.lat === null || data.location.lon === null) {
      return [];
    }
    const code = data.polling_unit.pu_code ?? data.polling_unit.slug ?? puCode;
    return [
      {
        code,
        name: data.polling_unit.name,
        wardCode: extractWardCodeSuffix(data.ward.inec_code ?? code),
        lat: data.location.lat,
        lon: data.location.lon,
        tier: data.location.tier,
        src: data.location.src,
        loc:
          data.location.tier === "ward" || data.location.tier === "lga"
            ? data.location.tier
            : null,
      },
    ];
  }, [data, puCode]);

  const mapUnits = useMemo(() => {
    if (!data) return [];
    return [
      {
        ...data.polling_unit,
        slug: wardSlug,
        name: data.ward.name || wardSlug,
      },
    ];
  }, [data, wardSlug]);

  if (loading && !data) {
    return <LgaSkeleton />;
  }

  if (error && !data) {
    return (
      <div className="max-w-[700px] mx-auto px-4 sm:px-6 py-8 border border-[#CCCCCC] bg-white text-[13px] text-[#333333] space-y-2">
        <p className="font-bold text-[#B5443B]">Unable to load polling unit result</p>
        <p>{error}</p>
        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          className="px-3 py-1.5 border border-[#333333] bg-white hover:bg-[#F4F4F4] text-[12px] font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { race, state, lga, ward, polling_unit: pu, candidates, is_generated_demo, demo_notice, location, sources } =
    data;
  const resolvedCode = pu.pu_code ?? pu.slug ?? puCode;
  const stateName = state?.name ?? stateSlug;
  const lgaName = lga?.name ?? lgaSlug;
  const wardName = ward?.name || wardSlug;
  const raceQuery = `?race=${race.id}`;
  const baseOfficeUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}`;
  const nationalUrl = `${baseOfficeUrl}${raceQuery}`;
  const stateUrl = `${baseOfficeUrl}/state/${encodeURIComponent(stateSlug)}${raceQuery}`;
  const lgaUrl = `${baseOfficeUrl}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(lgaSlug)}${raceQuery}`;
  const wardUrl = `${lgaUrl.split("?")[0]}/ward/${encodeURIComponent(ward.slug || wardSlug)}${raceQuery}`;
  const tierText = location ? formatPuTierTooltipText(location.tier, location.src) : null;
  const effectiveStatus = is_generated_demo ? "unofficial" : pu.status;

  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 space-y-8">
      {/* Breadcrumb */}
      <div className="border-b border-[#EEEEEE] pb-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#666666]">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={wardUrl} className="text-[#4774CC] hover:underline">
            ← Back to {wardName}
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
            <Link href={wardUrl} className="text-[#4774CC] hover:underline">
              {wardName}
            </Link>
            <span aria-hidden="true">›</span>
            <span className="font-semibold text-[#333333] tabular-nums">{resolvedCode}</span>
          </nav>
        </div>

        <DataStatusText
          status={effectiveStatus}
          sourceName={is_generated_demo ? demo_notice : pu.source_name}
        />
      </div>

      {isOffline && (
        <OfflineStaleNotice
          savedAt={staleSavedAt}
          fallbackUpdatedAt={race.last_updated}
          refreshing={refreshing}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      )}

      {/* Centred H1 */}
      <header className="text-center space-y-2.5">
        <h1 className="text-[26px] sm:text-[38px] leading-[1.12] font-bold text-[#333333] tracking-[0.01em]">
          {pu.name} (Demo)
        </h1>
        <p className="text-[14px] text-[#666666] tabular-nums">
          {race.name} · INEC Code {resolvedCode} · {wardName}, {lgaName}
        </p>
        {tierText && (
          <p className="text-[13px] text-[#666666]" data-testid="pu-detail-tier">
            {tierText}
          </p>
        )}
      </header>

      {is_generated_demo && (
        <div
          data-testid="pu-generated-demo-notice"
          className="bg-[#F4F4F4] border-l-2 border-[#333333] px-4 py-3 text-[13px] text-[#333333] space-y-1"
        >
          <p className="font-bold">{demo_notice ?? "Demo result generated for this unit"}</p>
          <p className="text-[12px] text-[#666666]">
            This polling unit does not have a pre-seeded Form EC8A row in the lightweight demo
            database, so a deterministic demo tally was generated from its INEC code and{" "}
            {wardName} ward profile. It is marked Unofficial and is never presented as real or
            verified.
          </p>
        </div>
      )}

      {/* Form EC8A Candidate Results */}
      <SectionErrorBoundary sectionName="polling unit candidate results">
        <CandidateSummary
          title="Polling unit tally (Form EC8A)"
          candidates={candidates}
          validVotes={pu.valid_votes}
          rejectedVotes={pu.rejected_votes}
          unitsReported={pu.units_reported}
          unitsExpected={pu.units_expected}
          reportingPct={pu.reporting_pct}
          turnoutPct={pu.turnout_pct}
          callStatus={pu.call_status}
          declaredByInec={false}
          status={effectiveStatus}
          sourceName={is_generated_demo ? demo_notice : pu.source_name}
          lastUpdatedWat={pu.updated_at_wat ?? race.last_updated_wat}
          partiesMap={partiesMap}
        />
      </SectionErrorBoundary>

      {/* Unit summary strip */}
      <section aria-label="Polling unit collation figures" className="border-t border-b border-[#EEEEEE] py-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-[13px] tabular-nums">
          <div>
            <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">Registered</p>
            <p className="font-bold text-[#333333]">{formatNumber(pu.registered_voters)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">Accredited</p>
            <p className="font-bold text-[#333333]">{formatNumber(pu.accredited_voters)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">Valid / Rejected</p>
            <p className="font-bold text-[#333333]">
              {formatNumber(pu.valid_votes)} / {formatNumber(pu.rejected_votes)}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.05em] text-[#666666]">Turnout</p>
            <p className="font-bold text-[#333333]">{formatPct(pu.turnout_pct)}</p>
          </div>
        </div>
      </section>

      {/* Focused Ward Map showing this Polling Unit dot */}
      {singleDirEntries.length > 0 && (
        <SectionErrorBoundary sectionName="polling unit location map">
          <ChoroplethMap
            title={`Location in ${wardName}`}
            geojsonUrl={`/geo/wards/${encodeURIComponent(stateSlug)}/${encodeURIComponent(lgaSlug)}.geojson`}
            units={mapUnits}
            unitKindLabel="Ward"
            focusUnitSlug={ward.slug || wardSlug}
            partiesMap={partiesMap}
            pollingUnits={singleDirEntries}
            seededPollingUnits={[pu]}
            showPollingUnitsToggle={false}
            defaultShowPollingUnits={true}
            hideTableOn404={true}
            mapSourceNote="Ward boundaries: GRID3 NGA Operational Wards v4.0, CIESIN Columbia University, CC BY-SA 4.0 · Polling units: INEC register (nigeria-inec-geo); coordinates via INEC PU locator (MIT)"
            onSelectUnit={() => {}}
          />
        </SectionErrorBoundary>
      )}

      <SectionErrorBoundary sectionName="polling unit sources">
        <SourcesPanel sources={sources} title={`Sources in ${wardName}`} />
      </SectionErrorBoundary>
    </div>
  );
}
