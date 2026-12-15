"use client";

import { PartyLogo } from "@/components/PartyLogo";
import { count, leaderText, pct, reportedText, votesFor } from "./format";
import type { RoomOverview, Severity } from "./types";

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const SEVERITY_COLOURS: Record<Severity, string> = {
  critical: "#E0221E",
  high: "#B5443B",
  medium: "#8A5A00",
  low: "#666666",
};

function Reported({ o }: { o: RoomOverview }) {
  return (
    <p className="text-[12px] text-[#666666]">
      {reportedText(o.totals)} ({count(o.totals.pus_reported)} of{" "}
      {count(o.totals.pus_expected)})
    </p>
  );
}

function Stat({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border border-[#EEEEEE] bg-white p-3 space-y-1 min-w-0">
      <p className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#666666]">
        {label}
      </p>
      {children}
    </div>
  );
}

/** The headline tally: every result figure carries "% of PUs reported" beside it. */
export function Headline({ overview: o }: { overview: RoomOverview }) {
  const party = o.our_party;
  return (
    <section
      aria-label="Headline"
      className="grid grid-cols-2 lg:grid-cols-4 gap-3"
    >
      <Stat label="Leading">
        <p className="flex items-center gap-2">
          {o.totals.leader && o.totals.leader !== "tie" && (
            <PartyLogo code={o.totals.leader} size={32} />
          )}
          <span
            data-stat="leader"
            className="text-[28px] font-bold leading-none text-[#333333]"
          >
            {leaderText(o.totals.leader)}
          </span>
        </p>
        <Reported o={o} />
      </Stat>
      <Stat label={`${party} votes`}>
        <p className="flex items-center gap-2">
          <PartyLogo code={party} size={32} />
          <span className="text-[28px] font-bold leading-none text-[#007A33]">
            {votesFor(o.totals, party)}
          </span>
          <span className="text-[16px] font-bold text-[#333333]">
            {pct(o.totals.our_share)}
          </span>
        </p>
        <Reported o={o} />
      </Stat>
      <Stat label="Turnout">
        <p className="text-[28px] font-bold leading-none text-[#333333]">
          {pct(o.totals.turnout)}
        </p>
        <Reported o={o} />
      </Stat>
      <Stat label="Needs attention">
        <ul className="text-[13px] text-[#333333] space-y-0.5">
          <li className="flex flex-wrap gap-x-2">
            <span className="font-semibold">Open incidents:</span>
            {SEVERITIES.map((s) => (
              <span key={s} style={{ color: SEVERITY_COLOURS[s] }}>
                {o.incidents_open[s] ?? 0} {s}
              </span>
            ))}
          </li>
          <li>
            <span className="font-semibold">Conflicting results:</span>{" "}
            {o.conflicts}
          </li>
          <li>
            <span className="font-semibold">Set aside for review:</span>{" "}
            {o.set_aside}
          </li>
        </ul>
      </Stat>
    </section>
  );
}
