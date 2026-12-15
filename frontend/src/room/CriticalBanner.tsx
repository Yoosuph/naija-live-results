"use client";

import Link from "next/link";
import type { RoomOverview } from "./types";
import { useRoomPoll } from "./useRoomPoll";

/**
 * Shown on every room screen while any critical incident is open. It stays loud red while the
 * desk has not yet acknowledged one, then calms to a slim bar while they are being handled.
 */
export function CriticalBanner() {
  const { data } = useRoomPoll<Partial<RoomOverview>>("/api/room/overview");
  const count = data?.incidents_open?.critical ?? 0;
  if (count === 0) return null;
  // An older API without the field: assume nobody has picked them up, so the banner stays loud.
  const unacknowledged = data?.critical_unacknowledged ?? count;
  const latest = data?.latest_critical?.[0];

  if (unacknowledged === 0) {
    return (
      <section
        role="region"
        aria-label="Critical incidents"
        data-tone="calm"
        className="flex flex-wrap items-center justify-between gap-2 border border-l-4 border-[#F2C4C2] border-l-[#E0221E] bg-[#FFF5F5] px-3 py-1.5 text-[13px] text-[#333333]"
      >
        <p>
          <strong className="font-bold text-[#B5443B]">
            {count === 1
              ? "1 critical incident being handled"
              : `${count} critical incidents being handled`}
          </strong>{" "}
          <span className="text-[#666666]">
            — acknowledged or escalated by the desk
          </span>
        </p>
        <Link
          href="/room/incidents"
          className="press font-semibold text-[#4774CC] hover:underline"
        >
          View the queue
        </Link>
      </section>
    );
  }

  return (
    <section
      role="region"
      aria-label="Critical incidents"
      data-tone="alarm"
      className="notice-enter flex flex-wrap items-center justify-between gap-2 bg-[#E0221E] px-4 py-2.5 text-white"
    >
      <p className="text-[14px]">
        <strong className="font-bold">
          {unacknowledged === 1
            ? "1 critical incident needs acknowledging"
            : `${unacknowledged} critical incidents need acknowledging`}
        </strong>
        {unacknowledged !== count && <span> · {count} open</span>}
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
