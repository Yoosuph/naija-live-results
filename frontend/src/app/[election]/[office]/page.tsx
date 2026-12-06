import { DashboardClient } from "@/components/DashboardClient";
import { loadDashboardInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export default async function RaceDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ election: string; office: string }>;
  searchParams: Promise<{ race?: string }>;
}) {
  const { election, office } = await params;
  const sp = await searchParams;
  const { raceParam, initialResults, initialElections } = await loadDashboardInitialData({
    election,
    office,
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
