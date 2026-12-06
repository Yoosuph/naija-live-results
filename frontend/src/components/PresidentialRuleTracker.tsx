"use client";

import { AlertTriangle, CheckCircle2, Layers } from "lucide-react";
import { formatPct } from "@/lib/format";
import type { PresidentialRuleSummary } from "@/lib/types";
import { PartyChip } from "./StatusBadges";

interface PresidentialRuleTrackerProps {
  rule: PresidentialRuleSummary;
  selectedCandidateId: number | null;
  onToggleCandidateLayer: (candidateId: number | null) => void;
}

export function PresidentialRuleTracker({
  rule,
  selectedCandidateId,
  onToggleCandidateLayer,
}: PresidentialRuleTrackerProps) {
  return (
    <section
      aria-label="Presidential 25% win rule tracker"
      className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow text-[#E0221E]">03 · CONSTITUTION S.134(2) WIN TRACKER</p>
          <h2 className="text-lg sm:text-xl font-bold text-[#0E1F35] mt-0.5">
            25% Spread Requirement (24 of 37 Units)
          </h2>
          <p className="text-xs text-slate-600 mt-1 max-w-2xl">
            To win outright in the first round, a presidential candidate requires the highest
            national vote total <strong>and</strong> at least 25% of valid votes in at least two-thirds
            of the 37 units (36 states + FCT — noting INEC/judicial interpretation of FCT under
            Constitution s.134(2)).
          </p>
        </div>

        {selectedCandidateId !== null && (
          <button
            type="button"
            onClick={() => onToggleCandidateLayer(null)}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-[#0E1F35] border border-slate-300"
          >
            Clear map highlight
          </button>
        )}
      </div>

      {/* Runoff possible / Winner satisfies rule banner */}
      {rule.runoff_possible ? (
        <div
          role="status"
          className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 flex items-start gap-3 text-xs sm:text-sm text-amber-950"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-bold">Runoff possible</p>
            <p className="text-amber-900 mt-0.5">{rule.status_note}</p>
          </div>
        </div>
      ) : rule.winner_satisfies_rule ? (
        <div
          role="status"
          className="rounded-2xl bg-emerald-50 border border-emerald-300 px-4 py-3 flex items-start gap-3 text-xs sm:text-sm text-emerald-950"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-bold">Threshold met on current returns</p>
            <p className="text-emerald-900 mt-0.5">{rule.status_note}</p>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-600">
          {rule.status_note}
        </div>
      )}

      {/* Candidate progress bars */}
      <div className="space-y-3">
        {rule.candidates.map((cand) => {
          const progressPct = Math.min(100, (cand.states_25pct_count / rule.required_states) * 100);
          const isLayerActive = selectedCandidateId === cand.candidate_id;

          return (
            <div
              key={cand.candidate_id}
              className={`rounded-2xl border p-3.5 transition-colors ${
                isLayerActive
                  ? "border-[#0E1F35] bg-[#F9F8FA]"
                  : "border-slate-200 bg-white"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <PartyChip party={cand.party} color={cand.party_color} size="xs" />
                  <span className="font-bold text-sm text-[#0E1F35] truncate">{cand.name}</span>
                  <span className="text-xs text-slate-500 tabular-nums">
                    ({formatPct(cand.national_pct)} national)
                  </span>
                  {cand.has_plurality && (
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-sky-100 text-sky-900">
                      Plurality
                    </span>
                  )}
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                      cand.fct_25pct
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    FCT: {cand.fct_25pct ? "≥25%" : "<25%"}
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="text-xs sm:text-sm font-extrabold text-[#0E1F35] tabular-nums">
                    {cand.states_25pct_count} / {rule.required_states} needed
                  </span>
                  <button
                    type="button"
                    aria-pressed={isLayerActive}
                    onClick={() =>
                      onToggleCandidateLayer(isLayerActive ? null : cand.candidate_id)
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-colors ${
                      isLayerActive
                        ? "bg-[#0E1F35] text-white"
                        : "bg-slate-100 hover:bg-slate-200 text-[#0E1F35]"
                    }`}
                  >
                    <Layers className="w-3 h-3" aria-hidden="true" />
                    {isLayerActive ? "Map layer on" : "Show ≥25% on map"}
                  </button>
                </div>
              </div>

              <div className="mt-2.5 relative h-3 rounded-full bg-slate-100 overflow-hidden border border-slate-200">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: cand.party_color,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
