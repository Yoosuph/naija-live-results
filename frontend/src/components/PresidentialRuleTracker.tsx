"use client";

import { resolvePartyColors } from "@/lib/colors";
import { formatPct } from "@/lib/format";
import type { PartyMeta, PresidentialRuleSummary } from "@/lib/types";

interface PresidentialRuleTrackerProps {
  rule: PresidentialRuleSummary;
  selectedCandidateId: number | null;
  onToggleCandidateLayer: (candidateId: number | null) => void;
  partiesMap?: Record<string, PartyMeta>;
}

export function PresidentialRuleTracker({
  rule,
  selectedCandidateId,
  onToggleCandidateLayer,
  partiesMap,
}: PresidentialRuleTrackerProps) {
  const thresholdMarkerLeft = `${(rule.required_states / rule.total_states) * 100}%`;

  return (
    <section aria-label="Presidential 25% win rule tracker">
      <div className="dotted-line pb-1 mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[19.6px] font-bold text-[#333333]">
          Constitution s.134(2) 25% spread requirement
        </h3>
        {selectedCandidateId !== null && (
          <button
            type="button"
            onClick={() => onToggleCandidateLayer(null)}
            className="text-[12px] text-[#4774CC] hover:underline cursor-pointer"
          >
            Clear map highlight
          </button>
        )}
      </div>

      <p className="text-[13px] text-[#666666] mb-3 max-w-3xl">
        To win outright in the first round, a presidential candidate requires the highest national
        vote total <strong>and</strong> at least 25% of valid votes in at least{" "}
        {rule.required_states} of {rule.total_states} units (36 states + FCT — noting INEC/judicial
        interpretation of FCT under Constitution s.134(2)).
      </p>

      {/* Status note */}
      <div role="status" className="text-[13px] mb-4">
        {rule.runoff_possible ? (
          <p className="text-[#8A5A00]">
            <strong className="uppercase tracking-[0.04em] mr-1.5">Runoff possible:</strong>
            {rule.status_note}
          </p>
        ) : rule.winner_satisfies_rule ? (
          <p className="text-[#333333]">
            <strong>✓ Threshold met on current returns:</strong> {rule.status_note}
          </p>
        ) : (
          <p className="text-[#666666]">{rule.status_note}</p>
        )}
      </div>

      {/* Candidate 25% table */}
      <div className="table-scroll overflow-x-auto">
        <table className="w-full border-collapse text-left text-[12.6px]">
          <thead>
            <tr className="border-b-2 border-[#EEEEEE] text-[11px] uppercase tracking-[0.05em] text-[#666666]">
              <th className="py-2 pr-2 font-normal">Candidate</th>
              <th className="py-2 px-2 text-right font-normal">Nat %</th>
              <th className="py-2 px-3 font-normal min-w-[180px] hidden md:table-cell">
                Units ≥25% (24 needed)
              </th>
              <th className="py-2 px-2 text-right font-normal">25% Units</th>
              <th className="py-2 px-2 text-center font-normal hidden sm:table-cell">FCT</th>
              <th className="py-2 pl-2 text-right font-normal">Map</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EEEEEE]">
            {rule.candidates.map((cand) => {
              const { color, tint } = resolvePartyColors(
                cand.party,
                partiesMap,
                cand.party_color,
                cand.party_tint
              );
              const barWidth = Math.min(100, (cand.states_25pct_count / rule.total_states) * 100);
              const isLayerActive = selectedCandidateId === cand.candidate_id;

              return (
                <tr
                  key={cand.candidate_id}
                  style={isLayerActive ? { backgroundColor: tint } : undefined}
                >
                  <td className="py-2.5 pr-2">
                    <div className="inline-flex items-center gap-2">
                      <span className="w-2.5 h-2.5 shrink-0" style={{ backgroundColor: color }} />
                      <span className="font-semibold text-[#333333]">{cand.name}</span>
                      {cand.has_plurality && (
                        <span className="text-[10px] uppercase tracking-[0.04em] text-[#666666] hidden sm:inline">
                          (Plurality)
                        </span>
                      )}
                    </div>
                    <div className="md:hidden mt-1.5 relative h-[8px] w-full bg-[#DDDDDD]">
                      <div
                        className="h-full"
                        style={{ width: `${barWidth}%`, backgroundColor: color }}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute top-[-1px] bottom-[-1px] w-[1px] bg-[#333333]"
                        style={{ left: thresholdMarkerLeft }}
                      />
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-right tabular-nums text-[#333333] whitespace-nowrap">
                    {formatPct(cand.national_pct)}
                  </td>
                  <td className="py-2.5 px-3 hidden md:table-cell">
                    <div className="relative h-[10px] w-full bg-[#DDDDDD]">
                      <div
                        className="h-full"
                        style={{ width: `${barWidth}%`, backgroundColor: color }}
                      />
                      <span
                        aria-hidden="true"
                        title="24-unit threshold"
                        className="absolute top-[-2px] bottom-[-2px] w-[1px] bg-[#333333]"
                        style={{ left: thresholdMarkerLeft }}
                      />
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-right tabular-nums font-bold text-[#333333] whitespace-nowrap">
                    {cand.states_25pct_count} / {rule.required_states}
                  </td>
                  <td className="py-2.5 px-2 text-center tabular-nums text-[12px] text-[#333333] hidden sm:table-cell">
                    {cand.fct_25pct ? "✓ ≥25%" : "<25%"}
                  </td>
                  <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      aria-pressed={isLayerActive}
                      onClick={() =>
                        onToggleCandidateLayer(isLayerActive ? null : cand.candidate_id)
                      }
                      className={`px-2 py-0.5 rounded-[2px] border text-[11px] font-semibold cursor-pointer ${
                        isLayerActive
                          ? "bg-[#333333] text-white border-[#333333]"
                          : "bg-white text-[#333333] border-[#CCCCCC] hover:border-[#333333]"
                      }`}
                    >
                      <span className="sm:hidden">{isLayerActive ? "On" : "Map"}</span>
                      <span className="hidden sm:inline">
                        {isLayerActive ? "Map layer on" : "Show ≥25% on map"}
                      </span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
