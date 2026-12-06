import { ExternalLink } from "lucide-react";
import type { SourceSummary } from "@/lib/types";
import { DataStatusBadge } from "./StatusBadges";

export function SourcesPanel({
  sources,
  eyebrow = "05 · DATA PROVENANCE",
  title = "Contributing Sources & Verification Status",
}: {
  sources: SourceSummary[];
  eyebrow?: string;
  title?: string;
}) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
      <div>
        <p className="eyebrow text-[#E0221E]">{eyebrow}</p>
        <h2 className="text-lg font-bold text-[#0E1F35] mt-0.5">{title}</h2>
        <p className="text-xs text-slate-600 mt-1">
          Non-INEC feeds remain badged <strong>Unofficial</strong> until an editor verifies them
          against official INEC IReV Form EC8 sheets.
        </p>
      </div>

      {sources.length === 0 ? (
        <p className="text-xs text-slate-500">
          No external ingestion datapoints recorded for this unit yet (showing seeded collation
          baseline).
        </p>
      ) : (
        <div className="divide-y divide-slate-100">
          {sources.map((src) => {
            const overallStatus =
              src.conflict_count > 0
                ? "conflict"
                : src.unofficial_count > 0
                  ? "unofficial"
                  : "verified";
            return (
              <div
                key={src.source_id}
                className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs sm:text-sm"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#0E1F35]">{src.source_name}</span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {src.source_kind}
                    </span>
                    <DataStatusBadge status={overallStatus} />
                  </div>
                  <a
                    href={src.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#E0221E] break-all"
                  >
                    {src.source_url}
                    <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                  </a>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 shrink-0">
                  <span>
                    <strong className="text-emerald-700">{src.verified_count}</strong> verified
                  </span>
                  <span>
                    <strong className="text-amber-700">{src.unofficial_count}</strong> unofficial
                  </span>
                  {src.conflict_count > 0 && (
                    <span>
                      <strong className="text-[#E0221E]">{src.conflict_count}</strong> conflict
                    </span>
                  )}
                  <span className="text-slate-400">
                    {src.last_fetched_at_wat ?? src.last_fetched_at}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
