import { TrendingDown, TrendingUp } from "lucide-react";
import { formatNumber, formatPct, formatSignedPctDiff } from "@/lib/format";
import type { CallStatus, CandidateResult } from "@/lib/types";
import { CallStatusBadge, CandidateAvatar, PartyChip } from "./StatusBadges";

interface CandidateSummaryProps {
  candidates: CandidateResult[];
  validVotes: number;
  callStatus: CallStatus;
  declaredByInec: boolean;
  baselineLabel?: string;
}

export function CandidateSummary({
  candidates,
  validVotes,
  callStatus,
  declaredByInec,
  baselineLabel = "vs 2023 demo baseline",
}: CandidateSummaryProps) {
  const effectiveLeaderStatus: CallStatus = declaredByInec ? "declared" : callStatus;

  return (
    <section
      aria-label="Candidate vote totals"
      className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow text-[#E0221E]">02 · CANDIDATE STANDINGS</p>
          <h2 className="text-lg sm:text-xl font-bold text-[#0E1F35] mt-0.5">
            Vote Share &amp; Swing ({formatNumber(validVotes)} valid votes)
          </h2>
        </div>
        <CallStatusBadge status={effectiveLeaderStatus} />
      </div>

      {/* Big stacked national/unit vote percentage bar */}
      <div>
        <div
          className="h-5 w-full rounded-full bg-slate-100 overflow-hidden flex border border-slate-200"
          role="img"
          aria-label="Proportional candidate vote share bar"
        >
          {validVotes > 0 ? (
            candidates.map((c) =>
              c.pct > 0 ? (
                <div
                  key={c.id}
                  style={{ width: `${Math.max(c.pct, 0.8)}%`, backgroundColor: c.party_color }}
                  title={`${c.name} (${c.party}): ${formatPct(c.pct)}`}
                  className="h-full transition-all duration-500 border-r border-white/40 last:border-r-0"
                />
              ) : null
            )
          ) : (
            <div className="w-full h-full bg-slate-200" />
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          {candidates.map((c) => (
            <span key={c.id} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: c.party_color }}
              />
              <span className="font-semibold text-[#0E1F35]">{c.party}</span>
              <span>{formatPct(c.pct)}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Candidate Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {candidates.map((c) => {
          const isPositiveDiff = c.change_vs_previous_pct > 0;
          const isNegativeDiff = c.change_vs_previous_pct < 0;
          return (
            <article
              key={c.id}
              className={`rounded-2xl p-4 border transition-shadow ${
                c.is_leader
                  ? "bg-[#F9F8FA] border-[#0E1F35]/30 ring-1 ring-[#0E1F35]/10 shadow-xs"
                  : "bg-white border-slate-200"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <CandidateAvatar
                    initials={c.initials}
                    name={c.name}
                    color={c.party_color}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <PartyChip party={c.party} color={c.party_color} size="xs" />
                      {c.is_leader && effectiveLeaderStatus !== "no_results" && (
                        <CallStatusBadge status={effectiveLeaderStatus} />
                      )}
                    </div>
                    <h3 className="font-bold text-sm sm:text-base text-[#0E1F35] mt-1 truncate">
                      {c.name}
                    </h3>
                    <p className="text-[11px] text-slate-500 truncate">{c.party_name}</p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-2xl font-extrabold text-[#0E1F35] tabular-nums">
                    {formatPct(c.pct)}
                  </span>
                  <p className="text-xs font-semibold text-slate-600 tabular-nums mt-0.5">
                    {formatNumber(c.votes)} votes
                  </p>
                </div>

                <div className="text-right">
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums ${
                      isPositiveDiff
                        ? "text-emerald-700"
                        : isNegativeDiff
                          ? "text-[#E0221E]"
                          : "text-slate-500"
                    }`}
                  >
                    {isPositiveDiff && <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />}
                    {isNegativeDiff && <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />}
                    {formatSignedPctDiff(c.change_vs_previous_pct)}
                  </span>
                  <p className="text-[10px] text-slate-400">{baselineLabel}</p>
                </div>
              </div>

              {/* Candidate progress bar */}
              <div className="mt-3 h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.min(100, Math.max(0, c.pct))}%`,
                    backgroundColor: c.party_color,
                  }}
                />
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
