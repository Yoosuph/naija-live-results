"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpDown, ChevronRight, Pause, Play, Radio, RefreshCw } from "lucide-react";
import { useLiveResults } from "@/hooks/useLiveResults";
import { formatCompactNumber, formatNumber, formatPct } from "@/lib/format";
import type { ResultsPayload } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { SourcesPanel } from "./SourcesPanel";
import { CallStatusBadge, DataStatusBadge, PartyChip } from "./StatusBadges";

interface StateClientProps {
  electionSlug: string;
  office: string;
  stateSlug: string;
  raceParam?: string | number | null;
  initialResults?: ResultsPayload | null;
}

type LgaSortKey = "name" | "leader_pct" | "margin_pct" | "valid_votes" | "reporting_pct";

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
    loading,
    refreshing,
    error,
    lastUpdatedWat,
    isPaused,
    connectionMode,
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
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-600">
        Loading state results…
      </div>
    );
  }

  if (error && !results) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-sm text-red-800 space-y-2">
        <p className="font-bold">Unable to load state results</p>
        <p>{error}</p>
        <button
          type="button"
          onClick={refreshNow}
          className="px-4 py-2 rounded-xl bg-[#0E1F35] text-white text-xs font-semibold"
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

  function goToLga(lgaSlug: string) {
    router.push(
      `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}/state/${encodeURIComponent(
        stateSlug
      )}/lga/${encodeURIComponent(lgaSlug)}${raceQuery}`
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumbs + Back + Live status */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
          <Link
            href={backUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 font-semibold text-[#0E1F35]"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back
          </Link>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-slate-600">
            <Link href={backUrl} className="hover:text-[#E0221E] font-medium">
              Nigeria
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span className="font-bold text-[#0E1F35]">{stateName}</span>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
            <span
              className={`w-2 h-2 rounded-full ${
                isPaused ? "bg-slate-400" : "bg-[#10B981] animate-pulse"
              }`}
            />
            <Radio className="w-3.5 h-3.5" aria-hidden="true" />
            {isPaused ? "Paused" : connectionMode === "sse" ? "Live (SSE)" : "Live (30s poll)"}
          </span>
          <span className="text-slate-600 tabular-nums">
            Last updated <strong className="text-[#0E1F35]">{lastUpdatedWat}</strong>
          </span>
          <button
            type="button"
            onClick={togglePause}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-slate-300 font-semibold text-[#0E1F35]"
          >
            {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {isPaused ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            onClick={refreshNow}
            disabled={refreshing}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-slate-300 font-semibold text-[#0E1F35]"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* State Summary Hero */}
      <section className="bg-[#0E1F35] text-white rounded-2xl p-5 sm:p-6 shadow-md">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <p className="eyebrow text-[#E0221E]">STATE RESULTS · {state?.iso ?? ""}</p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-0.5">
              {stateName} — {race.name}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Collation across {units.length} Local Government Areas (Form EC8C → EC8D)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CallStatusBadge status={summary.call_status} />
            <DataStatusBadge status={summary.status} sourceName={summary.source_name} />
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <p className="text-xs text-slate-300">PUs Reporting</p>
            <p className="text-xl font-extrabold mt-1 tabular-nums">
              {formatPct(summary.reporting_pct)}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums">
              {formatNumber(summary.units_reported)} / {formatNumber(summary.units_expected)}
            </p>
          </div>
          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <p className="text-xs text-slate-300">Turnout</p>
            <p className="text-xl font-extrabold mt-1 tabular-nums">
              {formatPct(summary.turnout_pct)}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums">
              {formatCompactNumber(summary.registered_voters)} registered
            </p>
          </div>
          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <p className="text-xs text-slate-300">Valid Votes</p>
            <p className="text-xl font-extrabold mt-1 tabular-nums">
              {formatNumber(summary.valid_votes)}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums">
              {formatNumber(summary.rejected_votes)} rejected
            </p>
          </div>
          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <p className="text-xs text-slate-300">Lead Margin</p>
            <p className="text-xl font-extrabold mt-1 tabular-nums">
              {summary.call_status === "no_results" ? "—" : `+${formatPct(summary.margin_pct)}`}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums">
              {formatNumber(summary.margin_votes)} votes
            </p>
          </div>
        </div>
      </section>

      {/* Mobile: Map first, then candidate cards */}
      <div className="flex flex-col gap-6">
        <div className="order-1 lg:order-2">
          <ChoroplethMap
            eyebrow="02 · LGA CHOROPLETH"
            title={`${stateName} Local Government Areas (${units.length})`}
            geojsonUrl={`/geo/states/${encodeURIComponent(stateSlug)}.geojson`}
            units={units}
            unitKindLabel="LGA"
            onSelectUnit={goToLga}
          />
        </div>

        <div className="order-2 lg:order-1">
          <CandidateSummary
            candidates={candidates}
            validVotes={summary.valid_votes}
            callStatus={summary.call_status}
            declaredByInec={race.declared_by_inec}
            baselineLabel="vs 2023 state baseline"
          />
        </div>
      </div>

      {/* Sortable LGA Table */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="eyebrow text-[#E0221E]">03 · LGA BREAKDOWN TABLE</p>
            <h2 className="text-lg font-bold text-[#0E1F35] mt-0.5">
              All LGAs in {stateName} ({sortedLgas.length})
            </h2>
          </div>

          <input
            type="search"
            value={lgaFilter}
            onChange={(e) => setLgaFilter(e.target.value)}
            placeholder="Filter LGAs…"
            aria-label="Filter LGAs by name"
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#E0221E]"
          />
        </div>

        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("name")}
                    className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                  >
                    LGA <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">Leader</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("leader_pct")}
                    className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                  >
                    Lead % <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("margin_pct")}
                    className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                  >
                    Margin <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("valid_votes")}
                    className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                  >
                    Valid Votes <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort("reporting_pct")}
                    className="inline-flex items-center gap-1 font-bold hover:text-[#0E1F35]"
                  >
                    Reporting <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 pl-3">Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedLgas.map((u) => (
                <tr key={u.slug} className="hover:bg-slate-50 transition-colors">
                  <td className="py-2.5 pr-3 font-semibold text-[#0E1F35]">
                    <Link
                      href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                        office
                      )}/state/${encodeURIComponent(stateSlug)}/lga/${encodeURIComponent(
                        u.slug
                      )}${raceQuery}`}
                      className="inline-flex items-center gap-1 hover:text-[#E0221E] hover:underline"
                    >
                      {u.name}
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </Link>
                  </td>
                  <td className="py-2.5 px-3">
                    {u.leader_party ? (
                      <PartyChip party={u.leader_party} color={u.leader_color} size="xs" />
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                    {u.call_status === "no_results" ? "—" : formatPct(u.leader_pct)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                    {u.call_status === "no_results" ? "—" : `+${formatPct(u.margin_pct)}`}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">
                    {formatNumber(u.valid_votes)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">
                    {formatPct(u.reporting_pct, 0)}
                  </td>
                  <td className="py-2.5 pl-3">
                    <DataStatusBadge status={u.status} sourceName={u.source_name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <SourcesPanel
        sources={sources}
        eyebrow="04 · STATE DATA PROVENANCE"
        title={`Sources Reporting in ${stateName}`}
      />
    </div>
  );
}
