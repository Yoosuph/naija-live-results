"use client";

import Link from "next/link";
import type { RoomOverview } from "./types";
import { useRoomPoll } from "./useRoomPoll";

/** Shown on every room screen while any critical incident is open. */
export function CriticalBanner() {
  const { data } = useRoomPoll<Partial<RoomOverview>>("/api/room/overview");
  const count = data?.incidents_open?.critical ?? 0;
  if (count === 0) return null;
  const latest = data?.latest_critical?.[0];
  return (
    <section
      role="region"
      aria-label="Critical incidents"
      className="notice-enter flex flex-wrap items-center justify-between gap-2 bg-[#E0221E] px-4 py-2.5 text-white"
    >
      <p className="text-[14px]">
        <strong className="font-bold">
          {count} critical incident{count === 1 ? "" : "s"} open
        </strong>
        {latest && (
          <span>
            {" "}
            — latest at {latest.unit_name}
            {latest.lga_name ? `, ${latest.lga_name}` : ""}
          </span>
        )}
      </p>
      <Link
        href="/room/incidents"
        className="press border border-white px-3 py-1 text-[13px] font-bold hover:bg-white/10"
      >
        Open the incident queue
      </Link>
    </section>
  );
}
