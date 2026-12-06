"use client";

import { useBarReady } from "@/hooks/useBarReady";
import { resolvePartyColors } from "@/lib/colors";
import { AnimatedNumber } from "./AnimatedNumber";
import { formatNumber, formatPct, formatSignedPctDiff } from "@/lib/format";
import type { CallStatus, CandidateResult, PartyMeta, PresidentialRuleSummary } from "@/lib/types";
import { DataStatusText } from "./StatusBadges";

interface CandidateSummaryProps {
  title?: string;
  candidates: CandidateResult[];
  validVotes: number;
  rejectedVotes?: number;
  registeredVoters?: number;
  unitsReported?: number;
  unitsExpected?: number;
  reportingPct?: number;
  turnoutPct?: number;
  callStatus: CallStatus;
  declaredByInec: boolean;
  status?: string;
  sourceName?: string | null;
  lastUpdatedWat?: string | null;
  partiesMap?: Record<string, PartyMeta>;
  baselineLabel?: string;
}

export function NationalSummaryBar({
  officeTitle = "President",
  candidates,
  validVotes,
  reportingPct,
  unitsReported,
  unitsExpected,
  turnoutPct,
  callStatus,
  declaredByInec,
  presidentialRule,
  partiesMap,
}: {
  officeTitle?: string;
  candidates: CandidateResult[];
  validVotes: number;
  reportingPct: number;
  unitsReported: number;
  unitsExpected: number;
  turnoutPct: number;
  callStatus: CallStatus;
  declaredByInec: boolean;
  presidentialRule?: PresidentialRuleSummary | null;
  partiesMap?: Record<string, PartyMeta>;
}) {
  const isCalled = declaredByInec || callStatus === "called" || callStatus === "declared";
  const topCandidates = candidates.slice(0, 4);
  const qualifierSummary =
    presidentialRule?.candidates
      .filter((c) => c.states_25pct_count > 0)
      .slice(0, 3)
      .map((c) => `${c.party} (${c.states_25pct_count}/24)`)
      .join(", ") ?? "";
  const barsReady = useBarReady();

  return (
    <section aria-label="National race summary">
      <h2 className="text-[16.4px] font-bold text-[#333333] text-center mb-2">
        {officeTitle}
      </h2>

      {/* Party acronyms + big percentages */}
      <div className="flex flex-wrap items-end justify-center gap-x-7 gap-y-2 mb-2">
        {topCandidates.map((c) => {
          const { color } = resolvePartyColors(c.party, partiesMap, c.party_color, c.party_tint);
          const showCheck = c.is_leader && isCalled;
          return (
            <div key={c.id} className="text-center">
              <div
                className="text-[13.5px] font-bold uppercase tracking-[0.02em]"
                style={{ color }}
              >
                {c.party}
                {showCheck ? " ✓" : ""}
              </div>
              <div
                className="text-[24px] sm:text-[26px] font-bold leading-tight tabular-nums"
                style={{ color }}
              >
                <AnimatedNumber value={c.pct} format={formatPct} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Single thin horizontal stacked bar */}
      <div
        className="relative h-[14px] w-full bg-[#DDDDDD] flex overflow-hidden"
        role="img"
        aria-label="National vote share distribution bar"
      >
        {validVotes > 0 &&
          candidates.map((c) => {
            if (c.pct <= 0) return null;
            const { color } = resolvePartyColors(c.party, partiesMap, c.party_color, c.party_tint);
            return (
              <div
                key={c.id}
                style={{ width: barsReady ? `${c.pct}%` : "0%", backgroundColor: color }}
                title={`${c.name} (${c.party}): ${formatPct(c.pct)}`}
                className="vote-bar-fill h-full border-r border-white last:border-r-0"
              />
            );
          })}
        {/* 50% plurality threshold marker */}
        <span
          aria-hidden="true"
          className="absolute top-0 bottom-0 left-1/2 w-[1px] bg-[#333333]"
        />
      </div>

      {/* Caption */}
      <p className="text-[12px] text-[#666666] text-center mt-2 tabular-nums">
        Needs most votes and 25% in 24 of 37 units · {formatPct(reportingPct)} PUs reporting (
        {formatNumber(unitsReported)} / {formatNumber(unitsExpected)}) · Turnout{" "}
        {formatPct(turnoutPct)}
      </p>
      {qualifierSummary && (
        <p className="text-[12px] text-[#666666] text-center mt-0.5 tabular-nums">
          Candidates with ≥25% in states: {qualifierSummary}
        </p>
      )}
    </section>
  );
}

export function CandidateSummary({
  title,
  candidates,
  validVotes,
  rejectedVotes = 0,
  unitsReported,
  unitsExpected,
  reportingPct,
  turnoutPct,
  callStatus,
  declaredByInec,
  status,
  sourceName,
  lastUpdatedWat,
  partiesMap,
  baselineLabel = "vs 2023",
}: CandidateSummaryProps) {
  const effectiveStatus: CallStatus = declaredByInec ? "declared" : callStatus;
  const isCalled = effectiveStatus === "called" || effectiveStatus === "declared";
  const leader = candidates.find((c) => c.is_leader) ?? candidates[0];

  const mainCandidates = candidates.filter((c) => c.pct >= 1 || c.is_leader);
  const minorCandidates = candidates.filter((c) => c.pct < 1 && !c.is_leader);
  const otherVotes = minorCandidates.reduce((acc, c) => acc + c.votes, 0);
  const otherPct =
    validVotes > 0 ? Math.round((otherVotes / validVotes) * 1000) / 10 : 0;
  const barsReady = useBarReady();

  return (
    <section aria-label="Candidate results table">
      {title && (
        <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-2">
          {title}
        </h3>
      )}

      <div className="table-scroll overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[#EEEEEE] text-[11px] font-normal uppercase tracking-[0.05em] text-[#666666]">
              <th className="py-1.5 pr-3 font-normal">Candidate</th>
              <th className="py-1.5 px-3 text-right font-normal w-24">Percent</th>
              <th className="py-1.5 px-3 text-right font-normal w-28">Votes</th>
              <th className="py-1.5 pl-3 text-right font-normal w-24 hidden sm:table-cell">
                {baselineLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {mainCandidates.map((c) => {
              const { color, tint } = resolvePartyColors(
                c.party,
                partiesMap,
                c.party_color,
                c.party_tint
              );
              const isWinnerRow = c.is_leader && isCalled;
              const isLeaderRow = c.is_leader && effectiveStatus !== "no_results";

              return (
                <tr
                  key={c.id}
                  style={isWinnerRow ? { backgroundColor: tint } : undefined}
                  className="news-row border-b border-[#EEEEEE]"
                >
                  <td colSpan={4} className="p-0">
                    <div className="grid grid-cols-[1fr_5.5rem_6.5rem] sm:grid-cols-[1fr_6rem_7rem_6rem] items-center min-h-[38px]">
                      <div className="py-2 pr-3 pl-1 text-[12.6px] text-[#000000]">
                        <span className={isLeaderRow ? "font-bold" : "font-normal"}>
                          {c.name}
                        </span>
                        {!c.name.includes(`(${c.party})`) && (
                          <span className="text-[#666666]"> ({c.party})</span>
                        )}
                        {isWinnerRow && (
                          <span className="ml-1.5 font-bold text-[#333333]" aria-label="Winner">
                            ✓
                          </span>
                        )}
                      </div>
                      <div className="py-2 px-3 text-right text-[12.6px] tabular-nums text-[#000000]">
                        <AnimatedNumber value={c.pct} format={formatPct} />
                      </div>
                      <div className="py-2 px-3 text-right text-[12.6px] tabular-nums text-[#000000]">
                        <AnimatedNumber value={c.votes} format={(n) => formatNumber(Math.round(n))} />
                      </div>
                      <div className="py-2 pl-3 pr-1 text-right text-[11px] tabular-nums text-[#666666] hidden sm:block">
                        {c.has_prior_baseline === false
                          ? "—"
                          : formatSignedPctDiff(c.change_vs_previous_pct)}
                      </div>
                    </div>
                    {/* 4px party bar under every candidate row */}
                    <div className="w-full h-[4px] bg-transparent">
                      <div
                        className="vote-bar-fill h-[4px]"
                        style={{
                          width: barsReady
                            ? `${Math.min(100, Math.max(c.pct > 0 ? 0.5 : 0, c.pct))}%`
                            : "0%",
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}

            {minorCandidates.length > 0 && (
              <tr className="border-b border-[#EEEEEE]">
                <td colSpan={4} className="p-0">
                  <div className="grid grid-cols-[1fr_5.5rem_6.5rem] sm:grid-cols-[1fr_6rem_7rem_6rem] items-center min-h-[36px] text-[12.6px] text-[#666666]">
                    <div className="py-2 pr-3 pl-1">Other candidates</div>
                    <div className="py-2 px-3 text-right tabular-nums">
                      {formatPct(otherPct)}
                    </div>
                    <div className="py-2 px-3 text-right tabular-nums">
                      {formatNumber(otherVotes)}
                    </div>
                    <div className="py-2 pl-3 pr-1 text-right hidden sm:block">—</div>
                  </div>
                  <div className="w-full h-[4px] bg-transparent">
                    <div
                      className="vote-bar-fill h-[4px] bg-[#8C8C8C]"
                      style={{ width: barsReady ? `${Math.min(100, Math.max(0, otherPct))}%` : "0%" }}
                    />
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Table footnote */}
      <div className="mt-2 text-[12px] text-[#787878] flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>Results shown are DEMO</span>
        {lastUpdatedWat && (
          <>
            <span>•</span>
            <span className="tabular-nums">Last updated: {lastUpdatedWat}</span>
          </>
        )}
        {leader && effectiveStatus !== "no_results" && (
          <>
            <span>•</span>
            <span>
              {effectiveStatus === "declared"
                ? `Declared by INEC: ${leader.name}`
                : effectiveStatus === "called"
                  ? `Winner projected: ${leader.name}`
                  : effectiveStatus === "too_early_to_call"
                    ? "Too early to call"
                    : `Leading: ${leader.name}`}
            </span>
          </>
        )}
        {reportingPct !== undefined && unitsReported !== undefined && unitsExpected !== undefined && (
          <>
            <span>•</span>
            <span className="tabular-nums">
              {formatPct(reportingPct)} reporting ({formatNumber(unitsReported)}/
              {formatNumber(unitsExpected)} PUs)
            </span>
          </>
        )}
        {turnoutPct !== undefined && (
          <>
            <span>•</span>
            <span className="tabular-nums">
              {formatNumber(validVotes)} valid / {formatNumber(rejectedVotes)} rejected ·{" "}
              {formatPct(turnoutPct)} turnout
            </span>
          </>
        )}
        {status && (
          <>
            <span>•</span>
            <DataStatusText status={status} sourceName={sourceName} />
          </>
        )}
      </div>
    </section>
  );
}
