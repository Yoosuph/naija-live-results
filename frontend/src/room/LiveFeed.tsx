"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ListSkeleton } from "@/agent/components/Skeletons";
import { formatWatShortTime } from "@/lib/format";
import { REPORT_TYPE_LABELS } from "./format";
import type { RoomFeedItem } from "./types";

const SEVERITY_CLASS: Record<string, string> = {
  critical: "bg-[#E0221E] text-white",
  high: "bg-[#B5443B] text-white",
  medium: "bg-[#F4E7CF] text-[#8A5A00]",
  low: "bg-[#EEEEEE] text-[#333333]",
};

/** Newest reports first; items that arrive after the first load slide in. */
export function LiveFeed({ items }: { items: RoomFeedItem[] | null }) {
  const seen = useRef<Set<number> | null>(null);
  const firstLoad = seen.current === null;
  const fresh = new Set<number>();
  if (items && !firstLoad) {
    for (const item of items)
      if (!seen.current!.has(item.id)) fresh.add(item.id);
  }

  useEffect(() => {
    if (!items) return;
    const next = seen.current ?? new Set<number>();
    for (const item of items) next.add(item.id);
    seen.current = next;
  }, [items]);

  return (
    <section className="border border-[#EEEEEE] bg-white">
      <h2 className="px-3 py-2 border-b border-[#EEEEEE] text-[14px] font-bold text-[#333333]">
        Live updates
      </h2>
      {!items ? (
        <div className="p-3">
          <ListSkeleton />
        </div>
      ) : items.length === 0 ? (
        <p className="p-3 text-[13px] text-[#666666]">No reports yet today.</p>
      ) : (
        <ul
          aria-label="Live updates"
          className="divide-y divide-[#EEEEEE] max-h-[720px] overflow-y-auto"
        >
          {items.map((item) => (
            <li
              key={item.id}
              className={fresh.has(item.id) ? "notice-enter" : undefined}
            >
              <Link
                href={`/room/units/${item.unit_code}`}
                className="press block px-3 py-2 hover:bg-[#F9F9F9] focus-visible:bg-[#F4F4F4] outline-none"
              >
                <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[#666666]">
                  <span>{formatWatShortTime(item.server_time)}</span>
                  <span className="font-semibold text-[#333333]">
                    {REPORT_TYPE_LABELS[item.type] ?? item.type}
                  </span>
                  {item.severity && (
                    <span
                      className={`px-1.5 text-[11px] font-bold uppercase ${SEVERITY_CLASS[item.severity] ?? ""}`}
                    >
                      {item.severity}
                    </span>
                  )}
                  {item.quarantined && (
                    <span className="px-1.5 text-[11px] font-bold uppercase border border-[#8A5A00] text-[#8A5A00]">
                      Set aside
                    </span>
                  )}
                </p>
                <p className="text-[13px] text-[#333333]">
                  {item.unit_name}
                  {item.lga_name && (
                    <span className="text-[#666666]"> · {item.lga_name}</span>
                  )}
                </p>
                {item.summary && (
                  <p className="text-[12px] text-[#666666]">{item.summary}</p>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
