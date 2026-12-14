import type { Metadata } from "next";
import { IncidentsView } from "@/room/IncidentsView";

export const metadata: Metadata = { title: "Incidents — Situation room" };

export default function RoomIncidentsPage() {
  return <IncidentsView />;
}
