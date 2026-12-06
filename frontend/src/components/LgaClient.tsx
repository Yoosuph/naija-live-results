"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  Pause,
  Play,
  Radio,
  RefreshCw,
} from "lucide-react";
import { useLiveResults } from "@/hooks/useLiveResults";
import { formatCompactNumber, formatNumber, formatPct } from "@/lib/format";
import type { ResultsPayload } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { SourcesPanel } from "./SourcesPanel";
import { CallStatusBadge, DataStatusBadge, PartyChip } from "./StatusBadges";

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
  const [expandedWards, setExpandedWards] = useState<Record<string, boolean>>({});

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
    level: "lga",
    stateSlug,
    lgaSlug,
    initialResults,
  });

  function toggleWard(wardSlug: string) {
    setExpandedWards((prev) => ({ ...prev, [wardSlug]: !prev[wardSlug] }));
  }

  if (loading && !results) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-600">
        Loading LGA &amp; ward results…
      </div>
    );
  }

  if (error && !results) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-sm text-red-800 space-y-2">
        <p className="font-bold">Unable to load LGA results</p>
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

  const { race, state, lga, summary, candidates, units, sources } = results;
  const stateName = state?.name ?? stateSlug;
  const lgaName = lga?.name ?? summary.name ?? lgaSlug;
  const raceQuery = `?race=${race.id}`;
  const nationalUrl = `/${encodeURIComponent(electionSlug)}/${encodeURIComponent(office)}${raceQuery}`;
  const stateUrl = `${nationalUrl.split("?")[0]}/state/${encodeURIComponent(stateSlug)}${raceQuery}`;

  return (
    <div className="space-y-6">
      {/* Breadcrumbs & Live status */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
          <Link
            href={stateUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 font-semibold text-[#0E1F35]"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to {stateName}
          </Link>

          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-slate-600">
            <Link href={nationalUrl} className="hover:text-[#E0221E] font-medium">
              Nigeria
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <Link href={stateUrl} className="hover:text-[#E0221E] font-medium">
              {stateName}
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span className="font-bold text-[#0E1F35]">{lgaName}</span>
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

      {/* LGA Summary Hero */}
      <section className="bg-[#0E1F35] text-white rounded-2xl p-5 sm:p-6 shadow-md">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <p className="eyebrow text-[#E0221E]">LGA COLLATION · {stateName.toUpperCase()}</p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-0.5">
              {lgaName} LGA — {race.name}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Registration Areas (Wards) &amp; Polling Unit Form EC8A tallies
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
            <p className="text-xs text-slate-300">Wards (RAs)</p>
            <p className="text-xl font-extrabold mt-1 tabular-nums">{units.length}</p>
            <p className="text-[11px] text-slate-300">Expand row for PUs</p>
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
        </div>
      </section>

      <CandidateSummary
        candidates={candidates}
        validVotes={summary.valid_votes}
        callStatus={summary.call_status}
        declaredByInec={race.declared_by_inec}
        baselineLabel="vs 2023 baseline"
      />

      {/* Note about ward boundaries */}
      <div className="rounded-2xl bg-slate-100 border border-slate-200 px-4 py-3 flex items-start gap-2.5 text-xs text-slate-700">
        <Info className="w-4 h-4 text-[#0E1F35] shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          Ward polygon geometries are not included in this build (GRID3 ward boundaries may be added
          in a future phase), so wards and individual polling units are presented as expandable
          tables below.
        </p>
      </div>

      {/* Wards Table expanding to Polling Units */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="eyebrow text-[#E0221E]">03 · WARDS &amp; POLLING UNITS</p>
            <h2 className="text-lg font-bold text-[#0E1F35] mt-0.5">
              Registration Areas in {lgaName} ({units.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              const anyClosed = units.some((w) => !expandedWards[w.slug]);
              const next: Record<string, boolean> = {};
              for (const w of units) next[w.slug] = anyClosed;
              setExpandedWards(next);
            }}
            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-[#0E1F35]"
          >
            {units.some((w) => !expandedWards[w.slug]) ? "Expand all wards" : "Collapse all wards"}
          </button>
        </div>

        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pr-3">Ward / Polling Unit</th>
                <th className="py-2.5 px-3">Leader</th>
                <th className="py-2.5 px-3 text-right">Lead %</th>
                <th className="py-2.5 px-3 text-right">Valid Votes</th>
                <th className="py-2.5 px-3 text-right">Reporting</th>
                <th className="py-2.5 px-3">Source</th>
                <th className="py-2.5 pl-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {units.map((ward) => {
                const isOpen = Boolean(expandedWards[ward.slug]);
                const pus = ward.polling_units ?? [];
                return (
                  <Fragment key={ward.slug}>
                    <tr className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 pr-3 font-semibold text-[#0E1F35]">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggleWard(ward.slug)}
                          className="inline-flex items-center gap-2 text-left hover:text-[#E0221E]"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-[#E0221E]" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400" />
                          )}
                          <span>{ward.name}</span>
                          <span className="text-[11px] font-medium text-slate-500">
                            ({pus.length} PUs)
                          </span>
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        {ward.leader_party ? (
                          <PartyChip
                            party={ward.leader_party}
                            color={ward.leader_color}
                            size="xs"
                          />
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold tabular-nums">
                        {ward.call_status === "no_results" ? "—" : formatPct(ward.leader_pct)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">
                        {formatNumber(ward.valid_votes)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">
                        {ward.units_reported}/{ward.units_expected} ({formatPct(ward.reporting_pct, 0)})
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        {ward.source_url ? (
                          <a
                            href={ward.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 hover:text-[#E0221E] underline-offset-2 hover:underline"
                          >
                            {ward.source_name ?? ward.source_id}
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ) : (
                          ward.source_name ?? "—"
                        )}
                      </td>
                      <td className="py-3 pl-3">
                        <DataStatusBadge status={ward.status} />
                      </td>
                    </tr>

                    {isOpen && (
                      <tr className="bg-[#F9F8FA]">
                        <td colSpan={7} className="px-4 py-3">
                          {pus.length === 0 ? (
                            <p className="text-xs text-slate-500">No polling units recorded.</p>
                          ) : (
                            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                                    <th className="py-2 px-3">Polling Unit</th>
                                    <th className="py-2 px-3">Leader</th>
                                    <th className="py-2 px-3">Party Votes</th>
                                    <th className="py-2 px-3 text-right">Valid / Rej</th>
                                    <th className="py-2 px-3">Source</th>
                                    <th className="py-2 px-3">Status</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {pus.map((pu) => (
                                    <tr key={pu.slug} className="hover:bg-slate-50">
                                      <td className="py-2 px-3 font-medium text-[#0E1F35]">
                                        <span className="font-mono text-[11px] text-slate-500 mr-1.5">
                                          {pu.pu_code}
                                        </span>
                                        {pu.name}
                                      </td>
                                      <td className="py-2 px-3">
                                        {pu.leader_party ? (
                                          <PartyChip
                                            party={pu.leader_party}
                                            color={pu.leader_color}
                                            size="xs"
                                          />
                                        ) : (
                                          "—"
                                        )}
                                      </td>
                                      <td className="py-2 px-3 text-slate-600 tabular-nums">
                                        {Object.entries(pu.votes_by_party)
                                          .sort((a, b) => b[1] - a[1])
                                          .slice(0, 4)
                                          .map(([p, v]) => `${p}: ${formatNumber(v)}`)
                                          .join(" · ") || "—"}
                                      </td>
                                      <td className="py-2 px-3 text-right tabular-nums">
                                        {formatNumber(pu.valid_votes)} /{" "}
                                        <span className="text-slate-500">
                                          {formatNumber(pu.rejected_votes)}
                                        </span>
                                      </td>
                                      <td className="py-2 px-3 text-slate-600">
                                        {pu.source_url ? (
                                          <a
                                            href={pu.source_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 hover:text-[#E0221E]"
                                          >
                                            {pu.source_name ?? pu.source_id}
                                            <ExternalLink className="w-3 h-3" />
                                          </a>
                                        ) : (
                                          pu.source_name ?? "—"
                                        )}
                                      </td>
                                      <td className="py-2 px-3">
                                        <DataStatusBadge status={pu.status} />
                                      </td>
                                    </tr>
                                  ))}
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
      </section>

      <SourcesPanel
        sources={sources}
        eyebrow="04 · LGA DATA PROVENANCE"
        title={`Sources Reporting in ${lgaName} LGA`}
      />
    </div>
  );
}
