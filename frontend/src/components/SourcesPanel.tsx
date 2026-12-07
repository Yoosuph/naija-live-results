import type { SourceSummary } from "@/lib/types";
import { DataStatusText } from "./StatusBadges";

export function SourcesPanel({
  sources,
  title = "Sources & Verification",
}: {
  sources: SourceSummary[];
  title?: string;
}) {
  return (
    <section aria-label={title}>
      <h3 className="text-[19.6px] font-bold text-[#333333] dotted-line pb-1 mb-2">
        {title}
      </h3>
      <p className="text-[12px] text-[#787878] mb-3">
        Results from monitored sources publish automatically after automatic checks, labelled{" "}
        <strong>Unofficial</strong> with their source until INEC declares; bad data is
        quarantined automatically and conflicts are resolved by a fixed rule.
      </p>

      {sources.length === 0 ? (
        <p className="text-[12px] text-[#787878]">
          No external ingestion datapoints recorded for this unit yet (showing seeded collation
          baseline).
        </p>
      ) : (
        <div className="divide-y divide-[#EEEEEE]">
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
                className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[12.6px]"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-bold text-[#333333]">{src.source_name}</span>
                    <span className="text-[10px] uppercase tracking-[0.05em] text-[#787878]">
                      {src.source_kind}
                    </span>
                    <DataStatusText status={overallStatus} />
                  </div>
                  <a
                    href={src.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[12px] text-[#4774CC] hover:underline break-all"
                  >
                    {src.source_url}
                  </a>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#666666] tabular-nums shrink-0">
                  <span>{src.verified_count} verified</span>
                  <span>{src.unofficial_count} unofficial</span>
                  {src.conflict_count > 0 && (
                    <span className="text-[#B5443B] font-semibold">
                      {src.conflict_count} conflict
                    </span>
                  )}
                  <span className="text-[#999999]">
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
