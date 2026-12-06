"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fetchElectionsResilient } from "@/lib/api";
import type { ElectionItem } from "@/lib/types";

interface ElectionsIndexClientProps {
  initialElections?: ElectionItem[];
}

const OFFICE_NAMES: Record<string, string> = {
  presidential: "President",
  governorship: "Governor",
  senate: "Senate",
  house_of_reps: "House of Reps",
  state_assembly: "State Assembly",
  area_council: "FCT Area Councils",
};

const OFFICE_ORDER = [
  "presidential",
  "governorship",
  "senate",
  "house_of_reps",
  "state_assembly",
  "area_council",
];

export function ElectionsIndexClient({ initialElections = [] }: ElectionsIndexClientProps) {
  const [elections, setElections] = useState<ElectionItem[]>(initialElections);
  const [loading, setLoading] = useState(initialElections.length === 0);

  useEffect(() => {
    if (initialElections.length > 0) return;
    let cancelled = false;
    fetchElectionsResilient()
      .then((res) => {
        if (!cancelled) setElections(res.data);
      })
      .catch(() => {
        // leave empty
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialElections]);

  const groupedByYear = useMemo(() => {
    const map = new Map<number, ElectionItem[]>();
    for (const el of elections) {
      const list = map.get(el.cycle) ?? [];
      list.push(el);
      map.set(el.cycle, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[0] - a[0]);
  }, [elections]);

  return (
    <div className="page-enter max-w-[900px] mx-auto px-4 sm:px-6 space-y-8">
      <div className="border-b border-[#EEEEEE] pb-2.5 flex items-center justify-between text-[12px] text-[#666666]">
        <Link href="/" className="text-[#4774CC] hover:underline">
          ← Back to National Dashboard
        </Link>
        <span>All figures are DEMO data</span>
      </div>

      <header className="text-center space-y-2">
        <h1 className="text-[28px] sm:text-[42px] leading-[1.1] font-bold text-[#333333] tracking-[0.01em]">
          Nigerian Elections Index (Demo)
        </h1>
        <p className="text-[14px] text-[#666666] max-w-[660px] mx-auto">
          2027 general elections across all federal and state offices, staggered off-cycle
          governorships (Anambra, Bayelsa, Edo, Ekiti, Imo, Kogi, Ondo, Osun), and historical
          2015–2023 demo baselines.
        </p>
      </header>

      {loading ? (
        <p className="text-[13px] text-[#666666] text-center py-8">Loading elections index…</p>
      ) : groupedByYear.length === 0 ? (
        <p className="text-[13px] text-[#666666] text-center py-8">No elections available.</p>
      ) : (
        <div className="space-y-8">
          {groupedByYear.map(([year, items]) => (
            <section key={year} aria-label={`${year} elections`}>
              <h2 className="text-[20px] font-bold text-[#333333] dotted-line pb-1 mb-3 tabular-nums">
                {year}
              </h2>

              <ul className="divide-y divide-[#EEEEEE] border-b border-[#EEEEEE]">
                {items.map((el) => {
                  const counts = el.office_counts ?? {};
                  const offices = OFFICE_ORDER.filter((o) => (counts[o] ?? 0) > 0);
                  const primaryHref =
                    el.is_off_cycle && el.state_slug
                      ? `/${encodeURIComponent(el.slug)}/governorship/state/${encodeURIComponent(
                          el.state_slug
                        )}`
                      : `/${encodeURIComponent(el.slug)}/presidential`;

                  return (
                    <li key={el.id} className="py-3 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <Link
                            href={primaryHref}
                            className="text-[15px] font-bold text-[#333333] hover:text-[#4774CC] hover:underline"
                          >
                            {el.name}
                          </Link>
                          <span className="text-[11px] uppercase tracking-[0.04em] text-[#666666]">
                            {el.status === "live" ? "Live" : "Completed"}
                            {el.is_off_cycle ? " · Off-cycle governorship" : ""}
                          </span>
                        </div>
                        <p className="text-[12px] text-[#787878] tabular-nums">
                          Election date: {el.date}
                          {el.prior_election_slug
                            ? ` · Compares vs ${el.prior_election_slug}`
                            : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
                        {el.is_off_cycle && el.state_slug ? (
                          <Link
                            href={`/${encodeURIComponent(
                              el.slug
                            )}/governorship/state/${encodeURIComponent(el.state_slug)}`}
                            className="text-[#4774CC] hover:underline font-semibold"
                          >
                            Governor results ›
                          </Link>
                        ) : (
                          offices.map((off) => {
                            const count = counts[off] ?? 0;
                            const href =
                              off === "area_council"
                                ? `/${encodeURIComponent(el.slug)}/area_council/state/fct`
                                : `/${encodeURIComponent(el.slug)}/${encodeURIComponent(off)}`;
                            return (
                              <Link
                                key={off}
                                href={href}
                                className="text-[#4774CC] hover:underline whitespace-nowrap"
                              >
                                {OFFICE_NAMES[off] ?? off}
                                {count > 1 ? ` (${count})` : ""}
                              </Link>
                            );
                          })
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
