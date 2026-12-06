import type { Metadata } from "next";
import { DashboardClient } from "@/components/DashboardClient";
import { loadDashboardInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ election: string }>;
}): Promise<Metadata> {
  const { election } = await params;
  const label = election.replaceAll("-", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    title: `${label} Election Results (Demo)`,
  };
}

export default async function ElectionOrOfficePage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election } = await params;
  const sp = await searchParams;
  const { raceParam, initialResults, initialElections } = await loadDashboardInitialData({
    election,
    raceQuery: sp.race,
  });

  return (
    <DashboardClient
      raceParam={raceParam}
      initialResults={initialResults}
      initialElections={initialElections}
    />
  );
}
