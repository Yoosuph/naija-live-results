"use client";

import { useRoom } from "@/room/RoomShell";

/** Placeholder until the overview (map, tally and live feed) lands. */
export default function RoomOverviewPage() {
  const { day } = useRoom();
  if (!day?.day) return null;
  return (
    <section className="border border-[#EEEEEE] p-4 space-y-2">
      <h2 className="text-[16px] font-bold text-[#333333]">Races today</h2>
      <ul className="text-[14px] text-[#333333] space-y-1">
        {day.races.map((race) => (
          <li key={race.id}>
            {race.name} — {race.pus_expected.toLocaleString("en-GB")} polling units
          </li>
        ))}
      </ul>
    </section>
  );
}
