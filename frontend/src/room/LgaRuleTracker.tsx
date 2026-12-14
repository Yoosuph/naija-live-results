"use client";

import { DASH, pct } from "./format";
import type { RoomOverview } from "./types";

type Rule = NonNullable<RoomOverview["lga_rule"]>;
type CellState = "met" | "provisional" | "not-met" | "no-reports";

const CELL_CLASS: Record<CellState, string> = {
  met: "bg-[#007A33] text-white border-[#007A33]",
  provisional: "text-[#004D20] border-[#007A33]",
  "not-met": "bg-white text-[#B5443B] border-[#B5443B]",
  "no-reports": "bg-[#EEEEEE] text-[#666666] border-[#EEEEEE]",
};

const CELL_TEXT: Record<CellState, string> = {
  met: "met",
  provisional: "met on thin coverage (provisional)",
  "not-met": "not met",
  "no-reports": "no reports yet",
};

/** Hatched green: met so far, but too few polling units have reported to rely on it. */
const HATCH = {
  backgroundImage:
    "repeating-linear-gradient(135deg, #B3DAC2 0 6px, #FFFFFF 6px 12px)",
};

function cellState(row: Rule["rows"][number]): CellState {
  if (row.met === null || row.share === null) return "no-reports";
  if (!row.met) return "not-met";
  return row.provisional ? "provisional" : "met";
}

/** The governorship spread rule: 25% of the vote in at least two-thirds of the LGAs. */
export function LgaRuleTracker({
  rule,
  party,
  lgaNames,
  large = false,
}: {
  rule: Rule;
  party: string;
  lgaNames: Record<string, string>;
  large?: boolean;
}) {
  return (
    <section
      aria-label="25% in two-thirds of LGAs"
      className="border border-[#EEEEEE] bg-white p-3 space-y-2"
    >
      <p
        className={`${large ? "text-[20px] sm:text-[24px]" : "text-[15px]"} font-bold text-[#333333]`}
      >
        {party} ≥ 25% in{" "}
        {rule.rows.some((r) => r.share !== null) ? rule.met_count : DASH} of{" "}
        {rule.total_lgas} LGAs · needs {rule.needed}
        {rule.provisional_met_count > 0 && (
          <span className="font-normal text-[#007A33]">
            {" "}
            +{rule.provisional_met_count} provisional
          </span>
        )}
      </p>
      <ul
        className={`grid gap-1 ${large ? "grid-cols-3 sm:grid-cols-5 2xl:grid-cols-9" : "grid-cols-3 sm:grid-cols-5 lg:grid-cols-9"}`}
      >
        {rule.rows.map((row) => {
          const state = cellState(row);
          const name = lgaNames[row.lga_slug] ?? row.lga_slug;
          return (
            <li
              key={row.lga_slug}
              data-state={state}
              aria-label={`${name}: ${pct(row.share)}, ${CELL_TEXT[state]}`}
              title={`${name}: ${pct(row.share)}, ${CELL_TEXT[state]}`}
              className={`border px-1 py-1.5 text-center leading-tight ${large ? "text-[14px]" : "text-[12px]"} ${CELL_CLASS[state]}`}
              style={state === "provisional" ? HATCH : undefined}
            >
              <span className="block break-words font-semibold">{name}</span>
              <span className="block">{pct(row.share)}</span>
            </li>
          );
        })}
      </ul>
      <p className="text-[12px] text-[#666666]">
        Solid green: met. Hatched: met, but under half the LGA&apos;s polling
        units have reported. Red outline: not met. Grey: no results yet.
      </p>
    </section>
  );
}
