"use client";

import { useBarReady } from "@/hooks/useBarReady";
import { resolvePartyColors } from "@/lib/colors";
import { formatNumber } from "@/lib/format";
import type { PartyMeta, SeatTally } from "@/lib/types";

interface SeatTallyBarProps {
  title?: string;
  tally: SeatTally;
  partiesMap?: Record<string, PartyMeta>;
  notes?: string[];
  unitLabel?: string;
}

export function SeatTallyBar({
  title,
  tally,
  partiesMap,
  notes = [],
  unitLabel = "seats",
}: SeatTallyBarProps) {
  const barsReady = useBarReady();
  const total = Math.max(0, tally.total_seats);
  const majority = tally.majority_threshold;
  const thresholdPct =
    majority !== null && total > 0 ? Math.min(100, (majority / total) * 100) : null;

  const topParties = tally.parties.slice(0, 6);

  return (
    <section aria-label={title ? `${title} seat tally` : "Seat tally"} className="space-y-3">
      {title && (
        <h2 className="text-[16.4px] font-bold text-[#333333] text-center">{title}</h2>
      )}

      {total > 0 ? (
        <>
          {/* Party seat counters above the bar */}
          <div className="flex flex-wrap items-end justify-center gap-x-7 gap-y-2">
            {topParties.map((p) => {
              const { color } = resolvePartyColors(
                p.party,
                partiesMap,
                p.party_color,
                p.party_tint
              );
              const isMaj = majority !== null && p.won >= majority;
              return (
                <div key={p.party} className="text-center">
                  <div
                    className="text-[13.5px] font-bold uppercase tracking-[0.02em]"
                    style={{ color }}
                  >
                    {p.party}
                    {isMaj ? " ✓" : ""}
                  </div>
                  <div
                    className="text-[24px] sm:text-[26px] font-bold leading-tight tabular-nums"
                    style={{ color }}
                  >
                    {formatNumber(p.total)}
                  </div>
                  <div className="text-[11px] text-[#666666] tabular-nums">
                    {p.won} won · {p.leading} lead
                  </div>
                </div>
              );
            })}
            {tally.uncalled_total > 0 && (
              <div className="text-center">
                <div className="text-[13.5px] font-bold uppercase tracking-[0.02em] text-[#787878]">
                  Uncalled
                </div>
                <div className="text-[24px] sm:text-[26px] font-bold leading-tight tabular-nums text-[#787878]">
                  {formatNumber(tally.uncalled_total)}
                </div>
                <div className="text-[11px] text-[#787878] tabular-nums">awaiting calls</div>
              </div>
            )}
          </div>

          {/* Horizontal stacked seat tally bar with 1px majority line */}
          <div className="max-w-[760px] mx-auto">
            <div
              className="relative h-[16px] w-full bg-[#DDDDDD] flex overflow-hidden"
              role="img"
              aria-label={`Seat distribution out of ${total} ${unitLabel}`}
            >
              {tally.parties.map((p) => {
                const { color, tint } = resolvePartyColors(
                  p.party,
                  partiesMap,
                  p.party_color,
                  p.party_tint
                );
                const wonPct = (p.won / total) * 100;
                const leadPct = (p.leading / total) * 100;
                return (
                  <div key={p.party} className="contents">
                    {p.won > 0 && (
                      <div
                        style={{
                          width: barsReady ? `${wonPct}%` : "0%",
                          backgroundColor: color,
                        }}
                        title={`${p.party}: ${p.won} won`}
                        className="vote-bar-fill h-full border-r border-white"
                      />
                    )}
                    {p.leading > 0 && (
                      <div
                        style={{
                          width: barsReady ? `${leadPct}%` : "0%",
                          backgroundColor: tint,
                        }}
                        title={`${p.party}: ${p.leading} leading`}
                        className="vote-bar-fill h-full border-r border-white"
                      />
                    )}
                  </div>
                );
              })}

              {thresholdPct !== null && (
                <span
                  aria-hidden="true"
                  title={`${majority} ${unitLabel} needed for majority`}
                  className="absolute top-0 bottom-0 w-[1px] bg-[#333333] z-10"
                  style={{ left: `${thresholdPct}%` }}
                />
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[12px] text-[#666666] tabular-nums">
              <span>
                {majority !== null
                  ? `${formatNumber(majority)} of ${formatNumber(total)} ${unitLabel} needed for majority`
                  : `${formatNumber(total)} ${unitLabel} total`}
              </span>
              <span>·</span>
              <span>
                {formatNumber(tally.won_total)} won, {formatNumber(tally.leading_total)} leading,{" "}
                {formatNumber(tally.uncalled_total)} uncalled
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-[#787878]">
              <span>Solid = Called / Declared</span>
              <span>·</span>
              <span>Light = Leading</span>
              <span>·</span>
              <span>Grey = Uncalled / Too early</span>
            </div>
          </div>
        </>
      ) : (
        <p className="text-[13px] text-[#666666] text-center">
          0 {unitLabel} in this jurisdiction.
        </p>
      )}

      {notes.length > 0 && (
        <div className="max-w-[760px] mx-auto space-y-1.5 pt-1">
          {notes.map((note, idx) => (
            <p
              key={idx}
              className="bg-[#F4F4F4] border-l-2 border-[#999999] px-3 py-2 text-[12.6px] text-[#333333]"
            >
              {note}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
