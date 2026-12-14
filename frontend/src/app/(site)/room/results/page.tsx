import type { Metadata } from "next";
import { Suspense } from "react";
import { ResultsView } from "@/room/ResultsView";

export const metadata: Metadata = { title: "Results — Situation room" };

export default function RoomResultsPage() {
  return (
    <Suspense>
      <ResultsView />
    </Suspense>
  );
}
