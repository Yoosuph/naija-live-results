import type { Metadata } from "next";
import { CoverageView } from "@/room/CoverageView";

export const metadata: Metadata = { title: "Coverage — Situation room" };

export default function RoomCoveragePage() {
  return <CoverageView />;
}
