import type { Metadata } from "next";
import { UnitTimeline } from "@/room/UnitTimeline";

export const metadata: Metadata = { title: "Unit timeline — Situation room" };

export default async function RoomUnitPage({
  params,
}: {
  params: Promise<{ code: string[] }>;
}) {
  const { code } = await params;
  return <UnitTimeline code={code.map(decodeURIComponent).join("/")} />;
}
