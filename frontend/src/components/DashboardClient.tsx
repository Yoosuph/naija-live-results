"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckSquare, Users, Vote } from "lucide-react";
import { useLiveResults } from "@/hooks/useLiveResults";
import { formatCompactNumber, formatNumber, formatPct } from "@/lib/format";
import type { ElectionItem, ResultsPayload } from "@/lib/types";
import { CandidateSummary } from "./CandidateSummary";
import { ChoroplethMap } from "./ChoroplethMap";
import { PresidentialRuleTracker } from "./PresidentialRuleTracker";
import { RaceSelectorBar } from "./RaceSelectorBar";
import { SourcesPanel } from "./SourcesPanel";
import { CallStatusBadge, DataStatusBadge } from "./StatusBadges";

interface DashboardClientProps {
  raceParam?: string | number | null;
  initialResults?: ResultsPayload | null;
  initialElections?: ElectionItem[];
}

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
    level: "national",
    initialResults,
    initialElections,
  });

  if (loading && !results) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-600">
        Loading live election results…
      </div>
    );
  }

  if (error && !results) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-sm text-red-800 space-y-2">
        <p className="font-bold">Unable to connect to the results API</p>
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

  const { race, summary, candidates, units, presidential_rule, sources } = results;
  const electionSlug = race.election_slug ?? "2027";
  const office = race.office;
  const isStateScopedRace = race.scope !== "national" && Boolean(race.state_slug);

  const statesWithResults = units.filter((u) => u.call_status !== "no_results").length;
  const statesCalledOrDeclared = units.filter(
    (u) => u.call_status === "called" || u.call_status === "declared"
  ).length;

  const highlight25Candidate =
    presidential_rule?.candidates.find((c) => c.candidate_id === highlight25CandidateId) ?? null;

  const allRaces = elections.flatMap((el) =>
    el.races.map((r) => ({ ...r, election_slug: el.slug, election_name: el.name }))
  );

  function handleSelectRace(nextElectionSlug: string, nextOffice: string, nextRaceId: number) {
    setHighlight25CandidateId(null);
    const base = `/${encodeURIComponent(nextElectionSlug)}/${encodeURIComponent(nextOffice)}`;
    if (nextOffice === "presidential") {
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
    <div className="space-y-6">
      <RaceSelectorBar
        elections={elections}
        activeRace={race}
        lastUpdatedWat={lastUpdatedWat}
        connectionMode={connectionMode}
        isPaused={isPaused}
        refreshing={refreshing}
        onTogglePause={togglePause}
        onRefreshNow={refreshNow}
        onSelectRace={handleSelectRace}
      />

      {/* Race Header Hero */}
      <section className="bg-[#0E1F35] text-white rounded-2xl p-5 sm:p-6 shadow-md">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div className="space-y-1.5">
            <p className="eyebrow text-[#E0221E]">01 · LIVE RESULTS</p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">{race.name}</h1>
            <p className="text-xs sm:text-sm text-slate-300">
              {race.election_name ?? "Nigeria General Election (Demo)"} · Collation Form EC8A–EC8E
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <CallStatusBadge status={race.declared_by_inec ? "declared" : summary.call_status} />
            <DataStatusBadge status={summary.status} sourceName={summary.source_name} />
          </div>
        </div>

        {/* Key Metrics Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <div className="flex items-center justify-between text-slate-300 text-xs">
              <span>Polling Units Reported</span>
              <CheckSquare className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
            </div>
            <p className="text-xl sm:text-2xl font-extrabold mt-1 tabular-nums">
              {formatPct(summary.reporting_pct)}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums mt-0.5">
              {formatNumber(summary.units_reported)} / {formatNumber(summary.units_expected)} PUs
            </p>
          </div>

          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <div className="flex items-center justify-between text-slate-300 text-xs">
              <span>{isStateScopedRace ? "Race Scope" : "States Collated / Called"}</span>
              <Vote className="w-4 h-4 text-sky-300" aria-hidden="true" />
            </div>
            <p className="text-xl sm:text-2xl font-extrabold mt-1 tabular-nums">
              {isStateScopedRace
                ? race.state_slug?.toUpperCase()
                : `${statesWithResults} / ${units.length || 37}`}
            </p>
            <p className="text-[11px] text-slate-300 mt-0.5">
              {isStateScopedRace
                ? "State-level contest"
                : `${statesCalledOrDeclared} called or declared`}
            </p>
          </div>

          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <div className="flex items-center justify-between text-slate-300 text-xs">
              <span>Voter Turnout</span>
              <Users className="w-4 h-4 text-amber-300" aria-hidden="true" />
            </div>
            <p className="text-xl sm:text-2xl font-extrabold mt-1 tabular-nums">
              {formatPct(summary.turnout_pct)}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums mt-0.5">
              {formatCompactNumber(summary.registered_voters)} registered
            </p>
          </div>

          <div className="bg-[#162A45] rounded-2xl p-3.5 border border-white/10">
            <div className="flex items-center justify-between text-slate-300 text-xs">
              <span>Valid &amp; Rejected Votes</span>
            </div>
            <p className="text-xl sm:text-2xl font-extrabold mt-1 tabular-nums">
              {formatCompactNumber(summary.valid_votes)}
            </p>
            <p className="text-[11px] text-slate-300 tabular-nums mt-0.5">
              {formatNumber(summary.rejected_votes)} rejected ballots
            </p>
          </div>
        </div>
      </section>

      {/* Mobile responsive layout: map then cards stacked on mobile; cards then map on lg+ */}
      <div className="flex flex-col gap-6">
        {/* Candidate Summary */}
        <div className="order-2 lg:order-1">
          <CandidateSummary
            candidates={candidates}
            validVotes={summary.valid_votes}
            callStatus={summary.call_status}
            declaredByInec={race.declared_by_inec}
          />
        </div>

        {/* National Choropleth (or State link for single-state races) */}
        <div className="order-1 lg:order-2">
          {isStateScopedRace && race.state_slug ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="eyebrow text-[#E0221E]">STATE CONSTITUENCY DRILL-DOWN</p>
                <h2 className="text-lg font-bold text-[#0E1F35] mt-0.5">
                  Inspect LGA-level map &amp; ward breakdown
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  This race covers {race.state_slug.toUpperCase()}. Open the state view to inspect
                  all LGAs, wards, and polling units.
                </p>
              </div>
              <Link
                href={`/${encodeURIComponent(electionSlug)}/${encodeURIComponent(
                  office
                )}/state/${encodeURIComponent(race.state_slug)}?race=${race.id}`}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0E1F35] hover:bg-[#162A45] text-white text-xs sm:text-sm font-semibold"
              >
                Open {race.state_slug.toUpperCase()} LGA Map
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <ChoroplethMap
              eyebrow="02B · NATIONAL CHOROPLETH (36 STATES + FCT)"
              title="Results by State & FCT"
              geojsonUrl="/geo/nigeria-states.geojson"
              units={units}
              unitKindLabel="State"
              highlight25Candidate={highlight25Candidate}
              onSelectUnit={handleSelectMapUnit}
            />
          )}
        </div>

        {/* Presidential 25% Rule Tracker */}
        {presidential_rule && (
          <div className="order-3">
            <PresidentialRuleTracker
              rule={presidential_rule}
              selectedCandidateId={highlight25CandidateId}
              onToggleCandidateLayer={setHighlight25CandidateId}
            />
          </div>
        )}

        {/* Key Races List */}
        <section className="order-4 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div>
            <p className="eyebrow text-[#E0221E]">04 · KEY RACES</p>
            <h2 className="text-lg sm:text-xl font-bold text-[#0E1F35] mt-0.5">
              All Tracked Elections &amp; Contests
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {allRaces.map((r) => {
              const isCurrent = r.id === race.id;
              const targetHref =
                r.state_slug && r.scope !== "national"
                  ? `/${encodeURIComponent(r.election_slug ?? "2027")}/${encodeURIComponent(
                      r.office
                    )}/state/${encodeURIComponent(r.state_slug)}?race=${r.id}`
                  : `/${encodeURIComponent(r.election_slug ?? "2027")}/${encodeURIComponent(
                      r.office
                    )}?race=${r.id}`;

              return (
                <Link
                  key={r.id}
                  href={targetHref}
                  className={`rounded-2xl p-4 border transition-all flex flex-col justify-between gap-3 ${
                    isCurrent
                      ? "bg-[#F9F8FA] border-[#E0221E] ring-1 ring-[#E0221E]/20"
                      : "bg-white border-slate-200 hover:border-[#0E1F35]/40 hover:shadow-xs"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {r.cycle ?? ""} {r.office}
                      </span>
                      <span className="text-xs font-bold text-[#0E1F35] tabular-nums">
                        {formatPct(r.reporting_pct, 0)} in
                      </span>
                    </div>
                    <h3 className="font-bold text-sm text-[#0E1F35] mt-2">{r.name}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {formatNumber(r.units_reported)} / {formatNumber(r.units_expected)} units
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                    <CallStatusBadge status={r.declared_by_inec ? "declared" : r.status} />
                    <span className="inline-flex items-center gap-1 font-semibold text-[#0E1F35]">
                      View <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Data Sources */}
        <div className="order-5">
          <SourcesPanel sources={sources} />
        </div>
      </div>
    </div>
  );
}
