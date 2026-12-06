"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { fetchStateHistory } from "@/lib/api";
import { resolvePartyColors } from "@/lib/colors";
import { formatPct, formatSignedPctDiff } from "@/lib/format";
import type { PartyMeta, StateHistoryEntry, StateHistoryPayload } from "@/lib/types";

interface StateHistorySectionProps {
  stateSlug: string;
  stateName: string;
  defaultOffice?: "presidential" | "governorship";
  initialHistory?: StateHistoryPayload | null;
  partiesMap?: Record<string, PartyMeta>;
}

export function StateHistorySection({
  stateSlug,
  stateName,
  defaultOffice = "presidential",
  initialHistory = null,
  partiesMap,
}: StateHistorySectionProps) {
  const [history, setHistory] = useState<StateHistoryPayload | null>(initialHistory);
  const [activeOffice, setActiveOffice] = useState<"presidential" | "governorship">(
    defaultOffice === "governorship" && stateSlug !== "fct" ? "governorship" : "presidential"
  );

  useEffect(() => {
    if (initialHistory?.state?.slug === stateSlug) {
      setHistory(initialHistory);
      return;
    }
    let cancelled = false;
    fetchStateHistory(stateSlug)
      .then((res) => {
        if (!cancelled) setHistory(res);
      })
      .catch(() => {
        // leave empty on error
      });
    return () => {
      cancelled = true;
    };
  }, [stateSlug, initialHistory]);

  if (!history) {
    return null;
  }

  const hasGov = history.governorship.length > 0;
  const rows: StateHistoryEntry[] =
    activeOffice === "governorship" && hasGov ? history.governorship : history.presidential;

  if (history.presidential.length === 0 && history.governorship.length === 0) {
    return null;
  }

  return (
    <section aria-label="Results history">
      <div className="dotted-line pb-1 mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[19.6px] font-bold text-[#333333]">
          Results history ({stateName})
        </h3>
        {hasGov && (
          <div role="tablist" aria-label="History office" className="flex items-center gap-3 text-[13px]">
            <button
              type="button"
              role="tab"
              aria-selected={activeOffice === "presidential"}
              onClick={() => setActiveOffice("presidential")}
              className={`cursor-pointer ${
                activeOffice === "presidential"
                  ? "font-bold text-[#333333] underline underline-offset-4"
                  : "text-[#4774CC] hover:underline"
              }`}
            >
              Presidential
            </button>
            <span className="text-[#CCCCCC]" aria-hidden="true">|</span>
            <button
              type="button"
              role="tab"
              aria-selected={activeOffice === "governorship"}
              onClick={() => setActiveOffice("governorship")}
              className={`cursor-pointer ${
                activeOffice === "governorship"
                  ? "font-bold text-[#333333] underline underline-offset-4"
                  : "text-[#4774CC] hover:underline"
              }`}
            >
              Governorship
            </button>
          </div>
        )}
      </div>

      <p className="text-[12px] text-[#787878] mb-3">
        Historical baselines and current returns are clearly DEMO data. Swing compares the leading
        or winning party&apos;s share against the corresponding prior election in {stateName}.
      </p>

      <div className="table-scroll overflow-x-auto">
        <table className="w-full border-collapse text-left text-[11.5px]">
          <thead>
            <tr className="border-b-2 border-[#EEEEEE] text-[10.5px] uppercase tracking-[0.05em] text-[#666666]">
              <th className="py-1.5 pr-2 font-normal">Year</th>
              <th className="py-1.5 px-1.5 font-normal">Election</th>
              <th className="py-1.5 px-1.5 font-normal">Winner / Leader</th>
              <th className="py-1.5 px-1.5 text-right font-normal">Share</th>
              <th className="py-1.5 px-1.5 font-normal hidden sm:table-cell">Runner-up</th>
              <th className="py-1.5 px-1.5 text-right font-normal">Margin</th>
              <th className="py-1.5 px-1.5 text-right font-normal hidden sm:table-cell">
                Swing vs prior
              </th>
              <th className="py-1.5 pl-1.5 text-right font-normal">View</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EEEEEE]">
            {rows.map((item) => {
              const resolved = resolvePartyColors(
                item.winner_party,
                partiesMap,
                item.winner_color,
                item.winner_tint
              );
              const hasVotes = item.valid_votes > 0 && Boolean(item.winner_party);
              const targetHref = `/${encodeURIComponent(item.election_slug)}/${encodeURIComponent(
                item.office
              )}/state/${encodeURIComponent(stateSlug)}?race=${item.race_id}`;

              return (
                <tr key={`${item.election_slug}-${item.race_id}`} className="news-row hover:bg-[#FAFAFA]">
                  <td className="py-2 pr-2 font-bold tabular-nums text-[#333333] whitespace-nowrap">
                    {item.cycle}
                  </td>
                  <td className="py-2 px-1.5 text-[#333333]">
                    <div>{item.election_name}</div>
                    <div className="text-[11px] text-[#787878] tabular-nums">
                      {item.date}
                      {item.is_off_cycle ? " · Off-cycle" : ""}
                    </div>
                  </td>
                  <td className="py-2 px-1.5 whitespace-nowrap">
                    {hasVotes && item.winner_party ? (
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#333333]">
                        <span
                          className="w-2.5 h-2.5 shrink-0"
                          style={{ backgroundColor: resolved.color }}
                        />
                        <span>{item.winner_party}</span>
                      </span>
                    ) : (
                      <span className="text-[#787878]">Awaiting returns</span>
                    )}
                  </td>
                  <td className="py-2 px-1.5 text-right tabular-nums font-semibold text-[#333333] whitespace-nowrap">
                    {hasVotes ? formatPct(item.winner_pct) : "—"}
                  </td>
                  <td className="py-2 px-1.5 text-[#666666] tabular-nums whitespace-nowrap hidden sm:table-cell">
                    {hasVotes && item.runner_up_party
                      ? `${item.runner_up_party} (${formatPct(item.runner_up_pct)})`
                      : "—"}
                  </td>
                  <td className="py-2 px-1.5 text-right tabular-nums text-[#666666] whitespace-nowrap">
                    {hasVotes ? `+${formatPct(item.margin_pct)}` : "—"}
                  </td>
                  <td className="py-2 px-1.5 text-right tabular-nums text-[#666666] whitespace-nowrap hidden sm:table-cell">
                    {hasVotes && item.swing_vs_prior_pct !== null && item.prior_cycle
                      ? `${formatSignedPctDiff(item.swing_vs_prior_pct)} (vs ${item.prior_cycle})`
                      : "—"}
                  </td>
                  <td className="py-2 pl-1.5 text-right whitespace-nowrap">
                    <Link href={targetHref} className="text-[#4774CC] hover:underline">
                      Open ›
                    </Link>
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
