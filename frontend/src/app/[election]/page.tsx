import { DashboardClient } from "@/components/DashboardClient";
import { loadDashboardInitialData } from "@/lib/server-api";

export const dynamic = "force-dynamic";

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
